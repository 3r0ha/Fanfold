import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import Fastify from "fastify";
import type { RequestInput, Channel, Ticket } from "../shared/channel.ts";
import type { Room } from "../shared/contract.ts";
import { examples } from "../shared/examples.ts";
import {
  defaultPolicy,
  parsePolicy,
  type Policy,
} from "../shared/moderation.ts";

const pgAvailable = ["initdb", "pg_ctl"].every(
  (bin) => spawnSync(bin, ["--version"]).status === 0,
);
test(
  "Viewer requests on a temporary local channel",
  { skip: !pgAvailable },
  async (t) => {
    const dir = mkdtempSync("/tmp/ff-queue-");
    const pg = (...args: string[]) =>
      execFileSync("pg_ctl", ["-D", `${dir}/db`, ...args]);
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
      `${dir}/db`,
    ]);
    pg("-l", `${dir}/log`, "-o", `-h '' -k ${dir}`, "start");
    started = true;
    process.env.DATABASE_URL = `postgres://ff@localhost/postgres?host=${dir}`;
    delete process.env.FANFOLD_DEVNET_FILE;
    delete process.env.FANFOLD_PAYMENTS;
    t.mock.method(globalThis, "fetch", async () => Response.error());
    const { sql } = await import("../server/db.ts");
    const app = Fastify();
    try {
      const { registerMedia } = await import("../server/media.ts");
      const { registerRooms } = await import("../server/room.ts");
      const { registerAccounts } = await import("../server/accounts.ts");
      const { registerQueue } = await import("../server/queue.ts");
      await registerMedia(app);
      await registerAccounts(app);
      await registerRooms(app);
      await registerQueue(app);
      const { registerSources } = await import("../server/sources.ts");
      let clock = 42000;
      registerSources(app, () => clock);
      async function call(
        url: string,
        cookie = "",
        payload?: object,
        status = 200,
      ) {
        const response = await app.inject({
          url: `/api/${url}`,
          method: payload ? "POST" : "GET",
          headers: { cookie },
          payload,
        });
        assert.equal(response.statusCode, status, `${url} ${response.body}`);
        return response;
      }
      const creator = async (handle: string, freeMedia = false) => {
        const result = await call("account/register", "", {
          handle,
          password: randomUUID(),
          name: handle,
        });
        const auth = String(result.headers["set-cookie"]).split(";")[0];
        const channel = result.json<Channel>();
        if (!freeMedia) return { auth, channel };
        const { page, revision } = channel;
        for (const offer of page.offers)
          if (offer.kind === "video" || offer.kind === "mask") offer.amount = 0;
        const updated = await call("account/page", auth, { revision, page });
        return { auth, channel: updated.json<Channel>() };
      };
      const host = await creator("morning", true);
      const other = await creator("evening", true);
      await t.test(
        "OBS readiness expires, isolates channels, and cannot double-count a browser source",
        async () => {
          const a = { channel: "morning", id: randomUUID(), state: "active" };
          const empty = { active: 0, standby: 0, streaming: 0 };
          const read = async (cookie: string) =>
            (await call("sources", cookie)).json();
          await call("sources", "", { ...a, state: "invalid" }, 400);
          await call("sources", "", a, 204);
          await call("sources", "", a, 204);
          assert.deepEqual(await read(host.auth), { ...empty, active: 1 });
          assert.deepEqual(await read(other.auth), empty);
          assert.deepEqual(await read(""), empty);
          clock += 1000;
          await call("sources", "", { ...a, state: "streaming" }, 204);
          await call(
            "sources",
            "",
            { id: randomUUID(), state: "standby" },
            204,
          );
          assert.deepEqual(await read(host.auth), { ...empty, streaming: 1 });
          assert.deepEqual(await read(""), { ...empty, standby: 1 });
          clock += 3500;
          assert.deepEqual(await read(host.auth), empty);
          assert.deepEqual(await read(""), empty);
        },
      );
      const viewer = async () => {
        const page = await call("channel/morning");
        const cookie = String(page.headers["set-cookie"]);
        assert.match(cookie, /HttpOnly/);
        assert.match(cookie, /SameSite=Strict/);
        return cookie.split(";")[0];
      };
      const guest = await viewer(),
        stranger = await viewer();
      assert.notEqual(guest, stranger);
      const message: RequestInput = {
        kind: "message",
        name: "Ada",
        message: "Hi there",
        amount: 3,
      };
      const sent = (
        input: RequestInput = message,
        id = randomUUID(),
        revision = host.channel.revision,
      ) => ({ input, id, revision });
      const submit = async (data = sent(), browser = guest, status = 200) =>
        (
          await call("channel/morning/request", browser, data, status)
        ).json<Ticket>();
      const ticket = async (id: string, browser = guest) =>
        (await call(`tickets/${id}`, browser)).json<Ticket>();
      const inbox = async (auth = host.auth) =>
        (await call("inbox", auth)).json<Ticket[]>();
      const review = async (id: string, decision = "accept", status = 200) =>
        (
          await call(`inbox/${id}/${decision}`, host.auth, {}, status)
        ).json<Ticket>();
      const room = async () =>
        (await call("room?channel=morning", host.auth)).json<Room>();
      const policyURL = "account/moderation";
      const setPolicy = async (policy: Policy) =>
        (
          await call(policyURL, host.auth, { handle: "morning", policy })
        ).json<Policy>();
      const setPage = async () => {
        const { revision, page } = host.channel;
        host.channel = (
          await call("account/page", host.auth, { revision, page })
        ).json<Channel>();
      };
      function enableMessages(enabled: boolean) {
        const messages = host.channel.page.offers.find(
          (o) => o.kind === "message",
        );
        assert(messages);
        messages.enabled = enabled;
      }
      await t.test(
        "Only the submitter can follow and withdraw a private request",
        async () => {
          const data = sent();
          const [a, b] = await Promise.all([submit(data), submit(data)]);
          assert.deepEqual(a, b);
          assert.equal(a.status, "pending");
          assert.equal(a.id, data.id);
          assert.deepEqual(await ticket(a.id), a);
          assert.deepEqual(await inbox(), [a]);
          assert.deepEqual(await inbox(other.auth), []);
          await call("inbox", "", undefined, 401);
          await call(`inbox/${a.id}/reject`, other.auth, {}, 404);
          await call(`tickets/${a.id}`, host.auth, undefined, 404);
          await call(`tickets/${a.id}`, stranger, undefined, 404);
          await call(`tickets/${a.id}/withdraw`, stranger, {}, 404);
          await call(`tickets/${a.id}/fund`, guest, {}, 409);
          await submit(
            { ...data, input: { ...message, amount: 7 } },
            guest,
            409,
          );
          await submit(data, stranger, 404);
          const withdrawn = await call(`tickets/${a.id}/withdraw`, guest, {});
          assert.equal(withdrawn.json<Ticket>().status, "withdrawn");
          assert.deepEqual(
            (await call(`tickets/${a.id}/withdraw`, guest, {})).json(),
            withdrawn.json(),
          );
          await review(a.id, "accept", 409);
          await review(a.id, "reject", 409);
          assert.equal((await sql`SELECT 1 FROM ff_rooms`).length, 0);
          assert.equal((await sql`SELECT 1 FROM ff_payments`).length, 0);
        },
      );
      await t.test(
        "Prevent invalid, paused, disabled and stale orders while allowing safe retries",
        async () => {
          await submit(
            sent({ ...message, kind: "mask", source: "Unknown", amount: 0 }),
            guest,
            409,
          );
          await submit(
            sent({
              ...message,
              kind: "video",
              source: "https://youtu.be/M7lc1UVf-VE",
            }),
            guest,
            409,
          );
          await submit(
            sent({ ...message, kind: "music", source: "not music" }),
            guest,
            400,
          );
          await submit(sent({ ...message, amount: 0 }), guest, 409);
          await submit(sent(message, randomUUID(), 10), guest, 409);
          const old = sent();
          const item = await submit(old);
          host.channel.page.paused = true;
          await setPage();
          await submit(sent(), guest, 409);
          assert.deepEqual(await submit(old), item);
          host.channel.page.paused = false;
          enableMessages(false);
          await setPage();
          await submit(sent(), guest, 409);
          await review(item.id, "accept", 409);
          const rejected = await review(item.id, "reject");
          assert.equal(rejected.status, "rejected");
          assert.deepEqual(await review(item.id, "reject"), rejected);
          await review(item.id, "accept", 409);
          assert.equal((await sql`SELECT 1 FROM ff_rooms`).length, 0);
          enableMessages(true);
          await setPage();
        },
      );
      await t.test(
        "A studio without payments only collects free requests",
        async () => {
          process.env.FANFOLD_PAYMENTS = "off";
          try {
            await submit(sent(), guest, 409);
            const free = await submit(
              sent({
                ...message,
                kind: "mask",
                source: "Alley cat",
                amount: 0,
              }),
            );
            assert.equal(free.status, "pending");
            await review(free.id, "reject");
          } finally {
            delete process.env.FANFOLD_PAYMENTS;
          }
        },
      );
      await t.test(
        "A host decline and a viewer withdrawal cannot both win",
        async () => {
          const browser = await viewer();
          const item = await submit(sent(), browser);
          const responses = await Promise.all([
            app.inject({
              method: "POST",
              url: `/api/inbox/${item.id}/reject`,
              headers: { cookie: host.auth },
              payload: {},
            }),
            app.inject({
              method: "POST",
              url: `/api/tickets/${item.id}/withdraw`,
              headers: { cookie: browser },
              payload: {},
            }),
          ]);
          assert.deepEqual(
            responses.map((r) => r.statusCode).sort(),
            [200, 409],
          );
          const winner = responses.find((r) => r.statusCode === 200);
          assert.deepEqual(
            await ticket(item.id, browser),
            winner?.json<Ticket>(),
          );
        },
      );
      await t.test(
        "Expiry removes a request from the pending count and prevents approval",
        async () => {
          const expired = await submit();
          await sql`UPDATE ff_tickets SET created=now()-interval '31 minutes' WHERE id=${expired.id}`;
          const late = await ticket(expired.id);
          assert.equal(late.status, "rejected");
          assert.match(late.reason || "", /expired/);
          await review(expired.id, "accept", 409);
        },
      );
      await t.test(
        "Private content rules filter new requests, recheck pending approvals and stay out of public responses",
        async () => {
          const policy = {
            blockedWords: ["Special   Offer", "SPECIAL OFFER"],
            blockedVideos: ["https://youtu.be/M7lc1UVf-VE?t=50"],
            blockedHosts: ["TRACKS.Example.org."],
            cooldown: 0,
          };
          await call(policyURL, "", undefined, 401);
          await call(policyURL, "", { handle: "morning", policy }, 401);
          await call(policyURL, other.auth, { handle: "morning", policy }, 403);
          await call(
            policyURL,
            host.auth,
            { handle: "morning", policy: { ...policy, cooldown: 3601 } },
            400,
          );
          assert.deepEqual(
            (await call(policyURL, host.auth)).json(),
            defaultPolicy(),
          );
          const clip: RequestInput = {
            ...message,
            kind: "video",
            source: "https://www.youtube.com/watch?v=M7lc1UVf-VE",
            amount: 0,
          };
          const browser = await viewer();
          const pending = await submit(sent(clip), browser);
          assert.deepEqual(await setPolicy(policy), parsePolicy(policy));
          await call(
            policyURL,
            host.auth,
            {
              handle: "morning",
              before: defaultPolicy(),
              policy: { ...policy, cooldown: 30 },
            },
            409,
          );
          assert.deepEqual(
            (await call(policyURL, host.auth)).json(),
            parsePolicy(policy),
          );
          assert.deepEqual(
            (await call(policyURL, other.auth)).json(),
            defaultPolicy(),
          );
          assert.deepEqual(
            (await call("channel/morning")).json(),
            host.channel,
          );
          await review(pending.id, "accept", 409);
          assert.deepEqual(await ticket(pending.id, browser), pending);
          await review(pending.id, "reject");
          const blocked: RequestInput[] = [
            clip,
            { ...message, name: "Special offer" },
            { ...message, message: "A SPECIAL   OFFER!" },
            {
              ...message,
              kind: "music",
              source: "https://radio.tracks.example.org/audio",
            },
          ];
          for (const input of blocked) {
            const response = await call(
              "channel/morning/request",
              browser,
              sent(input),
              400,
            );
            assert.equal(
              response.json().message,
              "This request is unavailable. Check the channel rules.",
            );
          }
          await call(
            "account/trial",
            host.auth,
            { handle: "morning", ...sent(clip) },
            400,
          );
          assert.equal((await sql`SELECT 1 FROM ff_rooms`).length, 0);
          await setPolicy(defaultPolicy());
        },
      );
      await t.test(
        "Cooldown is atomic per browser and channel, independent of retries and approval",
        async () => {
          await setPolicy({ ...defaultPolicy(), cooldown: 3600 });
          const browser = await viewer();
          const a = sent({
            ...message,
            kind: "mask",
            source: "Alley cat",
            amount: 0,
          });
          const b = sent();
          const responses = await Promise.all(
            [a, b].map((payload) =>
              app.inject({
                method: "POST",
                url: "/api/channel/morning/request",
                headers: { cookie: browser },
                payload,
              }),
            ),
          );
          assert.deepEqual(
            responses.map((r) => r.statusCode).sort(),
            [200, 429],
          );
          const winner = responses[0].statusCode === 200 ? a : b;
          const replay = await submit(winner, browser);
          assert.equal(replay.id, winner.id);
          const otherBrowser = await viewer();
          const separate = await submit(
            a === winner ? sent(a.input) : a,
            otherBrowser,
          );
          const free = await review(separate.id);
          assert.equal(free.roomStatus, "ready");
          const live = await room();
          await call("action?channel=morning", host.auth, {
            id: live.id,
            stageId: live.run.stageId,
            actor: randomUUID(),
            action: "stop",
          });
          const separateChannel = (
            await call(
              "channel/evening/request",
              browser,
              sent(message, randomUUID(), other.channel.revision),
            )
          ).json<Ticket>();
          await call(`inbox/${separateChannel.id}/reject`, other.auth, {});
          await sql`UPDATE ff_tickets SET created=now()-interval '40 minutes' WHERE id=${winner.id}`;
          await submit(sent(), browser, 429);
          await sql`UPDATE ff_tickets SET created=now()-interval '61 minutes' WHERE id=${winner.id}`;
          const next = await submit(sent(), browser);
          await review(next.id, "reject");
          await setPolicy(defaultPolicy());
        },
      );
      await t.test(
        "Owner trials are private, idempotent and always free, even for paid offers with payments off",
        async () => {
          process.env.FANFOLD_PAYMENTS = "off";
          try {
            const url = "account/trial",
              data = { handle: "morning", ...sent() };
            await call(url, guest, data, 401);
            await call(url, other.auth, data, 403);
            await call(
              url,
              host.auth,
              { ...data, revision: host.channel.revision - 1 },
              409,
            );
            const [a, b] = await Promise.all([
              call(url, host.auth, data),
              call(url, host.auth, data),
            ]);
            assert.deepEqual(a.json(), b.json());
            const item = a.json<Ticket>();
            assert.equal(item.trial, true);
            assert.equal(item.input.amount, 3);
            assert.equal(item.status, "pending");
            await call(
              url,
              host.auth,
              { ...data, input: { ...message, amount: 6 } },
              409,
            );
            await call(`tickets/${item.id}`, guest, undefined, 404);
            await call(`tickets/${item.id}/fund`, host.auth, {}, 404);
            const approved = await review(item.id);
            assert.equal(approved.roomStatus, "ready");
            const live = await room();
            assert.equal(live.mode, "free");
            assert.equal(live.donation, undefined);
            assert.equal(live.amount, 0);
            assert.equal(live.goal, 0);
            assert.deepEqual(live.receipts, []);
            const action = {
              id: live.id,
              stageId: live.run.stageId,
              actor: randomUUID(),
            };
            await call(
              "action?channel=morning",
              host.auth,
              { ...action, action: "fund" },
              400,
            );
            await call("action?channel=morning", host.auth, {
              ...action,
              action: "stop",
            });
            assert.equal((await sql`SELECT 1 FROM ff_payments`).length, 0);
          } finally {
            delete process.env.FANFOLD_PAYMENTS;
          }
        },
      );
      await t.test(
        "video requests send a cue to an armed screen only with host consent",
        async () => {
          for (const allow of [false, true]) {
            const browser = await viewer();
            const source = "https://youtu.be/M7lc1UVf-VE?t=5";
            const request = await submit(
              sent({ ...message, kind: "video", amount: 0, source }),
              browser,
            );
            await review(request.id);
            const ready = await room();
            assert.equal(ready.alertKind, "video");
            assert.equal(
              (await ticket(request.id, browser)).videoChoice,
              undefined,
            );
            const actor = randomUUID();
            const action = { actor, id: ready.id, stageId: ready.run.stageId };
            await call("action?channel=morning", host.auth, {
              ...action,
              action: "start",
              ...(allow && { playVideo: true }),
            });
            const playing = await room();
            assert.equal(playing.status, "playing");
            const final = playing.scenario.stages.at(-1)!;
            assert.equal(
              final.video?.youtube,
              allow ? "M7lc1UVf-VE" : undefined,
            );
            assert.equal(final.video?.start, allow ? 5 : undefined);
            assert.equal(
              (await ticket(request.id, browser)).videoChoice,
              allow ? "with-clip" : "alert-only",
            );
            assert.equal(
              (await ticket(request.id, browser)).input.source,
              request.input.source,
            );
            assert(final.layers.some((l) => l.text?.includes(message.name)));
            await call(
              "action?channel=morning",
              host.auth,
              { ...action, action: "stop", playVideo: true },
              400,
            );
            await call("action?channel=morning", host.auth, {
              ...action,
              action: "stop",
            });
          }
        },
      );
      await t.test(
        "One free request enters the studio. A simultaneous second approval stays queued",
        async () => {
          const request = await submit(
            sent({
              ...message,
              kind: "video",
              amount: 0,
              source: "https://youtu.be/M7lc1UVf-VE?t=5",
            }),
          );
          const [first, again] = await Promise.all([
            review(request.id),
            review(request.id),
          ]);
          assert.equal(first.status, "accepted");
          assert.equal(first.roomStatus, "ready");
          assert.equal(first.deadline, undefined);
          assert.equal(first.interactive, false);
          assert.deepEqual(again, first);
          const current = await room();
          assert.equal(current.id, first.roomId);
          assert.equal(current.mode, "free");
          assert.equal(current.scenario.stages.at(-1)?.video?.start, 5);
          assert(!JSON.stringify(current).includes(request.id));
          const mask = await submit(
            sent({ ...message, kind: "mask", source: "Alley cat", amount: 0 }),
          );
          const blocked = await app.inject({
            url: `/api/inbox/${mask.id}/accept`,
            method: "POST",
            payload: {},
            headers: { cookie: host.auth },
          });
          assert([400, 409].includes(blocked.statusCode), blocked.body);
          assert.equal((await ticket(mask.id)).status, "pending");
          await call(`tickets/${request.id}/fund`, guest, {}, 409);
          await call(`tickets/${request.id}/withdraw`, guest, {}, 409);
          await call("action?channel=morning", host.auth, {
            id: current.id,
            stageId: current.run.stageId,
            actor: randomUUID(),
            action: "stop",
          });
          const another = await review(mask.id);
          assert.equal(another.roomStatus, "ready");
          const past = await ticket(first.id);
          assert.equal(past.roomStatus, "cancelled");
          assert.deepEqual(past.report, {
            seconds: first.seconds,
            observedMs: 0,
            obsMs: 0,
            streamMs: 0,
          });
          const live = await room();
          assert(live.scenario.stages.at(-1)?.mask);
          await call("action?channel=morning", host.auth, {
            id: live.id,
            stageId: live.run.stageId,
            actor: randomUUID(),
            action: "stop",
          });
          assert.equal((await sql`SELECT 1 FROM ff_payments`).length, 0);
        },
      );
      await t.test(
        "Playback times distinguish the start from the earliest measured browser interval",
        async (sub) => {
          const browser = await viewer();
          const pending = await submit(
            sent({ ...message, kind: "mask", source: "Alley cat", amount: 0 }),
            browser,
          );
          await review(pending.id);
          const live = await room();
          const actor = randomUUID();
          const startedAt = Date.now();
          let now = startedAt;
          sub.mock.method(Date, "now", () => now);
          await call("action?channel=morning", host.auth, {
            id: live.id,
            stageId: live.run.stageId,
            actor,
            action: "start",
          });
          now += live.scenario.stages[0].seconds * 1000;
          const { tickRooms } = await import("../server/room.ts");
          await tickRooms();
          const stageId = (await room()).run.stageId;
          const act = (source: string, action = "frame") =>
            call("action?channel=morning", host.auth, {
              id: live.id,
              stageId,
              actor: source,
              action,
            });
          // A lone sample is not evidence. The later pair from the slower
          // source extends an existing, overlapping interval backwards.
          await act(randomUUID());
          now += 900;
          const firstVisibleAt = now;
          const overlay = randomUUID();
          await act(overlay);
          now += 100;
          await act(actor);
          now += 200;
          await act(actor);
          now += 200;
          await act(overlay);
          await act(actor, "stop");
          const past = await ticket(pending.id, browser);
          assert.equal(past.report?.observedMs, 500);
          assert.equal(
            past.report?.startedAt,
            new Date(startedAt).toISOString(),
          );
          assert.equal(
            past.report?.firstVisibleAt,
            new Date(firstVisibleAt).toISOString(),
          );
        },
      );
      await t.test(
        "External track and pledge are staged once, only after viewer confirmation",
        async () => {
          const data = sent({
            ...message,
            kind: "music",
            source: "https://audio.example.org/live.mp3",
          });
          const pending = await submit(data);
          const approved = await review(pending.id);
          assert.equal(approved.roomStatus, "funding");
          assert.equal(approved.deadline, (await room()).deadline);
          assert.equal(approved.interactive, false);
          assert.equal(approved.receipt, undefined);
          assert.equal(approved.fundingRequested, undefined);
          assert.equal(approved.report, undefined);
          assert.equal((await sql`SELECT 1 FROM ff_payments`).length, 0);
          const path = `tickets/${pending.id}/fund`;
          await call(path, host.auth, {}, 404);
          await call(path, stranger, {}, 404);
          await call(path, guest, { amount: 2 }, 400);
          const [first, second] = await Promise.all([
            call(path, guest, {}),
            call(path, guest, {}),
          ]);
          assert.deepEqual(first.json(), second.json());
          assert.equal((await ticket(pending.id)).fundingRequested, true);
          await call(`tickets/${pending.id}/withdraw`, guest, {}, 409);
          assert.equal((await ticket(pending.id)).receipt, undefined);
          const payments = await sql`SELECT amount FROM ff_payments`;
          assert.equal(payments.length, 1);
          assert.equal(payments[0].amount, data.input.amount);
          const live = await room();
          assert(!JSON.stringify(live).includes(pending.id));
          assert.equal(
            live.scenario.stages.at(-1)?.music?.tracks[0].stream,
            data.input.source,
          );
          // Project a settled ticket without making any devnet calls.
          await sql`UPDATE ff_rooms SET state=jsonb_set(state,'{room}',
            (state->'room') || '{"status":"paid","observedMs":12753,"audioMs":12279}'::jsonb)
            WHERE id=${live.id}`;
          const beforeConfirmation = await ticket(pending.id);
          assert.equal(beforeConfirmation.deadline, undefined);
          assert.equal(beforeConfirmation.receipt, undefined);
          await sql`UPDATE ff_payments SET status='paid',decision='settle',
            invoice='Paid',payment='Success',preimage=NULL
            WHERE key=${live.receipts[0].key}`;
          // A paid node row cannot verify a stale or partial round snapshot.
          const snapshot = async (invoice: string, payment: string) => {
            const receipt = {
              ...live.receipts[0],
              status: "paid",
              invoice,
              payment,
            };
            await sql`UPDATE ff_rooms SET state=jsonb_set(state,'{room,receipts,0}',${sql.json(receipt)}::jsonb)
              WHERE id=${live.id}`;
            return ticket(pending.id);
          };
          assert.equal((await ticket(pending.id)).receipt, undefined);
          assert.equal((await snapshot("Open", "Success")).receipt, undefined);
          assert.equal((await snapshot("Paid", "Failed")).receipt, undefined);
          await snapshot("Paid", "Success");
          const paid = await ticket(pending.id);
          assert(paid.receipt);
          assert.deepEqual(paid.receipt, {
            hash: live.receipts[0].hash,
            amount: data.input.amount,
            status: "paid",
          });
          assert.match(paid.receipt.hash, /^0x[0-9a-f]{64}$/);
          assert(!JSON.stringify(paid).includes(live.receipts[0].key));
          const personal = (await call("channel/morning/requests", guest)).json<
            Ticket[]
          >();
          assert.deepEqual(
            personal.find((t) => t.id === pending.id),
            paid,
          );
          assert.deepEqual((await call(path, guest, {})).json(), paid);
          assert.equal(
            (await inbox()).find((t) => t.id === pending.id)?.receipt,
            undefined,
          );
          await call(`tickets/${pending.id}/withdraw`, guest, {}, 409);
          const report = {
            observedMs: 12753,
            audioMs: 12279,
            obsMs: 0,
            streamMs: 0,
            seconds: approved.seconds,
          };
          assert.deepEqual((await ticket(pending.id)).report, report);
          assert.deepEqual(
            (await inbox()).find((t) => t.id === pending.id)?.report,
            report,
          );
        },
      );
      await t.test(
        "A challenge uses host decisions and a sponsor names only the approved advertiser",
        async () => {
          const browser = await viewer();
          const challenge = await submit(
            sent({ ...message, kind: "challenge" }),
            browser,
          );
          const approved = await review(challenge.id);
          const ready = await room();
          assert.equal(ready.id, approved.roomId);
          assert.equal(ready.mode, "crowd");
          assert(ready.scenario.stages.some((s) => s.mode === "host"));
          await call("action?channel=morning", host.auth, {
            id: ready.id,
            stageId: ready.run.stageId,
            actor: randomUUID(),
            action: "stop",
          });
          assert.equal(
            (await ticket(challenge.id, browser)).roomStatus,
            "cancelled",
          );
          const proposal = await submit(
            sent({
              ...message,
              kind: "sponsor",
              name: "North Sea Radio",
              requireObs: true,
              amount: 5,
            }),
            browser,
          );
          await review(proposal.id);
          const approvedAd = await room();
          assert.equal(approvedAd.mode, "sponsor");
          assert.equal(approvedAd.requireObs, true);
          assert.equal(approvedAd.sponsor, "");
          await call(`tickets/${proposal.id}/fund`, browser, {});
          const fundedAd = await room();
          assert.equal(fundedAd.sponsor, proposal.input.name);
          assert.equal(fundedAd.requireObs, true);
          assert.equal(fundedAd.receipts.length, 1);
          assert.equal(fundedAd.receipts[0].amount, proposal.input.amount);
          assert(!JSON.stringify(fundedAd).includes(proposal.id));
        },
      );
      await t.test(
        "Two creators can queue and control their own broadcasts independently",
        async () => {
          const morning = await room();
          assert.equal(morning.owner, "morning");
          const proposal = sent(
            { ...message, kind: "mask", source: "Pit lane", amount: 0 },
            randomUUID(),
            other.channel.revision,
          );
          await call("channel/evening/request", guest, proposal);
          const accepted = (
            await call(`inbox/${proposal.id}/accept`, other.auth, {})
          ).json<Ticket>();
          const evening = (
            await call("room?channel=evening", other.auth)
          ).json<Room>();
          assert.equal(evening.owner, "evening");
          assert.equal(evening.id, accepted.roomId);
          assert.equal(evening.donation, undefined);
          assert.equal(evening.status, "ready");
          assert.notEqual(evening.id, morning.id);
          const stop = {
            id: evening.id,
            stageId: evening.run.stageId,
            actor: randomUUID(),
            action: "stop",
          };
          await call("action?channel=evening", host.auth, stop, 403);
          await call("action?channel=evening", other.auth, stop);
          assert.equal((await ticket(proposal.id)).roomStatus, "cancelled");
          assert.deepEqual(await room(), morning);
          assert.equal((await call("room")).json(), null);
        },
      );
      await t.test(
        "Viewers can leave an accepted paid request before the first hold, and only the active reservation is released",
        async () => {
          const browser = await viewer();
          const { examples } = await import("../shared/examples.ts");
          const currentRoom = async () =>
            (await call("room?channel=evening", other.auth)).json<Room>();
          const order = async (input: RequestInput = message) => {
            const data = sent(input, randomUUID(), other.channel.revision);
            await call("channel/evening/request", browser, data);
            return (
              await call(`inbox/${data.id}/accept`, other.auth, {})
            ).json<Ticket>();
          };
          for (const mode of ["vote", "rally"]) {
            const challenge = examples.find((s) => s.stages[0].mode === mode);
            assert(challenge);
            const { page, revision } = other.channel;
            other.channel = (
              await call("account/page", other.auth, {
                revision,
                page: { ...page, challenge },
              })
            ).json<Channel>();
            const accepted = await order({ ...message, kind: "challenge" });
            const active = await currentRoom();
            assert.equal(accepted.deadline, active.deadline);
            assert.equal(accepted.interactive, true);
            assert.equal(accepted.roomStatus, "funding");
            const path = `tickets/${accepted.id}/withdraw`;
            await call(path, stranger, {}, 404);
            const removed = (await call(path, browser, {})).json<Ticket>();
            assert.equal(removed.status, "withdrawn");
            assert.equal(removed.roomId, undefined);
            assert.equal(removed.deadline, undefined);
            assert.equal(removed.interactive, undefined);
            assert.deepEqual(await ticket(accepted.id, browser), removed);
            const cancelled = await currentRoom();
            assert.equal(cancelled.id, active.id);
            assert.equal(cancelled.status, "cancelled");
            assert.equal(cancelled.run.outcome, "cancel");
            assert.equal(cancelled.deadline, 0);
            assert.deepEqual(cancelled.receipts, []);
            await call(`tickets/${accepted.id}/fund`, browser, {}, 409);

            const replacement = await order();
            assert.equal(replacement.interactive, false);
            assert.deepEqual((await call(path, browser, {})).json(), removed);
            assert.equal((await currentRoom()).id, replacement.roomId);
            assert.equal((await currentRoom()).status, "funding");
            assert(replacement.roomId);
            await sql`UPDATE ff_rooms SET state=jsonb_set(state,'{room,deadline}','1')
              WHERE id=${replacement.roomId}`;
            await call(`tickets/${replacement.id}/withdraw`, browser, {}, 409);
            const expired = await currentRoom();
            await call("action?channel=evening", other.auth, {
              id: expired.id,
              stageId: expired.run.stageId,
              actor: randomUUID(),
              action: "stop",
            });
            await call(`tickets/${replacement.id}/withdraw`, browser, {}, 409);
          }
          const racing = await order({
            ...message,
            kind: "sponsor",
            amount: 5,
          });
          const responses = await Promise.all(
            ["withdraw", "fund"].map((action) =>
              app.inject({
                url: `/api/tickets/${racing.id}/${action}`,
                method: "POST",
                headers: { cookie: browser },
                payload: {},
              }),
            ),
          );
          assert.deepEqual(
            responses.map((r) => r.statusCode).sort(),
            [200, 409],
          );
          const final = await ticket(racing.id, browser);
          const withdrawn = responses[0].statusCode === 200;
          assert.equal(final.status, withdrawn ? "withdrawn" : "accepted");
          assert.equal(!!final.fundingRequested, !withdrawn);
          assert.equal(
            (await currentRoom()).status,
            withdrawn ? "cancelled" : "funding",
          );
          const payments = await sql`SELECT 1 FROM ff_payments
            WHERE starts_with(key, ${`${racing.roomId}:`})`;
          assert.equal(payments.length, withdrawn ? 0 : 1);
        },
      );
      await t.test(
        "Repeated withdrawals do not reset the send rate limit",
        async () => {
          const browser = await viewer();
          for (let index = 0; index < 10; index++) {
            const item = await submit(sent(), browser);
            await call(`tickets/${item.id}/withdraw`, browser, {});
          }
          await submit(sent(), browser, 429);
        },
      );
      await t.test(
        "Concurrent sends cannot exceed the pending cap. Retries still work.",
        async () => {
          const browser = await viewer();
          const batch = Array.from({ length: 10 }, () => sent());
          const replies = await Promise.all(
            batch.map((payload) =>
              app.inject({
                method: "POST",
                url: "/api/channel/morning/request",
                headers: { cookie: browser },
                payload,
              }),
            ),
          );
          assert.equal(replies.filter((r) => r.statusCode === 200).length, 8);
          assert.equal(replies.filter((r) => r.statusCode === 429).length, 2);
          const first = replies.findIndex((r) => r.statusCode === 200);
          assert.deepEqual(
            await submit(batch[first], browser),
            replies[first].json(),
          );
          const rows = await inbox();
          assert.equal(rows.filter((r) => r.status === "pending").length, 8);
          assert.equal(rows[7].status, "pending");
          assert.notEqual(rows[8].status, "pending");
        },
      );
      await t.test(
        "Viewer history shows 30 recent personal requests per channel and skips trials",
        async () => {
          const browser = await viewer();
          const history = async (cookie: string, handle = "morning") =>
            (await call(`channel/${handle}/requests`, cookie)).json<Ticket[]>();
          const old = await submit(sent(), browser);
          await sql`UPDATE ff_tickets SET created=now()-interval '31 minutes' WHERE id=${old.id}`;
          const recent = await submit(sent(), browser);
          const otherRequest = (
            await call(
              "channel/evening/request",
              browser,
              sent(message, randomUUID(), other.channel.revision),
            )
          ).json<Ticket>();
          assert.deepEqual(await history(""), []);
          assert.deepEqual(await history("fanfold_guest=invalid"), []);
          assert.deepEqual(await history(host.auth), []);
          assert.deepEqual(await history(await viewer()), []);
          assert.deepEqual(await history(browser, "evening"), [otherRequest]);
          const expired = await ticket(old.id, browser);
          assert.equal(expired.status, "rejected");
          assert.deepEqual(await history(browser), [recent, expired]);

          // A test row sharing the same browser identity must still be omitted.
          await sql`INSERT INTO ff_tickets (id,handle,guest_hash,input,seconds,trial,created)
            SELECT gen_random_uuid(),handle,guest_hash,input,seconds,i=0,
              now()-i*interval '1 hour' FROM ff_tickets,generate_series(0,32) AS i
            WHERE id=${recent.id}`;
          const rows = await history(browser);
          assert.equal(rows.length, 30);
          assert.deepEqual(rows.slice(0, 2), [recent, expired]);
          assert(rows.every((row) => !row.trial && !("guest_hash" in row)));
          assert(
            rows.every((row, i) => !i || row.created < rows[i - 1].created),
          );
        },
      );
      await t.test(
        "Cooldown edits preserve filters, reject stale values and require the matching channel",
        async () => {
          const endpoint = "account/cooldown";
          const preset = {
            ...defaultPolicy(),
            blockedWords: ["spoiler"],
            cooldown: 5,
          };
          await setPolicy(preset);
          const change = { handle: "morning", before: 5, seconds: 10 };
          await call(endpoint, "", change, 401);
          await call(endpoint, other.auth, change, 403);
          await call(endpoint, host.auth, { ...change, seconds: 4000 }, 400);
          assert.deepEqual((await call(endpoint, host.auth, change)).json(), {
            ...preset,
            cooldown: 10,
          });
          await call(endpoint, host.auth, change, 409);
          await setPolicy(defaultPolicy());
        },
      );
      await t.test(
        "Private amounts and voice consent survive review and the public feed shows only live messages",
        async () => {
          const { alertSettings } = await import("../shared/alerts.ts");
          const owner = await creator("chirp");
          const cookie = await viewer();
          const save = async (showAmount: boolean) => {
            const { page, revision } = owner.channel;
            owner.channel = (
              await call("account/page", owner.auth, {
                revision,
                page: {
                  ...page,
                  alerts: { ...alertSettings(page), showAmount },
                },
              })
            ).json<Channel>();
          };
          const order = async () =>
            (
              await call(
                "channel/chirp/request",
                cookie,
                sent(message, randomUUID(), owner.channel.revision),
              )
            ).json<Ticket>();
          await save(false);
          const slip = await order();
          await save(true);
          await call("inbox/" + slip.id + "/accept", owner.auth, {}, 409);
          await save(false);
          const accepted = (
            await call("inbox/" + slip.id + "/accept", owner.auth, {})
          ).json<Ticket>();
          assert.equal((await call("room?channel=chirp")).json(), null);
          assert.equal(
            (await call("room?channel=chirp&audience=1", owner.auth)).json(),
            null,
          );
          await call("tickets/" + slip.id + "/fund", cookie, {});
          const data = (
            await call("room?channel=chirp", owner.auth)
          ).json<Room>();
          assert.equal(data.amount, message.amount);
          assert.equal(data.donation, true);
          assert.equal(data.receipts.length, 1);
          assert.equal((await call("room?channel=chirp", cookie)).json(), null);
          await sql`UPDATE ff_rooms SET state=jsonb_set(state,'{room,status}','"playing"') WHERE id=${accepted.roomId!}`;
          const publicView = (await call("room?channel=chirp")).json<Room>();
          assert.equal(publicView.hideAmount, true);
          assert.equal(publicView.amount, 0);
          assert.deepEqual(publicView.receipts, []);
          assert.equal(
            publicView.scenario.stages[1].announcement?.text,
            "Ada. Hi there",
          );
          assert.deepEqual(
            (await call("room?channel=chirp&audience=1", owner.auth)).json(),
            publicView,
          );
          await sql`UPDATE ff_rooms SET state=jsonb_set(state,'{room,status}','"cancelled"') WHERE id=${accepted.roomId!}`;
          assert.equal((await call("room?channel=chirp", cookie)).json(), null);
        },
      );
      await t.test(
        "the host cannot replace a queued challenge or an approved image",
        async () => {
          const { examples } = await import("../shared/examples.ts");
          const owner = await creator("paper");
          const cookie = await viewer();
          const save = async (patch: Partial<Channel["page"]>) => {
            owner.channel = (
              await call("account/page", owner.auth, {
                revision: owner.channel.revision,
                page: { ...owner.channel.page, ...patch },
              })
            ).json<Channel>();
          };
          const order = async (input: RequestInput, status = 200) =>
            (
              await call(
                "channel/paper/request",
                cookie,
                sent(input, randomUUID(), owner.channel.revision),
                status,
              )
            ).json<Ticket>();
          await save({ challenge: examples[0] });
          const held = await order({ ...message, kind: "challenge" });
          await save({ challenge: examples[1] });
          await call(`inbox/${held.id}/accept`, owner.auth, {}, 409);
          await call(`inbox/${held.id}/reject`, owner.auth, {});
          const banner = {
            asset: "c".repeat(64),
            placement: "corner" as const,
          };
          const ad: RequestInput = {
            ...message,
            kind: "sponsor",
            amount: 5,
            message: "",
            banner,
          };
          await order(ad, 400);
          const { PNG } = await import("pngjs");
          const png = new PNG({ width: 17, height: 8, fill: true });
          png.data.fill(255);
          const upload = await app.inject({
            url: "/api/media/image",
            method: "POST",
            payload: PNG.sync.write(png),
            headers: { "content-type": "application/octet-stream" },
          });
          assert.equal(upload.statusCode, 200);
          banner.asset = upload.json().id;
          const submitted = await order(ad);
          await save({ bio: "Bio change", paused: true });
          await call(`inbox/${submitted.id}/accept`, owner.auth, {});
          const room = (
            await call("room?channel=paper", owner.auth)
          ).json<Room>();
          assert.deepEqual(room.banner, banner);
          assert.deepEqual(room.scenario.stages.at(-1)?.banner, banner);
          await call(`tickets/${submitted.id}/withdraw`, cookie, {});
        },
      );
      await t.test(
        "Viewer history keeps confirmations and pending requests ahead of 35 newer closed tickets",
        async () => {
          const owner = await creator("midday");
          const browser = await viewer();
          const order = async () =>
            (
              await call(
                "channel/midday/request",
                browser,
                sent(message, randomUUID(), owner.channel.revision),
              )
            ).json<Ticket>();
          const first = await order();
          const later = await order();
          await sql`UPDATE ff_tickets SET created=now()-interval '25 minutes' WHERE id=${first.id}`;
          await sql`UPDATE ff_tickets SET created=now()-interval '24 minutes' WHERE id=${later.id}`;
          await call(`inbox/${first.id}/accept`, owner.auth, {});
          await sql`INSERT INTO ff_tickets (id,handle,guest_hash,input,seconds,created,status)
          SELECT gen_random_uuid(),handle,guest_hash,input,seconds,
            now()-i*interval '1 second','rejected' FROM ff_tickets,generate_series(1,35) AS i
          WHERE id=${first.id}`;
          const rows = (await call("channel/midday/requests", browser)).json<
            Ticket[]
          >();
          assert.equal(rows.length, 30);
          assert.equal(rows[0].id, first.id);
          assert.equal(rows[0].roomStatus, "funding");
          assert.equal(rows[0].stageBusy, undefined);
          assert.equal(rows[1].id, later.id);
          assert.equal(rows[1].status, "pending");
          assert(rows.slice(2).every((t) => t.status === "rejected"));
          // Deferred settlements must not push open requests out of either
          // the viewer's 30-row history or the host's 100-row inbox.
          const delayed = {
            room: { owner: "midday", status: "settling" },
            settlingAt: Date.now() - 11_000,
          };
          await sql`WITH late AS (
            INSERT INTO ff_rooms (id,state)
              SELECT gen_random_uuid(), ${sql.json(delayed)}::jsonb
                FROM generate_series(1,101) RETURNING id
          )
          INSERT INTO ff_tickets (id,handle,guest_hash,input,seconds,status,room_id,requested)
            SELECT gen_random_uuid(),handle,guest_hash,input,seconds,'accepted',late.id,true
              FROM ff_tickets JOIN late ON true WHERE ff_tickets.id=${first.id}`;
          const desk = (await call("inbox", owner.auth)).json<Ticket[]>();
          const mine = (await call("channel/midday/requests", browser)).json<
            Ticket[]
          >();
          assert.deepEqual(
            desk.slice(0, 2).map((t) => t.id),
            [later.id, first.id],
          );
          assert.deepEqual(mine.slice(0, 2), rows.slice(0, 2));
          assert.equal(mine[2].roomStatus, "settling");
        },
      );
      await t.test(
        "the receipt follows the approved mask or wheel, even when the creator revises their menu",
        async () => {
          const owner = await creator("spinner");
          const page = owner.channel.page;
          const save = async () => {
            owner.channel = (
              await call("account/page", owner.auth, {
                revision: owner.channel.revision,
                page,
              })
            ).json<Channel>();
          };
          const accept = async (input: RequestInput) => {
            const data = sent(input, randomUUID(), owner.channel.revision);
            await call("channel/spinner/request", guest, data);
            return (
              await call(`inbox/${data.id}/accept`, owner.auth, {})
            ).json<Ticket>();
          };
          const mask = await accept({
            ...message,
            kind: "mask",
            source: "Alley cat",
            amount: 1,
          });
          assert.deepEqual((await ticket(mask.id)).requiredEffects, ["mask"]);
          const reading = {
            kind: "mask",
            stageId: "show",
            requiredMs: 11250,
            observedMs: 11249,
          };
          const update = {
            status: "cancelled",
            observedMs: 15000,
            effects: [{ ...reading, actor: "private-actor" }],
          };
          await sql`UPDATE ff_rooms SET state=jsonb_set(state,'{room}',(state->'room') || ${sql.json(update)}::jsonb) WHERE id=${mask.roomId!}`;
          assert.deepEqual((await ticket(mask.id)).report?.effects, [reading]);
          page.challenge = structuredClone(examples[4]);
          await save();
          const challenge = await accept({ ...message, kind: "challenge" });
          delete page.challenge;
          await save();
          assert.deepEqual((await ticket(challenge.id)).requiredEffects, [
            "wheel",
          ]);
        },
      );
    } finally {
      await app.close();
      await sql.end();
    }
  },
);
