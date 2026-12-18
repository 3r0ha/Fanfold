import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PageSchema, defaultPage, type Ticket } from "../shared/channel.ts";
import { buildRequest } from "../shared/buildRequest.ts";
import { publishable, publicationIssue } from "../shared/catalog.ts";
import { LayerSchema, type Layer } from "../shared/scenario.ts";
import { messageStage } from "../src/requestReview.ts";

const shape: Layer = {
  kind: "heart",
  x: 30,
  y: 20,
  size: 18,
  color: "#FFC601",
  motion: "pulse",
};
const layers: Layer[] = [
  { ...shape, kind: "line" },
  { ...shape, kind: "text", text: "Studio Rose" },
  ...Array.from({ length: 6 }, (_, i) => ({
    ...shape,
    x: i * 10 + 15,
    delay: 1.5,
    duration: 3.5,
  })),
];
const message: Ticket = {
  id: randomUUID(),
  handle: "studio",
  created: "",
  status: "pending",
  seconds: 15,
  input: { kind: "message", name: "Nika", message: "Спасибо!", amount: 5 },
};

test("Backdrop is behind the donor, without affecting cue, voice or other requests", () => {
  const page = defaultPage("Studio");
  const baseline = buildRequest(message, page);
  page.messageArt = structuredClone(layers);
  const [cue, card] = buildRequest(message, page).stages;
  assert.deepEqual(cue, baseline.stages[0]);
  assert.deepEqual(card.announcement, baseline.stages[1].announcement);
  assert.deepEqual(card.layers.slice(0, 8), layers);
  assert.deepEqual(
    card.layers
      .slice(8)
      .filter((l) => l.kind === "text")
      .map((l) => l.text),
    ["Nika · 5 test CKB", "Спасибо!"],
  );
  assert.deepEqual(messageStage(page, "Nika", "Спасибо!", 5, false), card);
  assert.deepEqual(
    buildRequest(
      { ...message, input: { ...message.input, kind: "sponsor" } },
      page,
    ),
    buildRequest(
      { ...message, input: { ...message.input, kind: "sponsor" } },
      defaultPage("Studio"),
    ),
  );
  page.messageArt[0].x = 0;
  assert.equal(card.layers[0].x, 30);
});

test("Eight layers leave space for the replay label and all 120 characters", () => {
  const page = { ...defaultPage("Studio"), messageArt: layers };
  for (const body of [
    "界".repeat(120),
    "🎈".repeat(60),
    "e".repeat(22) +
      " " +
      "r".repeat(18) +
      " " +
      "a".repeat(19) +
      " " +
      "s".repeat(25) +
      " " +
      "w".repeat(32),
  ]) {
    const input = { ...message.input, message: body };
    const [, card] = buildRequest({ ...message, input }, page).stages;
    assert(card.layers.length <= 23);
    assert.deepEqual(card.layers.slice(0, 8), layers);
    const copy = card.layers
      .slice(8)
      .filter((l) => l.kind === "text")
      .map((l) => l.text);
    assert.equal(copy[0], "Nika · 5 test CKB");
    assert.equal(
      copy.slice(1).join("").replaceAll(" ", ""),
      body.replaceAll(" ", ""),
    );
  }
});

test("Reject unavailable art, oversized packs, and timing that cuts off even the last half-second", () => {
  const check = (messageArt: unknown) =>
    PageSchema.safeParse({ ...defaultPage("Studio"), messageArt }).success;
  for (const invalid of [
    [],
    [...layers, shape],
    [{ ...shape, asset: "a".repeat(64) }],
    [{ ...shape, hidden: true }],
    [{ ...shape, delay: 14.6 }],
    [{ ...shape, delay: 10, duration: 5.1 }],
    [{ ...shape, action: "stop" }],
  ])
    assert.equal(check(invalid), false);
  assert(check([{ ...shape, delay: 10, duration: 5 }]));
  assert(check([{ ...shape, delay: 14.5 }]));
});

test("Purchased layers survive edits as private studio content, ineligible for catalog and donation page", () => {
  const paid = LayerSchema.parse({ ...shape, sourcePack: randomUUID() });
  const edited = { ...paid, color: "#ABCDEF" };
  assert.equal(publishable(edited), false);
  assert.match(publicationIssue([edited]) ?? "", /Purchased/);
  const page = defaultPage("Studio");
  assert.equal(
    PageSchema.safeParse({ ...page, messageArt: [edited] }).success,
    false,
  );
  const challenge = buildRequest(message, page);
  challenge.stages[0].layers.push(edited);
  assert.equal(PageSchema.safeParse({ ...page, challenge }).success, false);
  assert.equal(publishable(shape), true);
  assert.equal(publicationIssue([shape]), undefined);
});
