import { test } from "node:test";
import assert from "node:assert/strict";
import { alertDesignPresets } from "../shared/alertDesign.ts";
import {
  rehearse,
  rehearsalPage,
  limit,
  minimum,
} from "../shared/rehearsal.ts";
import { messageStage } from "../src/requestReview.ts";
import record from "../docs/message-runs.json" with { type: "json" };

test("public rehearsal uses all real alert presets, the sender and exact slot duration", () => {
  assert.equal(limit, record.durationMs);
  assert.equal(minimum, record.requiredMs);
  for (const p of alertDesignPresets) {
    const channel = rehearsalPage(p.name);
    const stage = messageStage(
      channel,
      "Mira",
      "One more round for chat?",
      1,
      false,
    );
    assert.ok(stage);
    assert.equal(stage.seconds, 30);
    assert.ok(stage.layers.some((l) => l.text?.includes("Mira · 1 test CKB")));
    assert.ok(stage.layers.some((l) => l.text?.includes("One more round")));
    assert.equal(messageStage(channel, "<", "Invalid", 1, false), undefined);
  }
});
test("public rehearsal requires review, consent, then playback", () => {
  assert.equal(rehearse("compose", "hold"), "compose");
  assert.equal(rehearse("compose", "submit"), "review");
  assert.equal(rehearse("review", "decline"), "declined");
  assert.equal(rehearse("declined", "hold"), "declined");
  assert.equal(rehearse("review", "approve"), "confirm");
  assert.equal(rehearse("confirm", { visibleMs: limit }), "confirm");
  assert.equal(rehearse("confirm", "hold"), "playing");
  assert.equal(rehearse("playing", { visibleMs: minimum }), "settled");
  assert.equal(rehearse("playing", { visibleMs: minimum - 1 }), "released");
  for (const ms of [NaN, Infinity, -1, limit + 1]) {
    assert.equal(rehearse("playing", { visibleMs: ms }), "released");
  }
  for (const r of record.runs)
    assert.equal(
      rehearse("playing", { visibleMs: r.observedMs }),
      r.status === "paid" ? "settled" : "released",
    );
  assert.equal(rehearse("released", { visibleMs: limit }), "released");
  assert.equal(rehearse("released", "reset"), "compose");
});
