import assert from "node:assert/strict";
import { test } from "node:test";
import { alertSettings } from "../shared/alerts.ts";
import { defaultPage } from "../shared/channel.ts";
import { messageVoice, quickAmounts } from "../src/donationAmounts.ts";
import { messageStage, viewerName } from "../src/requestReview.ts";

function channel() {
  const page = defaultPage("Host");
  page.alerts = {
    ...alertSettings(page),
    voiceMinimum: 12,
    variants: [
      { minimum: 100, accent: "#345678", sound: "none" },
      { minimum: 12, accent: "#123456", sound: "win" },
      { minimum: 5, accent: "#234567", sound: "drum" },
      { minimum: 25, accent: "#456789", sound: "pluck" },
    ],
  };
  return page;
}

test("quick amounts merge overlapping thresholds, keep the minimum and leave the channel untouched", () => {
  const page = channel();
  const original = structuredClone(page);
  const options = quickAmounts(page, page.offers[0], "Jo", "");
  assert.deepEqual(
    options.map((o) => o.amount),
    [1, 5, 12, 25, 100],
  );
  assert.equal(options.filter((o) => o.startsVoice).length, 1);
  assert.equal(options[2].startsVoice, true);
  assert.equal(options[2].variant?.sound, "win");
  const stage = messageStage(page, "Jo", "Hello", 12, false);
  assert.equal(
    stage?.layers.find((layer) => layer.plate)?.plate?.tint,
    options[2].variant?.accent,
  );
  assert(stage?.announcement);
  assert.deepEqual(page, original);
});

test("only reachable message thresholds become shortcuts, even at the limits", () => {
  const page = channel();
  page.alerts!.voiceMinimum = 9;
  const amounts = (amount: number) =>
    quickAmounts(page, { kind: "message", amount }, "Jo", "Hi").map(
      (o) => o.amount,
    );
  assert.deepEqual(amounts(1), [1, 5, 9, 12, 25, 100]);
  assert.deepEqual(amounts(10), [10, 12, 25, 100]);
  const [base] = quickAmounts(page, { kind: "message", amount: 10 }, "Jo", "");
  assert(base.startsVoice);
  assert.equal(base.variant?.sound, "drum");
  assert.deepEqual(amounts(90), [90, 100]);
  assert.deepEqual(amounts(100), []);
  assert.deepEqual(amounts(0), []);
  for (const kind of ["sponsor"] as const) {
    const offer = page.offers.find((o) => o.kind === kind)!;
    assert.deepEqual(quickAmounts(page, offer, "Jo", ""), []);
  }
  assert.deepEqual(
    quickAmounts(page, { kind: "video", amount: 3 }, "Jo", "Hi"),
    quickAmounts(page, { kind: "message", amount: 3 }, "Jo", "Hi"),
  );
  assert(
    quickAmounts(page, { kind: "video", amount: 3 }, "Jo", "").every(
      (o) => !o.startsVoice,
    ),
  );
  for (const kind of ["music", "challenge", "mask"] as const) {
    const options = quickAmounts(page, { kind, amount: 3 }, "Jo", "Hi");
    assert.deepEqual(
      options.map((o) => o.amount),
      [3, 6, 15],
    );
    assert(options.every((o) => !o.variant && !o.startsVoice));
  }
});

test("voice shortcuts follow the public name and never suggest paying past a filter", () => {
  const page = channel();
  const settings = page.alerts!;
  settings.voiceMinimum = 9;
  const options = (name: string, text: string) =>
    quickAmounts(page, page.offers[0], name, text);
  const name = "go go go go go";
  const hidden = viewerName(name, true);
  assert.equal(messageVoice(page, name, ""), "filtered");
  assert.equal(messageVoice(page, hidden, ""), 9);
  assert(!options(name, "Hello").some((o) => o.startsVoice));
  assert(options(hidden, "Hello").some((o) => o.startsVoice && o.amount === 9));
  for (const text of ["https://example.com", "go\ngo go go go"]) {
    assert.equal(messageVoice(page, hidden, text), "filtered");
    const choices = options(hidden, text);
    assert(!choices.some((o) => o.startsVoice || o.amount === 9));
    assert(choices.some((o) => o.variant?.sound === "drum"));
    assert.equal(
      messageStage(page, hidden, text, 100, false)?.announcement,
      undefined,
    );
  }
  settings.voice = "message";
  assert.equal(messageVoice(page, name, "Hello"), 9);
  settings.skipSpam = false;
  assert.equal(messageVoice(page, name, name), 9);
  settings.voice = "off";
  assert.equal(messageVoice(page, hidden, "Hello"), "off");
  assert(
    !options(hidden, "Hello").some((o) => o.startsVoice || o.amount === 9),
  );
});
