import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ticket } from "../shared/channel.ts";
import { campaignResults, campaignExport } from "../shared/campaignResults.ts";
import {
  BriefSchema,
  ProfileSchema,
  type Campaign,
  type Deal,
} from "../shared/partners.ts";
import {
  matchingSpotTicket,
  reviewPlayback,
  spotReview,
} from "../shared/spotReview.ts";

const at = "2026-12-15T17:00:00Z";
const banner = { asset: "b".repeat(64), placement: "corner" } as const;
function booking(free = false) {
  const amount = free ? 0 : 6;
  const campaign: Campaign = {
    ...BriefSchema.parse({
      title: "Winter concert",
      brand: "PRIVATE brand",
      description: "Once during the opening set",
      category: "Music",
      language: "English",
      amount: free ? 0 : 5,
      seconds: 12,
      slots: 2,
      endsAt: at,
      banner,
      message: "PRIVATE instructions",
      requireObs: !free,
      requireWitness: !free,
    }),
    sponsor: "radio",
    id: "PRIVATE campaign",
    remaining: 0,
    closed: true,
    createdAt: at,
  };
  const ticket: Ticket = {
    id: "PRIVATE deal",
    roomId: "PRIVATE room",
    handle: "dj",
    input: {
      kind: "sponsor",
      name: campaign.brand,
      amount,
      message: campaign.message,
      banner,
      ...(!free && { requireObs: true, requireWitness: true }),
    },
    seconds: 12,
    status: "accepted",
    roomStatus: free ? "complete" : "paid",
    created: at,
    report: {
      seconds: 12,
      observedMs: 12000,
      streamMs: 10000,
      witnessMs: 9000,
    },
    receipt: { status: "paid", amount, hash: "PRIVATE receipt" },
    externalInvoice: { address: "PRIVATE address", hash: "PRIVATE invoice" },
  };
  const deal: Deal = {
    id: ticket.id,
    campaignId: campaign.id,
    creator: ticket.handle,
    sponsor: campaign.sponsor,
    creatorProfile: {
      ...ProfileSchema.parse({
        pitch: "Weekly concert",
        category: "Music",
        language: "English",
        platform: "Twitch",
        url: "https://twitch.tv/deejay",
        schedule: "",
        listed: true,
      }),
      name: "PRIVATE channel",
      handle: ticket.handle,
      amount,
      seconds: 12,
      placements: ["corner"],
      completed: 1,
      revision: 1,
    },
    revision: 4,
    status: "started",
    offers: [
      { by: campaign.sponsor, amount: campaign.amount, note: "", at },
      { by: ticket.handle, amount, note: "PRIVATE counteroffer", at },
    ],
    updatedAt: at,
    ticket,
  };
  return { deal, campaign, ticket, review: () => spotReview(deal, campaign) };
}

test("a sponsor can compare a mixed flight without double counting bookings or assuming payments", () => {
  const { campaign, deal } = booking();
  const second = structuredClone(deal);
  second.id = second.ticket!.id = "PRIVATE second";
  second.creator =
    second.creatorProfile.handle =
    second.ticket!.handle =
      "beats";
  second.offers.at(-1)!.by = "beats";
  second.ticket!.roomStatus = "cancelled";
  second.ticket!.report!.witnessMs = 8999;
  const other = structuredClone(deal);
  other.id = other.ticket!.id = "PRIVATE unverified";
  other.ticket!.receipt = undefined;
  other.ticket!.report = undefined;
  const all = [
    deal,
    second,
    other,
    deal,
    { ...deal, id: "foreign", campaignId: "wrong" },
  ];
  assert.equal(campaignResults(null, campaign, all), null);
  assert.equal(campaignResults(deal.creator, campaign, all), null);
  assert.equal(
    campaignResults(campaign.sponsor, campaign, [
      { ...deal, status: "booked" },
    ]),
    null,
  );
  const report = campaignResults(campaign.sponsor, campaign, all);
  assert.ok(report);
  assert.deepEqual(report.summary, {
    network: "devnet",
    finished: 3,
    secondsPerSpot: 12,
    cancelled: 1,
    met: 1,
    short: 1,
    incomplete: 1,
    confirmed: 1,
    settledTestCkb: 6,
    unverified: 1,
  });
  const exported = campaignExport(report);
  assert.equal(exported.placements.length, 3);
  assert.equal(
    exported.placements[1].checks.find((c) => c.source === "witness")
      ?.shortfallMs,
    1,
  );
  assert.doesNotMatch(
    JSON.stringify(exported),
    /PRIVATE|https|asset|invoice|hash/,
  );
});

test("free placements have no settlement totals and no paid check minimum", () => {
  const { deal, campaign } = booking(true);
  const report = campaignResults(campaign.sponsor, campaign, [deal]);
  assert.ok(report);
  assert.deepEqual(report.summary, {
    network: null,
    finished: 1,
    secondsPerSpot: 12,
    cancelled: 0,
  });
  assert.equal(report.placements[0].result.requiredMs, null);
});

test("the final quote and receipt are independent of each playback counter", () => {
  const { ticket, review } = booking();
  assert.deepEqual(review(), {
    seconds: 12,
    requiredMs: 9000,
    checks: [
      { source: "browser", observedMs: 12000, required: true, shortfallMs: 0 },
      { source: "obs", observedMs: 10000, required: true, shortfallMs: 0 },
      { source: "witness", observedMs: 9000, required: true, shortfallMs: 0 },
    ],
    playback: "met",
    status: "paid",
    payment: "paid",
    quotedTestCkb: 6,
    settledTestCkb: 6,
  });
  assert(ticket.report);
  ticket.report.witnessMs = 8999;
  assert.equal(review()?.playback, "short");
  assert.equal(review()?.checks[2].shortfallMs, 1);
  assert.equal(review()?.payment, "paid");
  ticket.roomStatus = "cancelled";
  assert.equal(review()?.payment, "cancelled");
  assert.equal(review()?.settledTestCkb, 0);
  assert.equal(review()?.checks[2].shortfallMs, 1);
});

test("a paid room without the matching sponsor receipt stays unverified", () => {
  const { ticket, review } = booking();
  const proof = ticket.receipt;
  assert(proof);
  for (const receipt of [
    undefined,
    { ...proof, amount: 5 },
    { ...proof, hash: "  " },
  ]) {
    ticket.receipt = receipt;
    assert.equal(review()?.playback, "met");
    assert.equal(review()?.payment, "unverified");
    assert.equal(review()?.settledTestCkb, null);
  }
});

test("missing and implausible readings stay unknown, while zero is a measured shortfall", () => {
  const data = {
    seconds: 5,
    observedMs: 3750,
    requireWitness: true,
    streamMs: 3750,
  };
  for (const witnessMs of [null, undefined, -1, NaN, 3749.9, 5001, Infinity]) {
    const result = reviewPlayback({ ...data, witnessMs });
    assert.equal(result.playback, "unknown");
    assert.equal(result.checks[2].observedMs, null);
    assert.equal(result.checks[2].shortfallMs, null);
  }
  const short = reviewPlayback({ ...data, observedMs: 3749, streamMs: 0 });
  assert.equal(short.playback, "short");
  assert.deepEqual(
    short.checks.map((c) => c.shortfallMs),
    [1, 3750, null],
  );
  const { ticket, review } = booking();
  ticket.report = {
    seconds: 12,
    observedMs: 12000,
    obsMs: 12000,
    witnessMs: 12000,
  };
  assert.equal(review()?.playback, "unknown");
  assert.equal(review()?.checks[1].observedMs, null);
  ticket.report.seconds = 90;
  assert.ok(review()?.checks.every((c) => c.observedMs === null));
  delete ticket.report;
  assert.equal(review()?.playback, "unknown");
  assert.equal(review()?.payment, "paid");
});

test("optional OBS never gates playback, and free spots have no minimum or settlement", () => {
  const paid = reviewPlayback({ seconds: 5, observedMs: 3750, streamMs: 0 });
  assert.equal(paid.playback, "met");
  assert.equal(paid.checks[1].required, false);
  assert.equal(paid.checks[1].shortfallMs, null);
  const { ticket, review } = booking(true);
  ticket.report = { seconds: 12, observedMs: 0, streamMs: 0 };
  for (const status of ["complete", "cancelled"] as const) {
    ticket.roomStatus = status;
    const result = review();
    assert(result);
    assert.equal(result.status, status);
    assert.equal(result.requiredMs, null);
    assert.equal(result.payment, "free");
    assert.equal(result.playback, "free");
    assert.equal(result.settledTestCkb, null);
    assert.deepEqual(
      result.checks.map((c) => c.source),
      ["browser", "obs"],
    );
    assert.ok(
      result.checks.every((c) => !c.required && c.shortfallMs === null),
    );
  }
});

test("legacy briefs can omit a disabled OBS flag but cannot waive a required one", () => {
  const { campaign, ticket, review } = booking();
  Reflect.deleteProperty(campaign, "requireObs");
  assert.equal(review(), null);
  delete campaign.requireWitness;
  delete ticket.input.requireWitness;
  delete ticket.input.requireObs;
  assert.equal(review()?.playback, "met");
  assert.equal(review()?.checks[1].required, false);
});

test("matching supports in-flight operations, while a review requires a finished, bound spot", () => {
  const { ticket, deal, campaign } = booking();
  for (const roomStatus of [
    "funding",
    "ready",
    "playing",
    "settling",
  ] as const) {
    const active = { ...deal, ticket: { ...ticket, roomStatus } };
    assert.equal(matchingSpotTicket(active, campaign), active.ticket);
    assert.equal(spotReview(active, campaign), null);
  }
  for (const changes of [
    { id: "other" },
    { handle: "other" },
    { seconds: 11 },
    { fiberNetwork: "pudge" },
    { status: "withdrawn" },
    { trial: true },
    { input: { ...ticket.input, amount: campaign.amount } },
    { input: { ...ticket.input, kind: "message" } },
    { input: { ...ticket.input, requireWitness: undefined } },
    { input: { ...ticket.input, banner: { ...banner, placement: "full" } } },
  ] satisfies Partial<Ticket>[]) {
    assert.equal(
      spotReview({ ...deal, ticket: { ...ticket, ...changes } }, campaign),
      null,
    );
  }
  for (const changes of [
    { id: "other" },
    { target: "other" },
    { sponsor: "other" },
    { message: "other" },
    { banner: { ...banner, asset: "a".repeat(64) } },
  ])
    assert.equal(spotReview(deal, { ...campaign, ...changes }), null);
  assert.equal(spotReview({ ...deal, offers: [] }, campaign), null);
  assert.equal(spotReview({ ...deal, status: "booked" }, campaign), null);
  assert.equal(spotReview({ ...deal, ticket: undefined }, campaign), null);
});
