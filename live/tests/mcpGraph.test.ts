import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { registerGraph } from "../mcp/graph.ts";
import { mcpHelpers } from "../mcp/helpers.ts";
import {
  simulate,
  validateScenario,
  type Scenario,
  type Stage,
} from "../shared/scenario.ts";

async function setup(t: TestContext) {
  const identity = { name: "graph-test", version: "1" };
  const server = new McpServer(identity);
  const client = new Client(identity);
  const helpers = mcpHelpers("http://127.0.0.1:4320");
  registerGraph(server, helpers);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const [tool] = (await client.listTools()).tools;
  assert.equal(tool.name, "edit_graph");
  assert.deepEqual(tool.annotations, helpers.readOnly);
  return async (scenario: Scenario, operations: object[]) => {
    const response = CallToolResultSchema.parse(
      await client.callTool({
        name: tool.name,
        arguments: { scenario, operations },
      }),
    );
    const [item] = response.content;
    assert.equal(item.type, "text");
    if (response.isError) {
      assert.equal(response.structuredContent?.scenario, undefined);
      throw Error(item.text);
    }
    assert.deepEqual(JSON.parse(item.text), response.structuredContent);
    return validateScenario(response.structuredContent?.scenario);
  };
}

function timer(id: string, to = "$next"): Stage {
  return {
    id,
    title: id,
    prompt: "Continue",
    mode: "timer",
    target: 1,
    seconds: 4,
    sound: "none",
    layers: [],
    choices: [{ label: "Next", to }],
  };
}

function fixture(): Scenario {
  return {
    name: "Shared paths",
    description: "The host can take a detour.",
    accent: "#345678",
    variables: { turns: 0 },
    stages: [
      {
        ...timer("host"),
        mode: "host",
        choices: [
          {
            label: "Direct",
            to: "join",
            points: 2,
            set: { turns: "turns + 1" },
          },
          { label: "Detour", to: "pause" },
        ],
        timeout: "join",
      },
      timer("pause", "join"),
      timer("join", "done"),
      { ...timer("done"), mode: "win", choices: [] },
    ],
  };
}

test("inserting at start, choice and timeout preserves actions and can be undone by removing each stage", async (t) => {
  const edit = await setup(t);
  const source = fixture();
  const next = await edit(source, [
    { op: "insert_stage", stage: timer("intro"), at: "start" },
    {
      op: "insert_stage",
      stage: timer("cue"),
      at: { stageId: "host", exit: 0 },
    },
    {
      op: "insert_stage",
      stage: timer("late"),
      at: { stageId: "host", exit: "timeout" },
    },
  ]);
  const timeout = { type: "timeout" } as const;
  const picked = simulate(next, [
    timeout,
    { type: "choose", index: 0 },
    timeout,
  ]);
  assert.deepEqual(picked.trace, ["intro", "host", "cue", "join"]);
  assert.equal(picked.score, 2);
  assert.deepEqual(picked.vars, { turns: 1 });
  assert.deepEqual(simulate(next, [timeout, timeout, timeout]).trace, [
    "intro",
    "host",
    "late",
    "join",
  ]);
  const undo = ["intro", "cue", "late"].map((stageId) => ({
    op: "remove_stage",
    stageId,
  }));
  assert.deepEqual(await edit(next, undo), source);
  assert.deepEqual(source, fixture());
});

test("renaming and deleting a shared stage reconnects every incoming choice and timeout", async (t) => {
  const edit = await setup(t);
  const source = fixture();
  const renamed = await edit(source, [
    { op: "rename_stage", stageId: "join", newId: "both" },
  ]);
  const [host, pause] = renamed.stages;
  assert.deepEqual(host.choices[0], {
    ...source.stages[0].choices[0],
    to: "both",
  });
  assert.equal(host.timeout, "both");
  assert.equal(pause.choices[0].to, "both");
  const removed = await edit(renamed, [
    { op: "remove_stage", stageId: "both" },
  ]);
  assert.equal(removed.stages[0].timeout, "done");
  assert.equal(removed.stages[1].choices[0].to, "done");
  assert.deepEqual(removed.stages[0].choices[0], {
    ...host.choices[0],
    to: "done",
  });
});

test("a copy has independent exits and only the selected branch changes", async (t) => {
  const edit = await setup(t);
  const source = fixture();
  const next = await edit(source, [
    {
      op: "duplicate_stage",
      stageId: "join",
      newId: "copy",
      title: "Replay",
      at: { stageId: "host", exit: 0 },
    },
    { op: "redirect", stageId: "copy", exit: 0, to: "pause" },
    { op: "redirect", stageId: "host", exit: "timeout", to: "copy" },
  ]);
  const [host, copy] = next.stages;
  assert.equal(copy.title, "Replay");
  assert.equal(copy.choices[0].to, "pause");
  assert.deepEqual(host.choices[0], {
    ...source.stages[0].choices[0],
    to: "copy",
  });
  assert.equal(host.timeout, "copy");
  assert.deepEqual(next.stages.slice(2), source.stages.slice(1));
});

test("a batch can repair an orphaned branch and choose a new entry point before validation", async (t) => {
  const edit = await setup(t);
  const source = fixture();
  const detour = { label: "Wait", to: "pause" };
  const next = await edit(source, [
    { op: "remove_choice", stageId: "host", index: 1 },
    { op: "insert_choice", stageId: "host", choice: detour },
    { op: "move_choice", stageId: "host", index: 1, toIndex: 0 },
    { op: "insert_stage", stage: timer("opening", "host") },
    { op: "set_start", stageId: "opening" },
  ]);
  assert.equal(next.stages[0].id, "opening");
  assert.deepEqual(next.stages[1].choices, [
    detour,
    source.stages[0].choices[0],
  ]);
});

test("layer edits keep assets, attribution, timing and drawing order across scenes", async (t) => {
  const edit = await setup(t);
  const art = {
    kind: "box",
    x: 10,
    y: 30,
    color: "#ff44cc",
    size: 15,
    delay: 1,
    asset: "a".repeat(64),
    sourcePack: crypto.randomUUID(),
  };
  const star = { kind: "star", x: 5, y: 12, size: 3, color: "#ffaa34" };
  const next = await edit(fixture(), [
    { op: "insert_layer", stageId: "host", layer: art },
    { op: "insert_layer", stageId: "host", layer: star, index: 0 },
    { op: "duplicate_layer", stageId: "host", index: 1, toStageId: "pause" },
    {
      op: "move_layer",
      stageId: "host",
      index: 0,
      toStageId: "pause",
      toIndex: 1,
    },
    { op: "move_layer", stageId: "pause", index: 0, toIndex: 1 },
    { op: "remove_layer", stageId: "host", index: 0 },
  ]);
  assert.deepEqual(next.stages[0].layers, []);
  assert.deepEqual(next.stages[1].layers, [star, art]);
  next.stages[1].layers[0].locked = true;
  await assert.rejects(
    edit(next, [{ op: "remove_layer", stageId: "pause", index: 0 }]),
    /Unlock/,
  );
  await assert.rejects(
    edit(
      next,
      Array(23).fill({ op: "duplicate_layer", stageId: "pause", index: 1 }),
    ),
    /24.*layers/s,
  );
});

test("invalid exits, IDs, list positions and final graphs return no partial scenario", async (t) => {
  const edit = await setup(t);
  const source = fixture();
  const cases: [object, RegExp][] = [
    [
      { op: "redirect", stageId: "pause", exit: "timeout", to: "done" },
      /No exit/,
    ],
    [{ op: "redirect", stageId: "host", exit: 4, to: "done" }, /No exit/],
    [
      { op: "redirect", stageId: "host", exit: 1, to: "join" },
      /Unreachable.*pause/,
    ],
    [{ op: "redirect", stageId: "join", exit: 0, to: "host" }, /Cycle/],
    [{ op: "insert_stage", stage: timer("missing") }, /Specify at/],
    [
      { op: "duplicate_stage", stageId: "join", newId: "host" },
      /Duplicate stage/,
    ],
    [{ op: "remove_stage", stageId: "done" }, /another win/],
    [{ op: "remove_choice", stageId: "pause", index: 0 }, /requires 1 choice/],
    [
      { op: "move_choice", stageId: "host", index: 0, toIndex: 2 },
      /past the end/,
    ],
    [{ op: "remove_layer", stageId: "host", index: 0 }, /No layer/],
  ];
  for (const [operation, reason] of cases)
    await assert.rejects(edit(source, [operation]), reason);
  await assert.rejects(
    edit(source, [
      { op: "rename_stage", stageId: "join", newId: "both" },
      { op: "remove_stage", stageId: "join" },
    ]),
    /Operation 2.*Unknown stage/,
  );
  assert.deepEqual(source, fixture());
  for (const stage of source.stages) stage.seconds = 180;
  await assert.rejects(
    edit(source, [{ op: "set_start", stageId: "host" }]),
    /720.*700/,
  );
});
