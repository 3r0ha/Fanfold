import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { test } from "node:test";
import Fastify from "fastify";
import type { Channel, RequestInput, Ticket } from "../shared/channel.ts";
import type { Room } from "../shared/contract.ts";

const pgAvailable = ["initdb", "pg_ctl"].every(
  (bin) => spawnSync(bin, ["--version"]).status === 0,
);

test(
  "Slow Fiber settlements release only the stage",
  { skip: !pgAvailable },
  async (t) => {
    const dir = mkdtempSync("/tmp/ff-separate-");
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

      const landing = await call("channel/studio", "");
      const viewer = String(landing.headers["set-cookie"]).split(";")[0];
      const { revision } = landing.json<Channel>();
      const message: RequestInput = {
        kind: "message",
        name: "Я".repeat(32),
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
      // Never start the payment worker or contact a node. Advance the fixture's
      // own payment records instead, using only the isolated PostgreSQL server.
      async function tick() {
        process.env.FANFOLD_PAYMENTS = "off";
        try {
          await tickRooms();
        } finally {
          delete process.env.FANFOLD_PAYMENTS;
        }
      }
      const fund = async (item: Ticket, status = 200) =>
        call("tickets/" + item.id + "/fund", viewer, {}, status);
      async function play(ready: Room) {
        const started = await command("start", ready);
        now = started.deadline;
        await tick();
        const card = await room();
        assert.equal(card.run.stageId, "show");
        if (ready.mode !== "free") {
          while (now < card.deadline) {
            await command("frame", card);
            now += 500;
          }
        }
        now = card.deadline;
        await tick();
        return room();
      }
      const first = await submit(message);
      await fund(first);
      await sql`UPDATE ff_payments SET status='held',invoice='Received',payment='Inflight'`;
      await tick();
      const settling = await play(await room());
      assert.equal(settling.id, first.roomId);
      assert.equal(settling.status, "settling");
      const hash = settling.receipts[0].hash;
      const second = await submit(message);
      await t.test(
        "The stage stays exclusive for ten seconds and the original approval survives",
        async () => {
          now += 9999;
          await tick();
          assert.equal((await room()).id, first.roomId);
          assert.equal((await ticket(second.id)).stageBusy, true);
          await fund(second, 409);
          now++;
          assert.equal((await ticket(second.id)).stageBusy, undefined);
          assert.equal((await room()).id, second.roomId);
          await fund(second);
          assert.equal((await ticket(first.id)).roomStatus, "settling");
          assert.equal((await room()).id, second.roomId);
          assert.equal(
            (await command("stop", await room())).status,
            "settling",
          );
        },
      );
      await t.test(
        "Legacy snapshots start grace once on refresh, then a free show takes the stage",
        async () => {
          await sql`UPDATE ff_rooms SET state=state - 'settlingAt' WHERE id=${second.roomId ?? ""}`;
          now += 100;
          await tick();
          now += 9999;
          await tick();
          assert.equal((await room()).id, second.roomId);
          now++;
          assert.equal(await room(), null);
          const trial = await submit(message, true);
          assert.equal((await room()).id, trial.roomId);
          const live = await command("start", await room());
          assert.equal(live.status, "playing");
          now += 250;
          await sql`UPDATE ff_payments SET status='paid',invoice='Paid',payment='Success',preimage=NULL WHERE decision='settle'`;
          await tick();
          assert.deepEqual(await room(), live);
          assert.equal((await ticket(first.id)).receipt?.hash, hash);
          assert.equal((await ticket(second.id)).roomStatus, "settling");
          const stopped = await command("stop", live);
          assert.equal(stopped.status, "cancelled");
          assert.equal((await room()).id, trial.roomId);
          now++;
          await sql`UPDATE ff_payments SET status='cancelled',preimage=NULL WHERE decision='cancel'`;
          await tick();
          assert.equal((await ticket(second.id)).roomStatus, "cancelled");
          assert.equal((await ticket(first.id)).roomStatus, "paid");
          assert.equal((await room()).id, trial.roomId);
          assert.equal((await sql`SELECT 1 FROM ff_payments`).length, 2);
        },
      );
      assert.equal(network.mock.callCount(), 0);
    } finally {
      await app.close();
      await sql.end();
    }
  },
);
