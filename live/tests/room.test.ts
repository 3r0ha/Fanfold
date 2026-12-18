import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import Fastify from "fastify";
import { PNG } from "pngjs";
import type { Channel, Ticket } from "../shared/channel.ts";
import type { Action, Room } from "../shared/contract.ts";
import { masks } from "../shared/masks.ts";
import type { Scenario } from "../shared/scenario.ts";

const common = {
  title: "Live",
  prompt: "Next",
  seconds: 2,
  target: 1,
  sound: "none" as const,
};
const scenario: Scenario = {
  name: "Test",
  description: "Host chooses",
  accent: "#123456",
  stages: [
    {
      ...common,
      layers: [],
      id: "pick",
      mode: "host",
      choices: [{ label: "Go", to: "win" }],
      timeout: "miss",
    },
    { ...common, layers: [], choices: [], id: "win", mode: "win" },
    { ...common, layers: [], choices: [], id: "miss", mode: "cancel" },
  ],
};
function localPg() {
  try {
    execFileSync("initdb", ["--version"]);
    return true;
  } catch {
    return false;
  }
}

test(
  "single-channel rooms, server clock, atomic holds and frame coverage",
  { skip: !localPg() },
  async (t) => {
    const dir = mkdtempSync("/tmp/ff-room-");
    const pg = (...args: string[]) =>
      execFileSync("pg_ctl", ["-D", `${dir}/db`, ...args]);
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
    process.env.DATABASE_URL = `postgres://ff@localhost/postgres?host=${dir}`;
    delete process.env.FANFOLD_DEVNET_FILE;
    delete process.env.FANFOLD_PAYMENTS;
    t.mock.method(globalThis, "fetch", async () => Response.error());
    const { sql } = await import("../server/db.ts");
    const app = Fastify();
    t.after(async () => {
      await app.close();
      await sql.end();
      pg("-m", "fast", "stop");
      rmSync(dir, { recursive: true, force: true });
    });
    const {
      registerRooms,
      tickRooms,
      fundTicketRoom,
      witnessTarget,
      observeBanner,
    } = await import("../server/room.ts");
    const { registerMedia } = await import("../server/media.ts");
    const { registerAccounts } = await import("../server/accounts.ts");
    const {
      registerQueue,
      preparePartnerTicket,
      partnerTicketAction,
      partnerTicket,
    } = await import("../server/queue.ts");
    await registerMedia(app);
    await registerAccounts(app);
    await registerRooms(app);
    await registerQueue(app);
    let now = Date.now();
    t.mock.method(Date, "now", () => now);
    const get = async () =>
      (await app.inject({ url: "/api/room" })).json<Room>();
    const open = (mode: string, goal = 1, amount = 1) =>
      app.inject({
        method: "POST",
        url: "/api/rooms",
        payload: { scenario, mode, amount, goal },
      });
    const actor = randomUUID();
    async function act(
      r: Room,
      action: Action["action"],
      overrides: Partial<Action> = {},
      status = 200,
    ) {
      const res = await app.inject({
        method: "POST",
        url: "/api/action",
        headers: { cookie: "fanfold_guest=" + "a".repeat(64) },
        payload: {
          actor,
          id: r.id,
          stageId: r.run.stageId,
          action,
          ...overrides,
        },
      });
      assert.equal(res.statusCode, status, res.body);
      return res.json<Room>();
    }
    const go = (r: Room) =>
      act(r, "event", { event: { type: "choose", index: 0 } });
    assert.equal(await get(), null);
    const invalidFinal = structuredClone(scenario);
    invalidFinal.stages[2].video = {
      youtube: "abcdefghijk",
      start: 0,
      muted: true,
    };
    const skippedMedia = await app.inject({
      method: "POST",
      url: "/api/rooms",
      payload: { scenario: invalidFinal, mode: "free", goal: 1, amount: 0 },
    });
    assert.equal(skippedMedia.statusCode, 400);
    assert.match(skippedMedia.json().message, /Countdown block before Cancel/);
    assert.equal(await get(), null);
    for (const response of await Promise.all([
      open("crowd", 11),
      open("sponsor", 2),
      open("crowd", 2, 101),
    ]))
      assert.equal(response.statusCode, 400);
    const random = structuredClone(scenario);
    random.stages[0].mode = "random";
    delete random.stages[0].timeout;
    random.stages[0].choices.push({ label: "Miss", to: "miss" });
    const paidWheel = await app.inject({
      method: "POST",
      url: "/api/rooms",
      payload: { scenario: random, mode: "crowd", goal: 2, amount: 1 },
    });
    assert.equal(paidWheel.statusCode, 200);
    assert.equal(paidWheel.json<Room>().draw, undefined);
    await act(paidWheel.json<Room>(), "stop");
    const race = await Promise.all([open("free"), open("free")]);
    assert.deepEqual(race.map((r) => r.statusCode).sort(), [200, 400]);
    let room = await get();
    assert.equal(room.status, "ready");
    await act(room, "start");
    await act(room, "event", { event: { type: "timeout" } }, 400);
    await act(room, "frame", {}, 400);
    now += 2000;
    await act(room, "event", { event: { type: "choose", index: 0 } }, 400);
    await tickRooms();
    assert.equal((await get()).status, "cancelled");
    assert.equal((await get()).deadline, now + 2000);
    room = (await open("free")).json<Room>();
    await act(room, "start");
    await go(room);
    now += 2000;
    await tickRooms();
    assert.equal((await get()).status, "complete");
    room = (await open("sponsor")).json<Room>();
    await act(room, "fund", {}, 400);
    now += 180_000;
    await tickRooms();
    assert.equal((await get()).status, "cancelled");

    room = (await open("sponsor")).json<Room>();
    const pledge = await act(room, "fund", { sponsor: "  Acme  " });
    assert.equal(pledge.sponsor, "Acme");
    assert.equal(pledge.receipts[0].key, `${room.id}:sponsor`);
    await sql`UPDATE ff_payments SET status='held',invoice='Received',payment='Inflight',due='infinity' WHERE status='pending'`;
    await tickRooms();
    now += 180_000;
    await tickRooms();
    assert.equal((await get()).status, "settling");
    assert.match((await get()).reason, /not started/);
    await sql`UPDATE ff_payments SET status='cancelled',preimage=NULL WHERE decision='cancel'`;
    await tickRooms();
    assert.equal((await get()).status, "cancelled");

    // Advance Fiber's recorded statuses directly. No node RPCs or wallets.
    for (const path of ["gap", "expired", "stop", "win", "partial"]) {
      room = (await open("crowd", 2)).json<Room>();
      await Promise.all([act(room, "fund"), act(room, "fund")]);
      assert.equal((await get()).receipts.length, 1);
      await act(room, "start", {}, 400);
      await act(room, "fund", { actor: randomUUID() });
      await act(room, "fund", { actor: randomUUID() }, 400);
      await sql`UPDATE ff_payments SET status='held',invoice='Received',payment='Inflight',due='infinity' WHERE status='pending'`;
      await tickRooms();
      assert.equal((await get()).status, "ready");
      await act(room, "start");
      const win = await go(room);
      assert.equal(win.run.outcome, "active");
      await act(room, "frame", {}, 400);
      await act(win, "frame");
      now += 750;
      await act(win, "frame");
      now += path === "gap" ? 801 : 750;
      const measured = await act(win, "frame");
      assert.equal(measured.observedMs, path === "gap" ? 750 : 1500);
      if (path === "expired")
        await sql`UPDATE ff_payments SET deadline=now()-interval '1 second' WHERE key=${win.receipts[1].key}`;
      now = win.deadline;
      if (path === "stop") await act(room, "stop");
      else await tickRooms();
      const settling = await get();
      assert.equal(settling.status, "settling");
      const won = path === "win" || path === "partial";
      assert.equal(settling.run.outcome, won ? "win" : "cancel");
      const decisions =
        await sql`SELECT decision FROM ff_payments WHERE starts_with(key,${`${room.id}:`})`;
      assert.deepEqual(
        decisions.map((p) => p.decision),
        Array(2).fill(won ? "settle" : "cancel"),
      );
      if (path === "partial")
        await sql`UPDATE ff_payments SET status='cancelled',preimage=NULL WHERE key=${win.receipts[1].key}`;
      if (won)
        await sql`UPDATE ff_payments SET status='paid',invoice='Paid',payment='Success',preimage=NULL WHERE decision='settle' AND status!='cancelled'`;
      else
        await sql`UPDATE ff_payments SET status='cancelled',preimage=NULL WHERE decision='cancel'`;
      await tickRooms();
      const final = await get();
      assert.equal(
        final.status,
        path === "partial" ? "complete" : won ? "paid" : "cancelled",
      );
      if (path === "partial") assert.match(final.reason, /1 of 2 pledges/);
    }

    async function request(
      url: string,
      cookie = "",
      payload?: object | Buffer,
      status = 200,
    ) {
      const response = await app.inject({
        method: payload ? "POST" : "GET",
        url: `/api/${url}`,
        headers: {
          cookie,
          ...(Buffer.isBuffer(payload) && {
            "content-type": "application/octet-stream",
          }),
        },
        payload,
      });
      assert.equal(response.statusCode, status, `${url} ${response.body}`);
      return response;
    }
    const image = new PNG({ width: 64, height: 16 });
    image.data.fill(255);
    const upload = async () =>
      (await request("media/image", "", PNG.sync.write(image))).json<{
        id: string;
      }>().id;
    const banner = { asset: await upload(), placement: "lower" as const };
    const brand = { banner, sponsor: "Pioneer" };
    const missing = { ...brand, banner: { ...banner, asset: "a".repeat(64) } };
    const alternative = {
      ...brand,
      banner: { ...banner, placement: "upper" as const },
    };
    const placements = (r: Room) => {
      assert.deepEqual(r.banner, banner);
      for (const stage of r.scenario.stages) {
        assert.deepEqual(
          stage.banner,
          stage.mode === "win" ? banner : undefined,
        );
      }
    };
    const paymentCount = async (id: string) =>
      (await sql`SELECT 1 FROM ff_payments WHERE starts_with(key,${`${id}:`})`)
        .length;

    await t.test(
      "Standalone banners use an existing image on all wins and remain immutable on retries",
      async () => {
        const branches = structuredClone(scenario);
        branches.stages[0].choices.push({ label: "Encore", to: "encore" });
        branches.stages.push({ ...branches.stages[1], id: "encore" });
        const payload = {
          scenario: branches,
          mode: "sponsor",
          amount: 5,
          goal: 1,
        };
        branches.stages[1].banner = banner;
        await request("rooms", "", payload, 400);
        delete branches.stages[1].banner;
        for (const mode of ["crowd", "free"]) {
          const next = (await open(mode)).json<Room>();
          await act(next, "fund", brand, 400);
          await act(next, "stop", { banner }, 400);
          assert.equal(await paymentCount(next.id), 0);
          await act(next, "stop");
        }
        const show = (await request("rooms", "", payload)).json<Room>();
        await act(show, "fund", { banner }, 400);
        await act(show, "fund", missing, 400);
        await request(
          "action",
          "",
          {
            action: "fund",
            id: show.id,
            stageId: show.run.stageId,
            actor,
            ...brand,
            banner: { ...banner, placement: "outside" },
          },
          400,
        );
        await act(show, "stop", brand, 400);
        assert.equal(await paymentCount(show.id), 0);
        assert.deepEqual(await get(), show);
        const [a, b] = await Promise.all([
          act(show, "fund", brand),
          act(show, "fund", brand),
        ]);
        assert.deepEqual(a, b);
        placements(a);
        await act(show, "fund", alternative, 400);
        await act(show, "fund", { sponsor: "Replacement", banner }, 400);
        await act(show, "fund", { sponsor: brand.sponsor }, 400);
        assert.equal(await paymentCount(show.id), 1);
        assert.deepEqual(await get(), a);
      },
    );

    const handle = "airtime";
    const owner = String(
      (
        await request("account/register", "", {
          handle,
          name: "Airtime",
          password: randomUUID(),
        })
      ).headers["set-cookie"],
    ).split(";")[0];
    const profile = await request(`channel/${handle}`);
    const guest = String(profile.headers["set-cookie"]).split(";")[0];
    const revision = profile.json<{ revision: number }>().revision;
    const channelRoom = async (cookie = "") =>
      (await request(`room?channel=${handle}`, cookie)).json<Room>();
    const send = async (
      r: Room,
      body: Partial<Action>,
      cookie = "",
      status = 200,
    ) =>
      (
        await request(
          `action?channel=${handle}`,
          cookie,
          { actor, id: r.id, stageId: r.run.stageId, ...body },
          status,
        )
      ).json<Room>();

    await t.test(
      "A standalone sponsor is private until the owner starts the broadcast",
      async () => {
        const fresh = (
          await request("rooms", owner, {
            scenario,
            mode: "sponsor",
            amount: 5,
            goal: 1,
          })
        ).json<Room>();
        const pledge = await send(fresh, { action: "fund", ...brand }, guest);
        placements(pledge);
        assert.deepEqual(await channelRoom(owner), pledge);
        const customer = await channelRoom(guest);
        assert(customer.ownSponsorship);
        assert.equal(customer.sponsor, brand.sponsor);
        assert(!JSON.stringify(customer).includes("sponsorBrowser"));
        const rival = "fanfold_guest=" + "b".repeat(64);
        await send(fresh, { action: "fund", ...brand }, rival, 400);
        const publicRoom = await channelRoom(rival);
        assert(!publicRoom.ownSponsorship);
        assert.equal(publicRoom.sponsor, "");
        assert(!JSON.stringify(publicRoom).includes(banner.asset));
        await sql`UPDATE ff_payments SET status='held',invoice='Received',payment='Inflight',due='infinity' WHERE status='pending'`;
        await tickRooms();
        const ready = await channelRoom(owner);
        assert.equal(ready.status, "ready");
        assert.equal((await channelRoom()).sponsor, "");
        await send(ready, { action: "start", ...brand }, owner, 400);
        await send(ready, { action: "start" }, owner);
        const onAir = await channelRoom();
        placements(onAir);
        assert.equal(onAir.sponsor, brand.sponsor);
        assert.deepEqual((await request("sponsorships", guest)).json(), []);
        await send(onAir, { action: "stop" }, owner);
        await sql`UPDATE ff_payments SET status='cancelled',preimage=NULL WHERE decision='cancel'`;
        await tickRooms();
      },
    );

    await t.test(
      "Approved sponsor tickets keep their original art, including free trials",
      async () => {
        const input = {
          kind: "sponsor",
          name: brand.sponsor,
          message: "",
          amount: 5,
          banner,
          requireObs: true,
        };
        const proposal = { id: randomUUID(), input, revision };
        const accept = async (id: string) =>
          (await request(`inbox/${id}/accept`, owner, {})).json<Ticket>();
        const trial = { ...proposal, handle, id: randomUUID() };
        await request("account/trial", owner, trial);
        await accept(trial.id);
        const example = await channelRoom(owner);
        placements(example);
        assert.equal(example.mode, "free");
        assert.equal(example.requireObs, true);
        assert.equal(example.sponsor, brand.sponsor);
        assert.equal(await paymentCount(example.id), 0);
        await send(example, { action: "stop" }, owner);
        const before = await channelRoom();
        await request(`channel/${handle}/request`, guest, proposal);
        assert.deepEqual(await channelRoom(), before);
        const approved = await accept(proposal.id);
        assert.equal(await channelRoom(), null);
        const active = await channelRoom(owner);
        placements(active);
        assert.equal(active.mode, "sponsor");
        assert.equal(active.requireObs, true);
        await send(active, { action: "fund", ...alternative }, guest, 400);
        await request(
          `tickets/${proposal.id}/fund`,
          guest,
          { banner: alternative.banner },
          400,
        );
        for (const change of [
          { banner: alternative.banner },
          { banner: undefined },
          { name: "Another advertiser" },
          { requireObs: undefined },
        ]) {
          await assert.rejects(
            sql.begin((tx) =>
              fundTicketRoom(tx, {
                ...approved,
                input: { ...approved.input, ...change },
              }),
            ),
            /changed after approval/,
          );
        }
        await sql`DELETE FROM ff_media WHERE id=${banner.asset}`;
        await request(`tickets/${proposal.id}/fund`, guest, {}, 400);
        assert.equal(await paymentCount(active.id), 0);
        assert.equal(await channelRoom(), null);
        assert.deepEqual(await channelRoom(owner), active);
        assert.equal(await upload(), banner.asset);
        await request(`tickets/${proposal.id}/fund`, guest, {});
        assert.equal(await channelRoom(), null);
        const confirmed = await channelRoom(owner);
        placements(confirmed);
        assert.equal(confirmed.sponsor, brand.sponsor);
        assert.equal(await paymentCount(active.id), 1);
        await send(confirmed, { action: "stop" }, owner);
        await sql`UPDATE ff_payments SET status='cancelled',preimage=NULL WHERE decision='cancel'`;
        await tickRooms();
      },
    );
    await t.test(
      "Only a booked ad can opt in to an independent check, never an HTTP command or guest request",
      async () => {
        const input = {
          kind: "sponsor",
          name: brand.sponsor,
          amount: 5,
          message: "Sponsor",
          banner,
          requireObs: true,
          requireWitness: true,
        };
        for (const change of [
          {},
          { banner: undefined },
          { amount: 0 },
          { requireObs: undefined },
          { kind: "message", banner: undefined, requireObs: undefined },
        ]) {
          await request(
            `channel/${handle}/request`,
            guest,
            { id: randomUUID(), revision, input: { ...input, ...change } },
            400,
          );
        }
        await request(
          "account/trial",
          owner,
          { id: randomUUID(), revision, input, handle },
          400,
        );
        await request(
          "rooms",
          owner,
          {
            scenario,
            mode: "sponsor",
            amount: 5,
            goal: 1,
            requireObs: true,
            requireWitness: true,
          },
          400,
        );
        assert.equal(await witnessTarget(handle), null);
      },
    );
    for (const check of ["absent", "mismatched", "confirmed"]) {
      await t.test(
        `A booked banner with an independent check: ${check}`,
        async () => {
          const id = randomUUID();
          const sponsor = "acme";
          const spot = await sql.begin((tx) =>
            preparePartnerTicket(
              tx,
              id,
              handle,
              sponsor,
              {
                kind: "sponsor",
                name: brand.sponsor,
                amount: 5,
                message: "",
                banner,
                requireObs: true,
                requireWitness: true,
              },
              5,
            ),
          );
          assert.equal(spot.input.requireWitness, true);
          await assert.rejects(
            sql.begin((tx) =>
              fundTicketRoom(tx, {
                ...spot,
                input: { ...spot.input, requireWitness: undefined },
              }),
            ),
            /changed after approval/,
          );
          await sql.begin((tx) => partnerTicketAction(tx, id, sponsor, "fund"));
          const room = await channelRoom(owner);
          const [receipt] = room.receipts;
          assert.equal(room.requireWitness, true);
          assert.equal(room.witnessMs, 0);
          assert.equal(await witnessTarget(handle), null);
          await sql`UPDATE ff_payments SET status='held',invoice='Received',payment='Inflight',due='infinity' WHERE key=${receipt.key}`;
          await tickRooms();
          // Align the end of the three-second intro with the actual database
          // clock. The operator uses database time, never mocked browser time.
          now = new Date().getTime() - 3010;
          const intro = await send(room, { action: "start" }, owner);
          await observeBanner(room.id, banner.asset, true);
          assert.equal(await witnessTarget(handle), null);
          now = intro.deadline;
          await tickRooms();
          const win = await channelRoom(owner);
          assert.equal(win.run.stageId, "show");
          assert.equal(await witnessTarget("other"), null);
          assert.deepEqual(await witnessTarget(handle), {
            ...banner,
            deadline: win.deadline,
            roomId: win.id,
          });
          const frame = {
            id: win.id,
            stageId: win.run.stageId,
            actor: randomUUID(),
            action: "frame",
            obs: "streaming",
          };
          for (const change of [
            { witnessMs: 5000 },
            { match: true },
            { action: "witness" },
          ])
            await request(
              `action?channel=${handle}`,
              "",
              { ...frame, ...change },
              400,
            );
          for (let i = 0; i <= 5; i++) {
            if (i) now += 750;
            await request(`action?channel=${handle}`, "", frame);
          }
          const browser = await channelRoom(owner);
          assert.equal(browser.observedMs, 3750);
          assert.equal(browser.streamMs, 3750);
          assert.equal(browser.witnessMs, 0);
          if (check === "mismatched") {
            await observeBanner(win.id, banner.asset, true);
            await observeBanner(win.id, banner.asset, false);
            await observeBanner(win.id, banner.asset, true);
            await observeBanner(win.id, "0".repeat(64), true);
            await observeBanner(win.id, banner.asset, true);
            await wait(825);
            await observeBanner(win.id, banner.asset, true);
            assert.equal((await channelRoom(owner)).witnessMs, 0);
          } else if (check === "confirmed") {
            await observeBanner(win.id, banner.asset, true);
            for (let i = 0; i < 23; i++) {
              await wait(200);
              await observeBanner(win.id, banner.asset, true);
              if (((await channelRoom(owner)).witnessMs ?? 0) >= 3750) break;
            }
          }
          const measured = await channelRoom(owner);
          const paid = check === "confirmed";
          assert.equal((measured.witnessMs ?? 0) >= 3750, paid);
          assert(!JSON.stringify(measured).includes("witnessClock"));
          now = win.deadline;
          await tickRooms();
          const [payment] =
            await sql`SELECT decision FROM ff_payments WHERE key=${receipt.key}`;
          assert.equal(payment.decision, paid ? "settle" : "cancel");
          assert.equal(await witnessTarget(handle), null);
          await observeBanner(win.id, banner.asset, true);
          if (paid)
            await sql`UPDATE ff_payments SET status='paid',invoice='Paid',payment='Success',preimage=NULL WHERE key=${receipt.key}`;
          else
            await sql`UPDATE ff_payments SET status='cancelled',preimage=NULL WHERE key=${receipt.key}`;
          await tickRooms();
          const result = await partnerTicket(sql, id, sponsor);
          assert.equal(result.roomStatus, paid ? "paid" : "cancelled");
          assert.equal(result.report?.witnessMs, measured.witnessMs);
          if (!paid)
            assert.match(result.reason ?? "", /independent video check/);
        },
      );
    }
    await t.test(
      "A paid linked challenge checks the wheel, the original win's mask and then the viewer card",
      async () => {
        const { page } = profile.json<Channel>();
        const linked = structuredClone(random);
        linked.stages[2] = { ...linked.stages[1], id: "miss" };
        for (const stage of linked.stages.slice(1)) stage.mask = masks[0].mask;
        page.challenge = linked;
        const offer = page.offers.find((o) => o.kind === "challenge")!;
        offer.seconds = 5;
        const edited = (
          await request("account/page", owner, { handle, page, revision })
        ).json<Channel>();
        const id = randomUUID();
        await request(`channel/${handle}/request`, guest, {
          id,
          revision: edited.revision,
          input: { kind: "challenge", name: "Kit", message: "Spin", amount: 1 },
        });
        await request(`inbox/${id}/accept`, owner, {});
        await request(`tickets/${id}/fund`, guest, {});
        const [receipt] = (await channelRoom(owner)).receipts;
        await sql`UPDATE ff_payments SET status='held',invoice='Received',payment='Inflight',due='infinity' WHERE key=${receipt.key}`;
        await tickRooms();
        const intro = await send(
          await channelRoom(owner),
          { action: "start" },
          owner,
        );
        assert.equal(intro.run.stageId, "request_intro");
        assert.equal(intro.draw, undefined);
        assert.equal(intro.effects, undefined);
        const expire = async (room: Room) => {
          now = room.deadline;
          await tickRooms();
          return channelRoom(owner);
        };
        const overlay = randomUUID();
        const report = async (
          room: Room,
          event: Partial<Action>,
          samples: number,
        ) => {
          for (let i = 0; i < samples; i++) {
            if (i) now += 750;
            const res = await app.inject({
              method: "POST",
              url: `/api/action?channel=${handle}`,
              headers: { prefer: "return=minimal" },
              payload: {
                id: room.id,
                stageId: room.run.stageId,
                actor: overlay,
                ...event,
              },
            });
            assert.equal(res.statusCode, 204, res.body);
          }
        };
        const spin = await expire(intro);
        assert.equal(typeof spin.draw, "number");
        await report(spin, { action: "effect", effect: "wheel" }, 3);
        const result = await expire(spin);
        assert.equal(result.draw, undefined);
        assert.equal(
          result.scenario.stages.find((s) => s.id === result.run.stageId)?.mode,
          "timer",
        );
        await report(result, { action: "effect", effect: "mask" }, 3);
        const card = await expire(result);
        assert.equal(card.run.stageId, "request_finish");
        assert.equal(card.observedMs, 0);
        assert.deepEqual(card.effects, [
          {
            stageId: spin.run.stageId,
            kind: "wheel",
            requiredMs: 1500,
            observedMs: 1500,
          },
          {
            stageId: result.run.stageId,
            kind: "mask",
            requiredMs: 1500,
            observedMs: 1500,
          },
        ]);
        await report(card, { action: "frame" }, 6);
        const final = await expire(card);
        assert.equal(final.observedMs, 3750);
        assert.equal(final.run.outcome, "win");
        const [payment] =
          await sql`SELECT decision FROM ff_payments WHERE key=${receipt.key}`;
        assert.equal(payment.decision, "settle");
      },
    );
  },
);
