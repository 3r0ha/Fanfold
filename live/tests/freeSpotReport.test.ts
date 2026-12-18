import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ticket } from "../shared/channel.ts";
import { freeSpotResult } from "../src/freeSpotReport.ts";
import { playbackReport } from "../src/sponsorReport.ts";

const startedAt = "2026-12-14T16:23:54.000Z";
const firstVisibleAt = "2026-12-14T16:23:57.077Z";
const ticket: Ticket = {
  status: "accepted",
  roomStatus: "complete",
  created: "2026-12-14T16:23:42.000Z",
  seconds: 12,
  id: "private-ticket",
  roomId: "private-room",
  handle: "private-channel",
  input: {
    kind: "sponsor",
    name: "private-brand",
    message: "private-note",
    amount: 0,
    banner: { placement: "corner", asset: "b".repeat(64) },
  },
  report: {
    startedAt,
    firstVisibleAt,
    seconds: 12,
    observedMs: 11123,
    streamMs: 10891,
  },
};

test("a free report retains exact visibility, timestamps and OBS time and exports only playback measurements", () => {
  const result = freeSpotResult({
    ...ticket,
    reason: "private-cancellation",
    externalInvoice: { address: "private-address", hash: "private-hash" },
    receipt: { hash: "private-hash", amount: 1, status: "paid" },
  });
  assert.equal(result?.title, "Spot finished");
  assert(result.data);
  const output = JSON.parse(JSON.stringify(result.data));
  assert.deepEqual(output, {
    placement: "free",
    status: "complete",
    startedAt,
    firstVisibleAt,
    seconds: 12,
    observedMs: 11123,
    streamMs: 10891,
    measurement: result.data.measurement,
  });
  assert.match(output.measurement, /cannot verify audience reach/);
  assert.equal(playbackReport(ticket), null);
});

test("cancelled bookings keep partial measurements without implying completion", () => {
  const cancelled = freeSpotResult({ ...ticket, roomStatus: "cancelled" });
  assert.equal(cancelled?.title, "Booking cancelled");
  assert.equal(cancelled.data?.status, "cancelled");
  assert.equal(cancelled.data?.observedMs, 11123);
  const stopped = freeSpotResult({
    ...ticket,
    roomStatus: "cancelled",
    report: undefined,
  });
  assert.equal(stopped?.title, "Booking cancelled");
  assert.equal(stopped.data, null);
});

test("missing and zero visible time are distinct, with no manufactured start times", () => {
  const missing = freeSpotResult({ ...ticket, report: undefined });
  assert.equal(missing?.title, "Spot ended");
  assert.equal(missing.data, null);
  const empty = freeSpotResult({
    ...ticket,
    report: {
      seconds: 12,
      observedMs: 0,
      firstVisibleAt,
      startedAt: "invalid",
    },
  });
  assert.equal(empty?.title, "No visible time recorded");
  assert.equal(empty.data?.observedMs, 0);
  assert.equal(empty.data?.startedAt, undefined);
  assert.equal(empty.data?.firstVisibleAt, undefined);
  assert.equal(empty.data?.streamMs, undefined);
  for (const observedMs of [NaN, -1, 12001, 10.5])
    assert.equal(
      freeSpotResult({ ...ticket, report: { seconds: 12, observedMs } })?.data,
      null,
    );
  assert.equal(
    freeSpotResult({ ...ticket, report: { seconds: 90, observedMs: 1000 } })
      ?.data,
    null,
  );
});

test("the free spot result excludes paid campaigns, trials, other requests and active bookings", () => {
  for (const change of [
    { input: { ...ticket.input, amount: 7 } },
    { input: { ...ticket.input, kind: "music" } },
    { roomStatus: "paid" },
    { roomStatus: "playing" },
    { roomStatus: "funding" },
    { roomStatus: "ready" },
    { status: "rejected" },
    { trial: true },
  ] satisfies Partial<Ticket>[])
    assert.equal(freeSpotResult({ ...ticket, ...change }), null);
});
