import type { Ticket } from "./channel.ts";
import type { Campaign, Deal } from "./partners.ts";
import { requiredMs as minimumFor } from "./playback.ts";
import { verified } from "./receipt.ts";

export type SpotCheck = {
  source: "browser" | "obs" | "witness";
  observedMs: number | null;
  required: boolean;
  shortfallMs: number | null;
};

export type SpotReview = {
  seconds: number;
  requiredMs: number | null;
  checks: SpotCheck[];
  playback: "met" | "short" | "unknown" | "free";
  status: "paid" | "complete" | "cancelled";
  payment: "paid" | "cancelled" | "unverified" | "free";
  quotedTestCkb: number;
  settledTestCkb: number | null;
};

type Readings = {
  seconds: number;
  observedMs?: number | null;
  streamMs?: number | null;
  witnessMs?: number | null;
  requireObs?: boolean;
  requireWitness?: boolean;
  paid?: boolean;
};

// Each counter covers the same time window. Never add them together or
// substitute OBS source activity for time actually reported as streaming.
export function reviewPlayback({
  seconds,
  observedMs,
  streamMs,
  witnessMs,
  requireObs = false,
  requireWitness = false,
  paid = true,
}: Readings): Pick<
  SpotReview,
  "seconds" | "requiredMs" | "checks" | "playback"
> {
  if (!Number.isSafeInteger(seconds) || seconds <= 0)
    throw new RangeError("Choose a positive whole number of seconds.");
  const requiredMs = paid ? minimumFor(seconds) : null;
  const checks: SpotCheck[] = [];
  function read(
    source: SpotCheck["source"],
    ms: number | null | undefined,
    required: boolean,
  ) {
    const observedMs =
      ms != null && Number.isSafeInteger(ms) && ms >= 0 && ms <= seconds * 1000
        ? ms
        : null;
    checks.push({
      source,
      observedMs,
      required,
      shortfallMs:
        required && requiredMs !== null && observedMs !== null
          ? Math.max(0, requiredMs - observedMs)
          : null,
    });
  }
  read("browser", observedMs, paid);
  const live = paid && (requireObs || requireWitness);
  if (live || streamMs !== undefined) read("obs", streamMs, live);
  if (paid && requireWitness) read("witness", witnessMs, true);

  // One measured shortfall rules out meeting all requirements even if
  // another source is missing. A missing reading alone proves no shortfall.
  const playback = !paid
    ? "free"
    : checks.some((check) => check.shortfallMs)
      ? "short"
      : checks.some((check) => check.required && check.observedMs === null)
        ? "unknown"
        : "met";
  return { seconds, requiredMs, checks, playback };
}

// Validate the agreed terms before using a ticket for either an active
// booking or a final review. The negotiated rate can differ from the brief.
export function matchingSpotTicket(
  deal: Deal,
  campaign: Campaign,
): Ticket | undefined {
  const ticket = deal.ticket;
  const offer = deal.offers.at(-1);
  if (
    !ticket ||
    !offer ||
    deal.campaignId !== campaign.id ||
    deal.sponsor !== campaign.sponsor ||
    deal.creator === deal.sponsor ||
    deal.creatorProfile.handle !== deal.creator ||
    (campaign.target && campaign.target !== deal.creator) ||
    (offer.by !== deal.creator && offer.by !== deal.sponsor) ||
    !Number.isSafeInteger(offer.amount) ||
    offer.amount < 0 ||
    !!offer.amount !== !!campaign.amount ||
    ticket.id !== deal.id ||
    ticket.trial ||
    ticket.handle !== deal.creator ||
    ticket.seconds !== campaign.seconds ||
    ticket.fiberNetwork !== campaign.fiberNetwork
  )
    return;
  const { input } = ticket;
  if (
    input.kind !== "sponsor" ||
    input.amount !== offer.amount ||
    input.name !== campaign.brand ||
    input.message !== campaign.message ||
    input.banner?.asset !== campaign.banner?.asset ||
    input.banner?.placement !== campaign.banner?.placement ||
    !!input.requireObs !== !!campaign.requireObs ||
    !!input.requireWitness !== !!campaign.requireWitness ||
    (input.requireObs && !input.amount) ||
    (input.requireWitness && !(input.requireObs && input.banner))
  )
    return;
  return ticket;
}

// The server exposes a verified receipt on the sponsor's ticket only.
// Neither a paid room label nor sufficient time can stand in for that receipt.
export function spotReview(deal: Deal, campaign: Campaign): SpotReview | null {
  const ticket = matchingSpotTicket(deal, campaign);
  if (deal.status !== "started" || ticket?.status !== "accepted") return null;
  const { seconds, roomStatus: status, input } = ticket;
  if (
    !Number.isSafeInteger(seconds) ||
    seconds <= 0 ||
    (status !== "paid" && status !== "complete" && status !== "cancelled") ||
    (status === "paid" && !input.amount)
  )
    return null;

  const report = ticket.report?.seconds === seconds ? ticket.report : undefined;
  const payment = !input.amount
    ? "free"
    : status === "cancelled"
      ? "cancelled"
      : verified(ticket)
        ? "paid"
        : "unverified";
  return {
    ...reviewPlayback({
      seconds,
      paid: input.amount > 0,
      requireObs: input.requireObs,
      requireWitness: input.requireWitness,
      observedMs: report?.observedMs,
      streamMs: report?.streamMs,
      witnessMs: report?.witnessMs,
    }),
    status,
    payment,
    quotedTestCkb: input.amount,
    settledTestCkb:
      payment === "paid" ? input.amount : payment === "cancelled" ? 0 : null,
  };
}
