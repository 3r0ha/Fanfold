import { WITNESS_FRESH_MS, type Deal } from "../shared/partners.ts";

type FeedState = NonNullable<Deal["witnessFeed"]>;

// An old response can arrive after a network stall. Measure from the start
// of the request and retire the last reading even when polling stops.
export function feedStatus(
  feed: FeedState | undefined,
  requestedAt: number,
  now: number,
): FeedState {
  const age = now - requestedAt;
  return age >= 0 && age < WITNESS_FRESH_MS ? (feed ?? "unknown") : "unknown";
}

export function needsFeedCheck(deal: Deal) {
  if (deal.status === "booked") return true;
  const t = deal.ticket;
  return (
    deal.status === "started" &&
    t?.status === "accepted" &&
    (t.roomStatus === "funding" || t.roomStatus === "ready")
  );
}
