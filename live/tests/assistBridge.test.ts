import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import Fastify from "fastify";
import { registerAssistTools } from "../mcp/assist.ts";
import { mcpHelpers } from "../mcp/helpers.ts";
import { registerAssist } from "../server/assist.ts";

const origin = "http://127.0.0.1:4320";
const route = "/api/assist";
const tool = "pause_requests";
const input = { handle: "studio", revision: 3 };
const proposal = { tool, input };
const complete = { status: "complete", data: { paused: true, revision: 4 } };

function bridge(t: TestContext) {
  const clock = { now: Date.now() };
  const app = Fastify({ bodyLimit: 128 * 1024 });
  registerAssist(app, () => clock.now);
  t.after(async () => { await app.close(); });
  const inject = (path: string, payload: object | string) =>
    app.inject({
      method: "POST", url: route + path, payload,
      headers: { origin, "content-type": "application/json" },
    });
  async function post(path: string, body: object, status = 200) {
    const reply = await inject(path, body);
    assert.equal(reply.statusCode, status, route + path);
    return reply.json();
  }

  // Route the actual MCP requests into this test's broker without opening a socket.
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    paths.push(url);
    assert.equal(request.method, "POST");
    assert.equal(request.headers.get("origin"), origin);
    assert.equal(request.headers.get("content-type"), "application/json");
    assert.equal(request.redirect, "error");
    assert.ok(url === origin + route || url === origin + route + "/result");
    const reply = await inject(url.slice((origin + route).length), await request.text());
    return new Response(reply.body, { status: reply.statusCode });
  });
  return { clock, post, inject, paths };
}

async function session(t: TestContext) {
  const identity = { name: "assist-test", version: "1" };
  const server = new McpServer(identity);
  const client = new Client(identity);
  registerAssistTools(server, mcpHelpers(origin));
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  return async (name: string, args: Record<string, unknown>, error = false) => {
    const reply = CallToolResultSchema.parse(
      await client.callTool({ name, arguments: args }),
    );
    assert.equal(reply.isError, error, JSON.stringify(reply.content));
    const [item] = reply.content;
    assert.equal(item.type, "text");
    assert.ok(reply.structuredContent);
    assert.deepEqual(JSON.parse(item.text), reply.structuredContent);
    return reply.structuredContent;
  };
}

test("two tabs can inspect the same proposal but only one can claim and finish it", async (t) => {
  const { post, inject } = bridge(t);
  const { id, reader, expiresAt } = await post("", proposal);
  for (let tab = 0; tab < 2; tab++)
    assert.deepEqual(await post("/inspect", { id }), { ...proposal, expiresAt });
  const claims = await Promise.all([inject("/claim", { id }), inject("/claim", { id })]);
  assert.deepEqual(claims.map((r) => r.statusCode).sort(), [200, 409]);
  const { permit } = claims.find((r) => r.statusCode === 200)!.json();
  await post("/inspect", { id }, 409);
  await post("/decline", { id }, 409);
  await post("/finish", { id, permit, result: complete });
  await post("/finish", { id, permit, result: { status: "failed" } }, 409);
  assert.deepEqual(await post("/result", { id, reader }), complete);
  await post("/result", { id, reader }, 410);
  await post("/claim", { id }, 410);
});

test("pending reviews expire at ten minutes and polling never renews them", async (t) => {
  const { clock, post } = bridge(t);
  const { id, reader, expiresAt } = await post("", proposal);
  assert.equal(expiresAt, clock.now + 600_000);
  clock.now = expiresAt - 1;
  assert.deepEqual(await post("/result", { id, reader }), { status: "pending" });
  clock.now++;
  await post("/claim", { id }, 410);
  await post("/result", { id, reader }, 410);
});

test("a late claim gets one minute to finish and an abandoned action never reopens", async (t) => {
  const { clock, post } = bridge(t);
  const { id, reader, expiresAt } = await post("", proposal);
  clock.now = expiresAt - 1;
  const { permit } = await post("/claim", { id });
  clock.now += 59_999;
  assert.deepEqual(await post("/result", { id, reader }), { status: "processing" });
  await post("/claim", { id }, 409);
  clock.now++;
  await post("/finish", { id, permit, result: complete }, 410);
  await post("/claim", { id }, 410);
});

test("the broker limits outstanding reviews and frees capacity on expiry", async (t) => {
  const { clock, post } = bridge(t);
  for (let i = 0; i < 64; i++) await post("", proposal);
  await post("", proposal, 429);
  clock.now += 600_000;
  await post("", proposal);
});

test("proposal and result limits count UTF-8 bytes and rejected results leave the claim intact", async (t) => {
  const { post } = bridge(t);
  const text = "Я".repeat(64 * 1024);
  await post("", { tool, input: { text } }, 413);
  const { id, reader } = await post("", proposal);
  const { permit } = await post("/claim", { id });
  const finish = (text: string, status: number) =>
    post("/finish", { id, permit, result: { status: "complete", data: { text } } }, status);
  await finish("Я".repeat(72 * 1024), 413);
  await finish(text, 200);
  assert.equal((await post("/result", { id, reader })).data.text, text);
});

test("MCP opens a review, waits for browser approval and collects once in the original session", async (t) => {
  const { post, paths, clock } = bridge(t);
  t.mock.method(Date, "now", () => clock.now);
  const call = await session(t);
  const other = await session(t);
  const pending = await call(tool, input);
  const { id, expiresAt } = pending;
  assert.equal(pending.url, origin + "/#assist/" + id);
  assert.equal(pending.status, "pending");
  assert.equal(pending.executed, false);
  assert.equal(pending.requiresConfirmation, true);
  assert.equal(expiresAt, clock.now + 600_000);
  assert.ok(!Object.hasOwn(pending, "reader"));
  await other("read_action_result", { id }, true);
  assert.deepEqual(paths, [origin + route]);
  assert.deepEqual(await post("/inspect", { id }), { ...proposal, expiresAt });
  const poll = (error = false) => call("read_action_result", { id }, error);
  assert.deepEqual(await poll(), { id, tool, status: "pending" });
  clock.now += 599_999;
  const { permit } = await post("/claim", { id });
  clock.now += 30_000;
  assert.deepEqual(await poll(), { id, tool, status: "processing" });
  await post("/finish", { id, permit, result: complete });
  assert.deepEqual(await poll(), { id, tool, ...complete });
  await poll(true);
  assert.deepEqual(paths, [origin + route, ...Array(3).fill(origin + route + "/result")]);
});

test("MCP drops an expired review after the grace period without sending a request", async (t) => {
  const { paths, clock } = bridge(t);
  t.mock.method(Date, "now", () => clock.now);
  const call = await session(t);
  const { id } = await call(tool, input);
  clock.now += 660_000;
  await call("read_action_result", { id }, true);
  assert.deepEqual(paths, [origin + route]);
});

test("decline and failure are final, with no automatic retry from MCP", async (t) => {
  const { post, paths } = bridge(t);
  const call = await session(t);
  for (const status of ["declined", "failed"]) {
    const { id } = await call(tool, input);
    if (status === "declined") await post("/decline", { id });
    else {
      const { permit } = await post("/claim", { id });
      await post("/finish", { id, permit, result: { status } });
    }
    await post("/claim", { id }, 409);
    const result = await call("read_action_result", { id });
    assert.equal(result.status, status);
    assert.ok(!Object.hasOwn(result, "data"));
    await call("read_action_result", { id }, true);
  }
  const pair = [origin + route, origin + route + "/result"];
  assert.deepEqual(paths, [...pair, ...pair]);
});
