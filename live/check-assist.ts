// node live/check-assist.ts against the loopback studio. Each run creates a
// disposable channel. Only the two synthetic clients below approve reviews.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { operations } from "./shared/assist.ts";
import type { CallApi } from "./shared/assistOperation.ts";
import { PageSchema, type Channel, type Ticket } from "./shared/channel.ts";
import { validateScenario } from "./shared/scenario.ts";
import { inspectReview, WrongStudio } from "./src/assistReviewModel.ts";

const origin = "http://127.0.0.1:4320";
const handle = "qa-assist-" + randomUUID().slice(0, 14);
const mcp = new Client({ name: "fanfold-assist-qa", version: "1.0.0" });

function session(): CallApi {
  const cookies = new Map<string, string>();
  return async function api<T>(path: string, body?: unknown) {
    const response = await fetch(origin + "/api/" + path, {
      method: body === undefined ? "GET" : "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: {
        origin,
        ...(cookies.size && { cookie: [...cookies.values()].join("; ") }),
        ...(body !== undefined && { "content-type": "application/json" }),
      },
      body: JSON.stringify(body),
    });
    for (const header of response.headers.getSetCookie()) {
      const pair = header.split(";", 1)[0];
      cookies.set(pair.split("=", 1)[0], pair);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw Object.assign(Error(`${path} returned HTTP ${response.status}`), {
        path,
        status: response.status,
      });
    }
    return (await response.json()) as T;
  };
}
const owner = session();
const viewer = session();

async function call(
  name: string,
  args: Record<string, unknown>,
  error = false,
) {
  const result = CallToolResultSchema.parse(
    await mcp.callTool({ name, arguments: args }),
  );
  assert.equal(
    result.isError,
    error,
    `${name} ${JSON.stringify(result.content)}`,
  );
  assert(result.structuredContent);
  const [block] = result.content;
  assert.equal(block.type, "text");
  assert.deepEqual(JSON.parse(block.text), result.structuredContent);
  return result.structuredContent;
}

async function review(
  api: CallApi,
  tool: keyof typeof operations,
  args: Record<string, unknown> = {},
) {
  const proposal = await call(tool, { ...args, handle });
  const id = z.uuidv4().parse(proposal.id);
  assert.partialDeepStrictEqual(proposal, {
    tool,
    status: "pending",
    executed: false,
    requiresConfirmation: true,
    url: origin + "/#assist/" + id,
  });
  assert(!Object.hasOwn(proposal, "reader"));
  if (tool === "get_channel_summary")
    await assert.rejects(inspectReview(id, viewer), WrongStudio);
  const action = await inspectReview(id, api);
  assert.equal(action.handle, handle);
  assert.equal(action.tool, tool);
  assert.equal(action.role, api === owner ? "owner" : "guest");
  assert.equal(action.expiresAt, proposal.expiresAt);
  const read = () => call("read_action_result", { id });
  assert.deepEqual(await read(), { id, tool, status: "pending" });
  return {
    id,
    approval: action.approval,
    async accept() {
      await action.accept(() => true);
      const answer = await read();
      assert.deepEqual(answer, {
        id,
        tool,
        status: "complete",
        data: answer.data,
      });
      return z.record(z.string(), z.unknown()).parse(answer.data);
    },
    read,
  };
}

async function approve(
  api: CallApi,
  tool: keyof typeof operations,
  args: Record<string, unknown> = {},
) {
  return (await review(api, tool, args)).accept();
}

async function publishFreePage(channel: Channel) {
  assert.deepEqual(await call("get_page", { handle }), channel);
  const headline = "QA requests";
  const edited = await call("compose_page", {
    page: channel.page,
    fields: { headline },
    offers: [{ kind: "message", amount: 0 }],
  });
  const page = PageSchema.parse(edited.page);
  assert.equal(page.headline, headline);
  assert.equal(
    page.offers.find((offer) => offer.kind === "message")?.amount,
    0,
  );
  const draft = await call("submit_page_draft", { page });
  const id = z.uuid().parse(draft.id);
  assert.equal(draft.published, false);
  assert.deepEqual(await approve(owner, "get_page_draft", { id }), {
    handle,
    id,
    page,
  });
  const publish = await review(owner, "publish_page_draft", {
    id,
    revision: channel.revision,
  });
  assert.deepEqual(publish.approval.previewPage, page);
  assert.deepEqual(await call("get_page", { handle }), channel);
  const revision = channel.revision + 1;
  assert.deepEqual(await publish.accept(), {
    handle,
    id,
    revision,
    published: true,
  });
  assert.deepEqual(await call("get_page", { handle }), {
    handle,
    revision,
    page,
  });
  return { page, revision };
}

async function checkQueue(channel: Channel) {
  const { page, revision } = await publishFreePage(channel);
  const donation = { name: "Мира", message: "Спасибо за стрим!", amount: 0 };
  const input = { kind: "message", ...donation };
  const preview = await call("preview_donation", { page, ...donation });
  const quote = await approve(viewer, "prepare_request", { input, revision });
  assert.partialDeepStrictEqual(quote, {
    handle,
    revision,
    ...input,
    submitted: false,
    announcement: { text: "Мира. Спасибо за стрим!" },
  });
  assert.partialDeepStrictEqual(preview.donation, {
    name: input.name,
    seconds: quote.seconds,
    announcement: quote.announcement,
    amount: null,
  });
  const send = await review(viewer, "send_request", { input, revision });
  assert.deepEqual(await owner("inbox"), []);
  const sent = await send.accept();
  const ticketId = z.uuidv4().parse(sent.ticketId);
  assert.deepEqual(sent, {
    handle,
    ticketId,
    amount: 0,
    status: "pending",
    fundingRequested: false,
  });
  const duplicate = await call("read_action_result", { id: send.id }, true);
  assert.match(String(duplicate.error), /collected/);

  const ticket = await viewer<Ticket>(`tickets/${ticketId}`);
  assert.deepEqual(ticket, {
    handle,
    id: ticketId,
    input,
    seconds: quote.seconds,
    created: ticket.created,
    status: "pending",
  });
  assert.partialDeepStrictEqual(await approve(owner, "get_channel_summary"), {
    handle,
    revision,
    pending: 1,
    awaitingViewer: 0,
    paused: false,
  });
  const queue = await approve(owner, "list_inbox");
  assert.equal(queue.total, 1);
  assert.deepEqual(queue.tickets, [
    {
      ticketId,
      ...input,
      status: "pending",
      seconds: ticket.seconds,
      created: ticket.created,
      trial: false,
      replayable: false,
    },
  ]);
  const reject = await review(owner, "reject_request", { ticketId });
  assert.deepEqual(await viewer(`tickets/${ticketId}`), ticket);
  assert.deepEqual(await reject.accept(), {
    handle,
    ticketId,
    status: "rejected",
  });
  assert.partialDeepStrictEqual(
    await approve(viewer, "get_receipt", { ticketId }),
    {
      handle,
      ticketId,
      ...input,
      status: "rejected",
      receipt: null,
      fundingRequested: false,
    },
  );
  assert.equal((await approve(owner, "list_inbox")).total, 0);

  const seconds = 600;
  assert.deepEqual(await approve(owner, "set_cooldown", { seconds }), {
    handle,
    seconds,
  });
  assert.deepEqual(
    await approve(owner, "update_moderation", {
      mode: "add",
      blockedWords: ["QA Phrase"],
    }),
    { handle, updated: true },
  );
  const policy = {
    blockedWords: ["qa phrase"],
    blockedVideos: [],
    blockedHosts: [],
    cooldown: seconds,
  };
  assert.deepEqual(await approve(owner, "get_moderation"), { handle, policy });
  assert.deepEqual(await owner("account/moderation"), policy);

  // Both attempts must fail at submission, and the broker must return no data.
  for (const [message, status] of [
    ["QA PHRASE", 400],
    ["Too soon", 429],
  ] as const) {
    const attempt = await review(viewer, "send_request", {
      revision,
      input: { ...input, message },
    });
    await assert.rejects(attempt.accept(), {
      path: `channel/${handle}/request`,
      status,
    });
    const failure = await attempt.read();
    assert.partialDeepStrictEqual(failure, {
      id: attempt.id,
      tool: "send_request",
      status: "failed",
    });
    assert(!Object.hasOwn(failure, "data"));
  }
  assert.deepEqual(await owner("inbox"), [{ ...ticket, status: "rejected" }]);
}

async function checkTrial() {
  const test = await approve(owner, "add_trial", {
    input: { kind: "message", name: "Mira", message: "Sound check", amount: 0 },
  });
  assert.partialDeepStrictEqual(test, { handle, status: "pending", trial: true });
  const ticketId = z.uuidv4().parse(test.ticketId);
  const accepted = await approve(owner, "accept_request", { ticketId });
  assert.partialDeepStrictEqual(accepted, { handle, ticketId, status: "accepted" });
  const roomId = z.uuid().parse(accepted.roomId);
  const ready = {
    handle,
    roomId,
    status: "ready",
    ticket: true,
    mode: "free",
    messageTrial: true,
    audioOutput: null,
  };
  assert.partialDeepStrictEqual(await approve(owner, "host_status"), ready);
  // Host audio needs a user gesture. A handoff must leave the trial ready.
  const handoff = await approve(owner, "start_round", { roomId, audioOutput: "host" });
  assert.partialDeepStrictEqual(handoff, { roomId, started: false, next: { href: "#host" } });
  assert.partialDeepStrictEqual(await approve(owner, "host_status"), ready);
  await approve(owner, "stop_round", { roomId });
  assert.equal((await approve(owner, "get_payment_statement")).rowCount, 0);
}

async function checkLibrary() {
  const scenario = validateScenario(
    (await call("get_template", { id: 3 })).scenario,
  );
  const submit = await review(owner, "submit_private_draft", { scenario });
  assert.deepEqual(submit.approval.previewScenario, scenario);
  assert.deepEqual(await owner("drafts"), []);
  const saved = await submit.accept();
  const id = z.uuid().parse(saved.id);
  assert.deepEqual(saved, {
    handle,
    id,
    source: "mcp",
    published: false,
    listing: false,
  });
  const library = await approve(owner, "list_private_drafts");
  assert.equal(library.total, 1);
  assert.deepEqual(library.drafts, await owner("drafts"));
  assert.deepEqual(await approve(owner, "get_private_draft", { id }), {
    handle,
    id,
    scenario,
  });
  await assert.rejects(viewer(`draft/${id}`), { status: 404 });

  // The built-in Heart meter is free. Do not publish a listing or buy one.
  const component = { id: "bda94dea-5665-4eab-bc26-000000000001" };
  const catalog = await approve(owner, "list_studio_catalog", component);
  assert.equal(catalog.total, 1);
  assert(Array.isArray(catalog.items) && catalog.items.length === 1);
  assert.partialDeepStrictEqual(catalog.items[0], {
    ...component,
    price: 0,
    owned: true,
    receipt: null,
    license: "CC0-1.0",
  });
  const item = await approve(owner, "get_owned_component", component);
  assert.equal(item.id, component.id);
  assert.deepEqual(item.source, await owner(`catalog/${component.id}/source`));
}

async function checkStatus() {
  assert.deepEqual(await approve(viewer, "live_status"), {
    handle,
    status: "idle",
  });
  assert.deepEqual(await approve(owner, "host_status"), {
    handle,
    status: "idle",
  });
  assert.deepEqual(await approve(owner, "get_source_status"), {
    handle,
    sources: { streaming: 0, active: 0, standby: 0, camera: 0, screen: 0 },
  });
  const network = "local Fiber devnet";
  assert.deepEqual(await approve(owner, "list_round_history"), {
    handle,
    network,
    searched: 0,
    rounds: [],
  });
  const statement = await approve(owner, "get_payment_statement");
  assert.partialDeepStrictEqual(statement, {
    handle,
    network,
    matchingRecords: 0,
    rowCount: 0,
    nextCursor: null,
    totals: { paid: { amount: 0, count: 0 } },
  });
  assert.deepEqual(statement.entries, []);
}

try {
  await mcp.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL("./mcp.ts", import.meta.url))],
      env: { FANFOLD_PORT: "4320" },
    }),
  );
  const channel = await owner<Channel>("account/register", {
    handle,
    name: "Assist QA",
    password: randomUUID(),
  });
  try {
    assert.equal(channel.handle, handle);
    assert.equal(await viewer("account"), null);
    await checkQueue(channel);
    await checkLibrary();
    await checkStatus();
    await checkTrial();
  } finally {
    await owner("account/logout", {});
  }
} finally {
  await mcp.close();
}
console.info("Assist QA passed for @" + handle + ". No holds or payments.");
