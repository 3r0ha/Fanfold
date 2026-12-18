import { test, type TestContext } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { defaultPage, type Channel, type Ticket } from "../shared/channel.ts";
import { encodeAction, prepareAction } from "../shared/control.ts";
import { confirmAction, inspectAction } from "../src/controlReviewModel.ts";

const handle = "radio";
const revision = 2;
const input = {
  kind: "message",
  name: "Мира",
  message: "Привет!",
  amount: 5,
} as const;
const open = () => true;
function setup(t: TestContext) {
  const channel: Channel = {
    handle,
    revision,
    page: defaultPage("Morning show"),
  };
  const ticket: Ticket = {
    id: randomUUID(),
    input: { ...input },
    status: "pending",
    created: new Date().toISOString(),
    handle,
    seconds: 15,
  };
  const rules = {
    cooldown: 5,
    blockedWords: ["keep"],
    blockedVideos: [],
    blockedHosts: ["site.example"],
  };
  const posts: { url: string; body: unknown }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    if (opts.method === "POST") {
      const body = JSON.parse(String(opts.body));
      posts.push({ url, body });
      if (url === "/api/account/page")
        return Response.json({ ...body, revision: body.revision + 1 });
      return Response.json({ ok: true });
    }
    if (url === "/api/account") return Response.json(channel);
    if (url === "/api/inbox") return Response.json([ticket]);
    if (url === "/api/account/moderation") return Response.json(rules);
    throw Error("Unexpected route");
  });
  return { channel, ticket, rules, posts };
}

test("trial proposals show their content without posting and send the free test only once", async (t) => {
  const { posts } = setup(t);
  const a = prepareAction({ handle, revision, action: "trial", input });
  const encoded = encodeAction(a);
  const shown = await inspectAction(encoded, handle);
  assert.equal(shown.ticket?.trial, true);
  assert.deepEqual(shown.ticket?.input, input);
  assert.deepEqual(posts, []);
  await assert.rejects(
    confirmAction(encoded, shown, () => false),
    /closed/,
  );
  assert.deepEqual(posts, []);
  await confirmAction(encoded, shown, open);
  await assert.rejects(confirmAction(encoded, shown, open), /already/);
  assert.deepEqual(posts, [
    { url: "/api/account/trial", body: { handle, id: a.id, revision, input } },
  ]);
});

test("pause and resume keep the page design and use the exact revision", async (t) => {
  const { channel, posts } = setup(t);
  for (const action of ["pause", "resume"] as const) {
    channel.page.paused = action === "resume";
    const encoded = encodeAction(prepareAction({ handle, revision, action }));
    const shown = await inspectAction(encoded, handle);
    const saved = await confirmAction(encoded, shown, open);
    const page = { ...channel.page, paused: action === "pause" };
    assert.deepEqual(saved, { handle, revision: revision + 1, page });
    assert.deepEqual(posts.at(-1), {
      url: "/api/account/page",
      body: { handle, page, revision },
    });
  }
});

test("expired links, a different signed-in channel and stale revisions cannot write", async (t) => {
  const { channel, posts } = setup(t);
  const encoded = encodeAction(
    prepareAction({ handle, revision, action: "pause" }),
  );
  const shown = await inspectAction(encoded, handle);
  await assert.rejects(inspectAction(encoded, "different"), /radio/);
  channel.revision++;
  await assert.rejects(confirmAction(encoded, shown, open), /page changed/);
  channel.revision = revision;
  channel.handle = "another";
  await assert.rejects(
    confirmAction(encoded, shown, open),
    /signed-in channel changed/,
  );
  channel.handle = handle;
  t.mock.method(Date, "now", () => shown.action.expiresAt);
  await assert.rejects(confirmAction(encoded, shown, open), /expired/);
  assert.deepEqual(posts, []);
});

test("only the owner's current pending ticket can be moderated, with no fund request", async (t) => {
  const { ticket, posts } = setup(t);
  for (const action of ["accept", "reject"] as const) {
    const encoded = encodeAction(
      prepareAction({ handle, action, ticketId: ticket.id }),
    );
    const shown = await inspectAction(encoded, handle);
    assert.deepEqual(shown.ticket, ticket);
    ticket.status = "withdrawn";
    await assert.rejects(
      confirmAction(encoded, shown, open),
      /no longer waiting/,
    );
    ticket.status = "pending";
    ticket.input.message = "Something else";
    await assert.rejects(confirmAction(encoded, shown, open), /changed/);
    ticket.input.message = input.message;
    ticket.handle = "different";
    await assert.rejects(confirmAction(encoded, shown, open), /your inbox/);
    ticket.handle = handle;
    await confirmAction(encoded, shown, open);
  }
  assert.deepEqual(
    posts,
    ["accept", "reject"].map((action) => ({
      url: `/api/inbox/${ticket.id}/${action}`,
      body: {},
    })),
  );
});

test("only a finished viewer message prepares a replay", async (t) => {
  const { ticket, posts } = setup(t);
  const encoded = encodeAction(
    prepareAction({ handle, action: "replay", ticketId: ticket.id }),
  );
  await assert.rejects(inspectAction(encoded, handle), /completed/);
  ticket.status = "accepted";
  ticket.roomId = randomUUID();
  ticket.roomStatus = "paid";
  ticket.trial = true;
  await assert.rejects(inspectAction(encoded, handle), /completed/);
  ticket.trial = false;
  ticket.input.kind = "challenge";
  await assert.rejects(inspectAction(encoded, handle), /completed/);
  ticket.input.kind = "message";
  const shown = await inspectAction(encoded, handle);
  ticket.roomStatus = "cancelled";
  await assert.rejects(confirmAction(encoded, shown, open), /completed/);
  ticket.roomStatus = "paid";
  await confirmAction(encoded, shown, open);
  assert.deepEqual(posts, [
    { url: "/api/inbox/replay", body: { id: ticket.id } },
  ]);
});

test("wait changes use the previous wait only and never submit blocklists", async (t) => {
  const { rules, posts } = setup(t);
  const encoded = encodeAction(
    prepareAction({ handle, action: "cooldown", seconds: 0 }),
  );
  const shown = await inspectAction(encoded, handle);
  assert.equal(shown.before, 5);
  rules.cooldown = 10;
  await assert.rejects(confirmAction(encoded, shown, open), /changed/);
  const next = await inspectAction(encoded, handle);
  rules.blockedWords.push("another");
  await confirmAction(encoded, next, open);
  assert.deepEqual(posts, [
    { url: "/api/account/cooldown", body: { handle, before: 10, seconds: 0 } },
  ]);
});
