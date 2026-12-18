import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ticket } from "../shared/channel.ts";
import { playbackReport } from "../src/sponsorReport.ts";

const pledge = {
  amount: 5,
  status: "paid",
  hash: "0x" + "4".repeat(64),
} as const;
const ticket: Ticket = {
  id: crypto.randomUUID(),
  roomId: crypto.randomUUID(),
  status: "accepted",
  roomStatus: "paid",
  created: "2026-12-13T16:25:00.000Z",
  handle: "turntable",
  input: {
    name: "Brand",
    message: "Private producer note",
    amount: 5,
    kind: "sponsor",
    banner: { placement: "corner", asset: "f".repeat(64) },
    requireObs: true,
  },
  seconds: 15,
  receipt: pledge,
  report: { observedMs: 13500, obsMs: 12000, streamMs: 11250, seconds: 15 },
};

test("a viewer's report requires the matched Fiber receipt for a paid amount", () => {
  const valid = playbackReport(ticket);
  assert.equal(valid?.status, "paid");
  assert.equal(valid?.settledTestCkb, 5);
  assert.equal(valid?.receipt?.hash, pledge.hash);
  assert.equal(valid?.network, "local Fiber devnet");
  assert.equal(
    playbackReport({ ...ticket, externalPayer: true, fiberNetwork: "pudge" })
      ?.network,
    "CKB testnet Pudge",
  );
  for (const receipt of [
    undefined,
    { ...pledge, amount: 4 },
    { ...pledge, hash: "" },
  ]) {
    const report = playbackReport({ ...ticket, receipt });
    assert.equal(report?.status, "unverified");
    assert.equal(report?.settledTestCkb, null);
    assert.equal(report?.receipt, undefined);
  }
  const cancelled = playbackReport({ ...ticket, roomStatus: "cancelled" });
  assert.equal(cancelled?.status, "cancelled");
  assert.equal(cancelled?.settledTestCkb, 0);
  assert.equal(cancelled?.receipt, undefined);
});

test("effect reports preserve per-scene measurements and apply whole-millisecond thresholds", () => {
  const mask = {
    stageId: "cat",
    kind: "mask" as const,
    requiredMs: 3000,
    observedMs: 3000,
  };
  const wheel = {
    stageId: "spin",
    kind: "wheel" as const,
    requiredMs: 4500,
    observedMs: 4499,
  };
  const sample: Ticket = {
    ...ticket,
    input: { kind: "challenge", name: "Fan", message: "Hi", amount: 5 },
    roomStatus: "cancelled",
    report: { seconds: 30, observedMs: 30000, effects: [mask, wheel] },
  };
  const failed = playbackReport(sample);
  assert.deepEqual(failed?.browserPlayback.effects, [mask, wheel]);
  assert.equal(failed?.threshold.visibilityMet, true);
  assert.equal(failed?.threshold.effectsMet, false);
  assert.equal(failed?.settledTestCkb, 0);
  wheel.observedMs++;
  assert.equal(playbackReport(sample)?.threshold.effectsMet, true);
  assert.equal(playbackReport(ticket)?.threshold.effectsMet, undefined);
  const video = playbackReport({
    ...ticket,
    input: { ...sample.input, kind: "video" },
  });
  assert.match(video!.measurement, /YouTube playback is free/);
});

test("external sponsor reports explain receiver-only confirmation and omit payment instructions", () => {
  const external: Ticket = {
    ...ticket,
    externalPayer: true,
    externalInvoice: { hash: pledge.hash, address: "fibdPrivate" },
  };
  const report = playbackReport(external);
  assert.equal(report?.status, "paid");
  assert.equal(report?.externalPayer, true);
  assert.equal(report?.settledTestCkb, 5);
  assert.match(report?.paymentEvidence ?? "", /only the receiving invoice/);
  assert.doesNotMatch(
    JSON.stringify(report),
    /fibdPrivate|externalInvoice|Success|Failed/,
  );
  const incomplete = playbackReport({ ...external, receipt: undefined });
  assert.equal(incomplete?.status, "unverified");
  assert.equal(incomplete?.settledTestCkb, null);
});

test("sponsor JSON distinguishes submission, start and first visible time without inferring old measurements", () => {
  const startedAt = "2026-12-13T16:25:22.287Z";
  const firstVisibleAt = "2026-12-13T16:25:25.523Z";
  const data = playbackReport({
    ...ticket,
    report: { ...ticket.report!, startedAt, firstVisibleAt },
  });
  assert.equal(data?.submittedAt, ticket.created);
  assert.equal(data?.startedAt, startedAt);
  assert.equal(data?.firstVisibleAt, firstVisibleAt);
  assert.match(data!.measurement, /95%/);
  assert.doesNotMatch(
    JSON.stringify(playbackReport(ticket)),
    /startedAt|firstVisibleAt/,
  );
});

test("active OBS time includes streaming and cannot replace it for a required spot", () => {
  const met = playbackReport(ticket);
  assert.equal(met?.threshold.requiredMs, 11250);
  assert.equal(met?.threshold.streamMet, true);
  for (const streamMs of [undefined, 0, 11249]) {
    const short = playbackReport({
      ...ticket,
      roomStatus: "cancelled",
      receipt: undefined,
      report: { seconds: 15, observedMs: 15000, obsMs: 15000, streamMs },
    });
    assert.equal(short?.threshold.requireObs, true);
    assert.equal(short?.threshold.visibilityMet, true);
    assert.equal(short?.threshold.streamMet, false);
    assert.equal(short?.browserPlayback.streamMs, streamMs);
    assert.equal(short?.browserPlayback.obsMs, 15000);
  }
  const optional = playbackReport({
    ...ticket,
    input: { ...ticket.input, requireObs: undefined },
    report: { seconds: 15, observedMs: 15000, obsMs: 15000, streamMs: 0 },
  });
  assert.equal(optional?.threshold.requireObs, false);
  assert.equal(optional?.threshold.streamMet, undefined);
  assert.equal(optional?.browserPlayback.streamMs, 0);
});

test("the separate feed cannot be replaced by visible or streaming time", () => {
  const strict: Ticket = {
    ...ticket,
    input: { ...ticket.input, requireWitness: true },
    roomStatus: "cancelled",
    receipt: undefined,
  };
  for (const witnessMs of [undefined, 0, 11249, 11250]) {
    const report = { ...ticket.report!, witnessMs, feed: "private-feed" };
    const proof = playbackReport({ ...strict, report });
    assert.equal(proof?.witnessMs, witnessMs ?? null);
    assert.equal(proof?.threshold.requireWitness, true);
    assert.equal(
      proof?.threshold.witnessMet,
      witnessMs == null ? null : witnessMs >= 11250,
    );
    assert.equal(proof?.threshold.streamMet, true);
    assert.equal(proof?.threshold.visibilityMet, true);
    assert.equal(proof?.status, "cancelled");
    assert.doesNotMatch(JSON.stringify(proof), /private-feed/);
    assert.match(proof?.measurement ?? "", /separate video feed/);
    assert.match(proof?.measurement ?? "", /audience reach/);
  }
  const noStream = playbackReport({
    ...strict,
    report: { ...ticket.report!, streamMs: 0, witnessMs: 11250 },
  });
  assert.equal(noStream?.threshold.streamMet, false);
  assert.equal(noStream?.threshold.witnessMet, true);
  const original = playbackReport(ticket);
  assert.equal(original?.threshold.requireWitness, false);
  assert.equal(original?.threshold.witnessMet, undefined);
  assert.equal(original?.witnessMs, undefined);
});

test("the public report excludes private fields and free rehearsals", () => {
  const data = JSON.stringify(playbackReport(ticket));
  assert(!data.includes(ticket.id));
  assert(!data.includes(ticket.input.message));
  assert(data.includes(ticket.input.banner!.asset));
  assert.equal(playbackReport({ ...ticket, trial: true }), null);
  assert.equal(
    playbackReport({
      ...ticket,
      input: { ...ticket.input, amount: 0, requireObs: undefined },
    }),
    null,
  );
  assert.equal(playbackReport({ ...ticket, roomStatus: "settling" }), null);
  const music = playbackReport({
    ...ticket,
    input: {
      name: "Fan",
      kind: "music",
      message: "",
      amount: 5,
      source: "https://radio.example.com/live",
    },
    report: { seconds: 15, observedMs: 15000, audioMs: 11249 },
    roomStatus: "cancelled",
    receipt: undefined,
  });
  assert.equal(music?.threshold.audioMet, false);
  assert(!JSON.stringify(music).includes("radio.example.com"));
});
