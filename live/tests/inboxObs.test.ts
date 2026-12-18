import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ticket } from "../shared/channel.ts";
import { needsBannerCheck, readBannerSignal } from "../src/inboxObs.ts";

const ticket: Ticket = {
  id: "request",
  handle: "studio",
  created: "",
  seconds: 15,
  status: "pending",
  input: {
    kind: "sponsor",
    name: "Brand",
    amount: 5,
    message: "Sponsor",
    requireObs: true,
    banner: { asset: "a".repeat(64), placement: "lower" },
  },
};

test("only pending paid sponsor banners requiring OBS trigger a check", () => {
  assert(needsBannerCheck(ticket));
  for (const status of ["accepted", "withdrawn", "rejected"] as const)
    assert(!needsBannerCheck({ ...ticket, status }));
  assert(!needsBannerCheck({ ...ticket, trial: true }));
  for (const change of [
    { requireObs: undefined },
    { banner: undefined },
    { amount: 0 },
    { kind: "message" },
  ] as const)
    assert(
      !needsBannerCheck({ ...ticket, input: { ...ticket.input, ...change } }),
    );
});

test("a single uncached source check distinguishes active from streaming", async (t) => {
  const counts = { streaming: 0, active: 0, standby: 0, camera: 1, screen: 1 };
  const sourceFeed: typeof globalThis.fetch = async () => Response.json(counts);
  const fetch = t.mock.method(globalThis, "fetch", sourceFeed);
  const signal = new AbortController().signal;
  assert.equal(await readBannerSignal(signal), "missing");
  assert.equal(fetch.mock.callCount(), 1);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, "/api/sources");
  assert.equal(options?.cache, "no-store");
  assert.equal(options?.body, undefined);
  counts.standby = 1;
  assert.equal(await readBannerSignal(signal), "standby");
  counts.active = 2;
  assert.equal(await readBannerSignal(signal), "active");
  counts.streaming = 1;
  assert.equal(await readBannerSignal(signal), "streaming");
});

test("a missing or invalid response cannot imply a live or disconnected source", async (t) => {
  const signal = new AbortController().signal;
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.error(),
  );
  assert.equal(await readBannerSignal(signal), "unavailable");
  fetch.mock.mockImplementation(async () =>
    Response.json({ streaming: "1", active: 1, standby: 0 }),
  );
  assert.equal(await readBannerSignal(signal), "unavailable");
  fetch.mock.mockImplementation(async () => {
    throw new Error("Offline");
  });
  assert.equal(await readBannerSignal(signal), "unavailable");
});
