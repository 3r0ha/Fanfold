import { z } from "zod";
import { operation, type Approval, type CallApi } from "./assistOperation.ts";
import {
  AudienceSchema,
  matchAudience,
  type AudienceMatch,
} from "./audience.ts";
import { placements } from "./banner.ts";
import { Handle } from "./channel.ts";
import { blocksCategory } from "./creatorTerms.ts";
import {
  readyUntil as sponsorReadiness,
  repeatInvitation,
} from "./partnerDesk.ts";
import {
  BriefSchema,
  HighlightSchema,
  PartnerCommandSchema,
  ProfileSchema,
  SPONSOR_READY_MINUTES,
  WITNESS_FRESH_MS,
  partnerPrice,
  priceOf,
  type Brief,
  type Campaign,
  type Deal,
  type PartnerBoard,
  type PartnerCommand,
  type PartnerResult,
  type Profile,
  type WitnessFeed,
} from "./partners.ts";
import { requiredMs } from "./playback.ts";
import { finished, needsHold } from "./receipt.ts";
import { witnessCheck, witnessLabel, witnessNote } from "./roundReport.ts";
import {
  matchingSpotTicket,
  spotReview,
  type SpotCheck,
} from "./spotReview.ts";
import { campaignResults } from "./campaignResults.ts";

type Facts = [string, string][];
const id = z.uuidv4().toLowerCase();
const account = z.strictObject({ handle: Handle });
const selection = account.extend({ id });
const decision = selection.extend({ revision: z.int().positive() });
const repeat = account
  .extend({
    campaignId: id
      .optional()
      .describe("Copy your campaign, keeping its audience."),
    dealId: id
      .optional()
      .describe(
        "Instead, invite the same creator from a closed deal at the last quoted price.",
      ),
    revision: decision.shape.revision
      .optional()
      .describe("Required with dealId only."),
    endsAt: z.iso.datetime(),
    amount: z.int().min(0).max(100).optional(),
    slots: z.int().min(1).max(25).optional(),
    mode: z.enum(["draft", "publish"]).default("draft"),
  })
  .refine(
    (v) =>
      v.dealId
        ? !v.campaignId &&
          !!v.revision &&
          v.amount === undefined &&
          v.slots === undefined
        : !!v.campaignId && v.revision === undefined,
    "Supply either campaignId with optional amount and slots, or dealId and revision alone for a private invitation.",
  );
const proposal = {
  amount: z.int().min(0).max(100),
  note: z.string().max(240).default(""),
};
const query = account.extend({
  view: z.enum(["creators", "campaigns", "profile", "deals"]),
  campaignId: id
    .optional()
    .describe(
      "For creators, compare against this campaign. For campaigns or deals, show only this campaign.",
    ),
  query: z.string().trim().min(1).max(90).optional(),
  offset: z.int().nonnegative().default(0),
  limit: z.int().min(1).max(12).default(8),
});
const changed =
  "The partnership changed. Check the latest details and review again.";
const dealsLink = { label: "Open my deals", href: "#partners/deals" };
const publicPath = (key: string) => "/#partners/brief/" + key;
const dealLink = (key: string) => ({
  label: "Open deal",
  href: "#partners/deal/" + key,
});

async function board(api: CallApi, handle: string) {
  const b = await api<PartnerBoard>("partners");
  if (b.actor !== handle)
    throw Error("Sign in as @" + handle + " before continuing.");
  return b;
}

function campaign(b: PartnerBoard, key: string) {
  const c = b.campaigns.find((c) => c.id === key);
  if (!c || (c.target && c.target !== b.actor && c.sponsor !== b.actor))
    throw Error("Campaign unavailable.");
  return c;
}

function mine(b: PartnerBoard) {
  return b.deals.filter((d) => d.creator === b.actor || d.sponsor === b.actor);
}

function selected(b: PartnerBoard, key: string) {
  const d = mine(b).find((d) => d.id === key);
  if (!d || d.creator === d.sponsor || !d.offers.length)
    throw Error("Deal unavailable to this account.");
  const c = campaign(b, d.campaignId);
  if (
    c.sponsor !== d.sponsor ||
    (c.target && c.target !== d.creator) ||
    d.creatorProfile.handle !== d.creator ||
    (d.proposedTime &&
      d.proposedTime.by !== d.creator &&
      d.proposedTime.by !== d.sponsor) ||
    d.offers.some(
      (o) =>
        (o.by !== d.creator && o.by !== d.sponsor) || !!o.amount !== !!c.amount,
    )
  )
    throw Error(changed);
  return { d, c };
}

function profileFields(p: Profile) {
  const {
    pitch,
    category,
    language,
    platform,
    url,
    schedule,
    audience,
    listed,
  } = p;
  return {
    pitch,
    category,
    language,
    platform,
    url,
    schedule,
    audience,
    listed,
    rateCard:
      p.rateCard?.map(({ format, amount, seconds }) => ({
        format,
        amount,
        seconds,
      })) ?? [],
    availability: [...(p.availability ?? [])],
    excludedCategories: [...(p.excludedCategories ?? [])],
    highlights:
      p.highlights?.map(({ title, url }) =>
        HighlightSchema.parse({ title, url }),
      ) ?? [],
    targetAudience: AudienceSchema.parse(p.targetAudience),
  };
}

function campaignFields(c: Campaign, actor: string | null) {
  const {
    id,
    brand,
    title,
    sponsor,
    description,
    category,
    language,
    amount,
    seconds,
    slots,
    remaining,
    endsAt,
    requireObs,
    closed,
  } = c;
  return {
    id,
    brand,
    title,
    sponsor,
    description,
    category,
    language,
    amount,
    seconds,
    slots,
    remaining,
    endsAt,
    requireObs,
    closed,
    requireWitness: !!c.requireWitness,
    ...(c.fiberNetwork && { fiberNetwork: c.fiberNetwork }),
    brandCategory: c.brandCategory,
    ...(!c.target && {
      publicPath: publicPath(id),
      destination: c.destination,
      ...(c.banner && {
        banner: { asset: c.banner.asset, placement: c.banner.placement },
      }),
      ...(actor === c.sponsor &&
        c.destination &&
        Number.isSafeInteger(c.clicks) && { clicks: c.clicks }),
    }),
    targetAudience: AudienceSchema.parse(c.targetAudience),
    ...(c.banner ? { placement: c.banner.placement } : { message: c.message }),
  };
}

const feedAdvice: Record<WitnessFeed, string> = {
  recent: `The operator received a frame within ${WITNESS_FRESH_MS / 1000} seconds of the last check. This cannot confirm a live broadcast, feed delay or banner match.`,
  stale: `The last frame was over ${WITNESS_FRESH_MS / 1000} seconds old at the last check. Ask the operator to check the feed before proceeding.`,
  missing:
    "No frame has been reported. Ask the operator to start the feed before proceeding.",
  disabled:
    "Video checks are disabled for this channel. Ask the operator to restore the feed.",
  unknown:
    "The feed status is unavailable. Check with the operator before proceeding.",
};

function feedState(d: Deal, c?: Campaign) {
  if (
    c?.requireWitness &&
    c.sponsor === d.sponsor &&
    (!c.target || c.target === d.creator) &&
    (d.status === "booked" || d.status === "started") &&
    !(d.ticket && finished(d.ticket)) &&
    typeof d.witnessFeed === "string" &&
    Object.hasOwn(feedAdvice, d.witnessFeed)
  )
    return d.witnessFeed;
}

function activeReadiness(d: Deal, b: PartnerBoard, c?: Campaign) {
  const now = Date.now();
  if (!b.payments || !sponsorReadiness(d, now)) return;
  if (c && c.fiberNetwork === b.fiberNetwork && Date.parse(c.endsAt) > now)
    return d.sponsorReadyUntil;
}

function summary(d: Deal, b: PartnerBoard, c?: Campaign) {
  const {
    id,
    campaignId,
    creator,
    sponsor,
    status,
    revision,
    updatedAt,
    ticket,
  } = d;
  const { by, amount } = priceOf(d);
  const sponsorReadyUntil = activeReadiness(d, b, c);
  const witnessFeed = feedState(d, c);
  return {
    id,
    campaignId,
    creator,
    sponsor,
    status,
    revision,
    updatedAt,
    by,
    amount,
    roomStatus: ticket?.roomStatus,
    scheduledAt: d.scheduledAt,
    ...(d.proposedTime && {
      proposedTime: { by: d.proposedTime.by, at: d.proposedTime.at },
    }),
    messageCount: d.messages?.length ?? 0,
    unreadMessages: d.unreadMessages ?? 0,
    ...(sponsorReadyUntil && { sponsorReadyUntil }),
    ...(witnessFeed && { witnessFeed }),
  };
}

// Even explicit deal reviews never pass a raw Ticket, private note, platform
// snapshot, invoice, or an unlisted creator's contact details to the client.
function detail(d: Deal, c: Campaign, b: PartnerBoard) {
  const actor = b.actor;
  const ticket = d.ticket;
  const sponsor = actor === d.sponsor;
  const row = summary(d, b, c);
  const result = {
    ...row,
    ...(row.witnessFeed && { witnessAdvice: feedAdvice[row.witnessFeed] }),
    campaign: campaignFields(c, actor),
    offers: d.offers.map(({ by, amount, at }) => ({ by, amount, at })),
    fit: matchAudience(c, d.creatorProfile),
  };
  if (!ticket) return result;
  checkTicket(d, c);
  const review = spotReview(d, c);
  const proof = ticket.receipt;
  const report =
    ticket.report?.seconds === ticket.seconds ? ticket.report : undefined;
  // Keep the original MCP counters in sync with the terminal review. A
  // missing reading stays unknown, even when other sources show a full spot.
  const reading = (source: SpotCheck["source"], value?: number) =>
    review
      ? review.checks.find((check) => check.source === source)?.observedMs
      : value;
  const witnessMs = reading("witness", report?.witnessMs) ?? null;
  return {
    ...result,
    spot: {
      status: ticket.status,
      roomStatus: ticket.roomStatus,
      ...(actor === d.creator && { roomId: ticket.roomId }),
      fundingRequested: !!ticket.fundingRequested,
      externalPayer: !!ticket.externalPayer,
      deadline: ticket.deadline,
      ...(review && { review }),
      ...witnessCheck(
        !!c.requireWitness,
        witnessMs,
        requiredMs(ticket.seconds),
      ),
      ...(c.requireWitness && { witnessMs }),
      ...(report && {
        observedMs: reading("browser", report.observedMs),
        obsMs: report.obsMs,
        streamMs: reading("obs", report.streamMs),
        minimumMs: ticket.input.amount ? requiredMs(ticket.seconds) : null,
      }),
      ...(sponsor &&
        proof &&
        review?.payment === "paid" && {
          receipt: {
            hash: proof.hash,
            amount: proof.amount,
            status: proof.status,
          },
        }),
    },
  };
}

function checkTicket(d: Deal, c: Campaign) {
  const t = matchingSpotTicket(d, c);
  if (!t) throw Error(changed);
  return t;
}

// A single known field at 100% should not outrank five matching criteria.
function bestFit(a: { fit?: AudienceMatch }, b: { fit?: AudienceMatch }) {
  return (
    (b.fit?.matches.length ?? 0) - (a.fit?.matches.length ?? 0) ||
    (b.fit?.score ?? -1) - (a.fit?.score ?? -1)
  );
}

function results(input: z.output<typeof query>, b: PartnerBoard) {
  const { view, campaignId, offset, limit } = input;
  if (view === "profile")
    return {
      view,
      witnessReady: !!b.witnessReady,
      witnessEnabled: !!b.witnessEnabled,
      profileRevision: b.profileRevision,
      profile: b.profile && profileFields(b.profile),
    };
  const compare = campaignId ? campaign(b, campaignId) : undefined;
  const campaigns = new Map(
    view === "deals" ? b.campaigns.map((c) => [c.id, c] as const) : [],
  );
  const rows =
    view === "creators"
      ? b.creators
          .filter((p) => p.listed)
          .map((p) => ({
            ...profileFields(p),
            handle: p.handle,
            profileRevision: p.revision,
            witnessReady: !!p.witnessReady,
            name: p.name,
            amount: p.amount,
            seconds: p.seconds,
            placements: [...p.placements],
            completed: p.completed,
            ...(compare && {
              fit: matchAudience(compare, p),
              categoryExcluded: blocksCategory(p, compare),
            }),
          }))
          .sort(bestFit)
      : view === "campaigns"
        ? b.campaigns
            .filter(
              (c) =>
                !c.target &&
                (!campaignId || c.id === campaignId) &&
                (c.sponsor === b.actor ||
                  (!c.closed &&
                    c.remaining > 0 &&
                    Date.parse(c.endsAt) > Date.now())),
            )
            .map((c) => ({
              ...campaignFields(c, b.actor),
              ...(b.profile && {
                fit: matchAudience(c, b.profile),
                categoryExcluded: blocksCategory(b.profile, c),
              }),
            }))
            .sort(bestFit)
        : mine(b)
            .filter((d) => !campaignId || d.campaignId === campaignId)
            .map((d) => {
              const c = campaigns.get(d.campaignId);
              const review = c && spotReview(d, c);
              return {
                ...summary(d, b, c),
                ...(review && {
                  review: {
                    playback: review.playback,
                    payment: review.payment,
                  },
                }),
              };
            });
  const q = input.query?.toLowerCase();
  const rollup =
    view === "deals" && compare && !q && !offset
      ? campaignResults(b.actor, compare, b.deals)
      : null;
  const filtered = q
    ? rows.filter((row) =>
        JSON.stringify(Object.values(row)).toLowerCase().includes(q),
      )
    : rows;
  return {
    view,
    witnessEnabled: !!b.witnessEnabled,
    total: filtered.length,
    ...(rollup && { campaignResults: rollup.summary }),
    offset,
    nextOffset: offset + limit < filtered.length ? offset + limit : null,
    items: filtered.slice(offset, offset + limit),
  };
}

function audienceFacts(p: Profile | Brief): Facts {
  const { ages, genders, regions, interests } = p.targetAudience;
  return [
    ["Category", p.category],
    ["Language", p.language],
    ["Age", ages.join(", ") || "Any or unspecified"],
    ["Gender", genders.join(", ") || "Any or unspecified"],
    ["Region", regions.join(", ") || "Any or unspecified"],
    ["Interests", interests.join(", ") || "Any or unspecified"],
  ];
}

function profileFacts(p: Profile): Facts {
  const highlights: Facts = p.highlights?.length
    ? p.highlights.map(({ title, url }, i) => [
        "Highlight " + (i + 1),
        title + " · " + url,
      ])
    : [["Highlights", "None"]];
  return [
    ["Visibility", p.listed ? "Public profile" : "Unlisted"],
    ["Channel", p.url],
    ["Platform", p.platform],
    ["Pitch", p.pitch],
    ["Schedule", p.schedule || "Unspecified"],
    ["Availability", p.availability?.join(", ") || "Unspecified"],
    ["Excluded brands", p.excludedCategories?.join(", ") || "None"],
    [
      "Rates",
      p.rateCard
        ?.map(
          (row) =>
            row.format +
            " · " +
            row.seconds +
            "s · " +
            partnerPrice(row.amount),
        )
        .join(" / ") || "None",
    ],
    ...highlights,
    ["Audience estimate", p.audience?.toString() ?? "Unspecified"],
    ...audienceFacts(p),
  ];
}

function briefFacts(c: Brief): Facts {
  const rows: Facts = [
    ["Brand", c.brand],
    ["Brand category", c.brandCategory || "Unspecified"],
    ["Campaign", c.title],
    ["Brief", c.description],
    ["Starting price per spot", partnerPrice(c.amount)],
    ["Duration", c.seconds + "s"],
    ["Spots", String(c.slots)],
    ["Deadline", c.endsAt],
  ];
  if (c.banner) {
    rows.push(["Banner", placements[c.banner.placement].label]);
    if (c.destination) rows.push(["Public banner link", c.destination]);
    if (c.message) rows.push(["Banner note", c.message]);
  } else rows.push(["On-screen text", c.message]);
  if (c.amount)
    rows.push([
      "Payment condition",
      "At least " +
        requiredMs(c.seconds) / 1000 +
        "s visible" +
        (c.requireObs ? " with a live OBS signal." : ".") +
        (c.banner ? " The loaded banner must be at least 95% in view." : ""),
    ]);
  if (c.requireWitness)
    rows.push([
      witnessLabel,
      "The banner must also match for at least " +
        requiredMs(c.seconds) / 1000 +
        "s (75%). " +
        witnessNote,
    ]);
  return rows;
}

function ensureOpen(c: Campaign) {
  if (c.closed || !c.remaining || Date.parse(c.endsAt) <= Date.now())
    throw Error("The campaign is closed, expired or full.");
}

function checkDeadline(endsAt: string) {
  const time = Date.parse(endsAt) - Date.now();
  if (time < 60000 || time > 90 * 86400000)
    throw Error("Choose a deadline between one minute and 90 days from now.");
}

function eligible(c: Brief, p: Profile, witnessReady?: boolean) {
  if (blocksCategory(p, c))
    throw Error("This creator excludes the brand category in this brief.");
  if (c.requireWitness && !witnessReady)
    throw Error("This channel is not ready for operator verification.");
}

function recipient(b: PartnerBoard, c: Brief, handle: string) {
  const target = b.creators.find((p) => p.listed && p.handle === handle);
  if (!target || handle === b.actor)
    throw Error("Choose another listed creator.");
  if (c.amount && target.paidEligible === false)
    throw Error("This creator cannot accept paid invitations right now.");
  if (c.banner && !target.placements.includes(c.banner.placement))
    throw Error("Choose a placement offered by this creator.");
  eligible(c, target, target.witnessReady);
  return target;
}

type Plan = Omit<Approval, "run">;
const captions = {
  discuss: "Send message",
  schedule: "Propose time",
  confirmTime: "Confirm time",
  declineTime: "Decline proposed time",
  withdrawTime: "Withdraw proposed time",
  readiness: "Signal readiness",
  accept: "Accept offer",
  decline: "Decline offer",
  withdraw: "Withdraw offer",
  cancel: "Cancel booking",
  prepare: "Prepare spot",
  fund: "Request hold",
  release: "Withdraw spot",
  counter: "Send counteroffer",
};

function plan(cmd: PartnerCommand, b: PartnerBoard): Plan {
  const { action, actor } = cmd;
  if (action === "profile") {
    if (cmd.revision !== b.profileRevision) throw Error(changed);
    return {
      title: "Save your creator profile?",
      confirm: "Save profile",
      facts: [
        ...profileFacts(cmd.profile),
        ["Profile revision", String(cmd.revision)],
      ],
      detail: cmd.profile.listed
        ? "Brands can find your profile and contact you with a private offer."
        : "Sponsors can see a copy of your profile when you apply to their campaigns.",
      next: { label: "View profile", href: "#partners/list" },
    };
  }
  if (action === "publish") {
    const { brief: c } = cmd;
    checkDeadline(c.endsAt);
    if (c.amount && !b.payments) throw Error("Test payments are off.");
    if (c.amount && cmd.expectedNetwork !== (b.fiberNetwork ?? "devnet"))
      throw Error("The Fiber network changed. Review the price again.");
    if (c.requireWitness && !b.witnessEnabled)
      throw Error("Operator verification is unavailable.");
    if (
      c.banner &&
      b.campaigns.some(
        (previous) =>
          previous.destination && previous.banner?.asset === c.banner?.asset,
      )
    )
      throw Error(
        "Use fresh artwork. This banner has another campaign’s QR code.",
      );
    const target = c.target && recipient(b, c, c.target);
    const facts: Facts = [
      [
        "Audience for this brief",
        target
          ? `@${target.handle} only`
          : c.amount && b.operatorSandbox
            ? "Invited pilot accounts only"
            : "Public",
      ],
      ...briefFacts(c),
    ];
    if (c.amount)
      facts.push([
        "Network",
        b.fiberNetwork === "pudge" ? "CKB testnet Pudge" : "Local Fiber devnet",
      ]);
    if (target)
      facts.push(["Creator profile revision", String(target.revision)]);
    return {
      title: target
        ? "Invite @" + target.handle + "?"
        : "Publish this campaign?",
      confirm: target ? "Send invitation" : "Publish campaign",
      detail: target
        ? "Send a private proposal to this creator. No funds move."
        : "Publish the brief, audience and creative for creators to review. Each booking needs a separate agreement. No funds move.",
      facts: [...facts, ...audienceFacts(c)],
      image: banner(c),
      next: target
        ? dealLink(cmd.id)
        : { label: "Open brief", href: "#partners/brief/" + cmd.id },
    };
  }
  if (action === "close") {
    const c = campaign(b, cmd.id);
    if (c.sponsor !== actor || c.closed || c.target)
      throw Error("Choose your own open, public campaign.");
    return {
      title: "Close this campaign?",
      confirm: "Close campaign",
      facts: [
        ...briefFacts(c),
        ["Remaining", String(c.remaining)],
        ["Campaign ID", c.id],
      ],
      detail:
        "Stop receiving new applications. Existing bookings keep their agreed terms.",
      next: dealsLink,
    };
  }
  if (action === "apply" || action === "invite") {
    const c = campaign(b, cmd.campaignId);
    if (c.amount && c.fiberNetwork !== b.fiberNetwork)
      throw Error("This brief belongs to another Fiber network.");
    ensureOpen(c);
    if (c.target || (c.sponsor === actor) !== (action === "invite"))
      throw Error(
        action === "invite"
          ? "Choose your own open, public campaign."
          : "Choose another sponsor's public campaign.",
      );
    const target =
      action === "invite" ? recipient(b, c, cmd.creator) : undefined;
    const creator = target?.handle ?? actor;
    if (mine(b).some((d) => d.campaignId === c.id && d.creator === creator))
      throw Error("This creator already has a deal for this campaign.");
    const initial = action === "apply" ? cmd.initialProfile : undefined;
    if (initial && (initial.listed || b.profile || b.profileRevision !== 0))
      throw Error(
        "Create an unlisted profile only when applying for the first time.",
      );
    const profile = target ?? initial ?? b.profile;
    const revision = target?.revision ?? b.profileRevision;
    if (!profile || revision !== cmd.profileRevision) throw Error(changed);
    if (!target) eligible(c, profile, b.witnessReady);
    if (!!c.amount !== !!cmd.amount || (cmd.amount && !b.payments))
      throw Error(
        "Keep free campaigns free and offer a positive price for a paid spot.",
      );
    return {
      title: target
        ? "Invite @" + creator + " to " + c.title + "?"
        : initial
          ? "Create an unlisted profile and apply to " + c.title + "?"
          : "Apply to " + c.title + "?",
      confirm: target
        ? "Send invitation"
        : initial
          ? "Create profile and apply"
          : "Apply",
      detail: target
        ? "Send this creator your price and note privately. The public brief stays open. Accepting the offer takes one of its spots. No funds move now."
        : (initial ? "Save this new unlisted profile to your account. " : "") +
          "@" +
          c.sponsor +
          " will receive your profile, highlights, audience estimates, price and note. Your profile is shared even if unlisted.",
      facts: [
        target ? ["Creator", "@" + creator] : ["Sponsor", "@" + c.sponsor],
        ["Your offer", partnerPrice(cmd.amount)],
        ["Note", cmd.note || "None"],
        ...briefFacts(c),
        ["Remaining", String(c.remaining)],
        ["Campaign ID", c.id],
        ...profileFacts(profile),
        ["Profile revision", String(revision)],
      ],
      image: banner(c),
      next: dealLink(cmd.id),
    };
  }

  const { d, c } = selected(b, cmd.id);
  if (
    c.amount &&
    c.fiberNetwork !== b.fiberNetwork &&
    (["counter", "accept", "prepare", "fund"].includes(action) ||
      (action === "readiness" && cmd.ready))
  )
    throw Error("This booking belongs to another Fiber network.");
  if (cmd.revision !== d.revision) throw Error(changed);
  const last = priceOf(d);
  const incoming = last.by !== actor;
  const facts: Facts = [
    ["Sponsor", "@" + d.sponsor],
    ["Creator", "@" + d.creator],
    ["Latest offer", partnerPrice(last.amount) + " from @" + last.by],
    ["Terms", last.note || "No note"],
    ...briefFacts(c),
    ["Deal ID", d.id],
    ["Revision", String(d.revision)],
  ];
  if (d.scheduledAt) facts.push(["Agreed time", d.scheduledAt]);
  const readyUntil = activeReadiness(d, b, c);
  if (readyUntil) facts.push(["Sponsor ready until", readyUntil]);
  if (action === "prepare" || action === "fund") {
    const feed = feedState(d, c);
    if (feed) facts.unshift(["Operator video", feedAdvice[feed]]);
  }
  if (last.amount)
    facts.push([
      "Network",
      c.fiberNetwork === "pudge" ? "CKB testnet Pudge" : "Local Fiber devnet",
    ]);
  if (d.proposedTime)
    facts.push([
      "Proposed time",
      d.proposedTime.at + " from @" + d.proposedTime.by,
    ]);
  let confirm: string = captions[action];
  let detail: string;
  let next = dealLink(d.id);
  switch (action) {
    case "discuss":
    case "schedule":
    case "declineTime":
    case "withdrawTime":
    case "confirmTime": {
      if (
        (d.status !== "negotiating" && d.status !== "booked") ||
        Date.parse(c.endsAt) <= Date.now()
      )
        throw Error("Choose an active negotiation or booking.");
      const other = d.creator === actor ? d.sponsor : d.creator;
      if (action === "discuss") {
        if ((d.messages?.length ?? 0) >= 80)
          throw Error("The conversation has reached 80 messages.");
        facts.unshift(["Recipient", "@" + other], ["Your message", cmd.note]);
        detail =
          "Send this private message to the other party. It does not change the price or confirm a booking.";
      } else if (action === "declineTime") {
        if (d.proposedTime?.by !== other)
          throw Error("Decline only a time proposed by the other party.");
        detail =
          "Decline this proposed time. The deal and any previously agreed time stay in place.";
      } else if (action === "withdrawTime") {
        if (d.proposedTime?.by !== actor)
          throw Error("You can only withdraw a time you proposed.");
        detail =
          "Withdraw your proposed time. The deal, price and any previously agreed time stay in place.";
      } else {
        if (action === "confirmTime" && d.proposedTime?.by !== other)
          throw Error("Confirm only a time proposed by the other party.");
        const at = action === "schedule" ? cmd.at : d.proposedTime?.at;
        if (
          !at ||
          !(
            Date.now() < Date.parse(at) && Date.parse(at) < Date.parse(c.endsAt)
          )
        )
          throw Error("Choose a future time before the campaign deadline.");
        facts.unshift([
          action === "schedule" ? "New time (UTC)" : "Confirm (UTC)",
          at,
        ]);
        detail =
          (action === "schedule"
            ? "Ask @" + other + " to agree to this time."
            : "Agree to the proposed time.") +
          " This is a plan only. Booking, funding and playback remain separate." +
          (readyUntil ? " This clears the sponsor’s readiness signal." : "");
      }
      break;
    }
    case "readiness":
      if (actor !== d.sponsor)
        throw Error("Only the sponsor can signal readiness to fund a spot.");
      if (
        d.status !== "booked" ||
        !last.amount ||
        Date.parse(c.endsAt) <= Date.now()
      )
        throw Error("Choose an active paid booking.");
      if (cmd.ready && !b.payments) throw Error("Test payments are off.");
      if (cmd.ready && d.proposedTime)
        throw Error("Resolve the proposed time before signalling readiness.");
      if (!cmd.ready) confirm = "Withdraw readiness";
      detail = cmd.ready
        ? `Tell @${d.creator} you’re ready to fund this spot for up to ${SPONSOR_READY_MINUTES} minutes. Funding still requires separate approval.`
        : "Clear your readiness signal. Your booking stays in place.";
      break;
    case "accept":
    case "counter":
    case "decline":
    case "withdraw":
      if (
        d.status !== "negotiating" ||
        (action === "withdraw" ? incoming : !incoming)
      )
        throw Error(
          "Check whose turn it is and whether this offer is still open.",
        );
      if (action === "accept" || action === "counter") ensureOpen(c);
      if (action === "accept" && last.amount && !b.payments)
        throw Error(
          "Test payments are off. This paid offer cannot be accepted.",
        );
      if (action === "counter") {
        if (
          !b.payments ||
          !last.amount ||
          !cmd.amount ||
          cmd.amount === last.amount ||
          d.offers.length >= 12
        )
          throw Error(
            "A counteroffer needs a different, positive price and an open negotiation.",
          );
        facts.unshift(
          ["New price", partnerPrice(cmd.amount)],
          ["Your note", cmd.note || "None"],
        );
        detail =
          "Replace the last proposal. The other party must agree to this price.";
      } else
        detail =
          action === "accept"
            ? last.amount
              ? "Reserve one spot at the latest price. Payment is confirmed separately before the show."
              : "Reserve one free spot."
            : "End this negotiation without booking a spot.";
      break;
    case "prepare":
    case "cancel":
      if (d.status !== "booked")
        throw Error("Choose a booked spot that has not been prepared.");
      if (action === "prepare") {
        if (
          d.creator !== actor ||
          Date.parse(c.endsAt) <= Date.now() ||
          (last.amount && !b.payments)
        )
          throw Error("Only the booked creator can prepare an active spot.");
        if (c.requireWitness && !b.witnessReady)
          throw Error("This channel is not ready for operator verification.");
        next = { label: "Open Host", href: "#host" };
        detail = last.amount
          ? "Open a sponsor request now. The sponsor has three minutes to confirm funding. Start playback separately in Host."
          : "Queue this free spot for Host. Start playback separately.";
      } else detail = "Release this booking without starting the show.";
      break;
    case "release":
    case "fund": {
      if (d.sponsor !== actor || d.status !== "started")
        throw Error("Only the sponsor can manage a prepared spot.");
      const t = checkTicket(d, c);
      if (!needsHold(t) || !t.deadline || t.deadline <= Date.now())
        throw Error("There is no open funding window.");
      facts.push(
        ["Funding deadline", new Date(t.deadline).toISOString()],
        ["Room", t.roomId ?? "Unavailable"],
      );
      if (action === "release") {
        detail =
          "Withdraw the unfunded spot. No hold or invoice has been requested.";
      } else {
        if (!b.payments || t.stageBusy || !t.roomId)
          throw Error("This spot cannot be funded right now.");
        confirm = t.externalPayer ? "Request invoice" : "Request hold";
        detail =
          b.fiberNetwork === "pudge"
            ? "Open this deal to get a private invoice. Pay once from a separate Fiber node on CKB testnet Pudge. The assistant never sees the invoice."
            : b.operatorSandbox
              ? "Open the private invoice in this browser. The pilot operator must approve it before the deadline."
              : t.externalPayer
                ? "Request a private invoice. Open the deal and pay from your own node before the deadline. The assistant never sees the invoice."
                : "Reserve the exact price from the shared private devnet payer. Fiber settles only if the visibility conditions are met.";
        facts.unshift(["Reserve", partnerPrice(t.input.amount)]);
      }
      break;
    }
  }
  return {
    title: confirm + "?",
    confirm,
    detail,
    facts,
    image: banner(c),
    next,
  };
}

function banner(c: Brief) {
  return c.banner ? "/api/media/" + c.banner.asset : undefined;
}

async function change(
  api: CallApi,
  command: PartnerCommand,
  checks: { exact?: number; verifySource?: (b: PartnerBoard) => void } = {},
): Promise<Approval> {
  const first = await board(api, command.actor);
  if (command.action === "apply" && !first.profile && !command.initialProfile)
    throw Error(
      "Save a creator profile or include a new unlisted profile when applying.",
    );
  const cmd = PartnerCommandSchema.parse(
    command.action === "apply"
      ? { ...command, profileRevision: first.profileRevision }
      : command.action === "publish" && command.brief.amount
        ? { ...command, expectedNetwork: first.fiberNetwork ?? "devnet" }
        : command,
  );
  if (cmd.action === "prepare") {
    const { d, c } = selected(first, cmd.id);
    const until = activeReadiness(d, first, c);
    if (until) cmd.expectedReadyUntil = until;
  }
  function review(b: PartnerBoard) {
    checks.verifySource?.(b);
    const approval = plan(cmd, b);
    if (
      cmd.action === "fund" &&
      priceOf(selected(b, cmd.id).d).amount !== checks.exact
    )
      throw Error("Use the agreed price to fund this spot.");
    return approval;
  }
  const approval = review(first);
  const snapshot = JSON.stringify(approval);
  const link =
    cmd.action === "publish" && !cmd.brief.target
      ? publicPath(cmd.id)
      : undefined;
  return {
    ...approval,
    detail:
      approval.detail +
      (link
        ? " Your assistant receives the action, campaign ID and public link."
        : " Your assistant receives only the action and record ID, if any."),
    async run() {
      if (JSON.stringify(review(await board(api, cmd.actor))) !== snapshot)
        throw Error(changed);
      await api<PartnerResult>("partners", cmd);
      return {
        action: cmd.action,
        ...("id" in cmd && { id: cmd.id }),
        ...(link && { publicPath: link }),
      };
    },
  };
}

async function repeatCampaign(
  input: z.output<typeof repeat>,
  api: CallApi,
): Promise<Approval> {
  const { handle, campaignId, dealId, endsAt, mode } = input;
  const originalId = campaignId ?? dealId;
  if (!originalId) throw Error("Choose a campaign or a closed deal.");
  const source = (b: PartnerBoard) => {
    checkDeadline(endsAt);
    if (dealId) {
      const { d, c } = selected(b, dealId);
      if (d.revision !== input.revision) throw Error(changed);
      const invitation = repeatInvitation(b, d, c, Date.now());
      if (!invitation)
        throw Error("Choose your own closed deal with a listed creator.");
      return invitation.repeat;
    }
    const c = campaign(b, originalId);
    if (c.sponsor !== handle) throw Error("Repeat only your own campaigns.");
    return c;
  };
  // The private editor gets its data from the signed-in browser. The assistant
  // only receives the route, even if the original brief was public.
  if (dealId && mode === "draft") {
    const editor = `#partners/rebook/${dealId}`;
    const preview = (b: PartnerBoard): Plan => {
      const c = source(b);
      return {
        title: `Review another invitation to @${c.target}?`,
        detail:
          "Share only the link to your private editor. Nothing is saved or sent. Set the deadline in the editor before sending." +
          (c.destination
            ? " Replace the original QR banner with fresh artwork."
            : ""),
        confirm: "Share editor link",
        facts: [
          ["Closed deal", dealId],
          ["Private invitation", `@${c.target} only`],
          ["Campaign", c.title],
          ["Last quoted price", partnerPrice(c.amount)],
          ["Suggested deadline", endsAt],
        ],
        next: { label: "Edit invitation", href: editor },
      };
    };
    const review = preview(await board(api, handle));
    return {
      ...review,
      async run() {
        if (
          JSON.stringify(preview(await board(api, handle))) !==
          JSON.stringify(review)
        )
          throw Error(changed);
        return { published: false, editorPath: editor };
      },
    };
  }
  function copy(b: PartnerBoard) {
    const c = source(b);
    if (c.destination)
      throw Error(
        dealId
          ? "Replace the original QR banner in the private editor. Use draft mode to get the link."
          : "Open this brief in Fanfold to repeat it with a new QR code. The old banner points to the original campaign.",
      );
    if (c.target && mode === "draft")
      throw Error(
        "Private invitations can only be repeated privately. Their drafts are not shared.",
      );
    if (
      c.amount &&
      (input.amount ?? c.amount) &&
      c.fiberNetwork !== b.fiberNetwork &&
      mode === "publish"
    )
      throw Error("The original brief belongs to another Fiber network.");
    // Keep only brief fields. No deal, booking, playback or payment metadata.
    const fields = Object.entries(c).filter(([key]) =>
      Object.hasOwn(BriefSchema.shape, key),
    );
    return BriefSchema.parse({
      ...Object.fromEntries(fields),
      ...((mode === "draft" || dealId) && c.banner && { message: "" }),
      endsAt,
      slots: input.slots ?? c.slots,
      amount: input.amount ?? c.amount,
    });
  }
  const brief = copy(await board(api, handle));
  function verifySource(b: PartnerBoard) {
    if (JSON.stringify(copy(b)) !== JSON.stringify(brief)) throw Error(changed);
  }
  const origin: Facts = dealId
    ? [
        ["Closed deal", dealId],
        ["Last quoted price", partnerPrice(brief.amount)],
      ]
    : [["Copied from", originalId]];
  if (mode === "publish") {
    const id = crypto.randomUUID();
    const review = await change(
      api,
      { actor: handle, action: "publish", brief, id },
      { verifySource },
    );
    if (dealId) origin.push(["New deal ID", id]);
    return { ...review, facts: [...origin, ...(review.facts ?? [])] };
  }
  return {
    title: "Share a new campaign draft?",
    detail:
      "Share the revised public brief and creative with your assistant. Nothing is saved or sent to creators.",
    confirm: "Share draft",
    facts: [...origin, ...briefFacts(brief), ...audienceFacts(brief)],
    image: banner(brief),
    async run() {
      verifySource(await board(api, handle));
      return { brief, published: false };
    },
  };
}

export const partnerOps = {
  browse_partnerships: operation(query, {
    role: "owner",
    description:
      "Share public creators, campaigns, your own deals or your profile and its revision. Rank creators by audience fit with a campaignId. Deals include unread counts, sponsor readiness, operator frame status and separate playback and payment outcomes. For campaign totals, use deals with your own campaignId, no query and offset zero. Leaves messages unread. Excludes private notes and platform analytics.",
    async review(input, api) {
      const read = async () => results(input, await board(api, input.handle));
      const data = await read();
      const facts: Facts = [["Section", input.view]];
      if (input.query) facts.push(["Search", input.query]);
      if (input.campaignId) facts.push(["Campaign", input.campaignId]);
      if (data.view === "profile" && data.profile)
        facts.push(...profileFacts(data.profile));
      if (data.view !== "profile" && data.campaignResults) {
        const totals = data.campaignResults;
        facts.push(["All finished placements", String(totals.finished)]);
        if (totals.settledTestCkb !== undefined)
          facts.push(["Confirmed test CKB", String(totals.settledTestCkb)]);
      }
      if (data.view !== "profile")
        facts.push(
          ["Records", String(data.items.length)],
          ["Offset", String(input.offset)],
        );
      return {
        title: "Share marketplace results?",
        detail:
          "Share this selection with your assistant. Audience matches use creator estimates. Your campaigns can include link counts. Deals include prices, times, sponsor readiness, message counts, video feed status and playback and payment outcomes. Messages and private notes stay in Fanfold.",
        confirm: "Share results",
        facts,
        ...(input.view === "deals" && { next: dealsLink }),
        async run() {
          if (JSON.stringify(await read()) !== JSON.stringify(data))
            throw Error(changed);
          return data;
        },
      };
    },
  }),
  get_partnership: operation(selection, {
    role: "owner",
    description:
      "Share one deal, prices, times, unread count, sponsor readiness and audience fit. A recent operator frame cannot confirm a broadcast. For finished spots, compare each required source against its minimum in spot.review. Only the sponsor can share a confirmed payment hash. Leaves messages unread. Excludes messages, private notes, platform statistics and invoices.",
    async review({ handle, id }, api) {
      async function read() {
        const b = await board(api, handle);
        const { d, c } = selected(b, id);
        return detail(d, c, b);
      }
      const result = await read();
      const facts: Facts = [
        ["Campaign", result.campaign.title],
        ["Sponsor", "@" + result.sponsor],
        ["Creator", "@" + result.creator],
        ["Status", result.roomStatus ?? result.status],
        ["Price", partnerPrice(result.amount)],
        ["Unread messages", String(result.unreadMessages)],
      ];
      if (result.sponsorReadyUntil)
        facts.push(["Sponsor ready until", result.sponsorReadyUntil]);
      if (result.witnessAdvice)
        facts.push(["Operator video", result.witnessAdvice]);
      if ("spot" in result && result.spot.review) {
        const { playback, payment } = result.spot.review;
        facts.push(["Playback", playback], ["Payment", payment]);
      }
      return {
        title: "Share this deal?",
        detail:
          "Share campaign details, your link counts, prices, times, sponsor readiness, message counts, audience fit, video feed status, playback checks and payment outcome. Sponsors also share any confirmed payment hash. Messages stay unread. The assistant won’t receive messages, private notes or invoices.",
        confirm: "Share deal",
        facts,
        next: dealLink(id),
        async run() {
          if (JSON.stringify(await read()) !== JSON.stringify(result))
            throw Error(changed);
          return result;
        },
      };
    },
  }),
  save_creator_profile: operation(
    account.extend({ revision: z.int().nonnegative(), profile: ProfileSchema }),
    {
      role: "owner",
      description:
        "Save or replace your creator listing. Use profileRevision from browse_partnerships profile, initially zero. Include rates, availability, excluded brand categories, audience estimates and up to three titled YouTube videos or Twitch clips. Unlisted profiles accompany applications.",
      review: ({ handle, revision, profile }, api) =>
        change(api, { actor: handle, action: "profile", revision, profile }),
    },
  ),
  publish_campaign: operation(account.extend({ brief: BriefSchema }), {
    role: "owner",
    description:
      "Publish a public brand campaign or invite one listed creator via brief.target. Provide title, audience, one ad creative, seconds, deadline and suggested price per creator in test CKB. Zero means free.",
    review: ({ handle, brief }, api) =>
      change(api, {
        actor: handle,
        action: "publish",
        id: crypto.randomUUID(),
        brief,
      }),
  }),
  repeat_campaign: operation(repeat, {
    role: "owner",
    description:
      "Use campaignId to copy your own campaign with a new UTC deadline. Use dealId and revision instead to invite the same creator from a closed deal for one spot at the last quoted price. The default draft mode returns a public brief or a private editor link for a deal. Publish requires approval. Replace QR banners in Fanfold.",
    review: repeatCampaign,
  }),
  close_campaign: operation(selection, {
    role: "owner",
    description:
      "Close your open public campaign to new applications without cancelling bookings.",
    review: ({ handle, id }, api) =>
      change(api, { actor: handle, action: "close", id }),
  }),
  invite_creator: operation(
    account.extend({
      campaignId: id,
      creator: Handle,
      profileRevision: z.int().positive(),
      ...proposal,
    }),
    {
      role: "owner",
      description:
        "Send one listed creator a private offer on your existing public campaign. Use the creator's handle and profileRevision from browse_partnerships creators. Acceptance fills one existing spot.",
      review: ({ handle, ...input }, api) =>
        change(api, {
          actor: handle,
          action: "invite",
          id: crypto.randomUUID(),
          ...input,
        }),
    },
  ),
  apply_campaign: operation(
    account.extend({
      campaignId: id,
      initialProfile: ProfileSchema.refine(
        (p) => !p.listed,
        "Your first application requires an unlisted profile.",
      ).optional(),
      ...proposal,
    }),
    {
      role: "owner",
      description:
        "Apply to one public campaign with your saved profile, proposed price and optional note. If you have no profile, include initialProfile with listed false to save it and apply in one review.",
      review: ({ handle, ...input }, api) =>
        change(api, {
          actor: handle,
          action: "apply",
          id: crypto.randomUUID(),
          ...input,
        }),
    },
  ),
  discuss_partnership: operation(
    decision.extend({ note: z.string().trim().min(1).max(320) }),
    {
      role: "owner",
      description:
        "Send a private message to the other party in an open negotiation or booking. It leaves price and timing unchanged. Use the latest deal revision.",
      review: ({ handle, ...input }, api) =>
        change(api, { actor: handle, action: "discuss", ...input }),
    },
  ),
  schedule_partnership: operation(decision.extend({ at: z.iso.datetime() }), {
    role: "owner",
    description:
      "Propose a future UTC time before the campaign deadline for an open negotiation or booking. The other party must confirm. It does not book, charge or start a show.",
    review: ({ handle, ...input }, api) =>
      change(api, { actor: handle, action: "schedule", ...input }),
  }),
  confirm_partnership_time: operation(decision, {
    role: "owner",
    description:
      "Agree to the other party's proposed future time at the current deal revision. This sets the plan only. The creator prepares and starts playback separately.",
    review: ({ handle, ...input }, api) =>
      change(api, { actor: handle, action: "confirmTime", ...input }),
  }),
  decline_partnership_time: operation(decision, {
    role: "owner",
    description:
      "Decline the other party’s proposed time at the current revision. Keep the deal and any previously agreed time.",
    review: ({ handle, ...input }, api) =>
      change(api, { actor: handle, action: "declineTime", ...input }),
  }),
  withdraw_partnership_time: operation(decision, {
    role: "owner",
    description:
      "Withdraw your own pending time proposal at the latest deal revision, even if the proposed time has passed. Keeps the deal, price and any agreed time.",
    review: ({ handle, ...input }, api) =>
      change(api, { actor: handle, action: "withdrawTime", ...input }),
  }),
  set_sponsor_readiness: operation(decision.extend({ ready: z.boolean() }), {
    role: "owner",
    description: `Sponsor only. For a paid booking, resolve any proposed time first. Set ready to true to signal availability to fund for up to ${SPONSOR_READY_MINUTES} minutes or false to withdraw the signal. Requires the latest revision. No payment is requested or approved.`,
    review: ({ handle, ...input }, api) =>
      change(api, { actor: handle, action: "readiness", ...input }),
  }),
  counter_offer: operation(
    decision.extend({ ...proposal, amount: z.int().min(1).max(100) }),
    {
      role: "owner",
      description:
        "Reply to a pending incoming offer with a different positive test CKB amount and optional note. Use the latest deal revision.",
      review: ({ handle, ...input }, api) =>
        change(api, { actor: handle, action: "counter", ...input }),
    },
  ),
  respond_to_offer: operation(
    decision.extend({ action: z.enum(["accept", "decline", "withdraw"]) }),
    {
      role: "owner",
      description:
        "Accept or decline the latest incoming offer, or withdraw your own outstanding proposal. Supply the deal ID and revision. Accepting books a spot without funding it.",
      review: ({ handle, ...input }, api) =>
        change(api, { actor: handle, ...input }),
    },
  ),
  manage_booking: operation(
    decision
      .extend({
        action: z.enum(["prepare", "cancel", "fund", "release"]),
        amount: z
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Exact agreed test CKB for fund only."),
      })
      .refine(
        (v) => (v.action === "fund") === (v.amount !== undefined),
        "Supply amount for fund only.",
      ),
    {
      role: "owner",
      description:
        "Either party can cancel before preparation. Only the creator can prepare a booked spot. Only the sponsor can fund it or release it before funding. Funding requires the exact amount, uses the shared test payer or requests an external invoice privately in the browser.",
      review: ({ handle, amount, ...input }, api) =>
        change(api, { actor: handle, ...input }, { exact: amount }),
    },
  ),
};
