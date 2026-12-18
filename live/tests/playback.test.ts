import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { test } from "node:test";
import Fastify from "fastify";
import type { RoundReport } from "../server/history.ts";
import type { Action, Room } from "../shared/contract.ts";
import { masks } from "../shared/masks.ts";
import { tracks } from "../shared/music.ts";
import type { Scenario, Stage } from "../shared/scenario.ts";

const end: Stage = {
  id: "finish",
  title: "Finish",
  prompt: "Listen",
  sound: "none",
  seconds: 4,
  mode: "win",
  target: 1,
  choices: [],
  layers: [
    { kind: "text", text: "Listen", x: 50, y: 50, size: 10, color: "#123456" },
  ],
};
const show: Scenario = {
  name: "Music request",
  description: "Pick a track",
  accent: "#123456",
  stages: [
    {
      ...end,
      id: "start",
      mode: "host",
      choices: [
        { label: "Play", to: "finish" },
        { label: "Skip", to: "other" },
      ],
      timeout: "miss",
    },
    { ...end, music: { tracks, volume: 0.6, offset: 1 } },
    { ...end, id: "other" },
    { ...end, id: "miss", mode: "cancel" },
  ],
};
const pgAvailable = ["initdb", "pg_ctl"].every(
  (bin) => spawnSync(bin, ["--version"]).status === 0,
);
test(
  "Wheel draws and browser playback requirements on an isolated channel",
  { skip: !pgAvailable },
  async (t) => {
    const dir = mkdtempSync("/tmp/ff-play-");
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
    delete process.env.FANFOLD_DEVNET_FILE;
    t.mock.method(globalThis, "fetch", async () => Response.error());
    const { sql } = await import("../server/db.ts");
    const app = Fastify();
    // Close the HTTP worker before tearing down the temporary database.
    try {
      const { registerMedia } = await import("../server/media.ts");
      const { registerRooms, tickRooms } = await import("../server/room.ts");
      const { registerHistory } = await import("../server/history.ts");
      await registerMedia(app);
      await registerRooms(app);
      await registerHistory(app);
      let now = Date.now();
      t.mock.method(Date, "now", () => now);
      const actor = randomUUID(),
        overlay = randomUUID();
      async function post(url: string, payload: object, status = 200) {
        const res = await app.inject({ url, method: "POST", payload });
        assert.equal(res.statusCode, status, res.body);
        return res.json<Room>();
      }
      const open = (
        scenario: Scenario,
        mode = "crowd",
        goal = 1,
        status = 200,
      ) => post("/api/rooms", { scenario, mode, amount: 1, goal }, status);
      const act = (
        r: Room,
        action: Action["action"],
        extra: Partial<Action> = {},
        status = 200,
      ) =>
        post(
          "/api/action",
          { id: r.id, stageId: r.run.stageId, actor, action, ...extra },
          status,
        );
      const read = async () =>
        (await app.inject({ url: "/api/room" })).json<Room>();
      const latestReport = async () => {
        const res = await app.inject({ url: "/api/history" });
        assert.equal(res.statusCode, 200, res.body);
        assert(!res.body.includes(actor));
        assert(!res.body.includes(overlay));
        assert(!res.body.includes("https://audio.example.org"));
        return res.json<RoundReport[]>()[0];
      };
      await t.test(
        "wheel draw persists from each entry to timeout and agrees with the chosen path",
        async () => {
          const wheel: Stage = {
            ...end,
            id: "spin",
            mode: "random",
            choices: [
              { label: "First", to: "finish" },
              { label: "Second", to: "other" },
            ],
          };
          const branches = [wheel, end, { ...end, id: "other" }];
          for (const leading of [false, true]) {
            const stages = leading
              ? [
                  {
                    ...end,
                    id: "intro",
                    mode: "timer" as const,
                    choices: [{ label: "Continue", to: "spin" }],
                  },
                  ...branches,
                ]
              : branches;
            const scenario = { ...show, stages };
            const pending = await open(scenario, "crowd");
            assert.equal(pending.draw, undefined);
            await act(pending, "stop");
            const ready = await open(scenario, "free");
            let spinning = await act(ready, "start");
            if (leading) {
              assert.equal(ready.draw, undefined);
              now = spinning.deadline;
              await tickRooms();
              spinning = await read();
            } else assert.equal(ready.draw, spinning.draw);
            const draw = spinning.draw;
            assert(draw !== undefined && draw >= 0 && draw < 1);
            assert.equal(spinning.run.stageId, "spin");
            now = spinning.deadline - 1;
            await tickRooms();
            assert.equal((await read()).draw, draw);
            now++;
            await tickRooms();
            const result = await read();
            assert.equal(result.draw, undefined);
            assert.equal(
              result.run.stageId,
              wheel.choices[Math.floor(draw * 2)].to,
            );
            await act(result, "stop");
          }
        },
      );
      await t.test(
        "request must have one backer and all uploaded media must exist",
        async () => {
          await open(show, "crowd", 2, 400);
          const missing = structuredClone(show);
          missing.stages[1].music!.tracks[0].id = "a".repeat(64);
          await open(missing, "crowd", 1, 400);
          assert.equal((await sql`SELECT 1 FROM ff_payments`).length, 0);
        },
      );
      const sponsor = structuredClone(show);
      delete sponsor.stages[1].music;
      const proposal = {
        scenario: sponsor,
        mode: "sponsor",
        goal: 1,
        amount: 1,
        requireObs: true,
      };
      await t.test(
        "OBS requirements belong to sponsor rounds and overlay frames",
        async () => {
          for (const mode of ["free", "crowd"])
            await post("/api/rooms", { ...proposal, mode }, 400);
          await post("/api/rooms", { ...proposal, requireObs: "yes" }, 400);
          const r = await open(sponsor, "free");
          assert.equal(r.obsMs, 0);
          assert.equal(r.streamMs, 0);
          await act(r, "start", { obs: "active" }, 400);
          await act(r, "start");
          const win = await act(r, "event", {
            event: { type: "choose", index: 0 },
          });
          await act(win, "frame", { obs: "streaming" }, 400);
          await act(
            win,
            "frame",
            { actor: overlay, obs: "active", positionMs: 42 },
            400,
          );
          const sources = Array.from({ length: 20 }, () => randomUUID());
          for (const id of sources)
            await act(win, "frame", { actor: id, obs: "active" });
          const [record] =
            await sql`SELECT state->'obsClock'->'sources' AS sources, state->'frameClock'->'sources' AS frames FROM ff_rooms WHERE id=${r.id}`;
          assert.equal(Object.keys(record.sources).length, 16);
          assert.equal(Object.keys(record.frames).length, 16);
          now += 801;
          const sample = await app.inject({
            url: "/api/action",
            method: "POST",
            headers: { prefer: "return=minimal" },
            payload: {
              id: win.id,
              stageId: win.run.stageId,
              actor: overlay,
              action: "frame",
              obs: "streaming",
            },
          });
          assert.equal(sample.statusCode, 204);
          assert.equal(sample.body, "");
          now += 500;
          const result = await act(win, "frame", {
            actor: overlay,
            obs: "streaming",
          });
          assert.equal(result.obsMs, 500);
          assert.equal(result.streamMs, 500);
          assert.equal(result.observedMs, 500);
          assert(!JSON.stringify(result).includes(overlay));
          await act(win, "stop");
        },
      );

      await t.test(
        "a legacy snapshot keeps earned visibility without attributing its last frame to a new source",
        async () => {
          const r = await open(sponsor, "free");
          await act(r, "start");
          const win = await act(r, "event", {
            event: { type: "choose", index: 0 },
          });
          await act(win, "frame");
          now += 500;
          await act(win, "frame");
          await sql`UPDATE ff_rooms SET state=state-'frameClock' WHERE id=${r.id}`;
          now += 500;
          const first = await act(win, "frame", { actor: overlay });
          assert.equal(first.observedMs, 500);
          now += 500;
          const next = await act(win, "frame", { actor: overlay });
          assert.equal(next.observedMs, 1000);
          await act(win, "stop");
        },
      );

      type SourceSample = [
        ms: number,
        source: number,
        status?: "active" | "off",
      ];
      const cases: {
        title: string;
        frames: SourceSample[];
        active: number;
        streaming: number;
        browser?: SourceSample[];
        visible?: number;
        optional?: boolean;
        music?: boolean;
      }[] = [
        {
          title: "standard sponsorship still accepts browser playback alone",
          frames: [],
          active: 0,
          streaming: 0,
          optional: true,
        },
        {
          title: "alternating stale browser sources never earn visibility",
          browser: Array.from({ length: 8 }, (_, i) => [500 * i, i % 2, "off"]),
          frames: [],
          visible: 0,
          active: 0,
          streaming: 0,
          optional: true,
        },
        {
          title:
            "a short break between host and overlay cannot settle a standard spot",
          browser: [
            [0, -1, "off"],
            [800, -1, "off"],
            [1600, -1, "off"],
            [2101, 0, "off"],
            [2901, 0, "off"],
            [3500, 0, "off"],
          ],
          frames: [],
          visible: 2999,
          active: 0,
          streaming: 0,
          optional: true,
        },
        {
          title:
            "overlapping browser intervals count once and a later frame can bridge gaps",
          browser: [
            [0, -1, "off"],
            [100, 0, "off"],
            [200, 0, "off"],
            [400, 1, "off"],
            [700, 1, "off"],
            [800, -1, "off"],
            [1500, 1, "off"],
            [1600, -1, "off"],
            [2200, 1, "off"],
            [3000, 1, "off"],
          ],
          frames: [],
          visible: 3000,
          active: 0,
          streaming: 0,
          optional: true,
        },
        {
          title: "host preview alone cannot settle an OBS spot",
          frames: [],
          active: 0,
          streaming: 0,
        },
        {
          title:
            "strict delivery counts the union, even if a later source bridges earlier gaps",
          frames: [
            [0, 0],
            [100, 1],
            [200, 1],
            [400, 2],
            [700, 2],
            [800, 0],
            [1500, 2],
            [1600, 0],
            [1600, 1],
            [2100, 1],
            [2100, 0],
            [2300, 2],
            [2800, 1],
            [2900, 0],
            [3000, 1],
          ],
          active: 3000,
          streaming: 3000,
        },
        {
          title: "one millisecond below threshold cancels",
          frames: [
            [0, 0],
            [800, 0],
            [1600, 0],
            [2400, 0],
            [2999, 0],
          ],
          active: 2999,
          streaming: 2999,
        },
        {
          title: "a gap above 800ms earns no time",
          frames: [
            [0, 0],
            [800, 0],
            [1601, 0],
            [2400, 0],
            [3000, 0],
            [3500, 0],
          ],
          active: 2699,
          streaming: 2699,
        },
        {
          title: "interleaved stale source samples never form a stream",
          frames: Array.from({ length: 8 }, (_, i) => [500 * i, i % 2]),
          active: 0,
          streaming: 0,
        },
        {
          title: "active and unknown states interrupt streaming samples",
          frames: [
            [0, 0],
            [500, 0],
            [750, 0, "active"],
            [1000, 0],
            [1250, 0, "off"],
            [1500, 0],
            [2000, 0],
            [2500, 0],
            [3000, 0],
            [3500, 0],
          ],
          active: 3000,
          streaming: 2500,
        },
        {
          title: "an active source without live streaming cannot settle",
          frames: Array.from({ length: 8 }, (_, i) => [500 * i, 0, "active"]),
          active: 3500,
          streaming: 0,
        },
        {
          title: "streaming cannot override missing music",
          frames: Array.from({ length: 8 }, (_, i) => [500 * i, 0]),
          active: 3500,
          streaming: 3500,
          music: true,
        },
      ];
      for (const sample of cases)
        await t.test(sample.title, async () => {
          const r = await post("/api/rooms", {
            ...proposal,
            scenario: sample.music ? show : sponsor,
            requireObs: !sample.optional,
          });
          assert.equal(!!r.requireObs, !sample.optional);
          await act(r, "fund", {
            sponsor: "Vinyl",
            ...(sample.music && { trackId: tracks[0].id }),
          });
          await sql`UPDATE ff_payments SET status='held',invoice='Received',payment='Inflight',due='infinity' WHERE status='pending'`;
          await tickRooms();
          await act(r, "start");
          const win = await act(r, "event", {
            event: { type: "choose", index: 0 },
          });
          const entered = now;
          const sources = [overlay, randomUUID(), randomUUID()];
          const browser: SourceSample[] =
            sample.browser ??
            Array.from({ length: 8 }, (_, i) => [500 * i, -1, "off"]);
          for (const [ms, index, mode] of [...browser, ...sample.frames].sort(
            (a, b) => a[0] - b[0],
          )) {
            now = entered + ms;
            await act(win, "frame", {
              actor: index < 0 ? actor : sources[index],
              obs: mode === "off" ? undefined : (mode ?? "streaming"),
            });
          }
          now = win.deadline;
          await tickRooms();
          const result = await read();
          assert.equal(result.observedMs, sample.visible ?? 3500);
          assert.equal(result.obsMs, sample.active);
          assert.equal(result.streamMs, sample.streaming);
          const paid = sample.optional
            ? (sample.visible ?? 3500) >= 3000
            : sample.streaming >= 3000 && !sample.music;
          const key = r.id + ":sponsor";
          const [payment] =
            await sql`SELECT decision FROM ff_payments WHERE key=${key}`;
          assert.equal(payment.decision, paid ? "settle" : "cancel");
          if (!paid)
            assert.match(
              result.reason,
              sample.optional
                ? /visible/
                : sample.music
                  ? /Music playback/
                  : /OBS/,
            );
          if (paid)
            await sql`UPDATE ff_payments SET status='paid',invoice='Paid',payment='Success',preimage=NULL WHERE key=${key}`;
          else
            await sql`UPDATE ff_payments SET status='cancelled',preimage=NULL WHERE key=${key}`;
          await tickRooms();
          assert.equal((await read()).status, paid ? "paid" : "cancelled");
        });

      const samples = [
        "played",
        "muted",
        "stalled",
        "jump",
        "gap",
        "seek",
        "different ending",
        "single track",
        "stream",
        "different clocks",
        "only another tab played music",
        "just enough",
        "slow clock",
      ];
      for (const sample of samples) {
        await t.test(sample, async () => {
          const fixed = sample === "single track";
          const scenario = structuredClone(show);
          if (fixed) scenario.stages[1].music!.tracks = tracks.slice(0, 1);
          if (sample === "stream") {
            scenario.stages[1].music!.offset = 0;
            scenario.stages[1].music!.tracks[1] = {
              id: "stream-" + randomUUID(),
              title: "Night radio",
              stream: "https://audio.example.org/live.mp3",
              seconds: 60,
            };
          }
          const r = await open(scenario);
          await act(r, "fund", { trackId: "missing" }, 400);
          const request = fixed
            ? {}
            : { trackId: scenario.stages[1].music!.tracks[1].id };
          if (!fixed) await act(r, "fund", {}, 400);
          const funded = await act(r, "fund", request);
          assert.equal(funded.trackId, request.trackId);
          await act(r, "fund", { trackId: "drift" }, 400);
          const repeat = await act(r, "fund", request);
          assert.deepEqual(repeat.receipts, funded.receipts);
          assert.equal(repeat.trackId, request.trackId);
          await sql`UPDATE ff_payments SET status='held',invoice='Received',payment='Inflight',due='infinity' WHERE status='pending'`;
          await tickRooms();
          await act(r, "start");
          assert(!Object.hasOwn(await read(), "playbackActor"));
          const win = await act(r, "event", {
            event: {
              type: "choose",
              index: sample === "different ending" ? 1 : 0,
            },
          });
          const entered = now;
          for (let i = 0; i < 8; i++) {
            now = entered + i * 500;
            // A second browser source must never double-count time.
            await act(win, "frame", { actor: overlay });
            if (sample === "gap" && i % 2 === 1) continue;
            let positionMs: number | undefined = i * 500;
            if (sample === "muted" || (sample === "just enough" && i === 7))
              positionMs = undefined;
            if (sample === "stalled") positionMs = 20;
            if (sample === "jump") positionMs = i * 500 + 40_000;
            if (sample === "seek") positionMs = i % 2 === 0 ? 0 : 500;
            if (sample === "slow clock") positionMs = i * 200;
            await act(win, "frame", {
              positionMs,
              actor:
                sample === "only another tab played music" ||
                (sample === "different clocks" && i % 2 === 0)
                  ? overlay
                  : actor,
            });
          }
          now = win.deadline;
          await tickRooms();
          const result = await read();
          assert.equal(result.observedMs, 3500);
          const paid = [
            "played",
            "single track",
            "stream",
            "just enough",
          ].includes(sample);
          assert.equal(result.run.outcome, paid ? "win" : "cancel");
          if (sample === "just enough") assert.equal(result.audioMs, 3000);
          if (sample === "slow clock") assert.equal(result.audioMs, 1400);
          if (sample === "different ending")
            assert.match(result.reason, /requested track/);
          if (!paid && sample !== "different ending")
            assert.match(result.reason, /Music playback/);
          const [payment] =
            await sql`SELECT decision FROM ff_payments WHERE key=${r.id + ":" + actor}`;
          assert.equal(payment.decision, paid ? "settle" : "cancel");
          // Resolve the simulated hold locally without sending any RPCs.
          if (paid)
            await sql`UPDATE ff_payments SET status='paid',invoice='Paid',payment='Success',preimage=NULL WHERE decision='settle'`;
          else
            await sql`UPDATE ff_payments SET status='cancelled',preimage=NULL WHERE decision='cancel'`;
          await tickRooms();
          assert.equal((await read()).status, paid ? "paid" : "cancelled");
          const report = await latestReport();
          assert.equal(report.id, r.id);
          assert.equal(report.winMs, 4000);
          assert.equal(report.observedMs, 3500);
          assert.equal(report.audioMs, result.audioMs ?? null);
          assert.equal(
            report.trackTitle,
            sample === "different ending"
              ? null
              : scenario.stages[1].music!.tracks[fixed ? 0 : 1].title,
          );
          if (sample === "muted") assert.equal(report.audioMs, 0);
        });
      }
      const { mask } = masks[0];
      const startPaid = async (stages: Stage[]) => {
        const room = await open({ ...show, stages });
        const funded = await act(room, "fund");
        assert.equal(funded.draw, undefined);
        await sql`UPDATE ff_payments SET status='held',invoice='Received',payment='Inflight',due='infinity' WHERE key=${funded.receipts[0].key}`;
        await tickRooms();
        const ready = await read();
        assert.equal(ready.draw, undefined);
        return act(ready, "start");
      };
      const closePaid = async (room: Room, paid: boolean) => {
        const key = room.receipts[0].key;
        const [row] =
          await sql`SELECT decision FROM ff_payments WHERE key=${key}`;
        assert.equal(row.decision, paid ? "settle" : "cancel");
        if (paid)
          await sql`UPDATE ff_payments SET status='paid',invoice='Paid',payment='Success',preimage=NULL WHERE key=${key}`;
        else
          await sql`UPDATE ff_payments SET status='cancelled',preimage=NULL WHERE key=${key}`;
        await tickRooms();
        assert.equal((await read()).status, paid ? "paid" : "cancelled");
      };
      const expire = async (room: Room) => {
        now = room.deadline;
        await tickRooms();
        return read();
      };
      const spin: Stage = {
        ...end,
        id: "spin",
        mode: "random",
        mask,
        choices: [
          { label: "First", to: end.id },
          { label: "Second", to: "other" },
        ],
      };
      const branches = [spin, { ...end, mask }, { ...end, mask, id: "other" }];
      await t.test(
        "A paid spin needs its own wheel and mask time, then a fresh mask on the winning branch",
        async () => {
          const r = await startPaid(branches);
          assert(r.draw !== undefined && r.draw >= 0 && r.draw < 1);
          await act(r, "frame", {}, 400);
          await act(r, "effect", { effect: "mask", positionMs: 200 }, 400);
          await act(r, "effect", { effect: "mask", stageId: end.id }, 400);
          await act(r, "effect", { effect: "mask", id: randomUUID() }, 400);
          await post(
            "/api/action",
            {
              id: r.id,
              stageId: spin.id,
              actor,
              action: "effect",
              effect: "video",
            },
            400,
          );
          const entered = now;
          for (const ms of [0, 750, 1500, 2250, 3000]) {
            now = entered + ms;
            for (const effect of ["mask", "wheel"] as const) {
              await act(r, "effect", { effect });
              await act(r, "effect", { effect, actor: overlay });
            }
          }
          const win = await expire(r);
          assert.equal(
            win.run.stageId,
            spin.choices[Math.floor(r.draw * 2)].to,
          );
          assert.equal(win.draw, undefined);
          assert.equal(win.observedMs, 0);
          assert.deepEqual(win.effects, [
            {
              stageId: spin.id,
              kind: "mask",
              requiredMs: 3000,
              observedMs: 3000,
            },
            {
              stageId: spin.id,
              kind: "wheel",
              requiredMs: 3000,
              observedMs: 3000,
            },
            {
              stageId: win.run.stageId,
              kind: "mask",
              requiredMs: 3000,
              observedMs: 0,
            },
          ]);
          await act(r, "effect", { effect: "mask" }, 400);
          await act(win, "effect", { effect: "wheel" }, 400);
          for (let i = 0; i <= 4; i++) {
            await act(win, "frame");
            now += 750;
          }
          const stopped = await expire(win);
          assert.equal(stopped.observedMs, 3000);
          assert.match(stopped.reason, /mask/);
          await closePaid(stopped, false);
        },
      );
      await t.test(
        "Different sources cannot bridge gaps longer than 800 ms or substitute mask time for wheel time",
        async () => {
          const r = await startPaid(branches);
          for (let i = 0; i < 8; i++) {
            await act(r, "effect", {
              effect: "wheel",
              actor: i % 2 ? actor : overlay,
            });
            await act(r, "effect", { effect: "mask" });
            now += 500;
          }
          const failed = await expire(r);
          assert.match(failed.reason, /wheel/);
          assert.equal(failed.run.stageId, spin.id);
          assert.deepEqual(
            failed.effects?.map((e) => e.observedMs),
            [3500, 0],
          );
          await closePaid(failed, false);
        },
      );
      await t.test(
        "An intermediate tap is allowed, but leaving a masked stage early cancels payment",
        async () => {
          const r = await startPaid([
            {
              ...spin,
              mode: "rally",
              target: 2,
              choices: spin.choices.slice(0, 1),
              timeout: "miss",
            },
            end,
            { ...end, mode: "cancel", id: "miss" },
          ]);
          const event = { type: "tap" } as const;
          const first = await act(r, "event", { event });
          assert.equal(first.status, "playing");
          assert.equal(first.run.count, 1);
          const stopped = await act(r, "event", { event });
          assert.match(stopped.reason, /mask/);
          await closePaid(stopped, false);
        },
      );
      const intro: Stage = {
        ...end,
        id: "intro",
        mode: "timer",
        choices: [{ label: "Start", to: end.id }],
      };
      for (const visible of [false, true]) {
        await t.test(
          "Stopping a YouTube attachment leaves a paid card " +
            (visible ? "with" : "without") +
            " its own visible time",
          async () => {
            const r = await expire(
              await startPaid([
                intro,
                {
                  ...end,
                  mask,
                  video: {
                    youtube: "abcdefghijk",
                    start: 5,
                    end: 6,
                    muted: true,
                  },
                },
              ]),
            );
            await act(r, "cut", { actor: overlay }, 400);
            const card = await act(r, "cut");
            assert.equal(card.videoStopped, true);
            assert.equal(card.status, "playing");
            for (let i = 0; i <= 4; i++) {
              await act(r, "effect", { effect: "mask", actor: overlay });
              if (visible) await act(r, "frame");
              now += 750;
            }
            const result = await expire(r);
            assert.deepEqual(result.effects, [
              {
                stageId: end.id,
                kind: "mask",
                requiredMs: 3000,
                observedMs: 3000,
              },
            ]);
            assert.equal(result.observedMs, visible ? 3000 : 0);
            if (!visible)
              assert.match(result.reason, /winning scene was visible/);
            await closePaid(result, visible);
          },
        );
      }
      await t.test(
        "Paid stages refuse empty masks, free masks never require payment reports",
        async () => {
          const invalid = await open(
            { ...show, stages: [intro, { ...end, mask: { parts: [] } }] },
            "crowd",
            1,
            400,
          );
          assert.match(JSON.stringify(invalid), /empty mask/);
          const r = await open({ ...show, stages: branches }, "free");
          assert.equal(typeof r.draw, "number");
          const started = await act(r, "start");
          assert.equal(started.effects, undefined);
          const win = await expire(started);
          const done = await expire(win);
          assert.equal(done.status, "complete");
          assert.equal(done.effects, undefined);
        },
      );
    } finally {
      await app.close();
      await sql.end();
    }
  },
);
