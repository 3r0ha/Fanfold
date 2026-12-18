import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultPage } from "../shared/channel.ts";
import { emptyAudience } from "../shared/audience.ts";
import {
  type Campaign,
  type Creator,
  type PartnerBoard,
} from "../shared/partners.ts";
import {
  compareTerms,
  invitationAmount,
  ownTerms,
  placementRate,
  readShortlist,
  recommendationOrder,
  rememberComparison,
  saveShortlist,
  selectedBrief,
  shortlistKey,
} from "../src/partnerSelection.ts";

const now = Date.parse("2030-01-01T10:00:00.000Z");
const brief: Campaign = {
  id: crypto.randomUUID(),
  sponsor: "brand",
  brand: "Field",
  brandCategory: "Technology",
  title: "Broadcast break",
  description: "During intermission",
  message: "Field",
  category: "Gaming",
  language: "English",
  targetAudience: { ...emptyAudience(), interests: ["Games"] },
  amount: 5,
  seconds: 15,
  slots: 2,
  remaining: 2,
  closed: false,
  requireObs: false,
  createdAt: new Date(now - 60000).toISOString(),
  endsAt: new Date(now + 60000).toISOString(),
};
const host: Creator = {
  handle: "host",
  name: "Team",
  url: "https://twitch.tv/host",
  platform: "Twitch",
  pitch: "Game streams",
  schedule: "",
  category: "Gaming",
  language: "English",
  targetAudience: { ...emptyAudience(), interests: ["games"] },
  listed: true,
  amount: 5,
  seconds: 15,
  placements: ["lower"],
  completed: 0,
  revision: 1,
};
const banner = { asset: "a".repeat(64), placement: "lower" } as const;

test("A channel opened from a comparison keeps that sponsor’s exact brief, even when the board refreshes", () => {
  const first = { id: crypto.randomUUID() };
  const options = [first, brief];
  const data = new Map<string, string>();
  const store = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  };
  const selected = (list = options) =>
    selectedBrief(brief.sponsor, host.handle, list, store);
  assert.equal(selected(), "");
  assert.equal(selected([first]), first.id);
  rememberComparison(brief.sponsor, host.handle, brief.id, store);
  assert.equal(selected(), brief.id);
  assert.equal(selected(options.toReversed()), brief.id);
  assert.equal(
    selected([first]),
    "",
    "a closed brief must not pick a replacement",
  );
  assert.equal(selectedBrief("other", host.handle, options, store), "");
  assert.equal(selectedBrief(brief.sponsor, "other", options, store), "");
  assert.equal(selectedBrief(null, host.handle, [brief], store), "");
  rememberComparison(brief.sponsor, host.handle, "", store);
  assert.equal(selected([first]), "");
  rememberComparison(brief.sponsor, host.handle, undefined, store);
  assert.equal(selected([first]), first.id);
  const fail = () => {
    throw Error("Storage blocked");
  };
  const blocked = { getItem: fail, setItem: fail, removeItem: fail };
  rememberComparison(brief.sponsor, host.handle, brief.id, blocked);
  assert.equal(selectedBrief(brief.sponsor, host.handle, options, blocked), "");
});

test("Clearing or mistyping a paid offer never creates a free invitation", () => {
  for (const invalid of ["", " ", "0", "0.5", "-1", "101", "NaN"])
    assert.equal(invitationAmount(brief, invalid), null);
  assert.equal(invitationAmount(brief, "1"), 1);
  assert.equal(invitationAmount(brief, "100"), 100);
  assert.equal(invitationAmount({ amount: 0 }, "5"), 0);
});

test("The rate for the exact format takes priority, with no interpolation or multiplication by slots", () => {
  const creator = {
    ...host,
    rateCard: [
      { format: "Lower strip", amount: 7, seconds: 15 },
      { format: "Text spot", amount: 3, seconds: 20 },
      { format: "Custom video", amount: 1, seconds: 15 },
    ],
  };
  const lower = compareTerms({ ...brief, banner }, creator, now, true);
  assert.deepEqual(placementRate(creator, banner), {
    amount: 7,
    seconds: 15,
    price: lower.price,
  });
  assert.equal(lower.delta, 2);
  assert.equal(lower.recommended, false);
  assert.match(lower.price, /Lower strip · 7 test CKB for 15s/);
  const text = compareTerms(brief, creator, now, true);
  assert.deepEqual(placementRate(creator), {
    amount: 3,
    seconds: 20,
    price: text.price,
  });
  assert.deepEqual(placementRate(host), {
    amount: 5,
    seconds: 15,
    price: "Standard · 5 test CKB for 15s",
  });
  assert.equal(text.delta, null);
  assert.equal(text.recommended, false);
  assert.match(text.budget, /Confirm the 15s rate/);
  assert.equal(
    compareTerms({ ...brief, seconds: 20 }, creator, now, true).delta,
    -2,
  );
  const fallback = compareTerms(
    brief,
    { ...creator, rateCard: creator.rateCard.slice(2) },
    now,
    true,
  );
  assert.equal(fallback.delta, 0);
  assert.equal(fallback.recommended, true);
});

test("Brand category is separate from stream category. Block conflicting placements and missing verification", () => {
  const creator = { ...host, excludedCategories: ["Gaming"] };
  assert.equal(compareTerms(brief, creator, now, true).recommended, true);
  const conflict = compareTerms(
    { ...brief, brandCategory: "gaming" },
    creator,
    now,
    true,
  );
  assert.match(conflict.blocked!, /Excluded/);
  const unknown = compareTerms(
    { ...brief, brandCategory: undefined },
    creator,
    now,
    true,
  );
  assert.equal(unknown.blocked, undefined);
  assert.equal(unknown.recommended, false);
  const checked = { ...brief, banner, requireObs: true, requireWitness: true };
  assert.match(
    compareTerms(checked, { ...creator, placements: [] }, now, true).blocked!,
    /banners/,
  );
  assert.match(
    compareTerms(checked, creator, now, true).blocked!,
    /Independent verification/,
  );
  assert.equal(
    compareTerms(checked, { ...creator, witnessReady: true }, now, true)
      .recommended,
    true,
  );
  assert.match(compareTerms(brief, creator, now, false).blocked!, /Paid/);
  const unpaid = { ...creator, amount: 0, paidEligible: false };
  assert.match(compareTerms(brief, unpaid, now, true).blocked!, /Paid/);
  const free = { ...brief, amount: 0 };
  assert.equal(compareTerms(free, unpaid, now, true).recommended, true);
  assert.equal(compareTerms(free, creator, now, true).recommended, false);
  assert.equal(
    compareTerms(free, { ...creator, amount: 0 }, now, false).recommended,
    true,
  );
});

test("Rank audience and per-spot budget together, leave missing fields unknown and use future openings only", () => {
  const later = new Date(now + 180000).toISOString();
  const next = new Date(now + 120000).toISOString();
  const past = new Date(now - 1000).toISOString();
  const rated = (values: Partial<Creator>) =>
    compareTerms(brief, { ...host, ...values }, now, true);
  const fit = rated({ availability: [past, later, next] });
  const slow = rated({ availability: [later] });
  const noTime = rated({ availability: [past] });
  const mismatch = rated({ language: "Japanese" });
  const over = rated({ amount: 9 });
  const conflict = rated({ excludedCategories: ["Technology"] });
  const sparse = rated({ targetAudience: emptyAudience() });
  assert.equal(fit.next, next);
  assert.equal(noTime.next, undefined);
  assert.equal(mismatch.recommended, false);
  assert.deepEqual(sparse.fit.unknown, ["Interests"]);
  assert.deepEqual(
    [conflict, sparse, over, slow, noTime, fit, mismatch].sort(
      recommendationOrder,
    ),
    [fit, slow, noTime, sparse, over, mismatch, conflict],
  );
  const noEvidence = compareTerms(
    { ...brief, category: "Any", language: "Any" },
    { ...host, targetAudience: emptyAudience() },
    now,
    true,
  );
  assert.equal(noEvidence.fit.score, null);
  assert.equal(noEvidence.recommended, false);
});

test("A private creator sees the same recommendations using their own channel settings", () => {
  const board: PartnerBoard = {
    actor: host.handle,
    profile: { ...host, listed: false },
    creators: [],
    payments: true,
    externalPayer: false,
    witnessReady: true,
    campaigns: [brief],
    deals: [],
    profileRevision: 1,
  };
  const channel = {
    handle: host.handle,
    revision: 1,
    page: defaultPage(host.name),
  };
  channel.page.bannerSlots = ["lower"];
  const advert = { ...brief, banner, requireObs: true, requireWitness: true };
  assert.deepEqual(
    compareTerms(advert, ownTerms(board, channel)!, now, true),
    compareTerms(advert, { ...host, witnessReady: true }, now, true),
  );
  assert.equal(ownTerms(board, { ...channel, handle: "different" }), undefined);
  channel.page.paused = true;
  assert.match(
    compareTerms(brief, ownTerms(board, channel)!, now, true).blocked!,
    /requests are off/,
  );
});

test("Shortlists survive reloads, partition guest and account handles, tolerate corrupt or unavailable browser storage", () => {
  const data = new Map<string, string>();
  const store = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  };
  assert(saveShortlist(null, ["host"], store));
  assert(saveShortlist("guest", ["alpha"], store));
  assert.deepEqual(readShortlist(null, store), ["host"]);
  assert.deepEqual(readShortlist("guest", store), ["alpha"]);
  assert.deepEqual(readShortlist("another", store), []);
  data.set(
    shortlistKey("guest"),
    JSON.stringify(["alpha", "guest", "../bad", "alpha", {}, null, "beta"]),
  );
  assert.deepEqual(readShortlist("guest", store), ["alpha", "beta"]);
  data.set(shortlistKey("guest"), "{");
  assert.deepEqual(readShortlist("guest", store), []);
  assert(saveShortlist("guest", [], store));
  assert(!data.has(shortlistKey("guest")));
  assert.deepEqual(readShortlist(null, store), ["host"]);
  const fail = () => {
    throw Error("Storage blocked");
  };
  const blocked = { getItem: fail, setItem: fail, removeItem: fail };
  assert.deepEqual(readShortlist("guest", blocked), []);
  assert.equal(saveShortlist("guest", ["host"], blocked), false);
});
