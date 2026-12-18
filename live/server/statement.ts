import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { sql } from "./db.ts";
import {
  statementNetworks,
  statementSources,
  statementStatuses,
  type Statement,
  type StatementEntry,
  type StatementNetwork,
  type StatementSummary,
  type StatementSource,
  type StatementStatus,
  type StatementTotal,
} from "../shared/statement.ts";
import { requireChannel } from "./accounts.ts";
import { hasDedicatedRecipient } from "./recipients.ts";

const filters = z.strictObject({
  network: z.enum(statementNetworks).optional(),
  source: z.enum(["all", ...statementSources]).default("all"),
  status: z.enum(["all", ...statementStatuses]).default("all"),
  days: z.enum(["all", "7", "30", "90"]).default("all"),
  limit: z
    .string()
    .regex(/^(?:[1-9]\d?|100)$/)
    .transform(Number)
    .default(25),
  cursor: z
    .string()
    .regex(/^0x[a-f0-9]{64}$/)
    .optional(),
});

type Summary = StatementTotal & {
  network: StatementNetwork;
  source: StatementSource;
  status: StatementStatus;
};
type PaymentRow = StatementEntry & { network: StatementNetwork };

function networkSummary(network: StatementNetwork): StatementSummary {
  return {
    ...(network === "pudge" && { fiberNetwork: network }),
    totals: emptyTotals(statementStatuses),
    confirmed: emptyTotals(statementSources),
  };
}

function emptyTotals<Key extends string>(keys: readonly Key[]) {
  return Object.fromEntries(
    keys.map((key) => [key, { count: 0, amount: 0 }]),
  ) as Record<Key, StatementTotal>;
}

async function statement(
  handle: string,
  { network, source, status, days, cursor, limit }: z.infer<typeof filters>,
): Promise<Statement> {
  // Configuration may have changed since reservation. Keep historical routes
  // independent of it and return only a boolean, never a node address or key.
  const dedicated = sql`p.recipient_pubkey IS NOT NULL AND p.beneficiary IS NOT DISTINCT FROM ${handle}::text`;
  // An external sender has no payment status on our shared payer. Only a
  // settled invoice on the matching recipient proves that payment.
  const resolved = sql`(p.status <> 'paid' OR (p.decision = 'settle' AND p.invoice = 'Paid'
    AND ((p.external AND p.payment IS NULL) OR (NOT p.external AND p.payment = 'Success'))))`;
  // The payment table is authoritative even while a room snapshot is stale.
  // A retry can leave several cancelled orders for a single catalog sale.
  // Keep each cancellation and count only the current order as sellable.
  // One SQL snapshot keeps the page and its totals consistent during a show.
  const [result] = await sql<{ summary: Summary[]; entries: PaymentRow[] }[]>`
    WITH owned AS (
      SELECT r.id AS reference, r.state #>> '{room,mode}' AS source,
        r.state #>> '{room,scenario,name}' AS title,
        r.state #>> '{room,status}' IN ('paid','complete','cancelled') AS "inHistory",
        ${dedicated} AS "dedicatedRecipient",
        p.created_at AS created, p.hash, p.amount, p.status, p.invoice, p.payment, p.external, p.network
      FROM ff_rooms r
      CROSS JOIN LATERAL (
        SELECT DISTINCT key, hash, amount, external IS NOT DISTINCT FROM 'true'::jsonb AS external
        FROM jsonb_to_recordset(r.state #> '{room,receipts}')
          AS raw(key text, hash text, amount int, external jsonb)
      ) receipt
      JOIN ff_payments p ON p.key = receipt.key AND p.hash = receipt.hash
        AND p.amount = receipt.amount AND starts_with(p.key,r.id::text || ':')
        AND p.network = COALESCE(r.state #>> '{room,fiberNetwork}', 'devnet')
        AND (p.network <> 'pudge' OR r.state #>> '{room,mode}' = 'sponsor')
        AND p.external = receipt.external
        AND p.external = ((r.state #> '{room,externalPayer}') IS NOT DISTINCT FROM 'true'::jsonb)
        AND (NOT p.external OR (r.state #> '{room,ticket}' = 'true'::jsonb
          AND r.state #>> '{room,id}' = r.id::text
          AND p.beneficiary = ${handle} AND p.payment IS NULL))
      WHERE COALESCE(r.state #>> '{room,owner}','') = ${handle}
        AND r.state #>> '{room,mode}' IN ('crowd','sponsor')
        AND p.amount = (r.state #>> '{room,amount}')::int
        AND ${resolved}
        AND NOT EXISTS (SELECT 1 FROM ff_catalog_orders WHERE payment_key = p.key)
      UNION ALL
      SELECT c.id, 'catalog', c.name, false, ${dedicated}, p.created_at,
        p.hash, p.amount, p.status, p.invoice, p.payment, p.external, p.network
      FROM ff_catalog c
      JOIN ff_catalog_orders o ON o.pack_id = c.id
      JOIN ff_payments p ON p.key = o.payment_key AND p.amount = c.price
      WHERE c.creator = ${`account:${handle}`}
        AND NOT p.external AND ${resolved}
        AND (NOT o.superseded OR p.status = 'cancelled')
    ), matching AS (
      SELECT * FROM owned
      WHERE true
        ${network ? sql`AND network = ${network}` : sql``}
        ${source === "all" ? sql`` : sql`AND source = ${source}`}
        ${status === "all" ? sql`` : sql`AND status = ${status}`}
        ${days === "all" ? sql`` : sql`AND created >= now() - make_interval(hours => ${Number(days) * 24})`}
    ), summary AS (
      SELECT network, source, status, count(*) AS count, sum(amount) AS amount
      FROM matching GROUP BY network, source, status
    ), page AS (
      SELECT * FROM matching
      ${cursor ? sql`WHERE (created,hash) < (SELECT created,hash FROM owned WHERE hash = ${cursor})` : sql``}
      ORDER BY created DESC, hash DESC LIMIT ${limit + 1}
    )
    SELECT
      COALESCE((SELECT jsonb_agg(summary) FROM summary), '[]'::jsonb) AS summary,
      COALESCE((SELECT jsonb_agg(page ORDER BY created DESC,hash DESC) FROM page), '[]'::jsonb) AS entries`;
  const groups: Partial<Record<StatementNetwork, StatementSummary>> = {};
  for (const row of result.summary) {
    const key = row.network;
    groups[key] ??= networkSummary(key);
    const { totals, confirmed } = groups[key];
    totals[row.status].amount += row.amount;
    totals[row.status].count += row.count;
    if (row.status === "paid")
      confirmed[row.source] = { count: row.count, amount: row.amount };
  }
  const entries = result.entries
    .slice(0, limit)
    .map(({ network, external, ...entry }) => ({
      ...entry,
      ...(network === "pudge" && { fiberNetwork: "pudge" as const }),
      ...(external && { external: true as const }),
      // PostgreSQL serializes timestamptz in the server's own time zone.
      created: new Date(entry.created).toISOString(),
    }));
  // Use the unique public hash to seek in the owner's rows. PostgreSQL keeps
  // sub-millisecond precision even when the browser rounds the displayed time.
  const nextCursor =
    result.entries.length > limit ? entries[limit - 1].hash : null;
  return {
    handle,
    dedicatedRecipient: hasDedicatedRecipient(handle),
    ...(groups.devnet ?? groups.pudge ?? networkSummary(network ?? "devnet")),
    ...(groups.devnet && groups.pudge && { additionalNetwork: groups.pudge }),
    entries,
    nextCursor,
  };
}

export async function registerStatement(app: FastifyInstance) {
  app.get("/api/statement", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const { handle } = await requireChannel(req);
    const parsed = filters.safeParse(req.query);
    if (!parsed.success)
      return reply.code(400).send({ error: "Check the statement filters." });
    return statement(handle, parsed.data);
  });
}
