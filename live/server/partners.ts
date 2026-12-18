import type { FastifyInstance } from "fastify";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { Sql, TransactionSql } from "postgres";
import { sql } from "./db.ts";
import { partnerPayments, sandboxEnabled } from "./partnerSandbox.ts";
import { blocksCategory } from "../shared/creatorTerms.ts";
import { verifiableBanner } from "./bannerVision.ts";
import { attachWitnessFeeds, readFrameAges } from "./witnessFeed.ts";
import { Handle } from "../shared/channel.ts";
import { current, requireChannel } from "./accounts.ts";
import { guestHash, existingGuest } from "./guest.ts";
import {
  partnerTicket,
  partnerTickets,
  partnerTicketAction,
  pendingRequestCount,
  preparePartnerTicket,
} from "./queue.ts";
import {
  PARTNER_CUE_SECONDS,
  PartnerCommandSchema,
  SPONSOR_READY_MINUTES,
  priceOf,
  type Brief,
  type Profile,
  type Creator,
  type Campaign,
  type Deal,
  type HostQueue,
  type PartnerBoard,
  type PartnerCommand,
  type PriceOffer,
  type PartnerResult,
} from "../shared/partners.ts";
import { placements, type Banner } from "../shared/banner.ts";
import type { Page } from "../shared/channel.ts";

import { isPudge } from "./fiberNetwork.ts";
const activeNetwork = isPudge ? "pudge" : "devnet";
type Tx = TransactionSql;
type Database = Sql | Tx;
function witnesses() {
  return new Set(
    (process.env.FANFOLD_WITNESS_CHANNELS ?? "")
      .split(",")
      .map((x) => x.trim())
      .filter((x) => Handle.safeParse(x).success),
  );
}
function fail(code: number, message: string): never {
  throw Object.assign(Error(message), { statusCode: code });
}
function conflict(message: string): never {
  return fail(409, message);
}
const missing = () => fail(404, "This partnership is unavailable.");
const placementIds = Object.keys(placements) as Banner["placement"][];
type CreatorRow = {
  handle: string;
  profile: Profile;
  revision: number;
  page: Page;
  completed: number;
};
type CampaignRow = {
  network: "devnet" | "pudge";
  clicks?: number;
  id: string;
  sponsor: string;
  brief: Brief;
  closed: boolean;
  created: Date;
  used: number;
};
type DealRow = {
  messages: NonNullable<Deal["messages"]>;
  sponsor_read: number;
  creator_read: number;
  sponsor_ready_until: Date | null;
  scheduled_at: Date | null;
  proposed_time: NonNullable<Deal["proposedTime"]> | null;
  id: string;
  campaign: string;
  sponsor: string;
  creator: string;
  profile: Creator;
  status: Deal["status"];
  offers: PriceOffer[];
  revision: number;
  updated: Date;
  ticket: string | null;
  ends: Date;
  closed: boolean;
};

// Sharing a donation URL must never make a creator discoverable. The profile
// is opt-in. A private application freezes the disclosed fields for this pair.
const creatorSelect = sql`
  SELECT p.handle,p.profile,p.revision,a.page,
    (SELECT count(*)::int FROM ff_partner_deals d JOIN ff_tickets t ON t.id=d.ticket
      JOIN ff_rooms r ON r.id=t.room_id
      WHERE d.creator=p.handle AND r.state #>> '{room,status}'='paid') AS completed
    FROM ff_partner_profiles p JOIN ff_accounts a ON a.handle=p.handle`;
function creator(row: CreatorRow): Creator | undefined {
  const { handle, profile, revision, completed, page } = row;
  const offer = page.offers.find((o) => o.kind === "sponsor" && o.enabled);
  if (!offer || page.paused) return;
  return {
    ...profile,
    handle,
    revision,
    completed,
    witnessReady: witnesses().has(handle),
    name: page.name,
    avatar: page.avatar,
    cover: page.cover,
    amount: partnerPayments(handle) ? offer.amount : 0,
    seconds: offer.seconds,
    placements: page.bannerSlots ?? placementIds,
  };
}
async function partner(tx: Tx, handle: string, brief: Brief, listed: boolean) {
  const [row] = await tx<
    CreatorRow[]
  >`${creatorSelect} WHERE p.handle=${handle} FOR SHARE OF p,a`;
  if (!row || (listed && !row.profile.listed))
    conflict(
      listed
        ? "This creator is no longer listed."
        : "Save a creator profile before applying.",
    );
  const profile = creator(row);
  if (!profile)
    conflict("The channel is paused or sponsor spots are disabled.");
  if (blocksCategory(profile, brief))
    conflict("This channel does not accept that advertiser category.");
  if (brief.requireWitness && !profile.witnessReady)
    conflict("Independent verification is unavailable for this channel.");
  if (brief.banner && !profile.placements.includes(brief.banner.placement))
    conflict("The channel doesn’t accept this banner position.");
  return profile;
}

// Failed or withdrawn runs return their seat. Successful placements and
// in-flight holds still count, even if no browser is currently polling.
const occupied = sql`
 (SELECT count(*)::int FROM ff_partner_deals d LEFT JOIN ff_tickets t ON t.id=d.ticket
    LEFT JOIN ff_rooms r ON r.id=t.room_id WHERE d.campaign=c.id
    AND (d.status='booked' OR (d.status='started' AND t.status='accepted'
           AND (r.state #>> '{room,status}') IS DISTINCT FROM 'cancelled')))`;
function projectCampaign(r: CampaignRow): Campaign {
  return {
    ...r.brief,
    ...(r.network === "pudge" &&
      r.brief.amount && { fiberNetwork: "pudge" as const }),
    id: r.id,
    sponsor: r.sponsor,
    closed: r.closed,
    createdAt: r.created.toISOString(),
    remaining: Math.max(0, r.brief.slots - r.used),
    ...(r.clicks !== undefined && { clicks: r.clicks }),
  };
}
const selectDeal = sql`SELECT d.*,c.sponsor,c.ends,c.closed,c.network FROM ff_partner_deals d JOIN ff_partner_campaigns c ON c.id=d.campaign`;
function projectDeal(r: DealRow, actor?: string): Deal {
  const expired =
    (r.status === "negotiating" || r.status === "booked") &&
    r.ends.getTime() <= Date.now();
  const seen = actor === r.sponsor ? r.sponsor_read : r.creator_read;
  const unread =
    actor && r.messages.slice(seen).filter((m) => m.by !== actor).length;
  const ready = r.status === "booked" && !expired && r.sponsor_ready_until;
  return {
    id: r.id,
    campaignId: r.campaign,
    creator: r.creator,
    creatorProfile: r.profile,
    sponsor: r.sponsor,
    status: expired
      ? "expired"
      : r.status === "negotiating" && r.closed
        ? "cancelled"
        : r.status,
    offers: r.offers,
    ...(unread && { unreadMessages: unread }),
    ...(ready &&
      ready.getTime() > Date.now() && {
        sponsorReadyUntil: ready.toISOString(),
      }),
    ...(r.messages.length && { messages: r.messages }),
    ...(r.scheduled_at && { scheduledAt: r.scheduled_at.toISOString() }),
    ...(r.proposed_time && { proposedTime: r.proposed_time }),
    revision: r.revision,
    updatedAt: r.updated.toISOString(),
  };
}
async function board(
  db: Database,
  actor: string | null,
): Promise<PartnerBoard> {
  const profiles = await db<CreatorRow[]>`${creatorSelect}
   WHERE p.handle=${actor} OR p.profile->>'listed'='true'
   ORDER BY (p.handle=${actor}) DESC NULLS LAST,p.updated DESC,p.handle LIMIT 500`;
  const own = profiles.find((r) => r.handle === actor);
  const creators = profiles.flatMap((row) => {
    const card = creator(row);
    if (card && sandboxEnabled() && partnerPayments(actor))
      card.paidEligible = partnerPayments(actor, card.handle);
    if (card && (!partnerPayments(actor) || !partnerPayments(card.handle))) {
      card.amount = 0;
      if (card.rateCard)
        card.rateCard = card.rateCard.filter((rate) => !rate.amount);
    }
    return card?.listed ? [card] : [];
  });
  const deals = actor
    ? (
        await db<DealRow[]>`${selectDeal}
    WHERE c.sponsor=${actor} OR d.creator=${actor}
    ORDER BY d.updated DESC,d.id`
      ).map((row) => projectDeal(row, actor))
    : [];
  // Preserve participants’ history if the pilot is stopped. An old paid
  // brief must never become public just because the allowlist is disabled.
  const related = new Set(deals.map((deal) => deal.campaignId));
  const campaigns = (
    await db<CampaignRow[]>`
   SELECT c.*,${occupied} AS used FROM ff_partner_campaigns c
   WHERE (c.target IS NULL AND NOT c.closed AND c.ends>now())
    OR c.sponsor=${actor} OR c.target=${actor}
    OR EXISTS(SELECT 1 FROM ff_partner_deals d WHERE d.campaign=c.id AND d.creator=${actor})
   ORDER BY c.created DESC,c.id`
  )
    .filter(
      (r) =>
        !r.brief.amount ||
        related.has(r.id) ||
        (actor !== null && (r.sponsor === actor || r.brief.target === actor)) ||
        (r.network === activeNetwork &&
          partnerPayments(actor) &&
          partnerPayments(r.sponsor, actor ?? undefined)),
    )
    .map((r) => {
      const c = projectCampaign(r);
      if (actor !== r.sponsor || !c.destination) delete c.clicks;
      return c;
    });
  const ids = (owner: boolean) =>
    deals
      .filter((d) => d.status === "started" && (d.sponsor === actor) === owner)
      .map((d) => d.id);
  const receipts = actor
    ? [
        ...(await partnerTickets(db, ids(true), actor)),
        ...(await partnerTickets(db, ids(false))),
      ]
    : [];
  const byId = new Map(receipts.map((t) => [t.id, t]));
  for (const deal of deals)
    if (deal.status === "started") deal.ticket = byId.get(deal.id);
  return {
    actor,
    ...(sandboxEnabled() &&
      partnerPayments(actor) && { operatorSandbox: true as const }),
    ...(isPudge &&
      partnerPayments(actor) && { fiberNetwork: "pudge" as const }),
    payments: partnerPayments(actor),
    externalPayer:
      partnerPayments(actor) && process.env.FANFOLD_VIEWER_PAYER === "external",
    witnessEnabled: partnerPayments(actor) && witnesses().size > 0,
    witnessReady: !!actor && witnesses().has(actor),
    profile: own?.profile ?? null,
    profileRevision: own?.revision ?? 0,
    creators,
    campaigns,
    deals,
  };
}
function rate(
  value: number,
  brief: Brief | Campaign,
  sponsor: string,
  creator?: string,
) {
  if (
    value &&
    "id" in brief &&
    (brief.fiberNetwork ?? "devnet") !== activeNetwork
  )
    conflict("This brief belongs to another Fiber network.");
  if (value && !partnerPayments(sponsor, creator))
    conflict("Payments are off here. Use a free spot.");
  if (Boolean(value) !== Boolean(brief.amount))
    conflict("A free placement stays free. Paid spots need a positive offer.");
}
function proposal(by: string, amount: number, note = ""): PriceOffer {
  return { by, amount, note, at: new Date().toISOString() };
}
async function insertDeal(
  tx: Tx,
  id: string,
  campaign: string,
  profile: Creator,
  first: PriceOffer,
) {
  const [row] =
    await tx`INSERT INTO ff_partner_deals(id,campaign,creator,profile,offers)
 VALUES(${id},${campaign},${profile.handle},${tx.json(profile)},${tx.json([first])}) ON CONFLICT DO NOTHING RETURNING id`;
  if (!row) conflict("A proposal already exists. Open My deals.");
}

async function publish(
  tx: Tx,
  cmd: Extract<PartnerCommand, { action: "publish" }>,
) {
  const { actor, id, brief } = cmd;
  if (
    brief.amount &&
    cmd.expectedNetwork &&
    cmd.expectedNetwork !== activeNetwork
  )
    conflict(
      "The Fiber network changed. Reload the brief and review the price before posting.",
    );
  const [previous] =
    await tx`SELECT sponsor,brief,network FROM ff_partner_campaigns WHERE id=${id}`;
  if (previous) {
    if (
      previous.sponsor === actor &&
      (!brief.amount || previous.network === activeNetwork) &&
      isDeepStrictEqual(previous.brief, brief)
    )
      return { id };
    conflict("This brief ID is already in use.");
  }
  rate(brief.amount, brief, actor, brief.target);
  if (brief.requireWitness && !witnesses().size)
    conflict("Independent verification is unavailable.");
  const time = Date.parse(brief.endsAt) - Date.now();
  if (time < 60000 || time > 90 * 86400000)
    fail(400, "Choose a deadline between one minute and 90 days from now.");
  if (brief.target === actor) conflict("Choose another channel to sponsor.");
  if (brief.banner) {
    const [asset] =
      await tx`SELECT CASE WHEN ${!!brief.requireWitness} THEN body END AS body FROM ff_media WHERE id=${brief.banner.asset} AND mime='image/png' FOR SHARE`;
    if (!asset) fail(400, "Upload the banner before posting.");
    if (
      brief.requireWitness &&
      !verifiableBanner(asset.body, brief.banner.placement)
    )
      fail(
        400,
        "This banner is too simple or transparent to verify. Use more detail and contrast.",
      );
  }
  const profile = brief.target
    ? await partner(tx, brief.target, brief, true)
    : null;
  const [count] =
    await tx`SELECT count(*)::int AS total FROM ff_partner_campaigns c
 WHERE sponsor=${actor} AND NOT closed AND ends>now()
 AND (c.target IS NULL OR EXISTS(
   SELECT 1 FROM ff_partner_deals d WHERE d.campaign=c.id AND d.status IN ('negotiating','booked')
 ))`;
  if (count.total >= 50)
    fail(429, "Close an existing brief before posting another.");
  const [saved] =
    await tx`INSERT INTO ff_partner_campaigns(id,sponsor,brief,target,ends,network) VALUES
 (${id},${actor},${tx.json(brief)},${brief.target ?? null},${brief.endsAt},${brief.amount ? activeNetwork : "devnet"}) ON CONFLICT DO NOTHING RETURNING id`;
  if (!saved) conflict("This brief ID is already in use.");
  if (profile)
    await insertDeal(tx, id, id, profile, proposal(actor, brief.amount));
  return { id };
}

// Always take the parent row first, then count seats in a *new* statement.
// A concurrent accept may have committed during the wait for our row lock.
async function lockCampaign(tx: Tx, id: string) {
  const [row] = await tx<
    CampaignRow[]
  >`SELECT * FROM ff_partner_campaigns WHERE id=${id} FOR UPDATE`;
  if (!row) return missing();
  const [count] =
    await tx`SELECT ${occupied} AS used FROM ff_partner_campaigns c WHERE c.id=${id}`;
  return projectCampaign({ ...row, used: count.used });
}
function recruiting(c: Campaign) {
  if (c.closed || Date.parse(c.endsAt) <= Date.now())
    conflict("This brief is closed.");
  if (!c.remaining) conflict("All spots are taken.");
}
async function requireFreeSlot(
  tx: Tx,
  deal: Deal,
  start: Date,
  seconds: number,
) {
  // Campaign locks cannot serialize different brands booking one creator.
  // Read after acquiring the lock so we see the previous writer's commit.
  await tx`SELECT pg_advisory_xact_lock(486277,hashtext(${deal.creator}))`;
  if (start.getTime() <= Date.now())
    conflict("The agreed time has passed. Suggest a new time.");
  const end = new Date(
    start.getTime() + (PARTNER_CUE_SECONDS + seconds) * 1000,
  );
  const [busy] = await tx`SELECT 1 FROM ff_partner_deals d
    JOIN ff_partner_campaigns c ON c.id=d.campaign
    LEFT JOIN ff_tickets t ON t.id=d.ticket
    LEFT JOIN ff_rooms r ON r.id=t.room_id
    WHERE d.creator=${deal.creator} AND d.id<>${deal.id}
      AND d.status IN ('booked','started') AND d.scheduled_at IS NOT NULL
      AND d.scheduled_at < ${end}
      AND d.scheduled_at + ((c.brief->>'seconds')::int + ${PARTNER_CUE_SECONDS}::int) * interval '1 second' > ${start}
      AND ((d.status='booked' AND c.ends>clock_timestamp())
        OR (d.status='started' AND t.status='accepted'
          AND r.state #>> '{room,status}' IN ('funding','ready','playing','settling')))
    LIMIT 1`;
  if (busy) conflict("This time is already booked. Suggest another time.");
}
async function propose(
  tx: Tx,
  cmd: Extract<PartnerCommand, { action: "apply" | "invite" }>,
) {
  const { id, actor, campaignId, note, amount } = cmd;
  const c = await lockCampaign(tx, campaignId);
  if (c.target) return missing();
  const inviting = cmd.action === "invite";
  const firstProfile = cmd.action === "apply" ? cmd.initialProfile : undefined;
  if (firstProfile && (firstProfile.listed || cmd.profileRevision !== 0))
    fail(
      400,
      "A first application requires a private profile and revision zero.",
    );
  if (!firstProfile && cmd.profileRevision === 0)
    fail(400, "Add a private profile to your first application.");
  if (inviting && c.sponsor !== actor) return missing();
  const creator = inviting ? cmd.creator : actor;
  if (c.sponsor === creator)
    conflict("Choose a different channel for this brief.");
  const [existing] = await tx<DealRow[]>`${selectDeal} WHERE d.id=${id}`;
  if (existing) {
    const first = existing.offers[0];
    if (
      existing.creator === creator &&
      first.by === actor &&
      existing.campaign === campaignId &&
      first.amount === amount &&
      first.note === note &&
      (!firstProfile ||
        Object.entries(firstProfile).every(([k, v]) =>
          isDeepStrictEqual(v, existing.profile[k as keyof Profile]),
        ))
    )
      return { id };
    conflict("This offer ID is already used.");
  }
  recruiting(c);
  rate(amount, c, c.sponsor, creator);
  if (firstProfile) {
    const [saved] = await tx`INSERT INTO ff_partner_profiles(handle,profile)
      VALUES(${creator},${tx.json(firstProfile)}) ON CONFLICT DO NOTHING RETURNING handle`;
    if (!saved) conflict("Your profile changed. Review it before applying.");
  }
  const profile = await partner(tx, creator, c, inviting);
  if (
    !firstProfile &&
    cmd.profileRevision !== undefined &&
    profile.revision !== cmd.profileRevision
  )
    conflict(
      inviting
        ? "The channel profile changed. Review it before inviting."
        : "Your profile changed. Check it before applying.",
    );
  await insertDeal(tx, id, c.id, profile, proposal(actor, amount, note));
  return { id };
}

async function change(tx: Tx, cmd: PartnerCommand): Promise<PartnerResult> {
  const { actor, action } = cmd;
  if (action === "profile" || action === "publish") {
    await tx`SELECT pg_advisory_xact_lock(486276,hashtext(${actor}))`;
    if (action === "publish") return publish(tx, cmd);
    const [row] =
      cmd.revision === 0
        ? await tx`
     INSERT INTO ff_partner_profiles(handle,profile) VALUES(${actor},${tx.json(cmd.profile)}) ON CONFLICT DO NOTHING RETURNING handle`
        : await tx`UPDATE ff_partner_profiles SET profile=${tx.json(cmd.profile)},revision=revision+1,updated=clock_timestamp()
        WHERE handle=${actor} AND revision=${cmd.revision} RETURNING handle`;
    if (!row)
      conflict("The profile was edited elsewhere. Refresh before saving.");
    return {};
  }
  if (action === "apply" || action === "invite") return propose(tx, cmd);
  const { id } = cmd;
  if (action === "close") {
    const [closed] =
      await tx`UPDATE ff_partner_campaigns SET closed=true WHERE id=${id} AND sponsor=${actor} RETURNING id`;
    if (!closed) return missing();
    return { id };
  }
  const [ref] =
    await tx`${selectDeal} WHERE d.id=${id} AND (d.creator=${actor} OR c.sponsor=${actor})`;
  if (!ref) return missing();
  const c = await lockCampaign(tx, ref.campaign);
  const [row] = await tx<
    DealRow[]
  >`${selectDeal} WHERE d.id=${id} FOR UPDATE OF d`;
  const deal = projectDeal(row);
  if (cmd.revision !== deal.revision)
    conflict("The terms changed. Review the latest offer.");
  const currentOffer = priceOf(deal);
  const fromMe = currentOffer.by === actor;
  let next: Deal["status"] = deal.status;
  switch (action) {
    case "readiness": {
      if (actor !== deal.sponsor)
        fail(403, "Only the sponsor can signal readiness to fund a spot.");
      if (deal.status !== "booked" || !currentOffer.amount)
        conflict("Choose a booked, paid spot before signalling readiness.");
      if (cmd.ready) {
        rate(currentOffer.amount, c, deal.sponsor, deal.creator);
        if (deal.proposedTime)
          conflict("Resolve the proposed time before signalling readiness.");
      }
      // This is a short coordination signal only. Never reserve or prepare
      // a payment here, and never let it outlive the booking.
      await tx`UPDATE ff_partner_deals SET sponsor_ready_until=
        CASE WHEN ${cmd.ready} THEN least(${c.endsAt}::timestamptz,
        clock_timestamp()+${SPONSOR_READY_MINUTES} * interval '1 minute') END,
        revision=revision+1,updated=clock_timestamp() WHERE id=${id}`;
      return { id };
    }
    case "discuss":
    case "schedule":
    case "declineTime":
    case "withdrawTime":
    case "confirmTime": {
      if (deal.status !== "negotiating" && deal.status !== "booked")
        conflict("This deal is no longer open for changes.");
      if (action === "discuss") {
        if (row.messages.length >= 80)
          conflict("The conversation has reached 80 messages.");
        row.messages.push({
          by: actor,
          at: new Date().toISOString(),
          note: cmd.note,
        });
        await tx`UPDATE ff_partner_deals SET messages=${tx.json(row.messages)},revision=revision+1,updated=clock_timestamp() WHERE id=${id}`;
      } else if (action === "declineTime" || action === "withdrawTime") {
        const withdraw = action === "withdrawTime";
        if (!deal.proposedTime || (deal.proposedTime.by === actor) !== withdraw)
          conflict(
            withdraw
              ? "Only the person who proposed this time can withdraw it."
              : "Only the other party can decline a proposed time.",
          );
        await tx`UPDATE ff_partner_deals SET proposed_time=NULL,revision=revision+1,updated=clock_timestamp() WHERE id=${id}`;
      } else {
        const proposed =
          action === "schedule" ? { by: actor, at: cmd.at } : deal.proposedTime;
        if (!proposed || (action === "confirmTime" && proposed.by === actor))
          conflict("Only the other party can confirm a proposed time.");
        const at = Date.parse(proposed.at);
        if (
          !Number.isFinite(at) ||
          at <= Date.now() ||
          at >= Date.parse(c.endsAt)
        )
          conflict("Choose a future time before the campaign deadline.");
        if (action === "schedule")
          await tx`UPDATE ff_partner_deals SET proposed_time=${tx.json(proposed)},sponsor_ready_until=NULL,revision=revision+1,updated=clock_timestamp() WHERE id=${id}`;
        else {
          const start = new Date(at);
          if (deal.status === "booked")
            await requireFreeSlot(tx, deal, start, c.seconds);
          await tx`UPDATE ff_partner_deals SET scheduled_at=${start},proposed_time=NULL,sponsor_ready_until=NULL,revision=revision+1,updated=clock_timestamp() WHERE id=${id}`;
        }
      }
      return { id };
    }
    case "counter":
    case "accept":
    case "decline":
    case "withdraw":
      if (deal.status !== "negotiating")
        conflict("This offer is no longer open.");
      if ((action === "withdraw") !== fromMe)
        conflict("Wait for the other party to respond.");
      if (action === "withdraw") next = "withdrawn";
      else if (action === "decline") next = "declined";
      else {
        recruiting(c);
        if (action === "counter") {
          rate(cmd.amount, c, deal.sponsor, deal.creator);
          if (cmd.amount === currentOffer.amount)
            conflict("Choose a different amount or accept the current offer.");
          if (deal.offers.length >= 12)
            conflict(
              "The offer limit was reached. Accept or decline the last offer.",
            );
          deal.offers.push(proposal(actor, cmd.amount, cmd.note));
        } else {
          rate(currentOffer.amount, c, deal.sponsor, deal.creator);
          if (deal.scheduledAt)
            await requireFreeSlot(
              tx,
              deal,
              new Date(deal.scheduledAt),
              c.seconds,
            );
          next = "booked";
        }
      }
      break;
    case "cancel":
      if (deal.status !== "booked")
        conflict("This spot can no longer be cancelled here.");
      next = "cancelled";
      break;
    case "prepare":
      if (actor !== deal.creator)
        fail(403, "Only the creator can prepare this spot.");
      if (deal.status !== "booked")
        conflict("Only an agreed spot can enter Host.");
      if (
        cmd.expectedReadyUntil &&
        cmd.expectedReadyUntil !== deal.sponsorReadyUntil
      )
        conflict(
          "The sponsor’s ready signal expired. Check with them before preparing.",
        );
      rate(currentOffer.amount, c, deal.sponsor, deal.creator);
      if (c.requireWitness && !witnesses().has(deal.creator))
        conflict("Independent verification is unavailable for this channel.");
      await preparePartnerTicket(
        tx,
        id,
        deal.creator,
        deal.sponsor,
        {
          kind: "sponsor",
          name: c.brand,
          amount: currentOffer.amount,
          message: c.message,
          ...(c.banner && { banner: c.banner }),
          ...(c.requireObs && { requireObs: true as const }),
          ...(c.requireWitness && { requireWitness: true as const }),
        },
        c.seconds,
      );
      next = "started";
      break;
    default:
      return fail(400, "Choose a booking action.");
  }
  await tx`UPDATE ff_partner_deals SET status=${next},offers=${tx.json(deal.offers)},revision=revision+1,
   ticket=${next === "started" ? id : null},updated=clock_timestamp() WHERE id=${id}`;
  return { id };
}

// A started deal cannot change its price or parties. The queue serializes
// actual reservation/withdrawal attempts with every other source of payments.
async function pay(
  cmd: { actor: string; action: string; revision: number; id: string },
  browser: string,
) {
  const { actor, id, revision, action } = cmd;
  return sql.begin(async (tx) => {
    // Serialize competing browsers until the reservation and its pin commit together.
    const [row] =
      await tx`${selectDeal} WHERE d.id=${id} AND c.sponsor=${actor} FOR UPDATE OF d`;
    if (!row) return missing();
    if (row.revision !== revision || row.status !== "started")
      conflict("Refresh this deal before confirming the hold.");
    if (
      action === "fund" &&
      (row.network !== activeNetwork ||
        !partnerPayments(row.sponsor, row.creator))
    )
      conflict("Funding is unavailable for this booking.");
    if (action === "fund" && row.payer_browser && row.payer_browser !== browser)
      conflict("Continue in the browser where you requested this hold.");
    await partnerTicketAction(
      tx,
      id,
      actor,
      action === "fund" ? "fund" : "withdraw",
    );
    if (action === "fund" && !row.payer_browser)
      await tx`UPDATE ff_partner_deals SET payer_browser=${browser} WHERE id=${id}`;
    return { id };
  });
}
export async function registerPartners(app: FastifyInstance) {
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(486276)`;
    await tx`CREATE TABLE IF NOT EXISTS ff_partner_profiles (
     handle text PRIMARY KEY REFERENCES ff_accounts(handle),revision int NOT NULL DEFAULT 1,
     profile jsonb NOT NULL,updated timestamptz NOT NULL DEFAULT clock_timestamp())`;
    await tx`CREATE UNLOGGED TABLE IF NOT EXISTS ff_witness_feed (
      handle text PRIMARY KEY REFERENCES ff_accounts(handle) ON DELETE CASCADE,
      last_frame timestamptz NOT NULL)`;
    await tx`CREATE TABLE IF NOT EXISTS ff_partner_campaigns (
     id uuid PRIMARY KEY,sponsor text NOT NULL REFERENCES ff_accounts(handle),target text REFERENCES ff_accounts(handle),
     brief jsonb NOT NULL, closed boolean NOT NULL DEFAULT false,
     created timestamptz NOT NULL DEFAULT clock_timestamp(),ends timestamptz NOT NULL,
     CHECK(sponsor<>target))`;
    await tx`ALTER TABLE ff_partner_campaigns ADD COLUMN IF NOT EXISTS network text NOT NULL DEFAULT 'devnet'
      CHECK (network IN ('devnet', 'pudge'))`;
    await tx`CREATE TABLE IF NOT EXISTS ff_partner_deals (
     id uuid PRIMARY KEY, campaign uuid NOT NULL REFERENCES ff_partner_campaigns(id),
     creator text NOT NULL REFERENCES ff_accounts(handle),profile jsonb NOT NULL,
     offers jsonb NOT NULL CHECK(jsonb_array_length(offers) BETWEEN 1 AND 12),
     status text NOT NULL DEFAULT 'negotiating' CHECK(status IN ('negotiating','booked','started','cancelled','declined','withdrawn')),
     revision integer NOT NULL DEFAULT 1,updated timestamptz NOT NULL DEFAULT clock_timestamp(),
     payer_browser text,ticket uuid UNIQUE REFERENCES ff_tickets(id),
     CHECK ((ticket IS NOT NULL)=(status='started')),UNIQUE(campaign,creator))`;
    await tx`ALTER TABLE ff_partner_deals ADD COLUMN IF NOT EXISTS messages jsonb NOT NULL DEFAULT '[]',
        ADD COLUMN IF NOT EXISTS proposed_time jsonb, ADD COLUMN IF NOT EXISTS scheduled_at timestamptz`;
    await tx`ALTER TABLE ff_partner_deals
        ADD COLUMN IF NOT EXISTS sponsor_read integer NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS creator_read integer NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS sponsor_ready_until timestamptz`;
    await tx`ALTER TABLE ff_partner_campaigns ADD COLUMN IF NOT EXISTS clicks integer NOT NULL DEFAULT 0`;
    await tx`CREATE INDEX IF NOT EXISTS ff_partner_open ON ff_partner_campaigns(ends) WHERE NOT closed AND target IS NULL`;
    await tx`CREATE INDEX IF NOT EXISTS ff_partner_own ON ff_partner_campaigns(sponsor,created DESC)`;
    await tx`CREATE INDEX IF NOT EXISTS ff_partner_invited ON ff_partner_campaigns(target) WHERE target IS NOT NULL`;
    await tx`CREATE INDEX IF NOT EXISTS ff_partner_responded ON ff_partner_deals(creator,updated DESC)`;
    await tx`CREATE INDEX IF NOT EXISTS ff_partner_schedule ON ff_partner_deals(creator,scheduled_at)
      WHERE scheduled_at IS NOT NULL AND status IN ('booked','started')`;
    await tx`CREATE INDEX IF NOT EXISTS ff_partner_ready ON ff_partner_deals(creator,sponsor_ready_until)
      WHERE status='booked' AND sponsor_ready_until IS NOT NULL`;
  });
  // Host only needs the queue count and an expiring shortcut. Never send
  // prices, sponsor identities, creative, messages or invoice data here.
  app.get("/api/partners/host", async (req, reply): Promise<HostQueue> => {
    const { handle } = await requireChannel(req);
    reply.header("Cache-Control", "private, no-store");
    const [pending, signals] = await Promise.all([
      pendingRequestCount(handle),
      partnerPayments(handle)
        ? sql<
            { id: string; sponsor: string; until: Date }[]
          >`SELECT d.id,c.sponsor,least(d.sponsor_ready_until,c.ends) AS until
            FROM ff_partner_deals d JOIN ff_partner_campaigns c ON d.campaign=c.id
            WHERE d.creator=${handle} AND d.status='booked' AND d.proposed_time IS NULL
              AND d.sponsor_ready_until>now() AND c.ends>now()
              AND c.network=${activeNetwork} AND (c.brief->>'amount')::int>0
            ORDER BY d.sponsor_ready_until,d.id`
        : [],
    ]);
    const now = Date.now();
    const next = signals.find(
      (r) => r.until.getTime() > now && partnerPayments(handle, r.sponsor),
    );
    return {
      handle,
      pending,
      now,
      ...(next && { next: { id: next.id, until: next.until.getTime() } }),
    };
  });
  app.get("/api/partners", async (req, reply) => {
    const actor = (await current(req))?.handle ?? null;
    if (actor) guestHash(req, reply);
    reply.header("Cache-Control", "private, no-store");
    const snapshot = await sql.begin(
      "isolation level repeatable read read only",
      (tx) => board(tx, actor),
    );
    // Outside the booking transaction: a reader outage must not invalidate it.
    await attachWitnessFeeds(snapshot, witnesses(), (handles) =>
      readFrameAges(sql, handles),
    );
    return snapshot;
  });
  // Count explicit outbound link actions. QR previews do not count as clicks.
  // No redirect target comes from a scanner, and no viewer ID is stored.
  const visitPath = "/api/partners/visits/:id";
  const visitId = z.object({ id: z.uuidv4() });
  // The deadline governs booking. A spot prepared in time can still play
  // later. Give viewers ten minutes from playback to follow its QR code.
  const visible = sql`target IS NULL AND brief ? 'destination'
    AND (ends > now() OR EXISTS (
      SELECT 1 FROM ff_partner_deals d
      JOIN ff_tickets t ON t.id=d.ticket
      JOIN ff_rooms r ON r.id=t.room_id
      WHERE d.campaign=ff_partner_campaigns.id AND d.status='started'
        AND t.status='accepted'
        AND r.state #>> '{room,status}' IN ('playing','settling','complete','paid')
        AND (r.state->>'startedAt')::bigint > extract(epoch FROM now()-interval '10 minutes')*1000
    ))`;
  app.get(visitPath, async (req, reply) => {
    const { id } = visitId.parse(req.params);
    reply.header("Cache-Control", "no-store");
    const [row] =
      await sql`SELECT brief->>'brand' AS brand,brief->>'title' AS title,
      brief->>'destination' AS destination FROM ff_partner_campaigns WHERE id=${id} AND ${visible}`;
    return row ?? missing();
  });
  app.post(visitPath, { bodyLimit: 256 }, async (req) => {
    const { id } = visitId.parse(req.params);
    z.strictObject({}).parse(req.body);
    const [row] = await sql`UPDATE ff_partner_campaigns SET clicks=clicks+1
      WHERE id=${id} AND ${visible} RETURNING id`;
    if (!row) return missing();
    return { ok: true };
  });
  app.post("/api/partners", { bodyLimit: 16384 }, async (req, reply) => {
    const { handle } = await requireChannel(req);
    const parsed = PartnerCommandSchema.safeParse(req.body);
    if (!parsed.success) fail(400, parsed.error.issues[0].message);
    const cmd = parsed.data;
    if (cmd.actor !== handle)
      fail(403, "Sign in to the account that opened this page.");
    if (cmd.action === "fund" || cmd.action === "release")
      return pay(cmd, guestHash(req, reply));
    // Both capacity and availability checks need a fresh snapshot after
    // waiting for another campaign or creator reservation to commit.
    return sql.begin("isolation level read committed", (tx) => change(tx, cmd));
  });
  // An acknowledgement moves one participant's cursor only. It doesn't
  // invalidate offers or mark messages received during a slow request.
  app.post("/api/partners/deals/:id/read", { bodyLimit: 256 }, async (req) => {
    const { handle } = await requireChannel(req);
    const { id } = z.strictObject({ id: z.uuidv4() }).parse(req.params);
    const { actor, through } = z
      .strictObject({ actor: Handle, through: z.int().min(1).max(80) })
      .parse(req.body);
    if (handle !== actor)
      fail(403, "Sign in to the account that opened this page.");
    const [saved] = await sql`UPDATE ff_partner_deals d SET
      creator_read=CASE WHEN d.creator=${actor} THEN greatest(d.creator_read,${through}) ELSE d.creator_read END,
      sponsor_read=CASE WHEN c.sponsor=${actor} THEN greatest(d.sponsor_read,${through}) ELSE d.sponsor_read END
      FROM ff_partner_campaigns c WHERE c.id=d.campaign AND d.id=${id}
      AND (c.sponsor=${actor} OR d.creator=${actor}) AND jsonb_array_length(d.messages)>=${through}
      RETURNING d.id`;
    if (!saved) return missing();
    return { through };
  });
  app.get("/api/partners/deals/:id/receipt", async (req, reply) => {
    const { handle } = await requireChannel(req);
    const { id } = z.strictObject({ id: z.uuidv4() }).parse(req.params);
    const [row] =
      await sql`${selectDeal} WHERE d.id=${id} AND c.sponsor=${handle} AND d.status='started'`;
    if (!row) return missing();
    reply.header("Cache-Control", "private, no-store");
    return partnerTicket(
      sql,
      id,
      handle,
      !!row.payer_browser && row.payer_browser === existingGuest(req),
    );
  });
}
