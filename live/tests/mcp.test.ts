import { operations as approvals } from "../shared/assist.ts";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { examples } from "../shared/examples.ts";
import { clipVote } from "../shared/clipVote.ts";
import { buildSponsoredShow } from "../shared/sponsoredShows.ts";
import { preflight } from "../shared/preflight.ts";
import { masks } from "../shared/masks.ts";
import { simulate, validateScenario } from "../shared/scenario.ts";

async function setup(t: TestContext) {
  const requests: {
    method?: string;
    path?: string;
    origin?: string;
    payload: unknown;
  }[] = [];
  let status = 201;
  let listingAck = false;
  const stub = createServer(async (req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    for await (const chunk of req) raw += chunk;
    requests.push({
      method: req.method,
      path: req.url,
      origin: req.headers.origin,
      payload: raw ? JSON.parse(raw) : null,
    });
    res.setHeader("Content-Type", "application/json");
    res.statusCode = status;
    if (status === 307) res.setHeader("Location", "/forbidden");
    res.end(
      JSON.stringify(
        status === 201
          ? { id: "draft-42", ...(listingAck && { listing: true }) }
          : { internal: "do not echo" },
      ),
    );
  });
  stub.listen(0, "127.0.0.1");
  await once(stub, "listening");
  const address = stub.address();
  assert.ok(address && typeof address !== "string");
  const client = new Client({ name: "fanfold-test", version: "1.0.0" });
  t.after(async () => {
    await client.close();
    await new Promise<void>((resolve) => stub.close(() => resolve()));
  });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL("../mcp.ts", import.meta.url))],
      env: { NODE_ENV: "test", FANTEST_PORT: String(address.port) },
    }),
  );

  async function call(name: string, args: Record<string, unknown> = {}) {
    return CallToolResultSchema.parse(
      await client.callTool({ name, arguments: args }),
    );
  }
  async function read(name: string, args?: Record<string, unknown>) {
    const response = await call(name, args);
    const [item] = response.content;
    assert.equal(item.type, "text");
    assert.ok(!response.isError, item.text);
    assert.ok(response.structuredContent);
    assert.deepEqual(JSON.parse(item.text), response.structuredContent);
    return response.structuredContent;
  }
  return {
    call,
    read,
    client,
    requests,
    origin: `http://127.0.0.1:${address.port}`,
    respondWith(code: number) {
      status = code;
    },
    acknowledgeListing() {
      listingAck = true;
    },
  };
}

test("stdio exposes scenario and page tools and simulates built-in templates offline", async (t) => {
  const { client, read, requests } = await setup(t);
  const { tools } = await client.listTools();
  const guide = await readFile(
    new URL("../docs/mcp.md", import.meta.url),
    "utf8",
  );
  const reference = guide.split("## Tools\n")[1]?.split("## Check a show")[0];
  assert.ok(reference, "MCP reference section is missing");
  const offline = reference.split("### Offline tools\n")[1]?.split("### ")[0];
  assert.ok(offline, "Offline tool reference is missing");
  assert.equal(
    Number(guide.match(/(\d+) tools work offline/)?.[1]),
    Array.from(offline.matchAll(/^\|\s*`([a-z_]+)`\s*\|/gm)).length,
    "Offline tool count must match the reference",
  );
  assert.deepEqual(
    Array.from(
      reference.matchAll(/^\|\s*`([a-z_]+)`\s*\|/gm),
      (row) => row[1],
    ).sort(),
    tools.map((tool) => tool.name).sort(),
    "Every stdio tool must appear exactly once in the user reference",
  );
  assert.deepEqual(
    tools.map((tool) => tool.name).sort(),
    [
      ...Object.keys(approvals),
      "edit_graph",
      "import_image",
      "preview_image",
      "read_action_result",
      "apply_component",
      "channel_links",
      "channel_status",
      "compose_clip_vote",
      "compose_sponsored_show",
      "compose_mask",
      "compose_page",
      "dry_run",
      "get_open_component",
      "get_page",
      "get_spec",
      "get_template",
      "insert_open_component",
      "list_templates",
      "patch_scenario",
      "preflight_scenario",
      "prepare_channel_action",
      "prepare_listing",
      "preview_donation",
      "preview_request",
      "review_queue",
      "search_catalog",
      "style_scenario",
      "submit_draft",
      "submit_page_draft",
      "validate_component",
      "validate_page",
      "validate_scenario",
    ].sort(),
  );
  for (const tool of tools) {
    assert.equal(
      tool.annotations?.readOnlyHint,
      ![
        ...Object.keys(approvals),
        "read_action_result",
        "import_image",
        "submit_draft",
        "submit_page_draft",
      ].includes(tool.name),
    );
    assert.equal(tool.annotations?.openWorldHint, false);
  }
  const spec = await read("get_spec");
  assert.ok(Object.hasOwn(spec, "partnerships"));
  assert.ok(Object.hasOwn(spec, "component"));
  assert.ok(Object.hasOwn(spec, "clipVote"));
  assert.ok(Object.hasOwn(spec, "scenario") && Object.hasOwn(spec, "events"));
  assert.ok(Object.hasOwn(spec, "operations"));
  assert.ok(Object.hasOwn(spec, "expressions"));
  assert.ok(Object.hasOwn(spec, "defaultWheel"));
  assert.ok(Array.isArray(spec.tracks) && spec.tracks.length === 3);
  const { templates } = await read("list_templates");
  assert.ok(Array.isArray(templates));
  assert.equal(templates.length, examples.length);
  assert.ok(templates.length > 0);
  for (const [id, scenario] of examples.entries()) {
    assert.equal(templates[id].name, scenario.name);
    assert.equal(templates[id].id, id);
    assert.deepEqual(await read("get_template", { id }), { scenario });
    assert.equal((await read("validate_scenario", { scenario })).valid, true);
    const report = await read("preflight_scenario", { scenario });
    assert.deepEqual(report.launch, preflight(scenario).launch);
  }
  const scenario = examples[0];
  const result = await read("dry_run", {
    scenario,
    events: [{ type: "stop" }],
  });
  assert.deepEqual(
    result.simulation,
    JSON.parse(JSON.stringify(simulate(scenario, [{ type: "stop" }]))),
  );
  const timer = {
    ...scenario,
    stages: [
      {
        ...scenario.stages[0],
        id: "countdown",
        mode: "timer",
        timeout: undefined,
        choices: [{ label: "Finish", to: "end", points: 2 }],
      },
      {
        ...scenario.stages[0],
        id: "end",
        mode: "win",
        timeout: undefined,
        choices: [],
      },
    ],
  };
  const finished = await read("dry_run", {
    scenario: timer,
    events: [{ type: "timeout" }, { type: "timeout" }],
  });
  assert.deepEqual(finished.simulation, {
    stageId: "end",
    trace: ["countdown", "end"],
    outcome: "win",
    score: 2,
    count: 0,
    votes: {},
  });
  assert.equal(requests.length, 0);
});

test("offline clip votes rehearse every winner and timeout, then work in preflight, dry_run and a paid challenge", async (t) => {
  const { read, requests } = await setup(t);
  const link = "https://youtu.be/M7lc1UVf-VE?t=5&end=19&si=ignore";
  const second = { link: "https://youtu.be/M7lc1UVf-VE?t=1m", title: "Cut B" };
  const clips = [link, second];
  const { scenario, rehearsals, freeOnly } = await read("compose_clip_vote", {
    clips,
  });
  assert.deepEqual(scenario, clipVote([{ link }, second]));
  assert.equal(freeOnly, false);
  assert.deepEqual(rehearsals, {
    winners: [0, 1].map((index) => ({
      index,
      stageId: `clip_${index + 1}`,
      trace: ["clip_vote", `clip_${index + 1}`, "outro"],
      outcome: "win",
    })),
    timeout: { trace: ["clip_vote", "no_pick"], outcome: "cancel" },
  });
  assert(!JSON.stringify(scenario).includes("ignore"));
  const plan = await read("preflight_scenario", { scenario, cardSeconds: 12 });
  assert.equal(plan.paths, "3");
  assert.equal(plan.longestSeconds, 53);
  assert.deepEqual(plan.launch, { free: true, paid: true, maxPledges: 10 });
  assert.deepEqual(plan.challenge, {
    free: true,
    paid: true,
    cardSeconds: 12,
    requiredVisibleMs: 9000,
  });
  const timeout = { type: "timeout" };
  const run = await read("dry_run", {
    scenario,
    events: [...Array(3).fill({ type: "choose", index: 1 }), timeout, timeout],
  });
  assert.deepEqual((run.simulation as { trace: string[] }).trace, [
    "clip_vote",
    "clip_2",
    "outro",
  ]);
  const attach = {
    fields: { challenge: scenario },
    offers: [{ kind: "challenge", seconds: 12, amount: 0 }],
  };
  await read("compose_page", attach);
  await read("compose_page", {
    ...attach,
    offers: [{ kind: "challenge", seconds: 12, amount: 1 }],
  });
  const large = await read("compose_clip_vote", {
    clips,
    target: 10_000,
    seconds: 7,
    muted: false,
  });
  assert.deepEqual(
    large.scenario,
    clipVote([{ link }, second], 10_000, 7, false),
  );
  assert.match(JSON.stringify(large.rehearsals), /skipped/);
  assert.equal(requests.length, 0);
});

test("sponsored shows rehearse offline in all formats and never copy banner notes", async (t) => {
  const { call, read, requests } = await setup(t);
  for (const format of ["poll", "challenge", "break"] as const) {
    const input = {
      format,
      brand: "Acme",
      message: "PRIVATE host note",
      banner: { asset: "a".repeat(64), placement: "lower" as const },
      ...(format === "poll" && { choices: ["A", "B"] }),
    };
    const output = await read("compose_sponsored_show", input);
    const scenario = buildSponsoredShow(input);
    assert.deepEqual(output.scenario, scenario);
    assert.deepEqual(
      output.preflight,
      JSON.parse(JSON.stringify(preflight(scenario))),
    );
    assert.equal(output.published, false);
    assert.doesNotMatch(JSON.stringify(output), /PRIVATE/);
  }
  const invalid = await call("compose_sponsored_show", {
    brand: "Acme",
    format: "poll",
    choices: ["Sun", "sun"],
  });
  assert.equal(invalid.isError, true);
  assert.equal(requests.length, 0);
});

test("components change only the requested stage in memory and reject invalid edits without truncation", async (t) => {
  const { call, read, requests } = await setup(t);
  const scenario = examples[0];
  const stageId = scenario.stages[1].id;
  const layer = {
    kind: "ring",
    x: 50,
    y: 30,
    size: 40,
    color: "#0088ff",
  } as const;
  const layers = [{ ...layer, kind: "text", text: "Encore" } as const];
  const args = { scenario, stageId, layers, mode: "replace" };
  assert.deepEqual(await read("validate_component", { layers }), {
    valid: true,
    layerCount: 1,
  });
  const replaced = await read("apply_component", args);
  const expected = structuredClone(scenario);
  expected.stages[1].layers = [...layers];
  assert.deepEqual(replaced, { scenario: expected });
  const more = Array.from({ length: 23 }, (_, x) => ({ ...layer, x }));
  const appended = await read("apply_component", {
    ...replaced,
    stageId,
    layers: more,
    mode: "append",
  });
  expected.stages[1].layers.push(...more);
  assert.deepEqual(appended, { scenario: expected });
  assert.equal((await read("validate_scenario", appended)).valid, true);
  assert.equal(
    (await read("validate_component", { layers: expected.stages[1].layers }))
      .layerCount,
    24,
  );
  const overflow = await call("apply_component", {
    ...appended,
    stageId,
    layers: [layer],
    mode: "append",
  });
  assert.equal(overflow.isError, true);
  assert.match(String(overflow.structuredContent?.error), /25 layers/);
  for (const invalid of [
    [],
    [...more, layer, layer],
    [{ ...layer, x: -1 }],
    [{ ...layer, text: "<svg>" }],
    [{ ...layer, src: "url" }],
  ]) {
    assert.equal(
      (await call("validate_component", { layers: invalid })).isError,
      true,
    );
    assert.equal(
      (await call("apply_component", { ...args, layers: invalid })).isError,
      true,
    );
  }
  const broken = structuredClone(scenario);
  broken.stages[0].id = stageId;
  for (const patch of [
    { stageId: "unknown" },
    { scenario: broken },
    { mode: "save" },
    { mode: undefined },
    { publish: true },
  ]) {
    assert.equal(
      (await call("apply_component", { ...args, ...patch })).isError,
      true,
    );
  }
  assert.deepEqual(await read("get_template", { id: 0 }), { scenario });
  assert.equal(requests.length, 0);
});

test("stdio rejects invalid stages, graph transitions, event counts and extra parameters before saving", async (t) => {
  const { call, requests } = await setup(t);
  const scenario = examples[0];
  const broken = structuredClone(scenario);
  broken.stages[1].id = broken.stages[0].id;
  for (const [tool, args] of [
    ["get_template", { id: examples.length }],
    ["validate_scenario", { scenario: broken }],
    ["preflight_scenario", { scenario: broken }],
    ["preflight_scenario", { scenario, cardSeconds: 4 }],
    ["preflight_scenario", { scenario, cardSeconds: 91 }],
    [
      "compose_clip_vote",
      { clips: ["M7lc1UVf-VE", "https://youtu.be/M7lc1UVf-VE?t=0"] },
    ],
    [
      "compose_clip_vote",
      { clips: ["M7lc1UVf-VE", "https://example.com/film"] },
    ],
    ["compose_clip_vote", { clips: ["M7lc1UVf-VE"] }],
    [
      "compose_clip_vote",
      { clips: ["M7lc1UVf-VE", "YouTubef-VE"], publish: true },
    ],
    ["submit_draft", { scenario: broken }],
    ["submit_draft", { scenario: { ...scenario, name: "<markup>" } }],
    ["submit_draft", { scenario, source: "other" }],
    ["submit_draft", { scenario: { ...scenario, publish: true } }],
    ["dry_run", { scenario, events: [{ type: "unsupported" }] }],
    [
      "dry_run",
      {
        scenario,
        events: Array.from({ length: 257 }, () => ({ type: "tap" })),
      },
    ],
  ] as const) {
    const response = await call(tool, args);
    assert.equal(response.isError, true, tool);
  }
  assert.equal(requests.length, 0);
});

test("submit_draft posts only validated data to the local draft API without following redirects or retrying", async (t) => {
  const { call, read, requests, origin, respondWith } = await setup(t);
  const edited = await read("apply_component", {
    scenario: examples[0],
    stageId: examples[0].stages[0].id,
    layers: [{ kind: "timer", x: 85, y: 20, size: 12, color: "#ffffff" }],
    mode: "replace",
  });
  assert.equal(requests.length, 0);
  const scenario = {
    ...validateScenario(edited.scenario),
    name: "  Demo run  ",
  };
  const draft = await read("submit_draft", { scenario });
  assert.equal(draft.id, "draft-42");
  assert.equal(draft.url, `${origin}/#edit/draft-42`);
  assert.deepEqual(requests, [
    {
      path: "/api/draft",
      method: "POST",
      origin,
      payload: { scenario: validateScenario(scenario), source: "mcp" },
    },
  ]);
  for (const code of [307, 400, 503, 200]) {
    respondWith(code);
    const response = await call("submit_draft", { scenario });
    assert.equal(response.isError, true);
    assert.doesNotMatch(JSON.stringify(response), /do not echo/);
  }
  assert.equal(requests.length, 5);
  assert.ok(requests.every(({ path }) => path === "/api/draft"));
});

test("a paid listing travels with its exact preview only after review and requires a server acknowledgement", async (t) => {
  const { call, read, requests, acknowledgeListing, origin } = await setup(t);
  const pack = {
    name: "On air",
    author: "@luna",
    price: 7,
    description: "Overlay with timer",
    layers: [{ kind: "timer", x: 90, y: 15, size: 10, color: "#ffaa88" }],
  };
  const { scenario, listing } = await read("prepare_listing", pack);
  assert.deepEqual(listing, pack);
  const mismatch = { ...pack, layers: [{ ...pack.layers[0], x: 85 }] };
  for (const proposal of [
    mismatch,
    { ...pack, price: -1 },
    { ...pack, publish: true },
  ]) {
    const reply = await call("submit_draft", { scenario, listing: proposal });
    assert.equal(reply.isError, true);
  }
  assert.equal(requests.length, 0);
  const incomplete = await call("submit_draft", { scenario, listing });
  assert.equal(incomplete.isError, true);
  assert.match(String(incomplete.structuredContent?.error), /listing/);
  assert.equal(requests.length, 1);
  acknowledgeListing();
  const saved = await read("submit_draft", { scenario, listing });
  assert.equal(saved.listing, true);
  assert.equal(saved.published, false);
  assert.equal(saved.url, `${origin}/#edit/draft-42`);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1], {
    path: "/api/draft",
    method: "POST",
    origin,
    payload: { scenario, listing, source: "mcp" },
  });
});

test("patches compose in order, validate the final graph only and never persist partial edits", async (t) => {
  const { read, call, requests } = await setup(t);
  const scenario = examples[0];
  const first = scenario.stages[0];
  const second = scenario.stages[1];
  const stageId = first.id;
  const replacement = { ...second, title: "Encore" };
  const operations = [
    { op: "scenario", fields: { name: "Two crowds" } },
    { op: "stage", stageId, fields: { target: 1, seconds: 10 } },
    {
      op: "choice",
      stageId,
      index: 0,
      fields: { set: { energy: "energy + count" } },
    },
    { op: "variable", name: "energy", value: 5 },
    { op: "layer", stageId, index: 0, fields: { opacity: 0.4 } },
    { op: "replace_stage", stageId: second.id, stage: replacement },
  ];
  const updated = validateScenario(
    (await read("patch_scenario", { scenario, operations })).scenario,
  );
  assert.equal(updated.name, "Two crowds");
  assert.equal(updated.stages[0].target, 1);
  assert.equal(updated.stages[0].seconds, 10);
  assert.equal(updated.stages[0].layers[0].opacity, 0.4);
  assert.deepEqual(updated.stages[1], replacement);
  const { timeline } = await read("dry_run", {
    scenario: updated,
    events: [{ type: "choose", index: 0 }],
  });
  assert.ok(Array.isArray(timeline));
  assert.deepEqual(
    timeline.map((s) => s.vars),
    [{ energy: 5 }, { energy: 6 }],
  );
  for (const bad of [
    { op: "replace_stage", stageId, stage: replacement },
    { op: "variable", name: "energy", value: null },
    { op: "variable", name: "constructor", value: 1 },
    { op: "variable", name: "missing", value: null },
    { op: "choice", stageId, index: 0, fields: { to: stageId } },
    { op: "choice", stageId, index: 4, fields: { label: "Missing" } },
    { op: "layer", stageId, index: 23, fields: { x: 1 } },
    { op: "stage", stageId, fields: { id: "surprise" } },
    { op: "layer", stageId, index: 0, fields: { x: 120 } },
    { op: "stage", stageId, fields: {} },
    { op: "stage", stageId: "missing", fields: { seconds: 4 } },
    { op: "scenario", fields: { name: "ok" }, path: "anything" },
  ]) {
    const res = await call("patch_scenario", {
      scenario,
      operations: [...operations, bad],
    });
    assert.equal(res.isError, true, JSON.stringify(bad));
    assert.ok(!res.structuredContent?.scenario);
  }
  for (const n of [0, 65])
    assert.equal(
      (
        await call("patch_scenario", {
          scenario,
          operations: Array(n).fill(operations[0]),
        })
      ).isError,
      true,
    );
  const clean = await read("patch_scenario", {
    scenario,
    operations: [
      { op: "variable", name: "unused", value: 2 },
      { op: "variable", name: "unused", value: null },
    ],
  });
  assert.deepEqual(clean, { scenario });
  assert.deepEqual(await read("get_template", { id: 0 }), { scenario });
  assert.equal(requests.length, 0);
});

test("stage patches accept mask presets, direct streams and timed YouTube clips offline", async (t) => {
  const { call, read, requests } = await setup(t);
  const spec = await read("get_spec");
  // Mirrored parts can have -0 rotation, which becomes 0 on the wire.
  assert.deepEqual(spec.masks, JSON.parse(JSON.stringify(masks)));
  assert.ok(Array.isArray(spec.masks) && spec.masks.length > 0);
  const scenario = examples[0];
  const stageId = scenario.stages[0].id;
  const track = {
    id: "stream-6ba7b810-9dad-11d1-80b4-00c04fd430c8",
    title: "Test radio",
    stream: "https://radio.example/live.mp3",
    seconds: 180,
  };
  const video = { youtube: "M7lc1UVf-VE", start: 64, end: 76, muted: true };
  const music = { tracks: [track], offset: 0, volume: 0.4 };
  const patch = (fields: object) => ({ op: "stage", stageId, fields });
  for (const { mask } of spec.masks) {
    const fields = { video, music, mask };
    const result = await read("patch_scenario", {
      scenario,
      operations: [patch(fields)],
    });
    const updated = validateScenario(result.scenario);
    assert.deepEqual(updated.stages[0], { ...scenario.stages[0], ...fields });
    assert.deepEqual(updated.stages.slice(1), scenario.stages.slice(1));
  }
  for (const fields of [
    { video: { ...video, end: video.start } },
    { video: { ...video, youtube: "https://youtu.be/M7lc1UVf-VE" } },
    {
      mask: { parts: [{ ...masks[0].mask.parts[0], trigger: "unsupported" }] },
    },
    { music: { ...music, offset: 1 } },
    {
      music: {
        ...music,
        tracks: [
          { ...track, stream: "https://www.youtube.com/watch?v=M7lc1UVf-VE" },
        ],
      },
    },
  ]) {
    const result = await call("patch_scenario", {
      scenario,
      operations: [patch({ video }), patch(fields)],
    });
    assert.equal(result.isError, true);
    assert.ok(!result.structuredContent?.scenario);
  }
  assert.equal(requests.length, 0);
});

test("dry_run consumes explicit draws only for actual wheel transitions and traces rule outcomes", async (t) => {
  const { call, read, requests } = await setup(t);
  const { defaultWheel, tracks } = await read("get_spec");
  const base = {
    title: "Branch",
    prompt: "Take a path",
    target: 1,
    seconds: 3,
    layers: [],
    sound: "none",
  };
  const scenario = {
    name: "Wheel challenge",
    description: "Two spins in rehearsal.",
    accent: "#000000",
    variables: { energy: 0 },
    stages: [
      ...["first", "second"].map((id, i) => ({
        ...base,
        id,
        mode: "random",
        wheel: defaultWheel,
        choices: [1, 3].map((n) => ({
          label: `Gain ${n}`,
          to: i ? "gate" : "second",
          set: { energy: `energy + ${n}` },
        })),
      })),
      {
        ...base,
        id: "gate",
        mode: "score",
        condition: "energy >= 4",
        choices: [
          { label: "Ready", to: "ok" },
          { label: "Try again", to: "end" },
        ],
      },
      {
        ...base,
        id: "ok",
        mode: "win",
        music: { tracks, volume: 0.5, offset: 0 },
        choices: [],
      },
      { ...base, id: "end", mode: "cancel", choices: [] },
    ],
  };
  const events = [{ type: "tap" }, ...Array(4).fill({ type: "timeout" })];
  const { simulation, timeline } = await read("dry_run", {
    scenario,
    events,
    draws: [0.5, 0],
  });
  assert.deepEqual(simulation, {
    stageId: "ok",
    trace: ["first", "second", "gate", "ok"],
    vars: { energy: 4 },
    score: 0,
    count: 0,
    votes: {},
    outcome: "win",
  });
  assert.ok(Array.isArray(timeline));
  assert.deepEqual(
    timeline.map((f) => f.vars.energy),
    [0, 0, 3, 4, 4, 4],
  );
  assert.deepEqual(
    timeline.filter((f) => f.draw !== undefined).map((f) => f.draw),
    [0.5, 0],
  );
  const fallback = await read("dry_run", { scenario, events });
  assert.deepEqual(
    fallback.simulation,
    simulate(validateScenario(scenario), events),
  );
  for (const draws of [[-0.1, 0], [0, 1], [0], [0, 0, 0], []])
    assert.equal(
      (await call("dry_run", { scenario, events, draws })).isError,
      true,
    );
  assert.equal(requests.length, 0);
});
