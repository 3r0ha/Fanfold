import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { mcpHelpers } from "../mcp/helpers.ts";
import { registerVisuals } from "../mcp/visuals.ts";
import { buildRequest } from "../shared/buildRequest.ts";
import { defaultPage, PageSchema } from "../shared/channel.ts";
import { examples } from "../shared/examples.ts";
import { masks, newPart } from "../shared/masks.ts";
import { MaskSchema, validateScenario } from "../shared/scenario.ts";
import { projectColors } from "../src/layerColors.ts";

async function setup(t: TestContext) {
  const server = new McpServer({ name: "visuals", version: "1" });
  const client = new Client({ name: "test", version: "1" });
  registerVisuals(server, mcpHelpers("http://127.0.0.1:4320"));
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  t.after(async () => {
    await client.close();
    await server.close();
  });
  return async (
    name: string,
    args: Record<string, unknown>,
    failure?: RegExp,
  ) => {
    const response = CallToolResultSchema.parse(
      await client.callTool({ name, arguments: args }),
    );
    const [item] = response.content;
    assert.equal(item.type, "text");
    if (failure) {
      assert.ok(response.isError);
      assert.match(item.text, failure);
      return {};
    }
    assert.ok(!response.isError, item.text);
    assert.ok(response.structuredContent);
    assert.deepEqual(JSON.parse(item.text), response.structuredContent);
    return response.structuredContent;
  };
}

test("a compact face mask becomes both a channel request and a scene without changing the source", async (t) => {
  const call = await setup(t);
  const original = defaultPage("Radio");
  const source = examples[0];
  const response = await call("compose_mask", {
    name: "Showtime",
    preset: "Alley cat",
    parts: [
      { kind: "text", text: "LIVE", trigger: "open" },
      { kind: "gem", trigger: "blink", color: "#aafada" },
    ],
    page: original,
    scenario: source,
    stageId: "flip",
  });
  const mask = MaskSchema.parse(response.mask);
  assert.deepEqual(mask.parts.slice(-2), [
    { ...newPart("text"), text: "LIVE", trigger: "open" },
    { ...newPart("gem"), trigger: "blink", color: "#aafada" },
  ]);
  assert.deepEqual(
    mask.parts.slice(0, -2),
    masks.find((m) => m.name === "Alley cat")?.mask.parts,
  );
  const scenario = validateScenario(response.scenario);
  assert.deepEqual(scenario.stages.find((s) => s.id === "flip")?.mask, mask);
  assert.deepEqual(scenario.stages[0], source.stages[0]);
  assert.ok(!source.stages.some((s) => s.mask));
  const page = PageSchema.parse(response.page);
  assert.equal(response.offerEnabled, true);
  assert.deepEqual(original.customMasks, []);
  assert.deepEqual(page.customMasks, [{ name: "Showtime", mask }]);
  const show = buildRequest(
    {
      id: "trial",
      handle: "radio",
      created: new Date(0).toISOString(),
      status: "pending",
      seconds: 15,
      input: {
        kind: "mask",
        name: "Guest",
        amount: 1,
        source: "Showtime",
        message: "",
      },
    },
    page,
  );
  assert.deepEqual(show.stages[1].mask, mask);
});

test("replacing a mask is explicit, preserves its request name and respects a paused offer", async (t) => {
  const call = await setup(t);
  const page = defaultPage("Club");
  for (const offer of page.offers)
    if (offer.kind === "mask") offer.enabled = false;
  page.customMasks.push({ name: "Festival", mask: masks[0].mask });
  const scenario = structuredClone(examples[0]);
  scenario.stages[0].mask = masks[0].mask;
  const args = {
    name: "festival",
    parts: [{ kind: "image", asset: "1".repeat(64) }],
  };
  await call("compose_mask", { ...args, page }, /already exists/);
  await call(
    "compose_mask",
    { ...args, scenario, stageId: "trick" },
    /already has/,
  );
  const output = await call("compose_mask", {
    ...args,
    replace: true,
    page,
    scenario,
    stageId: "trick",
  });
  assert.equal(output.name, "Festival");
  assert.equal(output.offerEnabled, false);
  assert.deepEqual(PageSchema.parse(output.page).customMasks, [
    { name: "Festival", mask: output.mask },
  ]);
  assert.deepEqual(
    validateScenario(output.scenario).stages[0].mask,
    output.mask,
  );
});

test("invalid mask targets, pieces and ambiguous names do not produce a partial draft", async (t) => {
  const call = await setup(t);
  const args = { name: "Finale", parts: [{ kind: "crown" }] };
  await call("compose_mask", { name: "Finale" }, /at least one/);
  await call(
    "compose_mask",
    { ...args, name: "PIT LANE", replace: true },
    /reserved/,
  );
  await call(
    "compose_mask",
    { ...args, preset: "Pit lane", parts: Array(10).fill({ kind: "gem" }) },
    /12 pieces/,
  );
  await call(
    "compose_mask",
    { ...args, parts: [{ kind: "image" }] },
    /image asset/,
  );
  await call(
    "compose_mask",
    { ...args, parts: [{ kind: "crown", text: "unused" }] },
    /kind text/,
  );
  await call("compose_mask", { ...args, stageId: "flip" }, /both/);
  await call(
    "compose_mask",
    { ...args, scenario: examples[0], stageId: "missing" },
    /Unknown scene/,
  );
});

test("one-scene palette swaps are simultaneous and font changes skip locked layers and assets", async (t) => {
  const call = await setup(t);
  const scenario = structuredClone(examples[0]);
  const origin = { x: 10, y: 15, size: 7, color: "#aaaabb" };
  scenario.stages[0].layers = [
    { ...origin, kind: "text", text: "Live", outline: "#FFFFFF" },
    { ...origin, kind: "box", color: "#ffffff" },
    { ...origin, kind: "timer", stroke: 0 },
    { ...origin, kind: "score", locked: true },
    { ...origin, kind: "box", asset: "a".repeat(64) },
  ];
  const scope = { scenario, stageId: "trick" };
  const inspected = await call("style_scenario", scope);
  assert.deepEqual(inspected.scenario, scenario);
  assert.deepEqual(inspected.palette, { "#aaaabb": 2, "#ffffff": 2 });
  const output = await call("style_scenario", {
    ...scope,
    colors: [
      { from: "#AAAABB", to: "#ffffff" },
      { from: "#ffffff", to: "#aaaabb" },
    ],
    font: "round",
    weight: 700,
  });
  const result = validateScenario(output.scenario);
  assert.equal(result.accent, scenario.accent);
  assert.deepEqual(result.stages.slice(1), scenario.stages.slice(1));
  const layers = result.stages[0].layers;
  assert.equal(layers[0].color, "#ffffff");
  assert.equal(layers[0].outline, "#000000");
  assert.equal(layers[0].weight, 700);
  assert.equal(layers[1].color, "#aaaabb");
  assert.equal(layers[1].font, undefined);
  assert.equal(layers[2].font, "round");
  assert.equal(layers[2].outline, undefined);
  assert.deepEqual(layers.slice(3), scenario.stages[0].layers.slice(3));
  assert.deepEqual(output.changes, { colors: 4, typography: 2, outlines: 1 });
  assert.deepEqual(output.palette, {
    "#ffffff": 2,
    "#aaaabb": 1,
    "#000000": 1,
  });
  assert.deepEqual(output.fonts, { round: 2 });
});

test("whole-show exact recoloring matches Studio across accents, wheels, masks and outlines", async (t) => {
  const call = await setup(t);
  const source = examples.find((s) => s.stages.some((s) => s.wheel));
  assert.ok(source);
  const scenario = structuredClone(source);
  const scene = scenario.stages.find((s) => s.wheel);
  assert.ok(scene?.wheel);
  const swap = { from: "#0B00BF", to: "#eeeeee" };
  scenario.accent = swap.from;
  scene.wheel.ink = swap.from;
  scene.wheel.colors[0] = swap.from;
  scene.mask = {
    parts: [
      { ...newPart("heart"), color: swap.from },
      { ...newPart("image"), asset: "9".repeat(64), color: swap.from },
    ],
  };
  scene.layers.push({
    kind: "score",
    color: swap.from,
    outline: swap.from,
    x: 20,
    y: 80,
    size: 5,
  });
  const answer = await call("style_scenario", {
    scenario,
    colors: [swap],
    protectContrast: false,
  });
  assert.deepEqual(
    answer.scenario,
    projectColors(scenario, undefined, swap).next,
  );
  assert.deepEqual(answer.changes, { colors: 6, typography: 0, outlines: 0 });
});

test("style errors identify an absent scene, duplicate input, absent colors or an invalid graph", async (t) => {
  const call = await setup(t);
  const scenario = structuredClone(examples[0]);
  const swap = { from: "#0b00bf", to: "#555555" };
  await call(
    "style_scenario",
    { scenario, stageId: "missing" },
    /Unknown scene/,
  );
  await call(
    "style_scenario",
    { scenario, colors: [swap, { ...swap, from: "#0B00BF" }] },
    /one replacement/,
  );
  await call(
    "style_scenario",
    { scenario, colors: [swap] },
    /No editable match/,
  );
  scenario.stages[0].choices[0].to = "missing";
  await call(
    "style_scenario",
    { scenario, font: "mono" },
    /Unknown destination/,
  );
});
