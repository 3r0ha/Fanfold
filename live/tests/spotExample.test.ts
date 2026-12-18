import assert from "node:assert/strict";
import { test } from "node:test";
import { requiredMs } from "../shared/playback.ts";
import {
  qualifies,
  sampleSeconds,
  sampleThreshold,
  sampleVisibleMs,
} from "../src/spotExample.ts";

test("the landing page and sample negotiation use the production visibility boundary", () => {
  const boundary = requiredMs(sampleSeconds);
  assert.equal(sampleThreshold, boundary);
  assert.equal(qualifies(sampleVisibleMs), true);
  assert.equal(qualifies(boundary - 250), false);
  assert.equal(qualifies(boundary - 1), false);
  assert.equal(qualifies(boundary), true);
  assert.equal(qualifies(sampleSeconds * 1000), true);
});

test("missing and impossible playback never qualify in the sample", () => {
  for (const ms of [NaN, Infinity, -1, 0, sampleSeconds * 1000 + 1])
    assert.equal(qualifies(ms), false);
});
