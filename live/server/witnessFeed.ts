import type { Sql } from "postgres";
import {
  WITNESS_FRESH_MS,
  type Campaign,
  type Deal,
  type WitnessFeed,
} from "../shared/partners.ts";

type FeedAge = { handle: string; age: number };
type Booking = Pick<
  Deal,
  | "id"
  | "creator"
  | "sponsor"
  | "campaignId"
  | "status"
  | "ticket"
  | "witnessFeed"
>;

export async function recordFrame(
  db: Sql,
  owner: string,
  fresh: () => boolean,
) {
  // Sample the database clock before any write contention. Even if the
  // network or connection pool stalls, an old frame must not look current.
  await db.begin(async (tx) => {
    await tx`SET LOCAL statement_timeout = '500ms'`;
    const [stamp] = await tx<{ at: Date }[]>`SELECT clock_timestamp() AS at`;
    if (!stamp || !fresh()) return;
    await tx`INSERT INTO ff_witness_feed (handle, last_frame)
      SELECT handle, ${stamp.at} FROM ff_accounts WHERE handle = ${owner}
      ON CONFLICT (handle) DO UPDATE SET last_frame = excluded.last_frame
      WHERE ff_witness_feed.last_frame <= excluded.last_frame - interval '1 second'`;
  });
}

export async function readFrameAges(db: Sql, handles: string[]) {
  // A locked health table must not stall access to the actual booking.
  return db.begin("read only", async (tx) => {
    await tx`SET LOCAL statement_timeout = '500ms'`;
    return tx<FeedAge[]>`SELECT handle,
      (extract(epoch FROM clock_timestamp() - last_frame) * 1000)::float8 AS age
      FROM ff_witness_feed WHERE handle = ANY(${handles}::text[])`;
  });
}

function active(deal: Booking) {
  if (deal.status === "booked") return true;
  const t = deal.ticket;
  return (
    deal.status === "started" &&
    t?.id === deal.id &&
    t.handle === deal.creator &&
    t.status === "accepted" &&
    !t.trial &&
    t.input.kind === "sponsor" &&
    t.input.requireWitness &&
    (t.roomStatus === "funding" ||
      t.roomStatus === "ready" ||
      t.roomStatus === "playing")
  );
}

function freshness(age: number | undefined): WitnessFeed {
  if (age === undefined) return "missing";
  if (!Number.isFinite(age) || age < 0) return "unknown";
  return age <= WITNESS_FRESH_MS ? "recent" : "stale";
}

// Keep this transient state off listings, negotiation snapshots and completed
// placements. A sponsor cannot keep following a channel through an old deal.
export async function attachWitnessFeeds(
  board: {
    actor: string | null;
    campaigns: Pick<Campaign, "id" | "sponsor" | "requireWitness">[];
    deals: Booking[];
  },
  enabled: Set<string>,
  read: (handles: string[]) => Promise<FeedAge[]>,
) {
  const { actor, campaigns, deals } = board;
  if (!actor || !deals.length) return;
  const required = new Map(
    campaigns.filter((c) => c.requireWitness).map((c) => [c.id, c.sponsor]),
  );
  const pending = deals.filter(
    (d) =>
      (actor === d.sponsor || actor === d.creator) &&
      required.get(d.campaignId) === d.sponsor &&
      active(d),
  );
  const handles = new Set<string>();
  for (const d of pending) {
    if (enabled.has(d.creator)) handles.add(d.creator);
    else d.witnessFeed = "disabled";
  }
  if (!handles.size) return;
  let ages: Map<string, number> | undefined;
  try {
    ages = new Map((await read([...handles])).map((r) => [r.handle, r.age]));
  } catch {
    // The health check cannot prevent either party from seeing the booking.
  }
  for (const d of pending) {
    if (handles.has(d.creator))
      d.witnessFeed = ages ? freshness(ages.get(d.creator)) : "unknown";
  }
}
