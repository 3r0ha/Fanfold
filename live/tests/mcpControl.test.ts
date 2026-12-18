import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { registerControl } from "../mcp/control.ts";
import { mcpHelpers } from "../mcp/helpers.ts";
import {
  decodeAction,
  encodeAction,
  prepareAction,
} from "../shared/control.ts";

const now = Date.parse("2030-05-04T17:00:00Z");
const lifetime = 600_000;
const handle = "studio-test";
const ticketId = crypto.randomUUID();
const input = {
  kind: "message",
  name: "Мира",
  message: "Тест голоса 🎙️. Спасибо за эфир!",
  amount: 5,
} as const;
const sample = { handle, action: "trial", revision: 5, input } as const;
const raw = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

test("the browser reads the same UTF-8 sample, request ID and ten-minute deadline", () => {
  const action = prepareAction(sample, now);
  const encoded = encodeAction(action, now);
  assert.notEqual(action.id, prepareAction(sample, now).id);
  assert.deepEqual(action, {
    ...sample,
    id: action.id,
    expiresAt: now + lifetime,
  });
  assert.match(encoded, /^[A-Za-z0-9_-]+$/);
  assert.equal(encoded, raw(action));
  assert.deepEqual(decodeAction(encoded, now + lifetime - 1), action);
  assert.throws(() => decodeAction(encoded, now + lifetime), /expired/);
  assert.throws(
    () => decodeAction(raw({ ...action, expiresAt: now + lifetime + 1 }), now),
    /expiry/,
  );
  assert.throws(() => encodeAction(action, now + lifetime), /expired/);
});

test("a link only represents one typed instruction and cannot supply extra account data", () => {
  const review = prepareAction({ handle, action: "accept", ticketId }, now);
  for (const value of [
    { ...review, action: "start" },
    { ...review, action: "fund" },
    { ...review, handle: "demo" },
    { ...review, ticketId: undefined },
    { ...review, id: "invalid" },
    { ...review, seconds: 10 },
    { ...review, token: "invalid" },
    { ...review, url: "https://example.org" },
    { ...review, input },
    [review, review],
  ])
    assert.throws(() => decodeAction(raw(value), now), /fields/);
  for (const token of [
    "",
    "abc/def",
    "0",
    `${raw(review)}=`,
    "x".repeat(8193),
    "_w",
    raw("abc").slice(1),
  ]) {
    assert.throws(() => decodeAction(token, now));
  }
});

test("free trials only take plain test messages, without destinations or account fields", () => {
  const trial = prepareAction(sample, now);
  for (const extra of [
    { kind: "sponsor" },
    { kind: "video", source: "M7lc1UVf-VE" },
    { source: "" },
    { requireObs: true },
    { password: "private" },
    { name: "https://example.org" },
    { message: "Meet at example.org" },
    { message: "Token=private" },
    { message: "" },
    { message: "a".repeat(121) },
    { amount: -1 },
    { amount: 100.5 },
    { amount: 101 },
  ])
    assert.throws(() =>
      decodeAction(raw({ ...trial, input: { ...input, ...extra } }), now),
    );
});

const origin = "http://127.0.0.1:4330";
async function setup(t: TestContext) {
  const identity = { name: "control-test", version: "1" };
  const client = new Client(identity);
  const server = new McpServer(identity);
  const helpers = mcpHelpers(origin);
  registerControl(server, helpers);
  const [a, b] = InMemoryTransport.createLinkedPair();
  t.after(async () => {
    await client.close();
    await server.close();
  });
  await server.connect(a);
  await client.connect(b);
  const [tool] = (await client.listTools()).tools;
  assert.equal(tool.name, "prepare_channel_action");
  assert.deepEqual(tool.annotations, helpers.readOnly);
  return async (args: Record<string, unknown>) =>
    CallToolResultSchema.parse(
      await client.callTool({ name: tool.name, arguments: args }),
    );
}

test("the offline tool only hands a local review link to the creator for each supported action", async (t) => {
  const call = await setup(t);
  for (const fields of [
    { action: "accept", ticketId },
    { action: "reject", ticketId },
    { action: "replay", ticketId },
    { action: "pause", revision: 12 },
    { action: "resume", revision: 9 },
    { action: "cooldown", seconds: 0 },
    { action: "cooldown", seconds: 3600 },
    sample,
  ]) {
    const before = Date.now();
    const result = await call({ ...fields, handle });
    assert.equal(result.isError, false);
    const data = result.structuredContent;
    assert.ok(data && typeof data.url === "string");
    assert.equal(data.executed, false);
    assert.equal(data.requiresOwnerConfirmation, true);
    assert.equal(data.action, fields.action);
    assert.match(String(data.next), /confirm/);
    const url = new URL(data.url);
    assert.equal(url.origin, origin);
    assert.equal(url.pathname, "/");
    assert.equal(url.search, "");
    assert.match(url.hash, /^#confirm\/[A-Za-z0-9_-]+$/);
    const { id, expiresAt, ...decoded } = decodeAction(
      url.hash.slice("#confirm/".length),
    );
    assert.ok(
      expiresAt >= before + lifetime && expiresAt <= Date.now() + lifetime,
    );
    assert.equal(expiresAt, data.expiresAt);
    assert.notEqual(id, ticketId);
    assert.deepEqual(decoded, { ...fields, handle });
  }
});

test("incomplete and mixed actions have no review link", async (t) => {
  const call = await setup(t);
  for (const fields of [
    { action: "accept" },
    { action: "pause", revision: 0 },
    { action: "replay", ticketId, revision: 1 },
    { action: "trial", input },
    { action: "cooldown", seconds: 3601 },
    { action: "cooldown", seconds: 1, token: "private" },
    { action: "resume", revision: 4, id: ticketId },
    {
      action: "trial",
      revision: 2,
      input: { ...input, message: "https://example.org" },
    },
  ]) {
    const result = await call({ ...fields, handle });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent?.url, undefined);
  }
});
