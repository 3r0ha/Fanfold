import { strict as assert } from "node:assert";
import { test } from "node:test";
import { PartnerCommandSchema } from "../shared/partners.ts";
import { emptyAudience } from "../shared/audience.ts";
import {
  briefAudience,
  draftTerms,
  initialBriefRate,
  initialProfile,
  publicBriefURL,
  reviewBrief,
} from "../src/briefApplication.ts";

const now = Date.parse("2026-03-26T14:00:00Z");
const campaign = {
  id: "973d957d-f400-4117-b567-842952a320df",
  amount: 0,
  closed: false,
  endsAt: "2026-03-26T14:03:00Z",
};
const devnet = { payments: true, witnessEnabled: true };
const pilot = { ...devnet, operatorSandbox: true } as const;
const pudge = { ...pilot, fiberNetwork: "pudge" } as const;
const paused = { payments: false };
const paid = { ...campaign, amount: 12 };
const testnet = { ...paid, fiberNetwork: "pudge" } as const;
const draft = {
  amount: 12,
  wasPaid: true,
  requireObs: true,
  requireWitness: true,
  hasBanner: true,
};

test("brief links use the root URL and omit account, query and current hash", () => {
  const url = publicBriefURL(
    campaign,
    devnet,
    now,
    "https://example.com/studio?lang=en#partners/list",
  );
  assert.equal(url, "https://example.com/#partners/brief/" + campaign.id);
});

test("private invitations, ended and closed campaigns cannot be shared", () => {
  assert.equal(
    publicBriefURL({ ...campaign, target: "sol" }, devnet, now),
    null,
  );
  assert.equal(
    publicBriefURL({ ...campaign, closed: true }, devnet, now),
    null,
  );
  assert.equal(
    publicBriefURL(campaign, devnet, Date.parse(campaign.endsAt)),
    null,
  );
});

test("only publicly visible briefs get a public share link", () => {
  for (const board of [devnet, pilot, pudge, paused]) {
    assert.equal(briefAudience(campaign, board), "public");
    assert.ok(publicBriefURL(campaign, board, now));
    const direct = { ...paid, target: "sol" };
    assert.equal(briefAudience(direct, board), "private");
    assert.equal(publicBriefURL(direct, board, now), null);
  }
  assert.ok(publicBriefURL(paid, devnet, now));
  assert.equal(briefAudience(paid, pilot), "pilot");
  assert.equal(briefAudience(testnet, pudge), "pilot");
  assert.equal(publicBriefURL(paid, pilot, now), null);
  assert.equal(publicBriefURL(testnet, pudge, now), null);
  assert.equal(briefAudience(paid, paused), "participants");
  assert.equal(publicBriefURL(paid, paused, now), null);
  assert.equal(publicBriefURL(testnet, devnet, now), null);
  assert.equal(publicBriefURL(paid, pudge, now), null);
});

test("copies preserve the rate while new offers respect account and creator eligibility", () => {
  const creator = { amount: 7, paidEligible: false };
  assert.equal(initialBriefRate(paused, undefined, paid), 12);
  assert.equal(initialBriefRate(pilot, creator, paid), 12);
  assert.equal(initialBriefRate(pilot, undefined, campaign), 0);
  assert.equal(initialBriefRate(pilot, creator), 0);
  assert.equal(initialBriefRate(paused), 0);
  assert.equal(initialBriefRate(devnet, { amount: 7 }), 7);
  const original = draftTerms(pilot, paid);
  assert.equal(reviewBrief(paused, undefined, original, draft), "unavailable");
  assert.equal(reviewBrief(pilot, creator, original, draft), "unavailable");
  assert.equal(reviewBrief(pilot, undefined, original, draft), null);
});

test("a repeat or an open form needs consent before changing network or audience", () => {
  for (const [board, offer, expectedNetwork] of [
    [pilot, testnet, "pudge"],
    [pudge, paid, "devnet"],
  ] as const) {
    const original = draftTerms(board, offer);
    assert.equal(original.network, expectedNetwork);
    assert.equal(
      reviewBrief(board, undefined, original, draft),
      "confirm-network",
    );
    assert.equal(reviewBrief(board, undefined, draftTerms(board), draft), null);
  }
  const original = draftTerms(pilot);
  assert.equal(
    reviewBrief(devnet, undefined, original, draft),
    "confirm-network",
  );
  assert.equal(
    reviewBrief(devnet, { witnessReady: true }, original, draft),
    null,
  );
  const free = {
    ...draft,
    amount: 0,
    requireObs: false,
    requireWitness: false,
  };
  assert.equal(reviewBrief(pilot, undefined, original, free), "confirm-free");
  assert.equal(
    reviewBrief(pilot, undefined, original, { ...free, wasPaid: false }),
    null,
  );
  assert.equal(reviewBrief(pilot, {}, original, free), null);
  assert.equal(
    reviewBrief(devnet, undefined, draftTerms(devnet), {
      ...free,
      requireObs: true,
    }),
    "confirm-free",
  );
});

test("a missing banner or unavailable feed cannot silently remove verification", () => {
  const terms = draftTerms(devnet);
  assert.equal(
    reviewBrief(devnet, undefined, terms, { ...draft, hasBanner: false }),
    "banner",
  );
  assert.equal(
    reviewBrief({ ...devnet, witnessEnabled: false }, undefined, terms, draft),
    "verification",
  );
  assert.equal(
    reviewBrief(devnet, { witnessReady: false }, terms, draft),
    "verification",
  );
  assert.equal(reviewBrief(devnet, { witnessReady: true }, terms, draft), null);
  assert.equal(
    reviewBrief(devnet, { witnessReady: false }, terms, {
      ...draft,
      requireWitness: false,
    }),
    null,
  );
});

function application(channel: string) {
  const form = new FormData();
  form.set("channel", channel);
  form.set("category", "Art");
  form.set("language", "French");
  form.set("pitch", "Live\npainting.");
  form.set("consent", "yes");
  return form;
}

test("one application creates an unlisted profile without borrowing the brief's audience", () => {
  const form = application("twitch.tv/sol");
  form.set("listed", "true");
  const profile = initialProfile(form);
  assert.deepEqual(profile, {
    listed: false,
    category: "Art",
    language: "French",
    pitch: "Live painting.",
    url: "https://twitch.tv/sol",
    platform: "Twitch",
    schedule: "",
    targetAudience: emptyAudience(),
  });
  const cmd = {
    action: "apply",
    id: "907a52c7-9187-42d1-b555-44f88356e1fa",
    actor: "sol",
    campaignId: campaign.id,
    note: "",
    profileRevision: 0,
    amount: 3,
    initialProfile: profile,
  };
  assert.deepEqual(PartnerCommandSchema.parse(cmd), cmd);
});

test("a profile needs explicit consent, a channel link and a description", () => {
  const form = application("kick.com/sol");
  form.delete("consent");
  assert.throws(() => initialProfile(form), /Confirm/);
  form.set("consent", "yes");
  form.set("pitch", " ");
  assert.throws(() => initialProfile(form), /Describe/);
  for (const url of ["https://twitch.tv/", "http://kick.com/sol", "invalid"]) {
    assert.throws(() => initialProfile(application(url)));
  }
});

test("channel links determine their platform independently from the sponsor", () => {
  for (const [url, platform] of [
    ["https://www.youtube.com/@sol", "YouTube"],
    ["kick.com/sol", "Kick"],
    ["https://mytwitch.tv/sol", "Other"],
  ]) {
    assert.equal(initialProfile(application(url)).platform, platform);
  }
});
