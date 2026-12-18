import { test } from "node:test";
import assert from "node:assert/strict";
import { WITNESS_FRESH_MS } from "../shared/partners.ts";
import { feedStatus, needsFeedCheck } from "../src/feedStatus.ts";
import type { Deal } from "../shared/partners.ts";

test("a cached operator signal expires even when the network stops responding", () => {
  const start = 10_000;
  assert.equal(
    feedStatus("recent", start, start + WITNESS_FRESH_MS - 1),
    "recent",
  );
  assert.equal(
    feedStatus("recent", start, start + WITNESS_FRESH_MS),
    "unknown",
  );
  assert.equal(feedStatus("recent", start, start - 1), "unknown");
  assert.equal(feedStatus(undefined, start, start), "unknown");
  for (const value of ["stale", "missing", "disabled", "unknown"] as const)
    assert.equal(feedStatus(value, start, start), value);
});

test("pre-show warnings stop once the actual banner can be measured", () => {
  const check = (status: string, roomStatus?: string) =>
    needsFeedCheck({
      status,
      ticket: { status: "accepted", roomStatus },
    } as Deal);
  assert.ok(check("booked"));
  assert.ok(check("started", "funding"));
  assert.ok(check("started", "ready"));
  for (const state of ["playing", "settling", "paid", "cancelled", "complete"])
    assert.equal(check("started", state), false);
  assert.equal(check("negotiating"), false);
});
