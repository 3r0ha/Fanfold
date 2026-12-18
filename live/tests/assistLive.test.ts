import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { liveOps } from "../shared/assistLive.ts";
import type { CallApi } from "../shared/assistOperation.ts";
import type { Room } from "../shared/contract.ts";
import { examples } from "../shared/examples.ts";
import { tracks } from "../shared/music.ts";
import { initial } from "../shared/scenario.ts";

const handle = "studio";
const target = { handle, roomId: crypto.randomUUID() };
const vote = { ...target, stageId: "trick", index: 1 };
const key = "fanfold.viewer";
const banner = { asset: "a".repeat(64), placement: "corner" } as const;
const receipt = {
  key: "private-key",
  hash: "private-hash",
  invoice: "private-invoice",
  payment: "private-payment",
  status: "held",
  amount: 7,
} as const;

beforeEach(() => sessionStorage.removeItem(key));

function fixture(overrides: Partial<Room> = {}) {
  const scenario = structuredClone(examples[0]);
  const room: Room = {
    id: target.roomId,
    owner: handle,
    scenario,
    status: "playing",
    sponsor: "",
    mode: "free",
    amount: 0,
    goal: 0,
    run: initial(scenario),
    deadline: Date.now() + 60_000,
    receipts: [],
    observedMs: 0,
    reason: "",
    ...overrides,
  };
  const gets: string[] = [];
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  const config = { payments: true };
  const sources = { active: 0, streaming: 0 };
  const api: CallApi = async <T>(path: string, body?: unknown) => {
    if (body === undefined) gets.push(path);
    else posts.push({ path, body: JSON.parse(JSON.stringify(body)) });
    if (path === "config") return config as T;
    if (path === "sources") return sources as T;
    assert.match(path, /^(rooms|(room|action)\?channel=studio(&audience=1)?)$/);
    if (path.endsWith("&audience=1") && (room.ticket || room.replay)) {
      if (room.status !== "playing") return null as T;
      return {
        ...room,
        amount: room.hideAmount ? 0 : room.amount,
        receipts: [],
      } as T;
    }
    return room as T;
  };
  return { room, api, gets, posts, config, sources };
}

test("round creation checks the same launch restrictions and writes only on approval", async () => {
  const { room, api, config, posts } = fixture({
    mode: "crowd",
    status: "funding",
    goal: 3,
    amount: 7,
  });
  const proposal = {
    handle,
    mode: room.mode,
    amount: 7,
    goal: 3,
    scenario: room.scenario,
  };
  const create = (fields = {}) =>
    liveOps.create_round.review({ ...proposal, ...fields }, api);
  assert.equal(liveOps.create_round.role, "owner");
  await assert.rejects(create({ amount: 0 }), /amount/);
  await assert.rejects(create({ requireObs: true }), /OBS/);
  await assert.rejects(create({ mode: "sponsor" }), /one pledge/);
  await assert.rejects(create({ scenario: examples[4] }), /current round/);
  await assert.rejects(create(), /current round/);
  room.ticket = true;
  config.payments = false;
  await assert.rejects(create(), /disabled/);
  await create({ mode: "free", goal: 0, amount: 0 });
  config.payments = true;
  const spin = await create({ scenario: examples[4] });
  assert.match(JSON.stringify(spin.facts), /wheel for at least 75%/i);
  const review = await create();
  assert.match(JSON.stringify(review.facts), /21 test CKB/);
  assert.equal(posts.length, 0);
  delete room.ticket;
  const result = await review.run();
  assert.equal(result.roomId, room.id);
  assert.deepEqual(posts, [
    {
      path: "rooms",
      body: { mode: "crowd", scenario: room.scenario, amount: 7, goal: 3 },
    },
  ]);
});

test("live status discloses measured effects without including source identities", async () => {
  const reading = {
    kind: "wheel" as const,
    stageId: "wheel",
    requiredMs: 3000,
    observedMs: 2999,
  };
  const raw = { ...reading, actor: "private-actor" };
  const { api } = fixture({
    mode: "crowd",
    amount: 2,
    goal: 1,
    effects: [raw],
  });
  const action = await liveOps.host_status.review({ handle }, api);
  const result = await action.run();
  assert.deepEqual(result.effects, [reading]);
  assert.match(JSON.stringify(action.facts), /2999 ms shown/);
  assert.doesNotMatch(JSON.stringify(result), /private-actor/);
});

test("a stale scene or channel cannot receive a vote", async () => {
  const { room, api, posts } = fixture({ owner: "other" });
  await assert.rejects(liveOps.cast_vote.review(vote, api), /channel changed/);
  room.owner = handle;
  room.deadline = 1;
  await assert.rejects(liveOps.cast_vote.review(vote, api), /ended/);
  assert.equal(posts.length, 0);
});

test("status separates public and owner views, counts votes and strips sensitive fields", async () => {
  const { room, api, gets, posts } = fixture({
    mode: "crowd",
    amount: 7,
    goal: 1,
    ticket: true,
    hideAmount: true,
    receipts: [receipt],
    draw: 0.3,
    reason: "private-note",
  });
  room.run.votes["private-actor"] = 1;
  room.scenario.stages[4].music = {
    tracks: [
      { ...tracks[0], stream: "https://example.com/private-stream" },
      tracks[1],
    ],
    volume: 0.4,
    offset: 0,
  };
  const result = await (
    await liveOps.live_status.review({ handle }, api)
  ).run();
  assert.equal(result.stageId, vote.stageId);
  for (const field of ["amount", "goal", "reserved", "held", "paid"])
    assert.equal(field in result, false);
  assert.doesNotMatch(JSON.stringify(result), /private-|draw|invoice/);
  assert.match(JSON.stringify(result.choices), /"votes":1/);
  room.status = "ready";
  assert.equal(
    (await (await liveOps.live_status.review({ handle }, api)).run()).status,
    "idle",
  );
  const owner = await (await liveOps.host_status.review({ handle }, api)).run();
  assert.partialDeepStrictEqual(owner, {
    status: "ready",
    amount: 7,
    goal: 1,
    reserved: 1,
    held: 1,
    paid: 0,
  });
  assert.doesNotMatch(JSON.stringify(owner), /private-|draw|invoice/);
  assert.deepEqual(gets, [
    "room?channel=studio&audience=1",
    "room?channel=studio&audience=1",
    "room?channel=studio",
  ]);
  assert.deepEqual(posts, []);
});

test("action results follow the same funding visibility as status", async () => {
  const { room, api } = fixture({
    mode: "crowd",
    amount: 7,
    goal: 1,
    ticket: true,
    hideAmount: true,
    receipts: [receipt],
  });
  const audience = await (await liveOps.cast_vote.review(vote, api)).run();
  for (const field of ["amount", "goal", "reserved", "held", "paid"])
    assert.equal(field in audience, false);

  room.run.stageId = "landing";
  const host = await (
    await liveOps.host_choice.review({ ...vote, stageId: "landing" }, api)
  ).run();
  assert.partialDeepStrictEqual(host, {
    amount: 7,
    goal: 1,
    reserved: 1,
    held: 1,
    paid: 0,
  });

  delete room.hideAmount;
  const visible = await (
    await liveOps.live_status.review({ handle }, api)
  ).run();
  assert.partialDeepStrictEqual(visible, { amount: 7, goal: 1 });
  for (const field of ["reserved", "held", "paid"])
    assert.equal(field in visible, false);

  delete room.ticket;
  const standalone = await (
    await liveOps.live_status.review({ handle }, api)
  ).run();
  assert.partialDeepStrictEqual(standalone, { reserved: 1, held: 1, paid: 0 });
});

test("votes and taps use the tab identity, require the exact scene and never accept extra controls", async () => {
  const { room, api, posts } = fixture();
  assert.equal(liveOps.cast_vote.role, "guest");
  assert.equal(liveOps.host_choice.role, "owner");
  for (const extra of [
    { actor: crypto.randomUUID() },
    { action: "frame" },
    { obs: "streaming" },
    { count: 10 },
  ])
    assert.throws(() => liveOps.cast_vote.review({ ...vote, ...extra }, api));
  await assert.rejects(liveOps.host_choice.review(vote, api), /unavailable/);
  await assert.rejects(
    liveOps.cast_vote.review({ ...vote, stageId: "spin" }, api),
    /ended/,
  );
  await assert.rejects(
    liveOps.cast_vote.review({ ...vote, roomId: crypto.randomUUID() }, api),
    /on stage/,
  );
  const review = await liveOps.cast_vote.review(vote, api);
  assert.match(JSON.stringify(review.facts), /360 spin/);
  assert.equal(sessionStorage.getItem(key), null);
  assert.equal(posts.length, 0);
  await review.run();
  const actor = sessionStorage.getItem(key);
  assert.ok(actor);
  assert.deepEqual(posts[0], {
    path: "action?channel=studio&audience=1",
    body: {
      id: target.roomId,
      stageId: "trick",
      actor,
      action: "event",
      event: { type: "choose", index: 1 },
    },
  });
  room.run.votes[actor] = 1;
  await assert.rejects(liveOps.cast_vote.review(vote, api), /already voted/);
  room.run.stageId = "flip";
  await (
    await liveOps.rally_tap.review({ ...target, stageId: "flip" }, api)
  ).run();
  assert.equal(posts[1].body.actor, actor);
  assert.deepEqual(posts[1].body.event, { type: "tap" });
  room.run.stageId = "landing";
  await (
    await liveOps.host_choice.review({ ...vote, stageId: "landing" }, api)
  ).run();
  assert.equal(posts[2].path, "action?channel=studio");
  assert.deepEqual(posts[2].body.event, { type: "choose", index: 1 });
});

test("a sponsor can reserve exactly one reviewed pledge with a menu track and artwork", async () => {
  const { room, api, posts } = fixture({
    mode: "sponsor",
    status: "funding",
    amount: 7,
    goal: 1,
    requireObs: true,
  });
  room.scenario.stages[4].music = { tracks, offset: 0, volume: 0.5 };
  const input = {
    ...target,
    amount: 7,
    sponsor: "A sponsor",
    trackId: "orbit",
    banner,
  };
  const fund = (fields = {}) =>
    liveOps.fund_round.review({ ...input, ...fields }, api);
  await assert.rejects(fund({ amount: 5 }), /amount/);
  await assert.rejects(fund({ sponsor: undefined }), /name/);
  await assert.rejects(fund({ trackId: undefined }), /track/);
  const review = await fund();
  assert.equal(review.image, "/api/media/" + banner.asset);
  assert.equal(review.confirm, "Hold 7 test CKB");
  assert.match(JSON.stringify(review.facts), /OBS.*A sponsor.*Orbit/);
  assert.equal(posts.length, 0);
  await review.run();
  assert.deepEqual(posts[0].body, {
    id: target.roomId,
    stageId: "trick",
    actor: sessionStorage.getItem(key),
    action: "fund",
    sponsor: "A sponsor",
    trackId: "orbit",
    banner,
  });
  room.receipts = [receipt];
  await assert.rejects(fund(), /full/);
  room.receipts = [];
  room.mode = "crowd";
  await assert.rejects(fund(), /sponsor/);
  await (await fund({ sponsor: undefined, banner: undefined })).run();
  assert.equal("sponsor" in posts[1].body, false);
  assert.equal("banner" in posts[1].body, false);
  room.ticket = true;
  await assert.rejects(fund(), /on stage/);
});

test("strict sponsors need a real streaming report at review and start, stop releases the round", async () => {
  const { room, api, posts, sources } = fixture({
    status: "ready",
    mode: "sponsor",
    sponsor: "A sponsor",
    banner,
    receipts: [receipt],
    amount: 7,
    goal: 1,
    requireObs: true,
  });
  await assert.rejects(liveOps.start_round.review(target, api), /streaming/);
  sources.streaming = 1;
  const review = await liveOps.start_round.review(target, api);
  assert.equal(review.image, "/api/media/" + banner.asset);
  sources.streaming = 0;
  await assert.rejects(review.run(), /streaming/);
  assert.equal(posts.length, 0);
  sources.streaming = 1;
  await (await liveOps.start_round.review(target, api)).run();
  assert.equal(posts[0].body.action, "start");
  assert.equal(posts[0].body.obs, undefined);
  room.status = "playing";
  await (await liveOps.stop_round.review(target, api)).run();
  assert.equal(posts[1].body.action, "stop");
  room.status = "settling";
  await assert.rejects(liveOps.stop_round.review(target, api), /settling/);
});

test("music and Host speech require a real player, OBS audio uses the normal start and mute commands", async () => {
  const { api, room, posts } = fixture({ status: "ready" });
  const obs = { ...target, audioOutput: "obs" };
  await assert.rejects(liveOps.start_round.review(obs, api), /donation/);
  room.scenario.stages[4].music = { tracks, offset: 0, volume: 0.5 };
  const music = await liveOps.start_round.review(target, api);
  assert.equal(music.next?.href, "#host");
  assert.equal((await music.run()).started, false);
  delete room.scenario.stages[4].music;
  room.ticket = room.messageTrial = true;
  assert.equal(
    (await (await liveOps.start_round.review(target, api)).run()).started,
    false,
  );
  const start = await liveOps.start_round.review(obs, api);
  assert.match(JSON.stringify(start.facts), /silently/);
  assert.equal(posts.length, 0);
  await start.run();
  assert.equal(posts[0].body.audioOutput, "obs");
  room.status = "playing";
  room.audioOutput = "obs";
  room.obsAudio = "started";
  const status = await liveOps.host_status.review({ handle }, api);
  assert.partialDeepStrictEqual(await status.run(), {
    messageTrial: true,
    audioOutput: "obs",
    obsAudio: "started",
  });
  assert.ok(
    status.facts?.some(
      ([key, value]) => key === "OBS audio" && value === "started",
    ),
  );
  const stage = { ...target, stageId: "trick" };
  await (await liveOps.mute_obs_audio.review(stage, api)).run();
  assert.equal(posts[1].body.action, "mute");
  assert.equal(posts[1].body.actor, posts[0].body.actor);
  await assert.rejects(liveOps.cut_clip.review(stage, api), /clip/);
  room.scenario.stages[0].video = {
    youtube: "abcdefghijk",
    start: 5,
    muted: true,
  };
  await (await liveOps.cut_clip.review(stage, api)).run();
  assert.equal(posts[2].body.action, "cut");
});

test("sponsor reports stay scoped to the requested channel and omit extra fields", async () => {
  const report = {
    id: target.roomId,
    channel: handle,
    name: "Round",
    status: "paid",
  };
  const api: CallApi = async <T>(path: string, body?: unknown) => {
    assert.equal(path, "sponsorships");
    assert.equal(body, undefined);
    return [
      { ...report, note: "private-note" },
      { ...report, channel: "other" },
    ] as T;
  };
  const review = await liveOps.list_sponsorships.review({ handle }, api);
  assert.deepEqual(await review.run(), {
    sponsorships: [
      { roomId: target.roomId, channel: handle, name: "Round", status: "paid" },
    ],
  });
});

test("MCP starts only the viewer's alert unless playback is explicitly approved", async () => {
  const { api, room, posts } = fixture({ status: "ready", ticket: true });
  const options = { ...target, audioOutput: "obs", playVideo: true };
  await assert.rejects(
    liveOps.start_round.review(options, api),
    /video request/,
  );
  room.alertKind = "video";
  room.scenario.stages[0].video = {
    youtube: "abcdefghijk",
    start: 7,
    muted: true,
  };
  const alert = await liveOps.start_round.review(
    { ...target, audioOutput: "obs" },
    api,
  );
  assert.match(JSON.stringify(alert.facts), /Alert only/);
  await alert.run();
  assert.equal(posts[0].body.playVideo, undefined);
  const clip = await liveOps.start_round.review(options, api);
  assert.match(JSON.stringify(clip.facts), /Play abcdefghijk on Video screen/);
  await clip.run();
  assert.equal(posts[1].body.playVideo, true);
});
