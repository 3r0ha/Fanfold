import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import Fastify from "fastify";
import type { RequestInput, Channel, Ticket } from "../shared/channel.ts";
import type { Room } from "../shared/contract.ts";

const pgAvailable = ["initdb", "pg_ctl"].every(
  (bin) => spawnSync(bin, ["--version"]).status === 0,
);

test("External payer on viewer tickets", { skip: !pgAvailable }, async (t) => {
  const dir = mkdtempSync("/tmp/ff-ext-");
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
  process.env.FANFOLD_VIEWER_PAYER = "external";
  const network = t.mock.method(globalThis, "fetch", async () =>
    Response.error(),
  );
  const { sql } = await import("../server/db.ts");
  const app = Fastify();
  try {
    const { registerMedia } = await import("../server/media.ts");
    const { registerAccounts } = await import("../server/accounts.ts");
    const { registerRooms, tickRooms } = await import("../server/room.ts");
    const { registerHistory } = await import("../server/history.ts");
    const { registerQueue } = await import("../server/queue.ts");
    await registerMedia(app);
    await registerAccounts(app);
    await registerRooms(app);
    await registerHistory(app);
    await registerQueue(app);
    async function call(
      path: string,
      cookie = "",
      payload?: object,
      status = 200,
    ) {
      const result = await app.inject({
        method: payload ? "POST" : "GET",
        url: "/api/" + path,
        headers: { cookie },
        payload,
      });
      assert.equal(result.statusCode, status, path + " " + result.body);
      return result;
    }
    const handle = "radio";
    const registered = await call("account/register", "", {
      handle,
      name: "Radio",
      password: randomUUID(),
    });
    const host = String(registered.headers["set-cookie"]).split(";")[0];
    const channel = registered.json<Channel>();
    const video = channel.page.offers.find((offer) => offer.kind === "video");
    assert(video);
    video.amount = 0;
    const { revision } = (
      await call("account/page", host, channel)
    ).json<Channel>();
    const guest = async () =>
      String((await call("channel/radio")).headers["set-cookie"]).split(";")[0];
    const viewer = await guest();
    const other = await guest();
    const ownerRoom = async () =>
      (await call("room?channel=radio", host)).json<Room>();
    const track: RequestInput = {
      kind: "music",
      source: "https://music.example.org/live.mp3",
      amount: 3,
      name: "Lee",
      message: "Please play this",
    };
    const sponsor: RequestInput = {
      kind: "sponsor",
      amount: 5,
      name: "North",
      message: "More shows soon",
    };
    const approve = async (input: RequestInput, trial = false) => {
      const id = randomUUID();
      const data = { id, input, revision };
      if (trial) await call("account/trial", host, { ...data, handle });
      else await call("channel/radio/request", viewer, data);
      const accepted = (
        await call("inbox/" + id + "/accept", host, {})
      ).json<Ticket>();
      assert(accepted.roomId);
      assert.equal(accepted.externalInvoice, undefined);
      return {
        id,
        data,
        accepted,
        roomId: accepted.roomId,
        path: "tickets/" + id,
      };
    };
    const stop = async () => {
      const room = await ownerRoom();
      await call("action?channel=radio", host, {
        actor: randomUUID(),
        id: room.id,
        stageId: room.run.stageId,
        action: "stop",
      });
    };
    await t.test(
      "only the original viewer's direct read gets a live Open invoice",
      async () => {
        const start = Date.now();
        const { path, accepted, data, roomId } = await approve(track);
        const read = async () => (await call(path, viewer)).json<Ticket>();
        assert.equal(accepted.externalPayer, true);
        assert(
          accepted.deadline &&
            accepted.deadline >= start + 180000 &&
            accepted.deadline <= Date.now() + 180000,
        );
        assert.equal((await read()).externalInvoice, undefined);
        delete process.env.FANFOLD_VIEWER_PAYER;
        for (let i = 0; i < 2; i++) {
          const requested = (
            await call(path + "/fund", viewer, {})
          ).json<Ticket>();
          assert.equal(requested.externalPayer, true);
          assert.equal(requested.externalInvoice, undefined);
          assert.equal(requested.deadline, accepted.deadline);
        }
        const room = await ownerRoom();
        assert.equal(room.externalPayer, true);
        assert.equal(room.receipts.length, 1);
        const [{ key, hash, external, payment }] = room.receipts;
        assert.equal(external, true);
        assert.equal(payment, null);
        const address = "fibd1privateexample";
        await sql`UPDATE ff_payments SET invoice='Open', invoice_address=${address} WHERE key=${key}`;
        const direct = await call(path, viewer);
        assert.match(String(direct.headers["cache-control"]), /no-store/);
        assert.deepEqual(direct.json<Ticket>().externalInvoice, {
          address,
          hash,
        });
        process.env.FANFOLD_PAYMENTS = "off";
        assert.equal((await read()).externalInvoice, undefined);
        delete process.env.FANFOLD_PAYMENTS;
        await call(path, other, undefined, 404);
        await call(path, host, undefined, 404);
        for (const response of [
          await call("inbox", host),
          await call("history", host),
          await call("room?channel=radio", host),
          await call("room?channel=radio", other),
          await call("channel/radio/requests", viewer),
          await call("channel/radio/request", viewer, data),
          await call(path + "/fund", viewer, {}),
        ]) {
          assert(!response.body.includes(address));
          assert(!response.body.includes("externalInvoice"));
        }
        assert.equal(
          (await call("channel/radio/requests", viewer)).json<Ticket[]>()[0]
            .externalPayer,
          true,
        );
        await sql`UPDATE ff_payments SET issue='node_offline' WHERE key=${key}`;
        assert.equal((await read()).externalInvoice, undefined);
        await sql`UPDATE ff_payments SET issue=NULL, deadline=now()-interval '1 second' WHERE key=${key}`;
        assert.equal((await read()).externalInvoice, undefined);
        await sql`UPDATE ff_payments SET deadline=now()+interval '1 minute' WHERE key=${key}`;
        await sql`UPDATE ff_rooms SET state=jsonb_set(state,'{room,deadline}','1') WHERE id=${roomId}`;
        assert.equal((await read()).externalInvoice, undefined);
        const snapshot = async (value: Room) => {
          await sql`UPDATE ff_rooms SET state=jsonb_set(state,'{room}',${sql.json(value)}::jsonb) WHERE id=${roomId}`;
        };
        const receipt = room.receipts[0];
        for (const patch of [
          { hash: "wrong" },
          { key: "wrong" },
          { amount: 2 },
          { external: undefined },
        ]) {
          await snapshot({ ...room, receipts: [{ ...receipt, ...patch }] });
          assert.equal((await read()).externalInvoice, undefined);
        }
        await snapshot(room);
        assert.deepEqual((await read()).externalInvoice, { address, hash });
        await sql`UPDATE ff_payments SET invoice='Received', status='held', invoice_address=NULL WHERE key=${key}`;
        assert.equal((await read()).externalInvoice, undefined);
        // Refresh application state without booting the Fiber worker.
        process.env.FANFOLD_PAYMENTS = "off";
        await tickRooms();
        delete process.env.FANFOLD_PAYMENTS;
        assert.equal((await read()).roomStatus, "ready");
        const live = { ...room, status: "playing" as const };
        await snapshot(live);
        const audience = (await call("room?channel=radio", other)).json<Room>();
        assert.equal(audience.externalPayer, undefined);
        assert.deepEqual(audience.receipts, []);
        assert.equal((await read()).externalInvoice, undefined);

        await sql`UPDATE ff_payments SET invoice='Paid',status='paid',decision='settle',preimage=NULL WHERE key=${key}`;
        const settled = {
          ...receipt,
          invoice: "Paid",
          status: "paid" as const,
        };
        const final = { ...room, status: "paid" as const, receipts: [settled] };
        for (const patch of [
          { amount: 7 },
          { payment: "Success" },
          { invoice: "Received" },
          { hash: "wrong" },
          { external: undefined },
        ]) {
          await snapshot({ ...final, receipts: [{ ...settled, ...patch }] });
          assert.equal((await read()).receipt, undefined);
        }
        await snapshot({ ...final, externalPayer: undefined });
        assert.equal((await read()).receipt, undefined);
        await snapshot(final);
        const paid = await read();
        assert.equal(paid.externalInvoice, undefined);
        assert.deepEqual(paid.receipt, {
          hash,
          amount: track.amount,
          status: "paid",
        });
        assert(!JSON.stringify(paid).includes(key));
        const history = await call("history/" + roomId, host);
        assert(!history.body.includes(address));
        assert.equal(history.json().outcome, "paid");
      },
    );

    await t.test(
      "a sponsor ticket pins the external route and a pending cancellation hides the invoice",
      async () => {
        process.env.FANFOLD_VIEWER_PAYER = "external";
        const { path, roomId } = await approve(sponsor);
        await call(path + "/fund", viewer, {});
        const room = await ownerRoom();
        assert.equal(room.mode, "sponsor");
        assert.equal(room.externalPayer, true);
        const [{ key, external }] = room.receipts;
        assert.equal(key, roomId + ":sponsor");
        assert.equal(external, true);
        await sql`UPDATE ff_payments SET invoice='Open', invoice_address='fibd1sponsor' WHERE key=${key}`;
        assert.ok((await call(path, viewer)).json<Ticket>().externalInvoice);
        await stop();
        assert.equal(
          (await call(path, viewer)).json<Ticket>().externalInvoice,
          undefined,
        );
        const [row] =
          await sql`SELECT decision,invoice_address FROM ff_payments WHERE key=${key}`;
        assert.equal(row.decision, "cancel");
        assert.equal(row.invoice_address, null);
        await sql`UPDATE ff_payments SET status='cancelled',invoice='Cancelled',preimage=NULL WHERE key=${key}`;
        process.env.FANFOLD_PAYMENTS = "off";
        await tickRooms();
        delete process.env.FANFOLD_PAYMENTS;
      },
    );
    await t.test(
      "trials, free requests, standalone shows and prior shared approvals keep their original funding",
      async () => {
        process.env.FANFOLD_VIEWER_PAYER = "external";
        const trial = await approve(track, true);
        assert.equal(trial.accepted.externalPayer, undefined);
        const { scenario } = await ownerRoom();
        await stop();
        const clip = await approve({
          ...track,
          kind: "video",
          amount: 0,
          source: "https://youtu.be/M7lc1UVf-VE",
        });
        assert.equal(clip.accepted.externalPayer, undefined);
        await stop();
        const opened = (
          await call("rooms", host, {
            scenario,
            mode: "crowd",
            goal: 1,
            amount: 2,
          })
        ).json<Room>();
        assert.equal(opened.externalPayer, undefined);
        await stop();
        delete process.env.FANFOLD_VIEWER_PAYER;
        const shared = await approve(track);
        process.env.FANFOLD_VIEWER_PAYER = "external";
        await call(shared.path + "/fund", viewer, {});
        const sharedRoom = await ownerRoom();
        assert.equal(sharedRoom.externalPayer, undefined);
        assert.equal(sharedRoom.receipts[0].external, undefined);
        assert.equal(
          (await call(shared.path, viewer)).json<Ticket>().externalInvoice,
          undefined,
        );
      },
    );
    assert.equal(network.mock.callCount(), 0);
  } finally {
    await app.close();
    await sql.end();
  }
});
