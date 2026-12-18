import type { Campaign, Deal } from "./partners.ts";
import { spotReview, type SpotReview } from "./spotReview.ts";

type Placement = {
  id: string;
  creator: string;
  result: SpotReview;
};

// Scope the comparison to a single owner's brief. Keep the deal ID for
// navigation only. A playback result is never a payment receipt.
export function campaignResults(
  actor: string | null,
  campaign: Campaign,
  deals: Deal[],
) {
  if (!actor || actor !== campaign.sponsor) return null;
  const placements: Placement[] = [];
  const included = new Set<string>();
  const paid = campaign.amount > 0;
  let confirmed = 0;
  let settledTestCkb = 0;
  let incomplete = 0;
  let short = 0;
  let met = 0;
  let unverified = 0;
  let cancelled = 0;
  for (const deal of deals) {
    if (deal.campaignId !== campaign.id || included.has(deal.id)) continue;
    const result = spotReview(deal, campaign);
    if (!result) continue;
    included.add(deal.id);
    placements.push({ id: deal.id, creator: deal.creator, result });
    if (result.payment === "paid" && result.settledTestCkb !== null) {
      confirmed++;
      settledTestCkb += result.settledTestCkb;
    }
    if (result.status === "cancelled") cancelled++;
    if (result.payment === "unverified") unverified++;
    if (result.playback === "short") short++;
    if (result.playback === "met") met++;
    if (result.playback === "unknown") incomplete++;
  }
  if (!placements.length) return null;
  const summary = {
    network: paid ? (campaign.fiberNetwork ?? "devnet") : null,
    finished: placements.length,
    secondsPerSpot: campaign.seconds,
    cancelled,
    ...(paid && {
      met,
      short,
      incomplete,
      confirmed,
      settledTestCkb,
      unverified,
    }),
  };
  return { summary, placements };
}

export function campaignExport(
  results: NonNullable<ReturnType<typeof campaignResults>>,
) {
  return {
    summary: results.summary,
    placements: results.placements.map(({ creator, result }) => ({
      creator,
      ...result,
    })),
    measurement:
      "Times are in milliseconds. Each required source is measured separately. Only matching receipts count toward confirmed test CKB. Playback cannot establish audience reach.",
  };
}
