import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { test } from "node:test";
import Fastify from "fastify";
import type { Ticket } from "../shared/channel.ts";
import type { Room } from "../shared/contract.ts";
import { examples } from "../shared/examples.ts";

const pgAvailable = ["initdb", "pg_ctl"].every(
  (bin) => spawnSync(bin, ["--version"]).status === 0,
);

test(
  "Viewer confirmations share one stage",
  { skip: !pgAvailable },
  async (t) => {
    const dir = mkdtempSync("/tmp/ff-wait-");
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
    t.mock.method(globalThis, "fetch", async () => Response.error());
    const { sql } = await import("../server/db.ts");
    const app = Fastify();
    try {
      const { registerMedia } = await import("../server/media.ts");
      const { registerAccounts } = await import("../server/accounts.ts");
      const { registerQueue } = await import("../server/queue.ts");
      const { registerRooms, tickRooms } = await import("../server/room.ts");
      await registerMedia(app);
      await registerAccounts(app);
      await registerRooms(app);
      await registerQueue(app);
      let now = Date.now();
      t.mock.method(Date, "now", () => now);

      const invoke = (url: string, cookie = "", payload?: object) =>
        app.inject({
          url: "/api/" + url,
          method: payload ? "POST" : "GET",
          headers: { cookie },
          payload,
        });
      async function call(
        url: string,
        cookie = "",
        payload?: object,
        status = 200,
      ) {
        const res = await invoke(url, cookie, payload);
        assert.equal(res.statusCode, status, url + " " + res.body);
        return res;
      }
      const host = String(
        (
          await call("account/register", "", {
            handle: "studio",
            name: "Studio",
            password: randomUUID(),
          })
        ).headers["set-cookie"],
      ).split(";")[0];
      const { page, revision } = (await call("channel/studio")).json();
      page.offers.find((o: { kind: string }) => o.kind === "mask").amount = 0;
      await call("account/page", host, { page, revision });
      const current = async () =>
        (await call("room?channel=studio", host)).json<Room>();
      const control = async (action: "start" | "stop", r: Room) =>
        (
          await call("action?channel=studio", host, {
            action,
            id: r.id,
            stageId: r.run.stageId,
            actor: randomUUID(),
          })
        ).json<Room>();
      async function submit(kind: "message" | "sponsor" | "mask" = "message") {
        const page = await call("channel/studio");
        const cookie = String(page.headers["set-cookie"]).split(";")[0];
        const id = randomUUID();
        const input = {
          name: "Guest",
          message: "Happy to join",
          kind,
          amount: kind === "mask" ? 0 : kind === "sponsor" ? 5 : 1,
          ...(kind === "mask" && { source: "Alley cat" }),
        };
        await call("channel/studio/request", cookie, {
          id,
          input,
          revision: page.json().revision,
        });
        const url = "tickets/" + id;
        return {
          approve: async (status = 200) =>
            (
              await call("inbox/" + id + "/accept", host, {}, status)
            ).json<Ticket>(),
          read: async () => (await call(url, cookie)).json<Ticket>(),
          history: async () =>
            (await call("channel/studio/requests", cookie)).json<Ticket[]>(),
          confirm: () => invoke(url + "/fund", cookie, {}),
          withdraw: async (status = 200) =>
            (await call(url + "/withdraw", cookie, {}, status)).json<Ticket>(),
        };
      }
      const paymentCount = async () =>
        (await sql`SELECT 1 FROM ff_payments`).length;
      // Simulate cancellation on the temporary database with no wallet RPCs.
      async function finishCancellation() {
        now++;
        await sql`UPDATE ff_payments SET status='cancelled',preimage=NULL WHERE decision='cancel' AND status<>'cancelled'`;
        await tickRooms();
      }
      await t.test(
        "Free playback during paid confirmation leaves the original approval intact",
        async () => {
          const earlier = await submit("sponsor");
          const first = await earlier.approve();
          const free = await submit("mask");
          const accepted = await free.approve();
          assert.equal((await current()).id, accepted.roomId);
          const live = await control("start", await current());
          const another = await submit();
          const second = await another.approve();
          assert.equal(second.roomStatus, "funding");
          assert.deepEqual(await current(), live);
          const blocked = await earlier.confirm();
          assert.equal(blocked.statusCode, 409);
          assert.match(blocked.body, /stage is busy.*No hold placed/);
          assert.equal(await paymentCount(), 0);
          assert.deepEqual(await earlier.read(), { ...first, stageBusy: true });
          assert.deepEqual(await earlier.history(), [
            { ...first, stageBusy: true },
          ]);
          assert.equal((await another.read()).stageBusy, true);
          await control("stop", live);
          assert.deepEqual(await earlier.read(), first);
          assert.deepEqual(await earlier.history(), [first]);
          assert.equal((await current()).id, second.roomId);
          assert.equal(await paymentCount(), 0);
          now++;
          const results = await Promise.all([
            earlier.confirm(),
            earlier.confirm(),
          ]);
          assert.deepEqual(
            results.map((r) => r.statusCode),
            [200, 200],
          );
          const secured = await current();
          assert.equal(secured.id, first.roomId);
          assert.equal(secured.receipts.length, 1);
          assert.equal(secured.sponsor, first.input.name);
          assert.equal(await paymentCount(), 1);
          assert.equal((await another.withdraw()).status, "withdrawn");
          assert.deepEqual(await current(), secured);
          await control("stop", secured);
          await finishCancellation();
          assert.equal((await current()).id, first.roomId);
          assert.equal((await earlier.read()).roomStatus, "cancelled");
        },
      );
      await t.test(
        "Only one simultaneous confirmation reserves the stage, including while settling",
        async () => {
          const before = await paymentCount();
          const orders = [await submit(), await submit("sponsor")];
          const approvals = await Promise.all(orders.map((o) => o.approve()));
          const result = await Promise.all(orders.map((o) => o.confirm()));
          assert.deepEqual(result.map((r) => r.statusCode).sort(), [200, 409]);
          const winner = result.findIndex((r) => r.statusCode === 200);
          const other = 1 - winner;
          assert.equal((await current()).id, approvals[winner].roomId);
          assert.deepEqual(await orders[other].read(), {
            ...approvals[other],
            stageBusy: true,
          });
          assert.equal((await orders[winner].read()).stageBusy, undefined);
          assert.equal(
            (await control("stop", await current())).status,
            "settling",
          );
          assert.equal((await orders[other].confirm()).statusCode, 409);
          assert.equal((await orders[other].read()).stageBusy, true);
          await finishCancellation();
          assert.equal((await orders[other].read()).stageBusy, undefined);
          assert.equal(await paymentCount(), before + 1);
          assert.equal((await current()).id, approvals[other].roomId);
          assert.equal((await orders[other].confirm()).statusCode, 200);
          assert.equal(await paymentCount(), before + 2);
          await control("stop", await current());
          await finishCancellation();
          assert.equal((await current()).id, approvals[other].roomId);
        },
      );
      await t.test(
        "Expired approvals behind a standalone round cannot reserve, replace or stop it",
        async () => {
          const before = await paymentCount();
          const old = [await submit(), await submit()];
          await Promise.all(old.map((o) => o.approve()));
          now += 150_000;
          const live = (
            await call("rooms", host, {
              scenario: examples[0],
              mode: "sponsor",
              amount: 1,
              goal: 1,
            })
          ).json<Room>();
          const fresh = await submit();
          await fresh.approve();
          assert.equal((await fresh.read()).stageBusy, true);
          assert.equal((await fresh.confirm()).statusCode, 409);
          assert.deepEqual(await current(), live);
          now += 30_000;
          assert.equal((await old[0].confirm()).statusCode, 409);
          await old[1].withdraw(409);
          await tickRooms();
          for (const item of old) {
            const expired = await item.read();
            assert.equal(expired.roomStatus, "cancelled");
            assert.match(expired.reason ?? "", /timed out/);
            assert.equal((await item.confirm()).statusCode, 409);
          }
          assert.equal((await fresh.read()).roomStatus, "funding");
          await fresh.withdraw();
          assert.deepEqual(await current(), live);
          assert.equal(await paymentCount(), before);
          await control("stop", live);
        },
      );
      await t.test(
        "The approval cap leaves excess tickets pending and independent timeouts free every slot",
        async () => {
          const before = await paymentCount();
          const orders = await Promise.all(
            Array.from({ length: 41 }, () => submit()),
          );
          await Promise.all(orders.slice(0, 40).map((o) => o.approve()));
          await orders[40].approve(400);
          assert.equal((await orders[40].read()).status, "pending");
          now += 180_000;
          await tickRooms();
          const inbox = (await call("inbox", host)).json<Ticket[]>();
          assert.equal(
            inbox.filter((t) => t.roomStatus === "funding").length,
            0,
          );
          assert.equal((await orders[40].approve()).roomStatus, "funding");
          await orders[40].withdraw();
          assert.equal(await paymentCount(), before);
        },
      );
    } finally {
      await app.close();
      await sql.end();
    }
  },
);
