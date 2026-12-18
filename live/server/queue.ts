import { isPudge, invoicePrefix } from "./fiberNetwork.ts";
import { prepareLine } from "./voice.ts";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { FastifyInstance } from "fastify";
import type { Sql, TransactionSql } from "postgres";
import { z } from "zod";
import { sql } from "./db.ts";
import { partnerPayments, sandboxAccounts } from "./partnerSandbox.ts";
import { verifyMedia } from "./media.ts";
import { buildRequest } from "../shared/buildRequest.ts";
import type { EffectKind } from "../shared/contract.ts";
import { measuredEffects } from "../shared/effectReport.ts";
import { isTip, alertSettings, announcement } from "../shared/alerts.ts";
import {
  checkRequest,
  Handle,
  PageSchema,
  RequestSchema,
  type Page,
  type RequestInput,
  type Ticket,
} from "../shared/channel.ts";
import { readChannel, requireChannel } from "./accounts.ts";
import {
  fundTicketRoom,
  onStage,
  openReplayRoom,
  openTicketRoom,
  stageOccupied,
  withdrawTicketRoom,
} from "./room.ts";
import {
  defaultPolicy,
  moderationIssue,
  parsePolicy,
  PolicySchema,
  type Policy,
} from "../shared/moderation.ts";

import { guestHash as guest } from "./guest.ts";
export { guestHash } from "./guest.ts";

const submit = z.strictObject({
  id: z.uuidv4().toLowerCase(),
  revision: z.int().positive(),
  input: RequestSchema,
});
const byHandle = z.strictObject({ handle: Handle });
const byId = z.strictObject({ id: z.uuidv4().toLowerCase() });
const moderation = z.strictObject({
  handle: Handle,
  policy: PolicySchema,
  before: PolicySchema.optional(),
});

function fail(statusCode: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode });
}

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) fail(400, result.error.issues[0].message);
  return result.data;
}

type Row = Pick<Ticket, "id" | "handle" | "input" | "seconds" | "status"> & {
  created: Date;
  expired: boolean;
  room_id: string | null;
  room_status: Ticket["roomStatus"] | null;
  room_reason: string | null;
  deadline: number | null;
  interactive: boolean | null;
  paid_hash: string | null;
  external_payer: boolean | null;
  pudge: boolean | null;
  external_invoice: Ticket["externalInvoice"] | null;
  video_choice: Ticket["videoChoice"] | null;
  video_stopped: boolean | null;
  started_at: number | null;
  first_visible_at: number | null;
  observed_ms: number | null;
  has_mask: boolean | null;
  has_wheel: boolean | null;
  effects: unknown;
  obs_ms: number | null;
  stream_ms: number | null;
  witness_ms: number | null;
  audio_ms: number | null;
  requested: boolean;
  stage_busy: boolean | null;
  trial: boolean;
};

// Project the latest state of *this* round, even when the studio moved on.
// Expiry uses the database clock so it applies without a cleanup worker.
const pending = sql`t.status='pending' AND t.created > now() - interval '30 minutes'`;
export async function pendingRequestCount(handle: string) {
  const [row] = await sql<{ count: number }[]>`SELECT count(*)::int AS count
    FROM ff_tickets t WHERE t.handle=${handle} AND ${pending}`;
  return row.count;
}
// A late settlement should remain easy to find, but it no longer competes
// with an active show or requests the host or viewer can act on.
const processing = sql`coalesce(r.state #>> '{room,status}', '') IN
  ('funding','ready','playing','settling')`;
const currentRoom = () => sql`(${processing} AND ${onStage()})`;
const externalPayer = sql`(r.state #> '{room,externalPayer}' IS NOT DISTINCT FROM 'true'::jsonb)`;
function invoiceAccess(detail: boolean) {
  if (!detail) return sql`false`;
  const allowed = sandboxAccounts();
  if (!allowed)
    return sql`${process.env.FANFOLD_PAYMENTS !== "off"} AND p.sandbox_sponsor IS NULL`;
  return sql`p.sandbox_sponsor IN ${sql(allowed)} AND t.handle IN ${sql(allowed)}
    AND t.guest_hash='partner:' || p.sandbox_sponsor AND t.input->>'kind'='sponsor'
    AND r.state->>'sandboxSponsor'=p.sandbox_sponsor`;
}
// A viewer can see confirmed receipts in their list. Only a direct read of
// their ticket may also include the current open invoice, never a draft,
// studio inbox, submission retry or action response.
const selectTicket = (viewer = false, detail = false) => sql`
  SELECT t.id, t.handle, t.input, t.seconds, t.created, t.status, t.room_id, t.requested, t.trial,
    t.status='pending' AND NOT (${pending}) AS expired,
    r.state #>> '{room,status}' AS room_status,
    ${externalPayer} AS external_payer,
    (r.state #>> '{room,fiberNetwork}'='pudge') AS pudge,
    CASE WHEN r.state #>> '{room,status}' = 'funding'
      THEN (r.state #>> '{room,deadline}')::double precision END AS deadline,
    CASE WHEN ${viewer} AND NOT t.requested AND NOT t.trial
      AND r.state #>> '{room,status}' = 'funding'
      THEN ${stageOccupied(sql`t.handle`)} END AS stage_busy,
    r.state @? '$.room.scenario.stages[*] ? (@.mode == "vote" || @.mode == "rally")' AS interactive,
    r.state @? '$.room.scenario.stages[*].mask.parts[*]' AS has_mask,
    r.state @? '$.room.scenario.stages[*] ? (@.mode == "random")' AS has_wheel,
    r.state #> '{room,effects}' AS effects,
    CASE WHEN ${invoiceAccess(detail)}
        AND p.external AND r.state #>> '{room,status}' = 'funding'
        AND (r.state #>> '{room,deadline}')::bigint > extract(epoch FROM clock_timestamp()) * 1000
        AND p.deadline > clock_timestamp() AND p.decision IS NULL AND p.issue IS NULL
        AND p.status='pending' AND p.invoice='Open' AND p.payment IS NULL
        AND NOT p.dispatched AND p.network=${isPudge ? "pudge" : "devnet"} AND p.invoice_address LIKE ${invoicePrefix + "%"}
      THEN jsonb_build_object('address', p.invoice_address, 'hash', p.hash)
    END AS external_invoice,
    CASE WHEN r.state #>> '{room,status}' = 'paid'
        AND p.status='paid' AND p.decision='settle' AND p.invoice='Paid'
        AND r.state #>> '{room,receipts,0,status}' = 'paid'
        AND r.state #>> '{room,receipts,0,invoice}' = 'Paid'
        AND ((p.external AND p.payment IS NULL
               AND r.state #> '{room,receipts,0,payment}' = 'null'::jsonb)
          OR (NOT p.external AND p.payment='Success'
               AND r.state #>> '{room,receipts,0,payment}' = 'Success'))
      THEN p.hash
    END AS paid_hash,
    r.state #>> '{room,videoChoice}' AS video_choice,
    (r.state #>> '{room,videoStopped}')::boolean AS video_stopped,
    (r.state->>'startedAt')::double precision AS started_at,
    (r.state->>'firstVisibleAt')::double precision AS first_visible_at,
    (r.state #>> '{room,observedMs}')::int AS observed_ms,
    (r.state #>> '{room,obsMs}')::int AS obs_ms,
    (r.state #>> '{room,streamMs}')::int AS stream_ms,
    (r.state #>> '{room,witnessMs}')::int AS witness_ms,
    (r.state #>> '{room,audioMs}')::int AS audio_ms,
    r.state #>> '{room,reason}' AS room_reason
  FROM ff_tickets t LEFT JOIN ff_rooms r ON r.id=t.room_id
  LEFT JOIN ff_payments p ON ${viewer} AND t.requested AND NOT t.trial
    AND t.status='accepted' AND r.state #> '{room,ticket}' = 'true'::jsonb
    AND r.state #>> '{room,owner}' = t.handle AND r.state #>> '{room,id}' = r.id::text
    AND p.key = r.state #>> '{room,receipts,0,key}' AND starts_with(p.key,r.id::text || ':')
    AND p.hash = r.state #>> '{room,receipts,0,hash}'
    AND p.amount=(t.input->>'amount')::int
    AND p.amount=(r.state #>> '{room,amount}')::int
    AND p.amount=(r.state #>> '{room,receipts,0,amount}')::int
    AND p.network=COALESCE(r.state #>> '{room,fiberNetwork}', 'devnet')
    AND p.external=${externalPayer}
    AND p.external=(r.state #> '{room,receipts,0,external}' IS NOT DISTINCT FROM 'true'::jsonb)
    AND (NOT p.external OR p.beneficiary=t.handle)`;

function project(row: Row): Ticket {
  // The host can edit the page while an approved request awaits funding.
  // Use the accepted scenario only. Unplayed branches have no readings.
  const requiredEffects: EffectKind[] = [];
  if (row.input.amount && !row.trial) {
    if (row.has_mask) requiredEffects.push("mask");
    if (row.has_wheel) requiredEffects.push("wheel");
  }
  const effects = measuredEffects(row.effects);
  return {
    id: row.id,
    ...(row.pudge && { fiberNetwork: "pudge" as const }),
    ...(row.trial && { trial: true }),
    ...(row.external_payer && { externalPayer: true }),
    ...(row.external_invoice && { externalInvoice: row.external_invoice }),
    handle: row.handle,
    input: row.input,
    seconds: row.seconds,
    created: row.created.toISOString(),
    status: row.expired ? "rejected" : row.status,
    ...(row.room_id && { roomId: row.room_id }),
    ...(row.room_status && { roomStatus: row.room_status }),
    ...(row.input.kind === "video" &&
      row.video_choice && { videoChoice: row.video_choice }),
    ...(row.input.kind === "video" &&
      row.video_stopped && { videoStopped: true }),
    ...(row.deadline !== null && { deadline: row.deadline }),
    ...(row.interactive !== null && { interactive: row.interactive }),
    ...(requiredEffects.length && { requiredEffects }),
    ...(row.paid_hash && {
      receipt: {
        hash: row.paid_hash,
        amount: row.input.amount,
        status: "paid" as const,
      },
    }),
    ...(row.room_status &&
      ["complete", "paid", "cancelled"].includes(row.room_status) && {
        report: {
          seconds: row.seconds,
          ...(row.started_at !== null && {
            startedAt: new Date(row.started_at).toISOString(),
          }),
          ...(row.first_visible_at !== null && {
            firstVisibleAt: new Date(row.first_visible_at).toISOString(),
          }),
          observedMs: row.observed_ms ?? 0,
          ...(effects && { effects }),
          ...(row.obs_ms !== null && { obsMs: row.obs_ms }),
          ...(row.stream_ms !== null && { streamMs: row.stream_ms }),
          ...(row.witness_ms !== null && { witnessMs: row.witness_ms }),
          ...(row.audio_ms !== null && { audioMs: row.audio_ms }),
        },
      }),
    ...(row.requested && { fundingRequested: true }),
    ...(row.stage_busy && { stageBusy: true }),
    ...(row.room_reason && { reason: row.room_reason }),
    ...(row.expired && { reason: "The request expired after 30 minutes." }),
  };
}

async function ticket(
  db: Sql | TransactionSql,
  id: string,
  browser?: string,
  detail = false,
) {
  const [row] = await db<
    Row[]
  >`${selectTicket(!!browser, detail)} WHERE t.id=${id}
    ${browser ? db`AND t.guest_hash=${browser}` : db``}`;
  if (!row) fail(404, "Request not found.");
  return project(row);
}

function checkPayment(input: RequestInput, handle: string, sponsor?: string) {
  if (
    input.amount > 0 &&
    process.env.FANFOLD_PAYMENTS === "off" &&
    !(input.kind === "sponsor" && sponsor && partnerPayments(sponsor, handle))
  )
    fail(409, "This studio has payments turned off. Choose a free request.");
}
function offer(page: Page, input: RequestInput) {
  try {
    return checkRequest(page, input);
  } catch (e) {
    fail(409, (e as Error).message);
  }
}
function scenarioFor(ticket: Ticket, page: Page) {
  try {
    return buildRequest(ticket, page);
  } catch (e) {
    fail(
      400,
      e instanceof z.ZodError ? e.issues[0].message : (e as Error).message,
    );
  }
}

// Serialize policy edits with checks through the entire transaction, including
// the first save when the channel still uses the default policy.
async function lockQueue(tx: TransactionSql, handle: string) {
  await tx`SELECT pg_advisory_xact_lock(486263, hashtext(${handle}))`;
}

async function readPolicy(
  handle: string,
  db: Sql | TransactionSql = sql,
): Promise<Policy> {
  const [row] =
    await db`SELECT policy FROM ff_moderation WHERE handle=${handle}`;
  return row ? parsePolicy(row.policy) : defaultPolicy();
}

// Stamp only what the viewer ordered. Both reads come from JSONB in the
// same canonical order. Pausing the page or changing its bio is harmless.
function offerStamp(page: Page, input: RequestInput) {
  const { kind } = input;
  // Do not turn a silent or anonymous-amount request into a public reading
  // after submission. A producer can still adjust volume, speed and styling.
  if (isTip(kind))
    return createHash("sha256")
      .update(
        JSON.stringify({
          showAmount: alertSettings(page).showAmount,
          reading: announcement(page, input)?.text,
          messageArt: kind === "message" ? page.messageArt : undefined,
        }),
      )
      .digest("hex");
  if (kind !== "challenge" && kind !== "sponsor" && kind !== "mask")
    return null;
  const { font, ink, accent, surface, background } = page;
  const content =
    kind === "challenge"
      ? page.challenge
      : kind === "mask"
        ? page.customMasks.find((m) => m.name === input.source)
        : undefined;
  return createHash("sha256")
    .update(
      JSON.stringify({ kind, content, font, ink, accent, surface, background }),
    )
    .digest("hex");
}

async function enqueue(
  handle: string,
  browser: string,
  data: z.infer<typeof submit>,
  trial = false,
) {
  return sql.begin((tx) =>
    admit(tx, handle, browser, { ...data, source: trial ? "trial" : "viewer" }),
  );
}

// Only the server-side booking transaction can supply agreed terms. Guest
// submissions continue to require the current revision and exact menu price.
type Admission =
  | (z.infer<typeof submit> & { source: "viewer" | "trial" })
  | {
      source: "agreement";
      id: string;
      input: RequestInput;
      seconds: number;
      sponsor: string;
    };

async function admit(
  tx: TransactionSql,
  handle: string,
  browser: string,
  data: Admission,
): Promise<Ticket> {
  const { id, input } = data;
  const trial = data.source === "trial";
  if (input.requireWitness && data.source !== "agreement")
    fail(
      400,
      "Independent banner verification requires a booked sponsor spot.",
    );
  // Serialize the per-channel count + insert across clients and processes.
  await lockQueue(tx, handle);
  const [existing] = await tx`SELECT 1 FROM ff_tickets WHERE id=${id}`;
  if (existing) {
    const current = await ticket(tx, id, browser);
    if (
      current.handle !== handle ||
      !isDeepStrictEqual(current.input, input) ||
      (data.source === "agreement" && current.seconds !== data.seconds)
    )
      fail(409, "This request ID is already in use.");
    return current;
  }
  const channel = await readChannel(handle, tx);
  if (!trial && channel.page.paused)
    fail(409, "The host has paused new requests.");
  if (data.source !== "agreement" && data.revision !== channel.revision)
    fail(409, "The page changed. Refresh and review your request.");
  // Override the two negotiated fields on a private copy. Keep disabled
  // offers, banner slots and every other restriction on the current page.
  const page =
    data.source === "agreement"
      ? {
          ...channel.page,
          offers: channel.page.offers.map((item) =>
            item.kind === "sponsor"
              ? { ...item, amount: input.amount, seconds: data.seconds }
              : item,
          ),
        }
      : channel.page;
  if (data.source === "viewer") checkPayment(input, handle);
  const { seconds } = offer(page, input);
  const policy = await readPolicy(handle, tx);
  const issue = moderationIssue(policy, input);
  if (issue)
    fail(
      400,
      trial ? issue : "This request is unavailable. Check the channel rules.",
    );
  const [counts] = await tx`
      SELECT count(*) FILTER (WHERE ${pending}) AS queued,
        count(*) FILTER (WHERE ${pending} AND t.guest_hash=${browser}) AS mine,
        bool_or(t.guest_hash=${browser} AND
          t.created > statement_timestamp() - ${policy.cooldown}::int * interval '1 second') AS cooling,
        count(*) FILTER (WHERE t.created > now() - interval '1 minute'
          AND t.guest_hash=${browser}) AS recent
      FROM ff_tickets t WHERE handle=${handle} AND t.trial=${trial}
        AND t.created > now() - interval '1 hour'`;
  if (trial && Number(counts.queued) >= 5)
    fail(429, "Review a waiting test in your inbox first.");
  if (!trial && policy.cooldown && counts.cooling)
    fail(429, "Please wait before sending another request.");
  if (Number(counts.queued) >= 50)
    fail(429, "This queue is full. Try again later.");
  if (Number(counts.mine) >= 8)
    fail(429, "You already have eight requests waiting.");
  if (!trial && Number(counts.recent) >= 10)
    fail(429, "Please wait a minute before sending another request.");
  const draft: Ticket = {
    id,
    input,
    handle,
    seconds,
    trial,
    created: new Date().toISOString(),
    status: data.source === "agreement" ? "accepted" : "pending",
  };
  const preview = scenarioFor(draft, page);
  // Creator approval already happened for a booking. openTicketRoom
  // verifies media and starts the same confirmation clock as inbox review.
  const room =
    data.source === "agreement"
      ? await openTicketRoom(
          tx,
          preview,
          draft,
          alertSettings(page).showAmount,
          data.sponsor,
        )
      : undefined;
  if (!room && input.banner) await verifyMedia(preview, tx);
  const rows =
    await tx`INSERT INTO ff_tickets (id,handle,guest_hash,input,seconds,trial,offer_stamp,status,room_id)
      VALUES (${id},${handle},${browser},${tx.json(input)},${seconds},${trial},${offerStamp(page, input)},${draft.status},${room?.id ?? null})
      ON CONFLICT (id) DO NOTHING RETURNING id`;
  if (!rows.length) fail(409, "This request ID is already in use.");
  return ticket(tx, id);
}

// Standard guest keys are SHA-256 hex. This separate namespace binds a
// booking to the authenticated sponsor, never to a visitor's browser cookie.
function partnerKey(sponsor: string) {
  return `partner:${parse(Handle, sponsor)}`;
}

export async function preparePartnerTicket(
  tx: TransactionSql,
  id: string,
  creator: string,
  sponsor: string,
  input: RequestInput,
  seconds: number,
): Promise<Ticket> {
  const handle = parse(Handle, creator);
  const payer = partnerKey(sponsor);
  if (payer === partnerKey(handle))
    fail(409, "Choose another channel to sponsor.");
  const spot = parse(RequestSchema, input);
  if (spot.kind !== "sponsor") fail(400, "A booking must be a sponsor spot.");
  checkPayment(spot, handle, sponsor);
  // Drop absent optional fields so matching retries compare equal to JSONB.
  const { name, amount, message, banner, requireObs, requireWitness } = spot;
  return admit(tx, handle, payer, {
    source: "agreement",
    sponsor,
    id: parse(byId.shape.id, id),
    seconds: parse(PageSchema.shape.offers.element.shape.seconds, seconds),
    input: {
      kind: "sponsor",
      name,
      amount,
      message,
      ...(banner && { banner }),
      ...(requireObs && { requireObs }),
      ...(requireWitness && { requireWitness }),
    },
  });
}

export function partnerTicket(
  db: Sql | TransactionSql,
  id: string,
  sponsor: string,
  detail = false,
) {
  return ticket(db, parse(byId.shape.id, id), partnerKey(sponsor), detail);
}

// The caller scopes these IDs to deals belonging to the signed-in party.
// Creators see the inbox projection. A sponsor sees only its own bookings,
// with verified paid receipts but never an open invoice in a list response.
export async function partnerTickets(
  db: Sql | TransactionSql,
  ids: string[],
  sponsor?: string,
): Promise<Ticket[]> {
  if (!ids.length) return [];
  const keys = parse(byId.shape.id.array(), ids);
  const payer = sponsor === undefined ? undefined : partnerKey(sponsor);
  const rows = await db<Row[]>`${selectTicket(payer !== undefined)}
    WHERE t.id IN ${db(keys)} AND t.input->>'kind' = 'sponsor'
      AND ${
        payer === undefined
          ? db`starts_with(t.guest_hash, 'partner:')`
          : db`t.guest_hash = ${payer}`
      }`;
  return rows.map(project);
}

export async function partnerTicketAction(
  tx: TransactionSql,
  id: string,
  sponsor: string,
  action: "fund" | "withdraw",
) {
  if (action !== "fund" && action !== "withdraw")
    fail(400, "Choose whether to fund or withdraw the sponsor spot.");
  return applyTicketAction(
    tx,
    parse(byId.shape.id, id),
    partnerKey(sponsor),
    action,
    sponsor,
  );
}

async function review(id: string, handle: string, accept: boolean) {
  return sql.begin(async (tx) => {
    const [locked] = await tx`SELECT offer_stamp FROM ff_tickets
      WHERE id=${id} AND handle=${handle} FOR UPDATE`;
    if (!locked) fail(404, "Request not found.");
    const current = await ticket(tx, id);
    if (current.status === (accept ? "accepted" : "rejected")) return current;
    if (current.status !== "pending")
      fail(409, "This request is no longer waiting.");
    if (accept) {
      await lockQueue(tx, handle);
      const issue = moderationIssue(
        await readPolicy(handle, tx),
        current.input,
      );
      if (issue)
        fail(409, `${issue}. Decline the request or update your rules.`);
      const { page } = await readChannel(handle, tx);
      if (!current.trial) checkPayment(current.input, handle);
      const selection = offer(page, current.input);
      if (selection.seconds !== current.seconds)
        fail(
          409,
          "The duration changed. Decline this request and ask for a new one.",
        );
      if (locked.offer_stamp !== offerStamp(page, current.input))
        fail(
          409,
          "The show changed. Decline this request and ask the viewer to send a new one.",
        );
      const scenario = scenarioFor(current, page);
      const room = await openTicketRoom(
        tx,
        scenario,
        current,
        alertSettings(page).showAmount,
      );
      if (isTip(current.input.kind)) prepareLine(room.scenario);
      await tx`UPDATE ff_tickets SET status='accepted', room_id=${room.id}
        WHERE id=${id}`;
    } else {
      await tx`UPDATE ff_tickets SET status='rejected' WHERE id=${id}`;
    }
    return ticket(tx, id);
  });
}

async function viewerAction(
  id: string,
  browser: string,
  action: "fund" | "withdraw",
) {
  return sql.begin((tx) => applyTicketAction(tx, id, browser, action));
}

async function applyTicketAction(
  tx: TransactionSql,
  id: string,
  browser: string,
  action: "fund" | "withdraw",
  sponsor?: string,
) {
  const [locked] = await tx`SELECT 1 FROM ff_tickets
      WHERE id=${id} AND guest_hash=${browser} FOR UPDATE`;
  if (!locked) fail(404, "Request not found in this browser.");
  const current = await ticket(tx, id, browser);
  if (action === "withdraw") {
    if (current.status === "withdrawn") return current;
    if (current.status === "accepted") await withdrawTicketRoom(tx, current);
    else if (current.status !== "pending")
      fail(409, "This request can no longer be withdrawn.");
    await tx`UPDATE ff_tickets SET status='withdrawn', room_id=NULL WHERE id=${id}`;
  } else {
    if (current.trial) fail(409, "A test request cannot collect a pledge.");
    if (sponsor || !current.fundingRequested)
      checkPayment(current.input, current.handle, sponsor);
    if (current.fundingRequested) return current;
    if (
      current.status !== "accepted" ||
      !current.input.amount ||
      current.roomStatus !== "funding"
    )
      fail(409, "This request is not collecting a pledge.");
    await fundTicketRoom(tx, current);
    await tx`UPDATE ff_tickets SET requested=true WHERE id=${id}`;
  }
  return ticket(tx, id, browser);
}

export async function registerQueue(app: FastifyInstance) {
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(486263)`;
    await tx`CREATE TABLE IF NOT EXISTS ff_tickets (
      id uuid PRIMARY KEY,
      handle text NOT NULL REFERENCES ff_accounts(handle),
      guest_hash text NOT NULL,
      input jsonb NOT NULL,
      seconds integer NOT NULL,
      created timestamptz NOT NULL DEFAULT clock_timestamp(),
      status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','withdrawn','accepted','rejected')),
      room_id uuid UNIQUE REFERENCES ff_rooms(id),
      requested boolean NOT NULL DEFAULT false,
      CHECK ((status='accepted')=(room_id IS NOT NULL)),
      CHECK (NOT requested OR status='accepted')
    )`;
    await tx`ALTER TABLE ff_tickets ADD COLUMN IF NOT EXISTS trial boolean NOT NULL DEFAULT false`;
    await tx`ALTER TABLE ff_tickets ADD COLUMN IF NOT EXISTS offer_stamp text`;
    await tx`CREATE INDEX IF NOT EXISTS ff_tickets_recent ON ff_tickets(handle,created DESC)`;
    await tx`CREATE TABLE IF NOT EXISTS ff_moderation (
      handle text PRIMARY KEY REFERENCES ff_accounts(handle) ON DELETE CASCADE,
      policy jsonb NOT NULL
    )`;
  });

  app.get("/api/account/moderation", async (req) => {
    const { handle } = await requireChannel(req);
    return readPolicy(handle);
  });
  app.post("/api/account/cooldown", async (req) => {
    const { handle } = await requireChannel(req);
    const update = parse(
      z.strictObject({
        handle: Handle,
        before: PolicySchema.shape.cooldown,
        seconds: PolicySchema.shape.cooldown,
      }),
      req.body,
    );
    if (update.handle !== handle)
      fail(403, "Sign in as the creator to change these rules.");
    return sql.begin(async (tx) => {
      await lockQueue(tx, handle);
      const current = await readPolicy(handle, tx);
      if (current.cooldown !== update.before)
        fail(409, "The wait time has changed. Review it again.");
      const policy = { ...current, cooldown: update.seconds };
      await tx`INSERT INTO ff_moderation(handle, policy)
        VALUES (${handle}, ${tx.json(policy)})
        ON CONFLICT (handle) DO UPDATE SET policy=excluded.policy`;
      return policy;
    });
  });
  app.post("/api/account/moderation", async (req) => {
    const { handle } = await requireChannel(req);
    const update = parse(moderation, req.body);
    if (update.handle !== handle)
      fail(403, "Sign in as the creator to change these rules.");
    return sql.begin(async (tx) => {
      await lockQueue(tx, handle);
      if (
        update.before &&
        JSON.stringify(update.before) !==
          JSON.stringify(await readPolicy(handle, tx))
      ) {
        fail(
          409,
          "Moderation rules changed. Open the latest version and review your changes.",
        );
      }
      await tx`INSERT INTO ff_moderation(handle, policy)
        VALUES (${handle}, ${tx.json(update.policy)})
        ON CONFLICT (handle) DO UPDATE SET policy=excluded.policy`;
      return update.policy;
    });
  });

  app.post("/api/inbox/replay", async (req) => {
    const { handle } = await requireChannel(req);
    const { id } = parse(byId, req.body);
    return sql.begin(async (tx) => {
      await lockQueue(tx, handle);
      const [source] = await tx<{ input: RequestInput; room_id: string }[]>`
        SELECT input,room_id FROM ff_tickets
        WHERE id=${id} AND handle=${handle} AND status='accepted'
          AND NOT trial AND input->>'kind'='message'`;
      if (!source) fail(404, "Message not available for replay.");
      const issue = moderationIssue(await readPolicy(handle, tx), source.input);
      if (issue)
        fail(409, `${issue}. Check your moderation rules before replaying.`);
      const room = await openReplayRoom(tx, handle, source.room_id);
      prepareLine(room.scenario);
      return { roomId: room.id };
    });
  });

  // Test through the same moderation and playback path as a viewer. The
  // quoted price stays in the design, but this owner-only route creates
  // a free show and cannot create an invoice.
  app.post("/api/account/trial", { bodyLimit: 12288 }, async (req) => {
    const account = await requireChannel(req);
    const { handle, id, input, revision } = parse(
      submit.extend({ handle: Handle }),
      req.body,
    );
    if (handle !== account.handle)
      fail(403, "Switch to the owner of this page.");
    return enqueue(handle, `trial:${handle}`, { id, input, revision }, true);
  });
  // Issue a browser identity before the first send, so a failed submit
  // response can be retried with the same idempotency key.
  app.addHook("onRequest", async (req, reply) => {
    if (req.method === "GET" && req.routeOptions.url === "/api/channel/:handle")
      guest(req, reply);
  });
  app.post(
    "/api/channel/:handle/request",
    { bodyLimit: 12288 },
    async (req, reply) => {
      const { handle } = parse(byHandle, req.params);
      return enqueue(handle, guest(req, reply), parse(submit, req.body));
    },
  );
  app.get("/api/tickets/:id", async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return ticket(sql, parse(byId, req.params).id, guest(req), true);
  });
  app.get("/api/channel/:handle/requests", async (req) => {
    const { handle } = parse(byHandle, req.params);
    let browser: string;
    try {
      browser = guest(req);
    } catch (error) {
      // A new browser has no history. Never fall back to the full inbox.
      if (
        error instanceof Error &&
        "statusCode" in error &&
        error.statusCode === 404
      )
        return [];
      throw error;
    }
    // Keep requests that still need a decision above newer finished ones,
    // even when a busy viewer has more than a page of history.
    const rows = await sql<Row[]>`${selectTicket(true)}
      WHERE t.handle=${handle} AND t.guest_hash=${browser} AND NOT t.trial
      ORDER BY CASE WHEN NOT t.requested AND r.state #>> '{room,status}'='funding'
          THEN (r.state #>> '{room,deadline}')::bigint END ASC NULLS LAST,
        ((${pending}) OR ${currentRoom()}) DESC,
        (${processing}) DESC,
        t.created DESC, t.id DESC LIMIT 30`;
    return rows.map(project);
  });
  for (const action of ["fund", "withdraw"] as const) {
    app.post(`/api/tickets/:id/${action}`, async (req) => {
      parse(z.strictObject({}), req.body);
      return viewerAction(parse(byId, req.params).id, guest(req), action);
    });
  }
  app.get("/api/inbox", async (req) => {
    const { handle } = await requireChannel(req);
    const rows = await sql<Row[]>`${selectTicket()}
      WHERE t.handle=${handle} ORDER BY (${pending}) DESC,
      ${currentRoom()} DESC, (${processing}) DESC,
      t.created DESC LIMIT 100`;
    return rows.map(project);
  });
  for (const action of ["accept", "reject"] as const) {
    app.post(`/api/inbox/:id/${action}`, async (req) => {
      const { handle } = await requireChannel(req);
      parse(z.strictObject({}), req.body);
      return review(parse(byId, req.params).id, handle, action === "accept");
    });
  }
}
