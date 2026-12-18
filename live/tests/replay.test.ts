import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { test } from "node:test";
import Fastify from "fastify";
import type { Channel, RequestInput, Ticket } from "../shared/channel.ts";
import type { Room } from "../shared/contract.ts";
import { defaultPolicy } from "../shared/moderation.ts";

const pgAvailable = ["initdb", "pg_ctl"].every(
  (bin) => spawnSync(bin, ["--version"]).status === 0,
);

test("Replay a moderated donation", { skip: !pgAvailable }, async (t) => {
  const dir = mkdtempSync("/tmp/ff-replay-");
  const pg = (...args: string[]) =>
    execFileSync("pg_ctl", ["-D", dir + "/db", ...args]);
  let started = false;
  t.after(() => {
    try {
      if (started) pg("-m", "fast", "stop");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  execFileSync("initdb", [
    "--locale=C",
    "--encoding=UTF8",
    "-U",
    "ff",
    "-A",
    "trust",
    "-D",
    dir + "/db",
  ]);
  pg("-l", dir + "/log", "-o", "-h '' -k " + dir, "start");
  started = true;
  process.env.DATABASE_URL = "postgres://ff@localhost/postgres?host=" + dir;
  delete process.env.FANFOLD_PAYMENTS;
  delete process.env.FANFOLD_DEVNET_FILE;
  delete process.env.FANFOLD_RECIPIENTS_FILE;
  const network = t.mock.method(globalThis, "fetch", async () =>
    Response.error(),
  );
  const { sql } = await import("../server/db.ts");
  const app = Fastify();
  try {
    const { registerMedia } = await import("../server/media.ts");
    const { registerAccounts } = await import("../server/accounts.ts");
    const { registerRooms, tickRooms } = await import("../server/room.ts");
    const { registerQueue } = await import("../server/queue.ts");
    await registerMedia(app);
    await registerAccounts(app);
    await registerRooms(app);
    await registerQueue(app);
    let now = Date.now();
    t.mock.method(Date, "now", () => now);
    async function call(
      url: string,
      cookie: string,
      payload?: object,
      status = 200,
    ) {
      const r = await app.inject({
        url: "/api/" + url,
        method: payload ? "POST" : "GET",
        headers: { cookie },
        payload,
      });
      assert.equal(r.statusCode, status, url + " " + r.body);
      return r;
    }
    const creator = async (handle: string) =>
      String(
        (
          await call("account/register", "", {
            handle,
            name: handle,
            password: randomUUID(),
          })
        ).headers["set-cookie"],
      ).split(";")[0];
    const handle = "studio";
    const host = await creator(handle);
    const other = await creator("other");
    const landing = await call("channel/studio", "");
    const viewer = String(landing.headers["set-cookie"]).split(";")[0];
    let { page, revision } = landing.json<Channel>();
    const message: RequestInput = {
      kind: "message",
      // Exercise the longest name without triggering the repeated-letter filter.
      name: "Яю".repeat(16),
      message: "Спасибо за стрим!",
      amount: 5,
    };
    async function submit(input: RequestInput, trial = false) {
      const id = randomUUID();
      if (trial)
        await call("account/trial", host, { handle, id, input, revision });
      else
        await call("channel/studio/request", viewer, { id, input, revision });
      return (await call("inbox/" + id + "/accept", host, {})).json<Ticket>();
    }
    const ticket = async (id: string) =>
      (await call("tickets/" + id, viewer)).json<Ticket>();
    const room = async () =>
      (await call("room?channel=studio", host)).json<Room>();
    const actor = randomUUID();
    const command = async (action: string, r: Room, status = 200) =>
      (
        await call(
          "action?channel=studio",
          host,
          { id: r.id, stageId: r.run.stageId, actor, action },
          status,
        )
      ).json<Room>();
    const replay = async (id: string, status = 200, cookie = host) =>
      (await call("inbox/replay", cookie, { id }, status)).json<{
        roomId: string;
      }>();
    async function play(ready: Room) {
      const started = await command("start", ready);
      now = started.deadline;
      await tickRooms();
      const card = await room();
      assert.equal(card.run.stageId, "show");
      if (ready.mode !== "free") {
        while (now < card.deadline) {
          await command("frame", card);
          now += 500;
        }
      }
      now = card.deadline;
      await tickRooms();
      return room();
    }
    const original = await submit(message);
    const { id } = original;
    await replay(id, 409);
    await call("tickets/" + id + "/fund", viewer, {});
    // Simulate the external updates only on this private Postgres database.
    // The same handlers as normal still decide the settlement from frames.
    process.env.FANFOLD_PAYMENTS = "off";
    await sql`UPDATE ff_payments SET status='held',invoice='Received',payment='Inflight'`;
    await tickRooms();
    assert.equal((await play(await room())).status, "settling");
    await replay(id, 409);
    await sql`UPDATE ff_payments SET status='paid',invoice='Paid',payment='Success',preimage=NULL WHERE decision='settle'`;
    await tickRooms();
    const paid = await room();
    assert.equal(paid.status, "paid");
    const receipt = await ticket(id);
    assert.equal(receipt.receipt?.amount, 5);
    const ledger = async () =>
      sql`SELECT key,status,hash,amount,decision FROM ff_payments`;
    const before = await ledger();

    await t.test(
      "Only the owner can request the original message and no overrides are accepted",
      async () => {
        await replay(id, 401, viewer);
        await replay(id, 404, other);
        await replay(randomUUID(), 404);
        await call("inbox/replay", host, { id, amount: 50 }, 400);
        await call("account/moderation", host, {
          handle,
          policy: { ...defaultPolicy(), blockedWords: ["СПАСИБО"] },
        });
        await replay(id, 409);
        await call("account/moderation", host, {
          handle,
          policy: defaultPolicy(),
        });
        assert.deepEqual(await room(), paid);
      },
    );

    await t.test(
      "Concurrent retries preserve the approved design, amount and speech through a later page change",
      async () => {
        page.accent = "#203040";
        page.alerts = {
          voice: "off",
          volume: 1,
          rate: 1,
          showAmount: false,
          sound: "none",
        };
        const offer = page.offers.find((o) => o.kind === "message");
        assert(offer);
        offer.amount = 0;
        page.offers.find((o) => o.kind === "mask")!.amount = 0;
        ({ page, revision } = (
          await call("account/page", host, { page, revision })
        ).json<Channel>());
        const [a, b] = await Promise.all([replay(id), replay(id)]);
        assert.deepEqual(a, b);
        const ready = await room();
        assert.deepEqual(a, { roomId: ready.id });
        assert.notEqual(ready.id, paid.id);
        assert.equal(ready.replay, true);
        assert.equal(ready.ticket, undefined);
        assert.equal(ready.mode, "free");
        assert.equal(ready.amount, 0);
        assert.equal(ready.goal, 0);
        assert.deepEqual(ready.receipts, []);
        assert.equal(ready.status, "ready");
        assert.match(ready.scenario.name, /^Replay/);
        assert.equal(ready.scenario.accent, paid.scenario.accent);
        assert(!JSON.stringify(ready).includes(id));
        assert(!JSON.stringify(ready).includes(paid.id));
        for (const [index, s] of ready.scenario.stages.entries()) {
          const source = paid.scenario.stages[index];
          assert.match(s.title, /^Replay/);
          assert.equal(s.sound, source.sound);
          assert.deepEqual(s.announcement, source.announcement);
          assert.equal(s.speak, source.speak);
          assert.deepEqual(
            s.layers.slice(0, source.layers.length),
            source.layers,
          );
          assert(s.layers.some((l) => l.text === "Replay"));
          assert(
            s.layers.some((l) => l.text === message.name + " · 5 test CKB"),
          );
        }
        await command("fund", ready, 400);
        const live = await command("start", ready);
        assert.deepEqual(await replay(id), a);
        assert.deepEqual(await room(), live);
        await command("stop", live);
        assert.equal((await room()).status, "cancelled");
        const next = await replay(id);
        assert.notEqual(next.roomId, a.roomId);
        assert.equal((await play(await room())).status, "complete");
        assert.deepEqual(await ticket(id), receipt);
        assert.deepEqual(await ledger(), before);
        const [saved] =
          await sql`SELECT state->'room' AS room FROM ff_rooms WHERE id=${paid.id}`;
        assert.deepEqual(saved.room, paid);
      },
    );
    await t.test(
      "OBS audio is opt-in and each replay scene accepts one source without earning playback time",
      async () => {
        await replay(id);
        const ready = await room();
        const action = {
          id: ready.id,
          stageId: ready.run.stageId,
          actor,
          action: "start",
          audioOutput: "obs",
        };
        const target = "action?channel=studio";
        const source = randomUUID();
        const second = randomUUID();
        const report = async (
          stageId: string,
          actor: string,
          state = "claim",
        ) =>
          (
            await call("obs-audio?channel=studio", "", {
              id: ready.id,
              stageId,
              actor,
              state,
            })
          ).json<{ accepted: boolean }>().accepted;
        const cue = action.stageId;
        assert.equal(await report(cue, source), false);
        await call(target, viewer, action, 403);
        await call(target, host, { ...action, audioOutput: "both" }, 400);
        await call(target, host, { ...action, action: "stop" }, 400);
        const live = (await call(target, host, action)).json<Room>();
        assert.equal(live.audioOutput, "obs");
        assert.ok(live.scenario.stages[1].announcement);
        assert.equal(await report(cue, actor), false);
        const claims = await Promise.all([
          report(cue, source),
          report(cue, second),
        ]);
        assert.equal(claims.filter(Boolean).length, 1);
        const winner = claims[0] ? source : second;
        assert.equal(await report(cue, winner), true);
        assert.equal(
          await report(cue, claims[0] ? second : source, "error"),
          false,
        );
        assert.equal(await report(cue, winner, "started"), true);
        assert.equal(await report(cue, winner), false);
        assert.equal(await report(cue, winner, "ended"), true);
        assert.equal(await report(cue, winner, "started"), false);
        assert.equal((await room()).obsAudio, "ended");
        now = live.deadline;
        await tickRooms();
        const card = await room();
        assert.equal(card.obsAudio, undefined);
        assert.equal(await report(cue, winner), false);
        assert.equal(await report(card.run.stageId, source), true);
        assert.equal(await report(card.run.stageId, source, "started"), true);
        const overlay = await call("room?channel=studio&audience=1", "");
        assert.equal(overlay.json<Room>().audioOutput, "obs");
        assert.equal(overlay.body.includes(source), false);
        const mute = {
          action: "mute",
          id: card.id,
          stageId: card.run.stageId,
          actor,
        };
        await call(target, viewer, mute, 403);
        await call(target, host, { ...mute, actor: second }, 400);
        await call(target, host, mute);
        assert.equal(await report(card.run.stageId, source, "ended"), false);
        assert.equal(await report(card.run.stageId, second), false);
        const muted = await room();
        assert.equal(muted.obsAudio, "muted");
        assert.equal(muted.status, "playing");
        assert.equal(muted.observedMs, 0);
        assert.equal(muted.obsMs, 0);
        assert.equal(muted.audioMs, undefined);
        await command("stop", muted);
        assert.equal(await report(card.run.stageId, source), false);
        await replay(id);
        const next = await command("start", await room());
        assert.equal(next.audioOutput, undefined);
        await command("mute", next, 400);
        await command("stop", next);

        await replay(id);
        const abandoned = await room();
        const started = (
          await call(target, host, { ...action, id: abandoned.id })
        ).json<Room>();
        now = started.deadline;
        await tickRooms();
        const silent = await room();
        await call("obs-audio?channel=studio", "", {
          id: silent.id,
          stageId: silent.run.stageId,
          actor: source,
          state: "claim",
        });
        assert.equal((await room()).obsAudio, "preparing");
        now = silent.deadline;
        await tickRooms();
        const expired = await room();
        assert.equal(expired.status, "complete");
        assert.equal(expired.obsAudio, "error");
      },
    );
    await t.test(
      "Completed free messages work, but trials, other media and cancelled messages do not",
      async () => {
        const free = { ...message, amount: 0 };
        const trial = await submit(free, true);
        assert.equal((await room()).messageTrial, true);
        await play(await room());
        await replay(trial.id, 404);
        const mask = await submit({
          ...free,
          kind: "mask",
          source: "Alley cat",
        });
        const ready = await room();
        await call(
          "action?channel=studio",
          host,
          {
            id: ready.id,
            stageId: ready.run.stageId,
            actor,
            action: "start",
            audioOutput: "obs",
          },
          400,
        );
        await play(await room());
        await replay(mask.id, 404);
        const cancelled = await submit(free);
        await command("stop", await room());
        await replay(cancelled.id, 409);
        const fresh = await submit(free);
        await replay(id, 409);
        assert.equal((await room()).id, fresh.roomId);
        await play(await room());
        await replay(fresh.id);
        await replay(id, 409);
        const current = await room();
        assert.equal(current.scenario.stages[1].announcement, undefined);
        assert.equal((await play(current)).status, "complete");
        assert.deepEqual(await ledger(), before);
        assert.equal(network.mock.callCount(), 0);
      },
    );
    await t.test(
      "the replay label clears a custom card at the top of the frame",
      async () => {
        assert(page.alerts);
        page.alerts.design = { y: 0, width: 96, shape: "ticket" };
        page.messageArt = [
          { kind: "line", x: 50, y: 7, color: "#eeeeee", size: 10 },
        ];
        ({ page, revision } = (
          await call("account/page", host, { page, revision })
        ).json<Channel>());
        const request = await submit({ ...message, amount: 0 });
        const original = await room();
        await play(original);
        await replay(request.id);
        const repeated = await room();
        for (const [i, stage] of repeated.scenario.stages.entries()) {
          assert.deepEqual(
            stage.layers.slice(0, -1),
            original.scenario.stages[i].layers,
          );
          const label = stage.layers.at(-1);
          assert.equal(label?.text, "Replay");
          assert.ok(label && label.y > 85);
        }
        await play(repeated);
        assert.deepEqual(await ledger(), before);
      },
    );
  } finally {
    await app.close();
    await sql.end();
  }
});
