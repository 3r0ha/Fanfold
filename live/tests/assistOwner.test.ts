import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { z } from "zod";
import type { CallApi } from "../shared/assistOperation.ts";
import { ownerOps } from "../shared/assistOwner.ts";
import { defaultPage, type Channel, type Ticket } from "../shared/channel.ts";
import { defaultPolicy, type Policy } from "../shared/moderation.ts";

const handle = "radio";
const input = {
  kind: "message",
  name: "Rae",
  message: "Hello!",
  amount: 5,
} as const;
const banner = { asset: "a".repeat(64), placement: "corner" } as const;

function setup() {
  const channel: Channel = { handle, revision: 3, page: defaultPage("Studio") };
  const ticket: Ticket = {
    handle,
    id: randomUUID(),
    status: "pending",
    input: { ...input },
    seconds: 15,
    created: new Date().toISOString(),
  };
  const tickets = [ticket];
  const policy = { ...defaultPolicy(), blockedWords: ["keep"], cooldown: 8 };
  const posts: [string, unknown][] = [];
  const roomId = randomUUID();
  const api: CallApi = async <T>(path: string, body?: unknown) => {
    if (body === undefined) {
      if (path === "account") return structuredClone(channel) as T;
      if (path === "account/moderation") return structuredClone(policy) as T;
      if (path === "inbox") return structuredClone(tickets) as T;
      if (path === "sources")
        return { streaming: 1, active: 2, standby: 0, private: "hidden" } as T;
    } else {
      posts.push([path, body]);
      if (path === "account/moderation")
        return (body as { policy: Policy }).policy as T;
      if (path === "account/cooldown")
        return {
          ...policy,
          cooldown: (body as { seconds: number }).seconds,
        } as T;
      if (path === "account/page")
        return { ...(body as Channel), revision: channel.revision + 1 } as T;
      if (path === "account/trial")
        return { ...ticket, ...(body as Ticket), trial: true } as T;
      if (path === "inbox/replay") return { roomId } as T;
      if (path === `inbox/${ticket.id}/accept`)
        return {
          ...ticket,
          status: "accepted",
          roomId,
          roomStatus: "funding",
        } as T;
      if (path === `inbox/${ticket.id}/reject`)
        return { ...ticket, status: "rejected" } as T;
    }
    throw Error(`Unexpected request to ${path}`);
  };
  return {
    api,
    channel,
    ticket,
    tickets,
    policy,
    posts,
    roomId,
    selected: { handle, ticketId: ticket.id },
  };
}

test("owner operations have strict tool schemas and never take an API path", () => {
  for (const [key, op] of Object.entries(ownerOps)) {
    assert.equal(op.role, "owner");
    assert.match(key, /^[a-z_]+$/);
    assert.equal(
      z.toJSONSchema(op.schema, { io: "input" }).additionalProperties,
      false,
    );
    assert.equal(op.schema.safeParse({ handle, path: "other" }).success, false);
  }
  assert.equal(
    ownerOps.list_inbox.schema.safeParse({ handle, limit: 21 }).success,
    false,
  );
  assert.equal(
    ownerOps.accept_request.schema.safeParse({ handle, ticketId: "../other" })
      .success,
    false,
  );
});

test("channel and source summaries share only offer settings and counts", async () => {
  const { api, posts, ticket } = setup();
  const summary = await ownerOps.get_channel_summary.review({ handle }, api);
  const signals = await ownerOps.get_source_status.review({ handle }, api);
  const data = await summary.run();
  assert.equal(data.revision, 3);
  assert.equal(data.pending, 1);
  assert.doesNotMatch(JSON.stringify(data), /Rae|Hello|headline/);
  assert.deepEqual(await signals.run(), {
    handle,
    sources: { streaming: 1, active: 2, standby: 0, camera: 0, screen: 0 },
  });
  assert.ok(!JSON.stringify(data).includes(ticket.id));
  await assert.rejects(
    ownerOps.get_channel_summary.review({ handle: "elsewhere" }, api),
    /Sign in/,
  );
  assert.deepEqual(posts, []);
});

test("Inbox shares the reviewed page without sponsor notes, stream links, receipts or foreign tickets", async () => {
  const { api, ticket, tickets, posts } = setup();
  ticket.input = { ...input, kind: "sponsor", banner, message: "private memo" };
  ticket.receipt = { status: "paid", amount: 5, hash: "private hash" };
  tickets.push(
    {
      ...ticket,
      id: randomUUID(),
      handle: "other",
      input: { ...input, name: "Outsider" },
    },
    {
      ...ticket,
      id: randomUUID(),
      input: {
        ...input,
        kind: "music",
        source: "https://radio.example.org/live?key=private",
      },
    },
    { ...ticket, id: randomUUID(), status: "withdrawn" },
    { ...ticket, id: randomUUID(), input: { ...input, name: "Next" } },
  );
  const reviewed = await ownerOps.list_inbox.review({ handle, limit: 2 }, api);
  ticket.input.name = "Changed";
  const result = await reviewed.run();
  assert.equal(result.total, 3);
  assert.equal(result.nextOffset, 2);
  assert.doesNotMatch(
    JSON.stringify([reviewed, result]),
    /private memo|private hash|key=private|Outsider|Changed|Next|https:/,
  );
  assert.match(JSON.stringify(result), /radio\.example\.org/);
  assert.match(JSON.stringify(result), /corner/);
  const end = await ownerOps.list_inbox.review({ handle, offset: 2 }, api);
  const last = await end.run();
  assert.equal(last.nextOffset, null);
  assert.match(JSON.stringify(last), /Next/);
  const one = await ownerOps.list_inbox.review(
    { handle, ticketId: tickets[3].id },
    api,
  );
  const withdrawn = await one.run();
  assert.equal(withdrawn.total, 1);
  assert.match(JSON.stringify(withdrawn), /withdrawn/);
  assert.deepEqual(posts, []);
});

test("only the chosen pending request can be accepted or declined", async () => {
  const { api, ticket, selected, posts, policy, roomId } = setup();
  ticket.input = {
    ...input,
    kind: "sponsor",
    banner,
    message: "private memo",
    requireObs: true,
  };
  const accept = await ownerOps.accept_request.review(selected, api);
  assert.equal(accept.image, `/api/media/${banner.asset}`);
  assert.match(JSON.stringify(accept.facts), /Live stream required/);
  assert.doesNotMatch(JSON.stringify(accept), /private memo/);
  assert.deepEqual(posts, []);
  assert.deepEqual(await accept.run(), {
    ...selected,
    status: "accepted",
    roomId,
    roomStatus: "funding",
  });
  policy.blockedWords.push("rae");
  await assert.rejects(
    ownerOps.accept_request.review(selected, api),
    /Blocked/,
  );
  const reject = await ownerOps.reject_request.review(selected, api);
  assert.deepEqual(await reject.run(), { ...selected, status: "rejected" });
  assert.deepEqual(posts, [
    [`inbox/${ticket.id}/accept`, {}],
    [`inbox/${ticket.id}/reject`, {}],
  ]);
});

test("a modified, withdrawn or foreign ticket cannot be confirmed", async () => {
  const { api, selected, ticket, posts } = setup();
  const shown = await ownerOps.accept_request.review(selected, api);
  ticket.input.message = "Changed";
  await assert.rejects(shown.run(), /changed/);
  ticket.status = "withdrawn";
  await assert.rejects(shown.run(), /pending/);
  ticket.status = "pending";
  ticket.handle = "other";
  await assert.rejects(ownerOps.reject_request.review(selected, api), /inbox/);
  assert.deepEqual(posts, []);
});

test("replay needs a completed viewer message and uses the original ticket ID", async () => {
  const { api, ticket, selected, posts, roomId } = setup();
  await assert.rejects(
    ownerOps.replay_message.review(selected, api),
    /completed/,
  );
  Object.assign(ticket, {
    status: "accepted",
    roomId: randomUUID(),
    roomStatus: "paid",
    trial: true,
  });
  await assert.rejects(
    ownerOps.replay_message.review(selected, api),
    /completed/,
  );
  ticket.trial = false;
  const page = await ownerOps.list_inbox.review(
    { handle, status: "replayable" },
    api,
  );
  assert.equal((await page.run()).total, 1);
  const replay = await ownerOps.replay_message.review(selected, api);
  assert.deepEqual(posts, []);
  assert.deepEqual(await replay.run(), { ...selected, replay: true, roomId });
  assert.deepEqual(posts, [["inbox/replay", { id: ticket.id }]]);
});

test("trial uses a fresh ID, current offer, voice preview and exact page revision", async () => {
  const { api, channel, posts, policy } = setup();
  const trial = await ownerOps.add_trial.review({ handle, input }, api);
  assert.match(JSON.stringify(trial.facts), /Test\. Rae/);
  assert.deepEqual(posts, []);
  const saved = await trial.run();
  assert.equal(saved.trial, true);
  assert.ok(z.uuidv4().safeParse(saved.ticketId).success);
  assert.deepEqual(posts, [
    ["account/trial", { handle, input, id: saved.ticketId, revision: 3 }],
  ]);
  const stale = await ownerOps.add_trial.review({ handle, input }, api);
  channel.revision++;
  await assert.rejects(stale.run(), /changed/);
  await assert.rejects(
    ownerOps.add_trial.review({ handle, input: { ...input, amount: 0 } }, api),
    /price/,
  );
  policy.blockedWords.push("hello");
  await assert.rejects(
    ownerOps.add_trial.review({ handle, input }, api),
    /Blocked/,
  );
  assert.equal(posts.length, 1);
});

test("trial videos respect the channel clip length and use canonical public links", async () => {
  const { api, posts } = setup();
  const clip = {
    ...input,
    kind: "video",
    amount: 1,
    source: "https://youtu.be/abcd1234XYZ?t=5&tracking=private",
  };
  await assert.rejects(
    ownerOps.add_trial.review(
      {
        handle,
        input: { ...clip, source: clip.source + "&end=45" },
      },
      api,
    ),
    /15 seconds/,
  );
  const review = await ownerOps.add_trial.review({ handle, input: clip }, api);
  assert.match(JSON.stringify(review.facts), /start=5&end=20/);
  assert.deepEqual(posts, []);
  await review.run();
  assert.doesNotMatch(JSON.stringify([review, posts]), /tracking|private/);
  assert.equal(
    ownerOps.add_trial.schema.safeParse({
      handle,
      input: {
        ...input,
        kind: "sponsor",
        banner,
        message: "private banner note",
      },
    }).success,
    false,
  );
});

test("pause and resume preserve the current page and reject stale edits", async () => {
  const { api, channel, posts } = setup();
  await assert.rejects(
    ownerOps.resume_requests.review({ handle }, api),
    /already/,
  );
  const stale = await ownerOps.pause_requests.review({ handle }, api);
  channel.revision++;
  await assert.rejects(stale.run(), /changed/);
  assert.deepEqual(posts, []);
  for (const paused of [true, false]) {
    channel.page.paused = !paused;
    const op = paused ? ownerOps.pause_requests : ownerOps.resume_requests;
    const review = await op.review({ handle, revision: channel.revision }, api);
    assert.deepEqual(await review.run(), { handle, paused, revision: 5 });
    assert.deepEqual(posts.at(-1), [
      "account/page",
      { ...channel, page: { ...channel.page, paused } },
    ]);
  }
});

test("moderation edits show canonical differences and retain other rules", async () => {
  const { api, policy, posts } = setup();
  const read = await ownerOps.get_moderation.review({ handle }, api);
  assert.match(JSON.stringify(read.facts), /keep/);
  assert.deepEqual(await read.run(), { handle, policy });
  const edit = await ownerOps.update_moderation.review(
    {
      handle,
      mode: "add",
      blockedWords: ["SPAM", "Spam"],
      blockedHosts: ["https://Radio.example.org/file?key=private"],
      blockedVideos: ["https://youtu.be/abcd1234XYZ?t=5"],
    },
    api,
  );
  assert.match(JSON.stringify(edit.facts), /radio\.example\.org/);
  assert.doesNotMatch(JSON.stringify(edit.facts), /private|keep/);
  assert.deepEqual(posts, []);
  assert.deepEqual(await edit.run(), { handle, updated: true });
  assert.deepEqual(posts, [
    [
      "account/moderation",
      {
        handle,
        before: policy,
        policy: {
          blockedWords: ["keep", "spam"],
          blockedHosts: ["radio.example.org"],
          blockedVideos: ["abcd1234XYZ"],
          cooldown: 8,
        },
      },
    ],
  ]);
  const stale = await ownerOps.update_moderation.review(
    { handle, mode: "remove", blockedWords: ["keep"] },
    api,
  );
  policy.blockedWords.push("new");
  await assert.rejects(stale.run(), /changed/);
  assert.equal(posts.length, 1);
  const replace = await ownerOps.update_moderation.review(
    { handle, mode: "replace", blockedWords: [] },
    api,
  );
  assert.match(JSON.stringify(replace.facts), /Unblock/);
  await replace.run();
  assert.deepEqual(posts.at(-1), [
    "account/moderation",
    { handle, before: policy, policy: { ...policy, blockedWords: [] } },
  ]);
});

test("cooldown updates use the previous wait only and omit all blocked entries", async () => {
  const { api, policy, posts } = setup();
  const stale = await ownerOps.set_cooldown.review({ handle, seconds: 5 }, api);
  policy.cooldown = 9;
  await assert.rejects(stale.run(), /changed/);
  const review = await ownerOps.set_cooldown.review(
    { handle, seconds: 0 },
    api,
  );
  assert.doesNotMatch(JSON.stringify(review.facts), /keep/);
  assert.deepEqual(posts, []);
  policy.blockedWords.push("more");
  assert.deepEqual(await review.run(), { handle, seconds: 0 });
  assert.deepEqual(posts, [
    ["account/cooldown", { handle, before: 9, seconds: 0 }],
  ]);
});
