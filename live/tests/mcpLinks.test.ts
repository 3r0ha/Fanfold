import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { mcpHelpers } from "../mcp/helpers.ts";
import { registerLinks } from "../mcp/links.ts";
import { defaultPage } from "../shared/channel.ts";
import { examples } from "../shared/examples.ts";

const id = "77777777-7777-4666-b777-777777777777";
const handle = "studio_83";
const hidden = "unneeded-data";
const round = {
  id,
  owner: handle,
  ticket: true,
  mode: "crowd",
  status: "funding",
  deadline: Date.now() + 180_000,
  receipts: [],
  goal: 1,
  run: { stageId: "cue", votes: { [hidden]: 1 } },
  scenario: {
    stages: [
      { id: "cue", mode: "timer" },
      { id: "show", mode: "win", speak: true, prompt: hidden },
    ],
  },
};

async function setup(t: TestContext) {
  const paths: string[] = [];
  const data = {
    channel: { handle, revision: 1, page: defaultPage("My channel") },
    config: { payments: true },
    room: null as unknown,
    redirect: false,
  };
  const http = createServer((req, res) => {
    paths.push(`${req.method} ${req.url}`);
    assert(!req.headers.cookie);
    assert(!req.headers.authorization);
    if (data.redirect && req.url === "/api/config") {
      res.writeHead(307, { Location: "/redirected" }).end();
      return;
    }
    const route = req.url;
    const value =
      route === "/api/config"
        ? data.config
        : route === `/api/channel/${handle}`
          ? data.channel
          : route === `/api/room?channel=${handle}`
            ? data.room
            : undefined;
    res.writeHead(value === undefined ? 404 : 200, {
      "Content-Type": "application/json",
    });
    res.end(JSON.stringify(value));
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const addr = http.address();
  assert(addr && typeof addr !== "string");
  const origin = `http://127.0.0.1:${addr.port}`;
  const client = new Client({ name: "link-test", version: "1" });
  const server = new McpServer({ name: "link-test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  registerLinks(server, mcpHelpers(origin));
  t.after(async () => {
    await client.close();
    await server.close();
    await new Promise<void>((done) => http.close(() => done()));
  });
  await server.connect(b);
  await client.connect(a);
  async function call(
    name = "channel_status",
    args: Record<string, unknown> = { handle },
  ) {
    return CallToolResultSchema.parse(
      await client.callTool({ name, arguments: args }),
    );
  }
  async function read(name?: string, args?: Record<string, unknown>) {
    const res = await call(name, args);
    assert(!res.isError, JSON.stringify(res.content));
    assert(res.structuredContent);
    assert(!JSON.stringify(res).includes(hidden));
    const [item] = res.content;
    assert.equal(item.type, "text");
    const body = JSON.parse(item.text);
    assert.deepEqual(res.structuredContent, body);
    return body;
  }
  return { paths, data, origin, client, call, read };
}

test("channel links group independent role actions and pin only the requested UUIDs without HTTP", async (t) => {
  const { client, read, call, paths, origin } = await setup(t);
  const { tools } = await client.listTools();
  assert.equal(tools.length, 2);
  assert(
    tools.every(
      (tool) =>
        tool.annotations?.readOnlyHint &&
        tool.annotations.openWorldHint === false,
    ),
  );
  const { links } = await read("channel_links", {
    handle: handle.toUpperCase(),
    roomId: id,
    componentId: id,
    draftId: id,
    pageDraftId: id,
  });
  const base = `${origin}/#`;
  assert.equal(links.viewer.donate, `${base}p/${handle}`);
  assert.equal(links.viewer.live, `${base}view/${handle}`);
  assert.equal(links.viewer.round, `${base}view/${handle}/${id}`);
  assert.equal(links.sponsor.request, `${base}p/${handle}/sponsor`);
  assert.equal(links.sponsor.round, `${base}sponsor/${handle}/${id}`);
  assert.equal(links.host.controls, `${base}host`);
  assert.equal(links.host.pageDraft, `${base}page-draft/${id}`);
  assert.equal(links.host.report, `${base}history/${id}`);
  assert.equal(links.account.signIn, `${base}account/login`);
  assert.equal(links.account.statement, `${base}statement`);
  assert.equal(links.workshop.component, `${base}catalog/${id}`);
  assert.equal(links.workshop.draft, `${base}edit/${id}`);
  for (const key of ["overlay", "camera", "screen"])
    assert.equal(links.obs[key], `${base + key}/${handle}`);
  const plain = await read("channel_links");
  assert.equal(plain.links.viewer.round, undefined);
  assert.equal(plain.links.workshop.component, undefined);
  for (const fields of [
    { roomId: "bad" },
    { componentId: "bad" },
    { handle: "demo" },
    { handle: "../host" },
  ]) {
    assert.equal(
      (await call("channel_links", { handle, ...fields })).isError,
      true,
    );
  }
  assert.equal(
    (await call("channel_status", { handle: "demo" })).isError,
    true,
  );
  assert.deepEqual(paths, []);
});

test("offer availability follows channel pause, payment mode and creator visibility settings", async (t) => {
  const { read, data, paths, origin } = await setup(t);
  data.config.payments = false;
  for (const offer of data.channel.page.offers) {
    if (offer.kind === "video" || offer.kind === "mask") offer.amount = 0;
  }
  data.channel.page.alerts = {
    voice: "message",
    voiceMinimum: 10,
    skipSpam: false,
    showAmount: false,
    volume: 0.5,
    sound: "none",
    rate: 1.04,
  };
  const idle = await read();
  assert.equal(idle.round, null);
  assert.deepEqual(
    idle.offers.map((o: { kind: string }) => o.kind),
    ["video", "mask"],
  );
  assert.deepEqual(idle.messageSettings, {
    voice: "message",
    voiceMinimum: 10,
    skipSpam: false,
    showAmount: false,
  });
  assert.equal(idle.next.viewer.url, `${origin}/#p/${handle}`);
  assert.deepEqual(paths.sort(), [
    `GET /api/channel/${handle}`,
    "GET /api/config",
    `GET /api/room?channel=${handle}`,
  ]);
  data.channel.page.paused = true;
  const paused = await read();
  assert.deepEqual(paused.offers, []);
  assert.equal(paused.next.host.url, `${origin}/#channel`);
  assert.equal(paused.next.viewer.url, `${origin}/#view/${handle}`);
});

test("request approvals direct the original browser to My requests, never to a standalone pledge", async (t) => {
  const { data, read, origin } = await setup(t);
  data.room = round;
  const crowd = await read();
  assert.match(crowd.next.viewer.label, /My requests/);
  assert.equal(crowd.next.host.url, `${origin}/#inbox`);
  assert.equal(crowd.round.readyToStart, false);
  data.room = { ...round, mode: "sponsor" };
  assert.match((await read()).next.sponsor.label, /original browser/);
  data.room = { ...round, receipts: [{ status: "pending" }] };
  assert.match((await read()).next.host.label, /Fiber/);
  data.room = { ...round, status: "paid", deadline: 0 };
  assert.match((await read()).next.viewer.label, /My requests/);
  data.room = { ...round, mode: "sponsor", status: "cancelled", deadline: 0 };
  assert.equal((await read()).next.sponsor.url, `${origin}/#p/${handle}`);
  data.room = { ...round, mode: "sponsor", ticket: false };
  assert.equal(
    (await read()).next.sponsor.url,
    `${origin}/#sponsor/${handle}/${id}`,
  );
  data.room = { ...round, ticket: false };
  assert.equal(
    (await read()).next.viewer.url,
    `${origin}/#view/${handle}/${id}`,
  );
});

test("ready, playing, timeout and reports use the actual channel and keep private content out", async (t) => {
  const { data, read, origin } = await setup(t);
  const ready = {
    ...round,
    mode: "sponsor",
    ticket: false,
    status: "ready",
    requireObs: true,
    receipts: [
      {
        status: "held",
        key: hidden,
        invoice: hidden,
        payment: hidden,
        hash: hidden,
      },
    ],
    sponsor: hidden,
  };
  data.room = ready;
  const result = await read();
  assert.equal(result.round.readyToStart, true);
  assert.equal(result.round.pledges.held, 1);
  assert.equal(result.round.speechPlanned, true);
  assert(result.round.checks.some((s: string) => s.includes("OBS")));
  assert(result.round.checks.some((s: string) => s.includes("sound")));
  assert.equal(result.next.host.url, `${origin}/#host`);
  data.room = { ...ready, deadline: 1 };
  const expired = await read();
  assert.equal(expired.round.readyToStart, false);
  assert.match(expired.next.host.label, /timer ended/i);
  data.room = {
    ...ready,
    status: "playing",
    scenario: examples[0],
    run: { stageId: examples[0].stages[0].id },
  };
  assert.equal(
    (await read()).next.viewer.url,
    `${origin}/#view/${handle}/${id}`,
  );
  data.room = { ...ready, status: "paid", deadline: 0 };
  const ended = await read();
  assert.equal(ended.next.sponsor.url, `${origin}/#history/${id}`);
  assert.equal(ended.next.host.url, `${origin}/#history/${id}`);
});

test("unrelated, oversized or redirected responses never become role links", async (t) => {
  const { data, call, paths } = await setup(t);
  for (const bad of [
    { ...round, owner: "other" },
    { ...round, run: { stageId: "missing" } },
    { ...round, other: "X".repeat(262145) },
  ]) {
    data.room = bad;
    assert.equal((await call()).isError, true);
  }
  data.room = null;
  data.redirect = true;
  assert.equal((await call()).isError, true);
  assert(paths.every((path) => !path.includes("/redirected")));
});
