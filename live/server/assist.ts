import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

// The broker only carries messages on loopback. It never makes a downstream
// request, receives account credentials from MCP or executes an action.
const record = z.record(z.string(), z.unknown());
const proposal = z.strictObject({
  tool: z.string().regex(/^[a-z][a-z_]{1,63}$/),
  input: record,
});
const answer = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("complete"), data: record }),
  z.strictObject({ status: z.literal("failed") }),
]);
const id = z.uuid();
const key = z.strictObject({ id });
const read = key.extend({ reader: id });
const finish = key.extend({ permit: id, result: answer });
const ttl = 600_000;
type Message = {
  reader: string;
  expiresAt: number;
  proposal?: z.infer<typeof proposal>;
  permit?: string;
  result?: z.infer<typeof answer> | { status: "declined" };
};
function problem(statusCode: number, message: string): never {
  throw Object.assign(Error(message), { statusCode });
}
export function registerAssist(
  app: FastifyInstance,
  now: () => number = Date.now,
) {
  const box = new Map<string, Message>();
  function expire() {
    const time = now();
    for (const [id, m] of box) if (m.expiresAt <= time) box.delete(id);
  }
  const sweep = setInterval(expire, 30_000);
  sweep.unref();
  app.addHook("onClose", async () => {
    clearInterval(sweep);
    box.clear();
  });
  function message(id: string) {
    expire();
    const item = box.get(id);
    if (!item)
      problem(
        410,
        "This review has expired or was already collected. Request a new one.",
      );
    return item;
  }
  function pending(id: string) {
    const m = message(id);
    if (!m.proposal)
      problem(
        409,
        "This review is closed. Check the original action before trying again.",
      );
    return m;
  }
  app.post("/api/assist", async (req) => {
    expire();
    if (box.size >= 64)
      problem(429, "Too many open reviews. Finish one or wait a few minutes.");
    const packet = proposal.parse(req.body);
    const id = randomUUID(),
      reader = randomUUID(),
      expiresAt = now() + ttl;
    box.set(id, { reader, expiresAt, proposal: packet });
    return { id, reader, expiresAt };
  });
  app.post("/api/assist/inspect", async (req) => {
    const m = pending(key.parse(req.body).id);
    return { ...m.proposal, expiresAt: m.expiresAt };
  });
  // Claim is synchronous and irreversible. Two tabs cannot execute the same
  // review. A disconnected tab must never cause automatic replay of a charge.
  app.post("/api/assist/claim", async (req) => {
    const m = pending(key.parse(req.body).id);
    delete m.proposal;
    m.permit = randomUUID();
    m.expiresAt = Math.max(m.expiresAt, now() + 60_000);
    return { permit: m.permit };
  });
  app.post("/api/assist/decline", async (req) => {
    const m = pending(key.parse(req.body).id);
    delete m.proposal;
    m.result = { status: "declined" };
    return { ok: true };
  });
  app.post("/api/assist/finish", { bodyLimit: 144 * 1024 }, async (req) => {
    const { id, permit, result } = finish.parse(req.body);
    const m = message(id);
    if (permit !== m.permit)
      problem(409, "This review can no longer receive a response.");
    delete m.permit;
    m.result = result;
    return { ok: true };
  });
  app.post("/api/assist/result", async (req) => {
    const { id, reader } = read.parse(req.body);
    const m = message(id);
    if (reader !== m.reader) problem(404, "Unknown review.");
    if (!m.result) return { status: m.permit ? "processing" : "pending" };
    box.delete(id);
    return m.result;
  });
}
