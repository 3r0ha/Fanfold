import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { registerCatalog } from "../mcp/catalog.ts";
import { mcpHelpers } from "../mcp/helpers.ts";
import { choice, defineShow, stage, text } from "../sdk.ts";
import {
  listingIssue,
  PackInputSchema,
  packTiming,
  type PackInput,
} from "../shared/catalog.ts";
import { validateScenario } from "../shared/scenario.ts";

const id = "e472cdd2-49dd-4f98-9c2b-59755612b049";
const paidId = "e472cdd2-49dd-4f98-9c2b-59755612b050";
const hiddenId = "e472cdd2-49dd-4f98-9c2b-59755612b051";
const title = text("Hello", { x: 50, y: 40, size: 6, color: "#cc4400" });
const pack: PackInput = {
  name: "Салют",
  author: "@radio",
  description: "A toast for the encore",
  price: 0,
  layers: [
    { ...title, delay: 8.1 },
    { ...title, delay: 9.2, duration: 2.9 },
  ],
};
const listing = {
  ...pack,
  ...packTiming(pack.layers),
  id,
  listed: true,
  layerCount: 2,
  sales: { count: 15 },
  receipt: { hash: "private" },
  owned: true,
};
const scenario = defineShow({
  name: "Radio",
  description: "Play the last track",
  accent: "#226666",
  stages: [
    stage("track", "timer", {
      title: "Track",
      prompt: "Listen",
      seconds: 4,
      choices: [choice("Next", "final")],
      layers: [title],
    }),
    stage("final", "win", { title: "Encore", prompt: "Encore", seconds: 15 }),
  ],
});

async function setup(t: TestContext) {
  const calls: {
    path?: string;
    method?: string;
    studio?: string | string[];
    cookie?: string;
  }[] = [];
  let source: PackInput = pack;
  const api = createServer((req, res) => {
    calls.push({
      path: req.url,
      method: req.method,
      studio: req.headers["x-studio-id"],
      cookie: req.headers.cookie,
    });
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/api/catalog") {
      res.end(
        JSON.stringify([
          listing,
          { ...listing, id: paidId, price: 5, name: "Light show" },
          { ...listing, id: hiddenId, listed: false },
        ]),
      );
    } else if (req.url === `/api/catalog/${id}/source`) {
      res.end(JSON.stringify(source));
    } else {
      res.writeHead(404);
      res.end("{}");
    }
  });
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  const address = api.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const server = new McpServer({ name: "fanfold-test", version: "1" });
  registerCatalog(server, mcpHelpers(origin));
  const client = new Client({ name: "studio-test", version: "1" });
  t.after(async () => {
    await client.close();
    await server.close();
    await new Promise<void>((resolve) => api.close(() => resolve()));
    for (const call of calls) {
      assert.equal(call.method, "GET");
      assert.equal(call.cookie, undefined);
      assert.match(String(call.studio), /^[a-f0-9-]{36}$/);
    }
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  async function call(
    name: string,
    args: Record<string, unknown> = {},
    expectError = false,
  ) {
    const reply = CallToolResultSchema.parse(
      await client.callTool({ name, arguments: args }),
    );
    const [item] = reply.content;
    assert.equal(item.type, "text");
    assert.equal(!!reply.isError, expectError, item.text);
    if (!expectError)
      assert.deepEqual(reply.structuredContent, JSON.parse(item.text));
    return reply.structuredContent ?? { error: item.text };
  }
  return {
    call,
    calls,
    origin,
    client,
    changeSource: (next: PackInput) => {
      source = next;
    },
  };
}

test("catalog MCP searches only listed items, filters by fit and strips private fields", async (t) => {
  const { client, call, calls, origin } = await setup(t);
  const { tools } = await client.listTools();
  assert.equal(tools.length, 4);
  assert(
    tools.every(
      (tool) =>
        tool.annotations?.readOnlyHint && !tool.annotations.openWorldHint,
    ),
  );
  const first = await call("search_catalog", { limit: 1 });
  assert.equal(first.total, 2);
  assert.equal(first.nextOffset, 1);
  const next = await call("search_catalog", {
    offset: first.nextOffset,
    limit: 1,
  });
  assert.equal(next.nextOffset, null);
  assert.deepEqual(
    next.items,
    (await call("search_catalog", { access: "paid" })).items,
  );
  const results = await call("search_catalog", {
    query: "САЛЮТ radio",
    access: "free",
    seconds: 4,
  });
  assert.deepEqual(results.items, [
    {
      id,
      name: pack.name,
      description: pack.description,
      author: pack.author,
      price: 0,
      license: "CC0-1.0",
      listed: true,
      layerCount: 2,
      minimumSeconds: 13,
      alignedSeconds: 4,
      startAtZero: true,
      url: `${origin}/#catalog/${id}`,
      previewUrl: `${origin}/api/catalog/${id}/preview.svg`,
    },
  ]);
  assert.equal((await call("search_catalog", { seconds: 3 })).total, 0);
  assert.equal(new Set(calls.map((c) => c.studio)).size, calls.length);
});

test("CC0 retrieval checks availability and price before fetching layers", async (t) => {
  const { call, calls, changeSource } = await setup(t);
  for (const key of [paidId, hiddenId]) {
    const failure = await call("get_open_component", { id: key }, true);
    assert.equal(failure.source, undefined);
  }
  assert(calls.every((c) => c.path === "/api/catalog"));
  const value = await call("get_open_component", { id });
  assert.deepEqual(value.source, { ...pack, license: "CC0-1.0" });
  assert.equal(calls.at(-1)?.studio, calls.at(-2)?.studio);
  assert.equal(calls.at(-1)?.path, `/api/catalog/${id}/source`);
  changeSource({ ...pack, price: 1 });
  const mismatch = await call("get_open_component", { id }, true);
  assert.equal(mismatch.source, undefined);
  assert.match(String(mismatch.error), /changed/);
});

test("CC0 insertion checks cue timing, layer budget and destination graph", async (t) => {
  const { call, calls } = await setup(t);
  const insert = (fields: Record<string, unknown>, fail = false) =>
    call(
      "insert_open_component",
      { id, scenario, stageId: "track", ...fields },
      fail,
    );
  await insert({ stageId: "missing" }, true);
  assert.equal(calls.length, 0);
  assert.match(String((await insert({}, true)).error), /startAtZero/);
  const value = validateScenario(
    (await insert({ startAtZero: true })).scenario,
  );
  assert.deepEqual(value.stages[0].layers, [
    title,
    { ...title, delay: 0 },
    { ...title, delay: 1.1, duration: 2.9 },
  ]);
  assert.deepEqual(value.stages[1], scenario.stages[1]);
  const full = structuredClone(scenario);
  full.stages[1].layers = Array(23).fill(title);
  const options = { scenario: full, stageId: "final" };
  assert.match(String((await insert(options, true)).error), /24/);
  const replaced = validateScenario(
    (await insert({ ...options, mode: "replace" })).scenario,
  );
  assert.deepEqual(replaced.stages[1].layers, pack.layers);
  full.stages[0].choices[0].to = "track";
  assert.match(
    String((await insert({ ...options, mode: "replace" }, true)).error),
    /Cycle/,
  );
});

test("seller proposal creates an offline Studio preview and never publishes, pays or saves", async (t) => {
  const { call, calls, origin } = await setup(t);
  const paid = { ...pack, price: 5, description: `${"a".repeat(139)}🌊` };
  const proposal = await call("prepare_listing", paid);
  assert.deepEqual(proposal.listing, paid);
  assert.equal(proposal.license, "Single studio");
  assert.equal(proposal.requiresAccount, true);
  assert.equal(proposal.studioUrl, `${origin}/#studio`);
  assert.equal(proposal.published, false);
  assert.equal(proposal.saved, false);
  const show = validateScenario(proposal.scenario);
  assert.equal(show.stages[0].prompt, "a".repeat(139));
  assert.equal(show.description, paid.description);
  assert.equal(show.stages[0].seconds, 13);
  assert.deepEqual(show.stages[0].layers, paid.layers);
  const free = await call("prepare_listing", { ...pack, author: "Studio" });
  assert.equal(free.license, "CC0-1.0");
  assert.equal(free.requiresAccount, false);
  for (const fields of [
    { layers: [{ ...title, hidden: true }] },
    { layers: [{ ...title, asset: "a".repeat(64) }] },
    { author: "@!" },
    { price: 101 },
    { layers: [] },
    { name: "<bad>" },
    { saveDraft: true },
  ])
    await call("prepare_listing", { ...pack, ...fields }, true);
  assert.equal(calls.length, 0);
});

test("a paid listing stays paired with exactly the previewed artwork after the draft round trip", async (t) => {
  const { call, calls } = await setup(t);
  const description = "D".repeat(160);
  const prepared = await call("prepare_listing", {
    ...pack,
    price: 8,
    description,
  });
  assert.match(String(prepared.next), /scenario and listing/);
  const envelope = JSON.parse(
    JSON.stringify({
      scenario: prepared.scenario,
      listing: prepared.listing,
    }),
  );
  const scenario = validateScenario(envelope.scenario);
  const listing = PackInputSchema.parse(envelope.listing);
  assert.equal(listing.price, 8);
  assert.equal(listing.description, description);
  assert.equal(listingIssue(scenario, listing), undefined);
  assert.match(
    listingIssue(scenario, {
      ...listing,
      layers: listing.layers.toReversed(),
    }) ?? "",
    /match/,
  );
  scenario.stages[0].seconds = 12;
  assert.match(listingIssue(scenario, listing) ?? "", /13 seconds/);
  const hidden = {
    ...listing,
    layers: listing.layers.map((l) => ({ ...l, hidden: true })),
  };
  assert.match(listingIssue(scenario, hidden) ?? "", /hidden/);
  assert.equal(calls.length, 0);
});
