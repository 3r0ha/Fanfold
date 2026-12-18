import assert from "node:assert/strict";
import { test } from "node:test";
import { spotTiming } from "../src/spotTiming.ts";

test("spot timing compares actual intro start in UTC to the agreed time", () => {
  const start = "2026-12-14T16:23:54.000Z";
  assert.equal(spotTiming("2026-12-14T16:42:54.000Z", start), "19m early");
  assert.equal(spotTiming("2026-12-13T15:22:51Z", start), "1d 1h 1m 3s late");
  assert.equal(spotTiming("2026-12-14T21:23:54+05:00", start), "On time");
  assert.equal(spotTiming("2026-12-14T16:23:54.801Z", start), "1s early");
  assert.equal(spotTiming("2026-12-14T16:23:53.695Z", start), "On time");
});

test("missing or malformed timing data never implies that a spot ran on time", () => {
  const start = "2026-12-14T16:23:54.000Z";
  assert.equal(spotTiming(undefined, start), undefined);
  assert.equal(spotTiming(start, undefined), undefined);
  assert.equal(spotTiming("bad", start), undefined);
  assert.equal(spotTiming(start, "bad"), undefined);
});
