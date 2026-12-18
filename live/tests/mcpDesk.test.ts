import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { registerDesk } from "../mcp/desk.ts";
import { mcpHelpers } from "../mcp/helpers.ts";
import { alertSettings } from "../shared/alerts.ts";
import { queueExport } from "../src/inboxItems.ts";
import { defaultPage, type Ticket } from "../shared/channel.ts";
import { masks } from "../shared/masks.ts";
import { defaultPolicy } from "../shared/moderation.ts";

async function setup(t: TestContext) {
  const identity = { name: "desk-test", version: "1" };
  const server = new McpServer(identity);
  const helpers = mcpHelpers("offline");
  registerDesk(server, helpers);
  const client = new Client(identity);
  const [a, b] = InMemoryTransport.createLinkedPair();
  t.after(async () => {
    await client.close();
    await server.close();
  });
  await server.connect(a);
  await client.connect(b);
  const [tool] = (await client.listTools()).tools;
  assert.equal(tool.name, "review_queue");
  assert.deepEqual(tool.annotations, helpers.readOnly);
  return async (args: Record<string, unknown>, fail = false) => {
    const response = CallToolResultSchema.parse(
      await client.callTool({ name: tool.name, arguments: args }),
    );
    if (fail) {
      assert.equal(response.isError, true);
      return { rows: [] };
    }
    const [item] = response.content;
    assert.equal(item.type, "text");
    assert.ok(!response.isError, item.text);
    const data = response.structuredContent;
    assert.ok(data && Array.isArray(data.rows));
    assert.deepEqual(data, JSON.parse(item.text));
    assert.equal(data.offline, true);
    return { ...data, rows: data.rows } as Record<string, unknown> & {
      rows: Record<string, unknown>[];
    };
  };
}

const message = {
  kind: "message",
  name: "hidden-name",
  message: "Rematch tonight",
  amount: 1,
} as const;
const music = { ...message, kind: "music", source: "orbit" };
const challenge = { ...message, kind: "challenge" };
const sponsor = {
  ...message,
  kind: "sponsor",
  amount: 5,
  message: "",
  banner: { placement: "corner", asset: "a".repeat(64) },
  requireObs: true,
} as const;
const video = { ...message, kind: "video", amount: 0, source: "M7lc1UVf-VE" };

test("fits whole request paths and defers the remainder without reordering ties", async (t) => {
  const call = await setup(t);
  const page = defaultPage("Studio");
  const input = [challenge, music, message, { ...message, amount: 90 }];
  const quotedSeconds = [30, 14, 15, 15];
  const initial = await call({ page, input, quotedSeconds, budgetSeconds: 62 });
  assert.equal(initial.checkedQuotedDurations, true);
  assert.deepEqual(initial.slots, []);
  assert.equal(initial.plannedSeconds, 0);
  assert.equal(initial.totalLongestSeconds, 63 + 17 + 18 + 18);
  assert.deepEqual(initial.deferred, [1, 2, 3, 4]);
  const sorted = await call({
    page,
    input,
    order: "messages_first",
    budgetSeconds: 36,
  });
  assert.deepEqual(sorted.slots, [
    { number: 3, startSeconds: 0, endSeconds: 18 },
    { number: 4, startSeconds: 18, endSeconds: 36 },
  ]);
  assert.deepEqual(sorted.deferred, [1, 2]);
  const short = await call({
    page,
    input,
    order: "shortest",
    budgetSeconds: 17,
  });
  assert.deepEqual(short.slots, [
    { number: 2, startSeconds: 0, endSeconds: 17 },
  ]);
  assert.deepEqual(short.deferred, [3, 4, 1]);
  assert.equal(short.checkedQuotedDurations, false);
});

test("excludes stale terms, unsupported sources, wrong amounts and policy matches without echoing input", async (t) => {
  const call = await setup(t);
  const page = defaultPage("Studio");
  page.paused = true;
  const policy = {
    ...defaultPolicy(),
    blockedWords: ["secret phrase"],
    blockedVideos: [video.source],
    blockedHosts: ["example.org"],
  };
  const data = await call({
    page,
    policy,
    input: [
      { ...message, message: "SECrEt   phrase" },
      video,
      { ...music, source: "https://dj.example.org/live.mp3" },
      { ...music, source: "not a stream" },
      { ...message, amount: 0 },
      message,
      sponsor,
    ],
    quotedSeconds: [15, 15, 14, 14, 15, 22, 15],
  });
  assert.equal(data.pausedForNewRequests, true);
  assert.equal(data.checkedSuppliedPolicy, true);
  assert.deepEqual(data.needsChanges, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(
    data.rows.slice(0, 3).map((row) => row.issue),
    [
      "Blocked phrase in message",
      "Blocked YouTube video",
      "Blocked audio domain",
    ],
  );
  assert.match(String(data.rows[3].issue), /HTTPS/);
  assert.match(String(data.rows[4].issue), /price/);
  assert.match(String(data.rows[5].issue), /Duration/);
  assert.equal(data.rows[6].requiredStreamMs, 11250);
  assert.equal(data.plannedSeconds, 18);
  assert.doesNotMatch(
    JSON.stringify(data),
    /hidden-name|Rematch|secret|example\.org|M7lc1UVf-VE|aaaaaaaa/i,
  );
});

test("uses live alert rules for voice, sound overrides and fit warnings", async (t) => {
  const call = await setup(t);
  const page = defaultPage("Studio");
  page.offers = page.offers.map((offer) =>
    offer.kind === "message" ? { ...offer, seconds: 5 } : offer,
  );
  page.alerts = {
    ...alertSettings(page),
    voice: "message",
    voiceMinimum: 3,
    skipSpam: true,
    rate: 0.6,
    variants: [{ minimum: 10, accent: "#ffeecc", sound: "drum" }],
  };
  const data = await call({
    page,
    input: [
      message,
      { ...message, amount: 5, message: "https://example.org" },
      {
        ...message,
        amount: 10,
        message: "Could we play that match again with the same team tomorrow?",
      },
    ],
  });
  assert.deepEqual(data.rows[0].voice, { reads: "off" });
  assert.match(JSON.stringify(data.rows[0].hints), /minimum/);
  assert.deepEqual(data.rows[1].voice, { reads: "off" });
  assert.match(JSON.stringify(data.rows[1].hints), /skipped/);
  assert.deepEqual(data.rows[2].voice, {
    reads: "message",
    rate: 0.6,
    volume: 0.9,
    estimatedSeconds: 9,
    cardSeconds: 5,
  });
  assert.equal(data.rows[2].cueSound, "drum");
  assert.match(JSON.stringify(data.rows[2].hints), /last words/);
  assert.equal(data.totalLongestSeconds, 24);
  assert.doesNotMatch(JSON.stringify(data), /same team|example\.org/);
});

test("describes media setup without opening links and keeps sponsor notes out of the report", async (t) => {
  const call = await setup(t);
  const page = defaultPage("Studio");
  const data = await call({
    page,
    input: [
      { ...video, amount: 1 },
      { ...message, kind: "mask", amount: 1, source: masks[0].name },
      { ...music, source: "https://radio.example.org/live.mp3" },
      { ...sponsor, message: "Private creative feedback" },
    ],
  });
  assert.deepEqual(data.needsChanges, []);
  assert.deepEqual(
    data.rows.map((row) => row.needsConfirmation),
    [true, true, true, true],
  );
  assert.ok(data.rows.every((row) => !Object.hasOwn(row, "voice")));
  const trace = JSON.stringify(data);
  for (const hint of [
    /YouTube/,
    /face tracking/,
    /external stream/,
    /OBS/,
    /banner/,
  ])
    assert.match(trace, hint);
  assert.doesNotMatch(trace, /Private creative|example\.org|M7lc1UVf-VE/i);
});

test("rejects orphan durations, nested ticket data, illegal policies and oversized batches", async (t) => {
  const call = await setup(t);
  const page = defaultPage("Studio");
  const valid = { page, input: [message] };
  for (const payload of [
    { ...valid, quotedSeconds: [15, 14] },
    { ...valid, input: [{ ...message, receipt: {} }] },
    { ...valid, policy: { ...defaultPolicy(), blockedHosts: [""] } },
    { ...valid, input: Array(51).fill(message) },
    { ...valid, order: "most_paid" },
    { ...valid, budgetSeconds: -5 },
  ])
    await call(payload, true);
});

test("the Inbox export goes directly into review_queue without trial data or banner notes", async (t) => {
  const call = await setup(t);
  const channel = {
    handle: "studio",
    page: defaultPage("Studio"),
    revision: 17,
  };
  const ticket: Ticket = {
    id: "private-ticket",
    handle: channel.handle,
    input: message,
    seconds: 15,
    created: new Date(1000).toISOString(),
    status: "pending",
  };
  const snapshot = queueExport(channel, [
    ticket,
    { ...ticket, trial: true },
    { ...ticket, status: "withdrawn" },
    {
      ...ticket,
      created: new Date(0).toISOString(),
      input: { ...sponsor, message: "private-note" },
    },
  ]);
  assert.doesNotMatch(JSON.stringify(snapshot), /private-ticket|private-note/);
  const data = await call(snapshot);
  assert.deepEqual(
    data.rows.map((row) => row.kind),
    ["sponsor", "message"],
  );
  assert.deepEqual(data.needsChanges, []);
  assert.equal(data.checkedQuotedDurations, true);
  assert.equal(data.plannedSeconds, 36);
});
