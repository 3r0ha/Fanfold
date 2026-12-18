import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ticket } from "../shared/channel.ts";
import {
  earlyStart,
  loadHostDeal,
  matchingSpot,
  spotHost,
} from "../src/hostDeal.ts";

const owner = "radio";
const room = { owner, ticket: true, mode: "sponsor", sponsor: "" } as const;
const scheduledAt = "2026-12-14T16:42:54.000Z";
const roomId = crypto.randomUUID();
const ticket: Ticket = {
  id: crypto.randomUUID(),
  roomId,
  handle: owner,
  input: { kind: "sponsor", name: "Brand", message: "Our event", amount: 5 },
  created: scheduledAt,
  seconds: 15,
  status: "accepted",
};
const deal = {
  id: ticket.id,
  creator: owner,
  ticket,
  scheduledAt,
  status: "started" as const,
  proposedTime: { at: "2026-12-16T17:00:00.000Z", by: "brand" },
  messages: [{ by: "brand", at: scheduledAt, note: "Private instructions" }],
};
const board = { actor: owner, deals: [deal] };

test("only private Host can look up an owned paid or free sponsor request", () => {
  assert.equal(spotHost(room, "host", owner), owner);
  assert.equal(
    spotHost({ ...room, mode: "free", sponsor: "Brand" }, "host", owner),
    owner,
  );
  for (const role of ["view", "sponsor", "overlay"] as const)
    assert.equal(spotHost(room, role, owner), undefined);
  assert.equal(spotHost(room, "host"), undefined);
  assert.equal(spotHost(room, "host", "someone"), undefined);
  assert.equal(spotHost({ ...room, owner: "demo" }, "host", "demo"), undefined);
  for (const other of [
    { ticket: false },
    { replay: true },
    { alertKind: "mask" },
    { donation: true },
    { messageTrial: true },
    { mode: "crowd" },
    { mode: "free" },
  ] as const)
    assert.equal(spotHost({ ...room, ...other }, "host", owner), undefined);
});

test("a private shortcut requires the exact deal, creator, account and room", () => {
  assert.deepEqual(matchingSpot(board, owner, roomId), {
    id: deal.id,
    scheduledAt,
  });
  assert.equal(
    matchingSpot({ ...board, actor: null }, owner, roomId),
    undefined,
  );
  assert.equal(
    matchingSpot({ ...board, actor: "brand" }, owner, roomId),
    undefined,
  );
  assert.equal(matchingSpot(board, owner, "different"), undefined);
  for (const mismatch of [
    { creator: "another" },
    { status: "booked" },
    { ticket: undefined },
    { ticket: { ...ticket, id: "another" } },
    { ticket: { ...ticket, trial: true } },
    { ticket: { ...ticket, handle: "another" } },
    { ticket: { ...ticket, input: { ...ticket.input, kind: "message" } } },
  ] as const)
    assert.equal(
      matchingSpot(
        { ...board, deals: [{ ...deal, ...mismatch }] },
        owner,
        roomId,
      ),
      undefined,
    );
});

test("Host shows the operator feed only when the current request requires that check", () => {
  const connected = { ...deal, witnessFeed: "recent" as const };
  assert.equal(
    matchingSpot({ actor: owner, deals: [connected] }, owner, roomId)
      ?.witnessFeed,
    undefined,
  );
  const verifiedSpot = {
    ...deal,
    ticket: {
      ...ticket,
      input: { ...ticket.input, requireWitness: true as const },
    },
  };
  assert.equal(
    matchingSpot({ actor: owner, deals: [verifiedSpot] }, owner, roomId)
      ?.witnessFeed,
    "unknown",
  );
  assert.equal(
    matchingSpot(
      { actor: owner, deals: [{ ...verifiedSpot, witnessFeed: "stale" }] },
      owner,
      roomId,
    )?.witnessFeed,
    "stale",
  );
});

test("unscheduled deals keep the link without displaying unconfirmed or invalid times", () => {
  for (const at of [undefined, "invalid"])
    assert.deepEqual(
      matchingSpot(
        { ...board, deals: [{ ...deal, scheduledAt: at }] },
        owner,
        roomId,
      ),
      { id: deal.id, scheduledAt: undefined },
    );
});

test("manual start warns only while early and ready, consistent with the final receipt", () => {
  const at = Date.parse(scheduledAt);
  const now = at - 19 * 60_000;
  assert.equal(earlyStart(scheduledAt, "ready", now), "19m early");
  assert.equal(earlyStart(scheduledAt, "ready", at - 500), "1s early");
  for (const time of [at - 499, at, at + 60_000])
    assert.equal(earlyStart(scheduledAt, "ready", time), undefined);
  for (const status of [
    "funding",
    "playing",
    "settling",
    "complete",
    "paid",
    "cancelled",
  ] as const)
    assert.equal(earlyStart(scheduledAt, status, now), undefined);
  assert.equal(earlyStart(undefined, "ready", now), undefined);
});

test("one same-origin lookup retains no partner messages or ticket details", async (t) => {
  const request = t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      assert.equal(path, "/api/partners");
      assert.equal(init.credentials, "same-origin");
      assert.equal(init.cache, "no-store");
      return Response.json(board);
    },
  );
  const controller = new AbortController();
  assert.deepEqual(await loadHostDeal(owner, roomId, controller.signal), {
    id: deal.id,
    roomId,
    owner,
    scheduledAt,
    offset: 0,
  });
  assert.equal(request.mock.callCount(), 1);
});

test("a temporary failure retries only the schedule read, never playback", async (t) => {
  let attempts = 0;
  const request = t.mock.method(globalThis, "fetch", async () => {
    if (++attempts === 1) return new Response(null, { status: 503 });
    return Response.json(board);
  });
  const signal = new AbortController().signal;
  const booking = await loadHostDeal(owner, roomId, signal);
  assert.equal(booking?.scheduledAt, scheduledAt);
  assert.equal(request.mock.callCount(), 2);
  for (const {
    arguments: [path, init],
  } of request.mock.calls) {
    assert.equal(path, "/api/partners");
    assert.equal(init?.method ?? "GET", "GET");
  }
});

test("Host stops after two failed reads and respects account changes and aborts", async (t) => {
  const controller = new AbortController();
  const request = t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("Offline");
  });
  await assert.rejects(
    loadHostDeal(owner, roomId, controller.signal),
    /Offline/,
  );
  assert.equal(request.mock.callCount(), 2);
  request.mock.mockImplementation(
    async () => new Response(null, { status: 403 }),
  );
  assert.equal(await loadHostDeal(owner, roomId, controller.signal), undefined);
  assert.equal(request.mock.callCount(), 3);
  request.mock.mockImplementation(async () => {
    controller.abort();
    throw new Error("Left Host");
  });
  assert.equal(await loadHostDeal(owner, roomId, controller.signal), undefined);
  assert.equal(request.mock.callCount(), 4);
});
