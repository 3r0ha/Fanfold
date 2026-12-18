import { current } from "./accounts.ts";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { sql } from "./db.ts";
import { existingGuest } from "./guest.ts";
import type { Banner } from "../shared/banner.ts";
import type { Room, Receipt } from "../shared/contract.ts";
import { measuredEffects } from "../shared/effectReport.ts";

type HistoryRow = Pick<
  Room,
  "id" | "mode" | "sponsor" | "amount" | "goal" | "reason" | "effects"
> & {
  fiberNetwork?: "pudge";
  name: string;
  status: "paid" | "complete" | "cancelled";
  sponsoredChannel: string | null;
  banner: Banner | null;
  startedAt: string | null;
  trace: string[];
  winMs: number | null;
  observedMs: number | null;
  obsMs: number | null;
  streamMs: number | null;
  requireObs: boolean;
  witnessMs: number | null;
  requireWitness: boolean;
  audioMs: number | null;
  trackTitle: string | null;
  receipts: (Pick<
    Receipt,
    "amount" | "hash" | "status" | "invoice" | "payment"
  > & { confirmed: boolean; external?: true })[];
};

export type RoundReport = HistoryRow & {
  outcome: "paid" | "partial" | "complete" | "cancelled" | "unverified";
  paidCKB: number | null;
};

// A terminal room status alone cannot confirm a payment. Keep that status
// intact for debugging and report a total only when the pledges reconcile.
function project({
  effects: raw,
  fiberNetwork,
  ...row
}: HistoryRow): RoundReport {
  const effects = measuredEffects(raw);
  const { receipts, status, goal, mode } = row;
  const paid = receipts.filter((p) => p.confirmed);
  const closed = receipts.every((p) => p.confirmed || p.status === "cancelled");
  const distinct =
    new Set(receipts.map((p) => p.hash)).size === receipts.length;
  let outcome: RoundReport["outcome"] = "unverified";
  if (closed && distinct && receipts.length <= goal) {
    if (status === "cancelled" && !paid.length) outcome = "cancelled";
    else if (status === "complete" && mode === "free" && !receipts.length)
      outcome = "complete";
    else if (mode !== "free" && receipts.length === goal && paid.length) {
      if (status === "paid" && paid.length === goal) outcome = "paid";
      if (status === "complete" && paid.length < goal) outcome = "partial";
    }
  }
  return {
    ...row,
    ...(fiberNetwork === "pudge" && { fiberNetwork }),
    ...(effects && { effects }),
    outcome,
    paidCKB:
      outcome === "unverified"
        ? null
        : paid.reduce((total, p) => total + p.amount, 0),
  };
}

// The stored snapshot also contains private vote maps, participant keys
// and the full scenario. Project only the fields needed for a receipt.
async function records(req: FastifyRequest, id?: string) {
  const owner = (await current(req))?.handle ?? "";
  const browser = existingGuest(req) ?? null;
  const sponsor = sql`state->>'sponsorBrowser' = ${browser}
    AND state #>> '{room,mode}' = 'sponsor'
    AND NOT COALESCE((state #>> '{room,ticket}')::boolean, false)`;
  // Only an exact report link can cross studio boundaries. In the shared
  // guest studio, newer sponsored reports stay with the backing browser.
  const studio = sql`COALESCE(state #>> '{room,owner}', '') = ${owner}
    ${owner ? sql`` : sql`AND (state->>'sponsorBrowser' IS NULL OR (${sponsor}))`}`;
  // Before startedAt was recorded, every start set a 700-second hard stop.
  // The stage deadline changes on each transition and is not a start time.
  const rows = await sql<HistoryRow[]>`
    WITH recent AS (
      SELECT id, seq, state->'room' AS r, (${sponsor}) AS backed,
        state #>> '{room,owner}' = ${owner} AND ${!!owner} AS creator,
        COALESCE((state->>'startedAt')::bigint,
          NULLIF((state->>'playUntil')::bigint, 0) - 700000) AS started
      FROM ff_rooms
      WHERE ((${studio}) ${id ? sql`OR (${sponsor})` : sql``})
        AND state #>> '{room,status}' IN ('paid', 'complete', 'cancelled')
        ${id ? sql`AND id = ${id}::uuid` : sql``}
      ORDER BY seq DESC LIMIT 30
    )
    SELECT id, r->>'fiberNetwork' AS "fiberNetwork", r #>> '{scenario,name}' AS name, r->>'mode' AS mode,
      CASE WHEN started IS NOT NULL OR creator THEN r->>'sponsor' ELSE '' END AS sponsor,
      CASE WHEN backed THEN COALESCE(r->>'owner', '') END AS "sponsoredChannel",
      CASE WHEN (started IS NOT NULL OR creator) AND r->'banner' IS NOT NULL
        THEN jsonb_build_object('asset', r #>> '{banner,asset}',
          'placement', r #>> '{banner,placement}') END AS banner,
      r->>'status' AS status, r->>'reason' AS reason,
      (r->>'amount')::int AS amount, (r->>'goal')::int AS goal,
      to_char(to_timestamp(started / 1000.0) AT TIME ZONE 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "startedAt",
      CASE WHEN started IS NOT NULL THEN path.titles ELSE '[]'::jsonb END AS trace,
      CASE WHEN started IS NOT NULL THEN path.duration END AS "winMs",
      CASE WHEN started IS NOT NULL AND r->>'mode' <> 'free'
        THEN r->'effects' END AS effects,
      CASE WHEN started IS NOT NULL AND path.duration IS NOT NULL
        THEN (r->>'observedMs')::int END AS "observedMs",
      CASE WHEN started IS NOT NULL AND path.duration IS NOT NULL
        THEN (r->>'obsMs')::int END AS "obsMs",
      CASE WHEN started IS NOT NULL AND path.duration IS NOT NULL
        THEN (r->>'streamMs')::int END AS "streamMs",
      COALESCE((r->>'requireObs')::boolean,false) AS "requireObs",
      CASE WHEN started IS NOT NULL AND path.duration IS NOT NULL
          AND r->'requireWitness' = 'true'::jsonb
        THEN (r->>'witnessMs')::int END AS "witnessMs",
      (r->'requireWitness' IS NOT DISTINCT FROM 'true'::jsonb) AS "requireWitness",
      CASE WHEN started IS NOT NULL AND path.track IS NOT NULL
        THEN (r->>'audioMs')::int END AS "audioMs",
      CASE WHEN started IS NOT NULL THEN path.track END AS "trackTitle",
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'amount', p->'amount', 'hash', p->>'hash', 'status', p->>'status',
          'invoice', p->>'invoice',
          'payment', CASE WHEN r->'externalPayer' = 'true'::jsonb OR p->'external' = 'true'::jsonb
            THEN NULL ELSE p->>'payment' END,
          'confirmed', f.key IS NOT NULL
        ) || CASE WHEN r->'externalPayer' = 'true'::jsonb OR p->'external' = 'true'::jsonb
          THEN '{"external":true}'::jsonb ELSE '{}'::jsonb END ORDER BY n)
        FROM jsonb_array_elements(r->'receipts') WITH ORDINALITY AS receipt(p, n)
        LEFT JOIN ff_payments f ON f.key = p->>'key' AND f.hash = p->>'hash'
          AND f.network = COALESCE(r->>'fiberNetwork', 'devnet')
          AND starts_with(f.key, recent.id::text || ':')
          AND f.amount = (p->>'amount')::integer AND f.amount = (r->>'amount')::integer
          AND f.status = 'paid' AND f.decision = 'settle' AND f.invoice = 'Paid'
          AND p->>'status' = 'paid' AND p->>'invoice' = 'Paid'
          AND f.external = ((r->'externalPayer') IS NOT DISTINCT FROM 'true'::jsonb)
          AND f.external = ((p->'external') IS NOT DISTINCT FROM 'true'::jsonb)
          AND ((NOT f.external AND f.payment = 'Success' AND p->>'payment' = 'Success')
            OR (f.external AND r->'ticket' = 'true'::jsonb
              AND r->>'id' = recent.id::text AND f.beneficiary = r->>'owner'
              AND f.payment IS NULL AND p->'payment' = 'null'::jsonb))
      ), '[]'::jsonb) AS receipts
    FROM recent
    CROSS JOIN LATERAL (
      SELECT jsonb_agg(s->>'title' ORDER BY ord) AS titles,
        max((s->>'seconds')::int * 1000) FILTER (WHERE s->>'mode' = 'win') AS duration,
        -- Mirror trackFor on the visited ending. Keep the stream URL private.
        max((
          SELECT item->>'title'
          FROM jsonb_array_elements(s #> '{music,tracks}') WITH ORDINALITY AS option(item, n)
          ORDER BY (item->>'id' = r->>'trackId') DESC, n
          LIMIT 1
        )) FILTER (WHERE s->>'mode' = 'win') AS track
      FROM jsonb_array_elements_text(r #> '{run,trace}') WITH ORDINALITY AS visit(stage_id,ord)
      JOIN jsonb_array_elements(r #> '{scenario,stages}') AS stages(s) ON s->>'id' = stage_id
    ) AS path
    ORDER BY seq DESC`;
  return rows.map(project);
}

export async function registerHistory(app: FastifyInstance) {
  app.get("/api/history", async (req) => records(req));
  app.get("/api/history/:id", async (req, reply) => {
    const key = z.object({ id: z.uuid() }).safeParse(req.params);
    if (!key.success)
      return reply.code(400).send({ error: "Check the round ID." });
    const [record] = await records(req, key.data.id);
    return (
      record ??
      reply.code(404).send({
        error:
          "Open a finished round in the browser that backed it or sign in as the creator.",
      })
    );
  });
}
