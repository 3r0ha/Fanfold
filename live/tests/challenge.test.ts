import { test } from "node:test";
import assert from "node:assert/strict";
import { routeChallenge } from "../shared/challenge.ts";
import { examples } from "../shared/examples.ts";
import { masks, newPart } from "../shared/masks.ts";
import { PageSchema, defaultPage, type Ticket } from "../shared/channel.ts";
import { buildRequest } from "../shared/buildRequest.ts";
import { simulate, validateScenario, type Event } from "../shared/scenario.ts";

function show(name: string) {
  const found = examples.find((s) => s.name === name);
  assert(found);
  return structuredClone(found);
}

test("a paid viewer challenge keeps the interactive show, then times just one final card", () => {
  const page = { ...defaultPage("Tess"), challenge: show("Summit rush") };
  const ticket: Ticket = {
    id: crypto.randomUUID(),
    handle: "tess",
    status: "pending",
    created: "",
    seconds: 30,
    input: {
      kind: "challenge",
      name: "Rae",
      message: "Try {score}!",
      amount: 1,
    },
  };
  const linked = buildRequest(ticket, page);
  assert.equal(linked.stages.length, page.challenge.stages.length + 2);
  assert.equal(linked.stages.filter((s) => s.mode === "win").length, 1);
  assert.equal(
    page.challenge.stages.find((s) => s.id === "landed")?.mode,
    "win",
  );
  const timeout = { type: "timeout" } as const;
  const path: Event[] = [
    timeout,
    ...Array(3).fill({ type: "choose", index: 0 }),
    ...Array(12).fill({ type: "tap" }),
    { type: "choose", index: 0 },
  ];
  assert.equal(simulate(linked, path).stageId, "landed");
  assert.equal(simulate(linked, [...path, timeout]).outcome, "active");
  assert.equal(simulate(linked, [...path, timeout, timeout]).outcome, "win");
  const loss = simulate(linked, [timeout, timeout]);
  assert.equal(loss.outcome, "cancel");
  assert(!loss.trace.includes("request_finish"));
  for (const card of [linked.stages[0], linked.stages.at(-1)!]) {
    assert(card.layers.some((l) => l.text === "Try ｛score｝!"));
  }
});

test("a paid challenge keeps the wheel and original ending effects before its own final card", () => {
  const page = { ...defaultPage("Tess"), challenge: show("Spin cycle") };
  const ending = page.challenge.stages.find((s) => s.mode === "win")!;
  ending.mask = masks[0].mask;
  ending.video = { youtube: "M7lc1UVf-VE", start: 5, end: 6, muted: true };
  PageSchema.parse(page);
  const linked = routeChallenge(page.challenge, 1, 15);
  assert.deepEqual(linked.stages[1], page.challenge.stages[0]);
  const prior = linked.stages.find((s) => s.id === ending.id)!;
  assert.equal(prior.mode, "timer");
  assert.deepEqual(prior.mask, ending.mask);
  assert.deepEqual(prior.video, ending.video);
  const card = linked.stages.at(-1)!;
  assert.equal(prior.choices[0].to, card.id);
  assert.equal(card.mode, "win");
  assert.equal(card.seconds, 15);
  assert.equal(card.mask, undefined);
  assert.equal(card.video, undefined);
});

test("paid challenge publication catches incomplete masks on any branch", () => {
  const page = { ...defaultPage("Tess"), challenge: show("Spin cycle") };
  const branch = page.challenge.stages[1];
  branch.mask = { parts: [] };
  assert.throws(() => PageSchema.parse(page), /empty mask/);
  branch.mask.parts.push(newPart("image"));
  assert.throws(() => PageSchema.parse(page), /sticker without an image/);
  assert.throws(
    () => routeChallenge(page.challenge, 1, 15),
    (error: Error) => error.message.includes(branch.id),
  );
  page.offers.find((o) => o.kind === "challenge")!.amount = 0;
  PageSchema.parse(page);
});

test("incompatible public challenge snapshots fail at the time of publishing", () => {
  assert.throws(() => routeChallenge(show("Needle drop"), 0, 15), /one track/);
  const scene = show("Moonbrew");
  const copy = routeChallenge(scene, 1, 7);
  assert.deepEqual(copy.variables, scene.variables);
  scene.stages[0].choices[0].to = "unknown";
  assert.throws(() => routeChallenge(scene, 0, 15), /Unknown destination/);
});

test("request wrapper preserves creator stage IDs, even when they collide with wrapper defaults", () => {
  const show = {
    name: "Test",
    description: "A show",
    accent: "#eeeeee",
    stages: ["request_intro", "request_finish"].map((id, i) => ({
      id,
      title: "Original",
      prompt: "Test",
      seconds: 4,
      target: 1,
      layers: [],
      sound: "none",
      mode: i ? "win" : "timer",
      choices: i ? [] : [{ label: "Next", to: "request_finish" }],
    })),
  };
  const linked = routeChallenge(validateScenario(show), 1, 8);
  assert.deepEqual(
    linked.stages.map((s) => s.id),
    ["request_intro1", "request_intro", "request_finish", "request_finish1"],
  );
});
