import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { sql } from "./db.ts";
import { isPudge } from "./fiberNetwork.ts";
import { guestHash } from "./guest.ts";
import { sandboxEnabled } from "./partnerSandbox.ts";
import {
  decide,
  decisionUnavailable,
  reserveSample,
  sampleReceipt,
} from "./pay.ts";

// The sample deal can take a real hold on public CKB Testnet. The visitor
// pays the invoice from their own Fiber node. Fanfold keeps the preimage and
// settles or cancels when the visitor finishes the simulated spot.
export const sampleHolds = () => isPudge && sandboxEnabled();

const perBrowser = 4; // per hour
const perAddress = 8; // per hour
const unpaidPerAddress = 3; // invoices waiting for a payment at once
const perHour = 80; // across all visitors
const openAtOnce = 20;

// The web port listens on loopback only, behind Caddy, which replaces any
// client-supplied X-Forwarded-For. Take its last entry as the visitor address.
function address(req: FastifyRequest) {
  const forwarded = req.headers["x-forwarded-for"];
  const last = (Array.isArray(forwarded) ? forwarded.join(",") : forwarded)
    ?.split(",")
    .pop()
    ?.trim();
  const ip = last || req.socket.remoteAddress || "unknown";
  return createHash("sha256").update(`fanfold-sample:${ip}`).digest("hex");
}

function fail(code: number, message: string): never {
  throw Object.assign(Error(message), { statusCode: code });
}

export async function registerSampleHolds(app: FastifyInstance) {
  if (!sampleHolds()) return;
  await sql`CREATE TABLE IF NOT EXISTS ff_sample_holds (
    id uuid PRIMARY KEY, guest text NOT NULL,
    created timestamptz NOT NULL DEFAULT clock_timestamp())`;
  await sql`ALTER TABLE ff_sample_holds ADD COLUMN IF NOT EXISTS ip text`;
  await sql`CREATE INDEX IF NOT EXISTS ff_sample_guest ON ff_sample_holds(guest,created DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS ff_sample_created ON ff_sample_holds(created DESC)`;
  const key = (id: string) => `${id}:sponsor`;
  const Params = z.strictObject({ id: z.uuidv4() });

  app.post(
    "/api/partners/sample/holds",
    { bodyLimit: 256 },
    async (req, reply) => {
      const { amount } = z
        .strictObject({ amount: z.int().min(5).max(7) })
        .parse(req.body);
      const guest = guestHash(req, reply);
      const ip = address(req);
      const id = randomUUID();
      await sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(486291)`;
        // Keep the hashed address only as long as the hourly limits need it.
        await tx`UPDATE ff_sample_holds SET ip=NULL
          WHERE ip IS NOT NULL AND created<now()-interval '2 hours'`;
        const [count] = await tx<
          {
            mine: number;
            here: number;
            unpaid: number;
            hour: number;
            open: number;
          }[]
        >`SELECT
          count(*) FILTER (WHERE s.guest=${guest} AND s.created>now()-interval '1 hour')::int AS mine,
          count(*) FILTER (WHERE s.ip=${ip} AND s.created>now()-interval '1 hour')::int AS here,
          count(*) FILTER (WHERE s.ip=${ip} AND p.status='pending' AND p.invoice IS DISTINCT FROM 'Received')::int AS unpaid,
          count(*) FILTER (WHERE s.created>now()-interval '1 hour')::int AS hour,
          count(*) FILTER (WHERE p.status NOT IN ('paid','cancelled'))::int AS open
        FROM ff_sample_holds s LEFT JOIN ff_payments p ON p.key=s.id::text || ':sponsor'
        WHERE s.created>now()-interval '2 hours'`;
        if (count.mine >= perBrowser || count.here >= perAddress)
          fail(429, "You have used your sample payments for this hour.");
        if (count.unpaid >= unpaidPerAddress)
          fail(
            429,
            "Pay or finish your open sample invoices first, or wait 15 minutes.",
          );
        if (count.open >= openAtOnce || count.hour >= perHour)
          fail(
            429,
            "Too many sample payments are open. Try again in a few minutes.",
          );
        await tx`INSERT INTO ff_sample_holds(id,guest,ip) VALUES(${id},${guest},${ip})`;
        await reserveSample(key(id), amount, tx);
      });
      return { id };
    },
  );

  app.get("/api/partners/sample/holds/:id", async (req, reply) => {
    const { id } = Params.parse(req.params);
    const guest = guestHash(req);
    const [own] =
      await sql`SELECT 1 FROM ff_sample_holds WHERE id=${id} AND guest=${guest}`;
    if (!own) fail(404, "Sample payment not found in this browser.");
    reply.header("Cache-Control", "private, no-store");
    const receipt = await sampleReceipt(key(id));
    return receipt
      ? { ...receipt, now: Date.now() }
      : fail(404, "Sample payment not found.");
  });

  app.post(
    "/api/partners/sample/holds/:id/finish",
    { bodyLimit: 256 },
    async (req) => {
      const { id } = Params.parse(req.params);
      const { pass } = z.strictObject({ pass: z.boolean() }).parse(req.body);
      const guest = guestHash(req);
      const [own] =
        await sql`SELECT 1 FROM ff_sample_holds WHERE id=${id} AND guest=${guest}`;
      if (!own) fail(404, "Sample payment not found in this browser.");
      try {
        await decide(key(id), pass ? "settle" : "cancel");
      } catch (e) {
        if ((e as Error).message !== decisionUnavailable) throw e;
        fail(
          409,
          "This payment is not on hold, or it has already finished. Check its status below.",
        );
      }
      const receipt = await sampleReceipt(key(id));
      return receipt
        ? { ...receipt, now: Date.now() }
        : fail(404, "Sample payment not found.");
    },
  );
}
