import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { Worker, workerData } from "node:worker_threads";
import pins from "../shared/devnet.json" with { type: "json" };
import type { Room } from "../shared/contract.ts";
import type { Pack } from "../shared/catalog.ts";

const radio = { handle: "radio", pubkey: "02" + "11".repeat(32), port: 18223 };
const video = { handle: "video", pubkey: "03" + "22".repeat(32), port: 18224 };
const old = { handle: "radio", pubkey: "02" + "33".repeat(32), port: 18225 };
const payer = 18221,
  shared = 18222;
const key = () => `${randomUUID()}:sponsor`;
type Route = typeof radio & { retired?: boolean };
type Restart =
  | { action: "reserve"; key: string; routes?: Route[] }
  | { action: "conflict"; key: string; routes?: Route[]; recipient?: string }
  | { action: "invalid"; routes: Route[] };

// Each recipient has its own invoice book. The payer sees only the invoice
// address, and a call on the wrong recipient cannot change another book.
function fakeNodes(defaultKey = pins.recipient) {
  const identities = new Map([
    [payer, pins.payer],
    [shared, defaultKey],
    ...[radio, video, old].map(({ port, pubkey }) => [port, pubkey] as const),
  ]);
  const bills = new Map<
    string,
    { port: number; amount: string; status: string }
  >();
  const payments = new Map<string, string>();
  const calls: { port: number; method: string; hash: string }[] = [];
  const fetch = async (url: unknown, init?: RequestInit) => {
    const port = Number(new URL(String(url)).port);
    const {
      method,
      params: [args],
    } = JSON.parse(String(init?.body));
    const ok = (result: unknown) =>
      Response.json({ jsonrpc: "2.0", id: 1, result });
    const absent = (message: string) =>
      Response.json({ jsonrpc: "2.0", id: 1, error: { message } });
    if (method === "node_info")
      return ok({
        pubkey: identities.get(port),
        chain_hash: pins.chain,
        version: pins.version,
      });
    const hash =
      method === "send_payment"
        ? args.invoice.slice("fibd1".length)
        : args.payment_hash;
    calls.push({ port, method, hash });
    if (method === "new_invoice" && !bills.has(hash))
      bills.set(hash, { port, amount: args.amount, status: "Open" });
    const bill = bills.get(hash);
    if (port === payer) {
      if (method === "send_payment" && bill) {
        bill.status = "Received";
        payments.set(hash, "Inflight");
      }
      return payments.has(hash)
        ? ok({ payment_hash: hash, status: payments.get(hash) })
        : absent("InvalidParameter: Payment session not found");
    }
    if (!bill || bill.port !== port) return absent("invoice not found");
    if (method === "settle_invoice" || method === "cancel_invoice") {
      const settle = method === "settle_invoice";
      bill.status = settle ? "Paid" : "Cancelled";
      payments.set(hash, settle ? "Success" : "Failed");
      return ok({});
    }
    return ok({
      invoice_address: "fibd1" + hash,
      invoice: {
        currency: "Fibd",
        amount: bill.amount,
        data: {
          timestamp: `0x${Date.now().toString(16)}`,
          attrs: [{ hash_algorithm: "sha256" }, { expiry_time: "0xe10" }],
          payment_hash: hash,
        },
      },
      status: bill.status,
    });
  };
  return { calls, fetch, identities };
}

// A worker gives each restart a fresh module cache and startup environment.
// The only shared state is the private PostgreSQL cluster.
async function restart(root: string, command: Restart) {
  const env = { ...process.env };
  if (command.routes)
    env.FANFOLD_RECIPIENTS_FILE = config(root, {
      network: pins.network,
      recipients: command.routes,
    });
  else delete env.FANFOLD_RECIPIENTS_FILE;
  if (command.action === "conflict" && command.recipient)
    env.FANFOLD_DEVNET_FILE = config(root, {
      network: pins.network,
      chain: pins.chain,
      payer: pins.payer,
      recipient: command.recipient,
    });
  const worker = new Worker(new URL(import.meta.url), {
    env,
    workerData: command,
  });
  const [code] = await once(worker, "exit");
  assert.equal(code, 0);
}

async function replay(command: Restart) {
  const nodes = fakeNodes(
    command.action === "conflict" ? command.recipient : undefined,
  );
  globalThis.fetch = nodes.fetch;
  if (command.action === "invalid") {
    await assert.rejects(
      import("../server/recipients.ts"),
      /FANFOLD_RECIPIENTS_FILE/,
    );
    return;
  }
  const { key } = command;
  const { sql } = await import("../server/db.ts");
  try {
    const { initPay, reserve, tickPay } = await import("../server/pay.ts");
    await initPay();
    if (command.action === "reserve") {
      await reserve(key, 1, sql, radio.handle);
    } else {
      await sql`UPDATE ff_payments SET due=now(),issue=NULL WHERE key=${key}`;
      await tickPay();
      const [row] = await sql`SELECT issue FROM ff_payments WHERE key=${key}`;
      assert.equal(row.issue, "state_conflict");
    }
    assert.deepEqual(
      nodes.calls,
      [],
      "no payment RPCs on absent or reassigned routes",
    );
  } finally {
    await sql.end();
  }
}

function config(root: string, data: object) {
  const path = `${root}/${randomUUID()}.json`;
  writeFileSync(path, JSON.stringify(data));
  return path;
}

async function suite(t: TestContext) {
  const root = mkdtempSync("/tmp/ff-route-");
  const db = `${root}/db`;
  const pg = (...args: string[]) => execFileSync("pg_ctl", ["-D", db, ...args]);
  let started = false;
  t.after(() => {
    try {
      if (started) pg("-m", "fast", "stop");
    } finally {
      rmSync(root, { recursive: true, force: true });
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
    db,
  ]);
  pg("-l", `${root}/pg.log`, "-o", `-h '' -k ${root}`, "start");
  started = true;
  process.env.DATABASE_URL = `postgres://ff@localhost/postgres?host=${root}`;
  process.env.FIBER_PAYER_PORT = String(payer);
  process.env.FIBER_RECIPIENT_PORT = String(shared);
  delete process.env.FANFOLD_DEVNET_FILE;
  delete process.env.FANFOLD_PAYMENTS;
  process.env.FANFOLD_RECIPIENTS_FILE = config(root, {
    network: pins.network,
    recipients: [radio, video, { ...old, retired: true }],
  });
  const nodes = fakeNodes();
  t.mock.method(globalThis, "fetch", nodes.fetch);
  const { sql } = await import("../server/db.ts");
  const { initPay, reserve, decide, receipts, tickPay } =
    await import("../server/pay.ts");
  await initPay();
  // One pass sends a command and the next observes the resulting state.
  const advance = async (passes = 2) => {
    for (let i = 0; i < passes; i++) {
      await sql`UPDATE ff_payments SET due=now()`;
      await tickPay();
    }
  };
  const receipt = async (key: string) => (await receipts(key.split(":")[0]))[0];
  const expectRoute = async (
    key: string,
    expected: number,
    status: "paid" | "cancelled",
  ) => {
    const row = await receipt(key);
    assert.equal(row.status, status);
    const calls = nodes.calls.filter((c) => c.hash === row.hash);
    const ports = (name: string) =>
      calls.filter((c) => c.method === name).map((c) => c.port);
    assert.deepEqual(ports("new_invoice"), [expected]);
    assert.deepEqual(ports("send_payment"), [payer]);
    assert.deepEqual(
      ports("settle_invoice"),
      status === "paid" ? [expected] : [],
    );
    assert.deepEqual(
      ports("cancel_invoice"),
      status === "cancelled" ? [expected] : [],
    );
    assert.deepEqual([...new Set(ports("get_invoice"))], [expected]);
    assert.deepEqual([...new Set(ports("get_payment"))], [payer]);
    assert.ok(!("route_pin" in row || "preimage" in row));
  };
  try {
    await t.test(
      "upgrading a legacy hold pins its original shared route once",
      async () => {
        const legacy = key();
        await reserve(legacy, 1);
        await advance();
        assert.equal((await receipt(legacy)).status, "held");
        await decide(legacy, "settle");
        // Re-create the pre-routing schema around the live hold in this test
        // cluster, preserving the original hash, decision and dispatch marker.
        await sql`ALTER TABLE ff_payments DROP COLUMN beneficiary,
        DROP COLUMN recipient_pubkey, DROP COLUMN route_pin`;
        await initPay();
        await restart(root, {
          action: "conflict",
          key: legacy,
          recipient: old.pubkey,
        });
        await advance();
        await expectRoute(legacy, shared, "paid");
      },
    );

    await t.test("ambiguous routes fail at startup", async () => {
      for (const routes of [
        [radio, old],
        [radio, { ...video, port: radio.port }],
        [radio, { ...video, pubkey: radio.pubkey }],
        [{ ...radio, handle: "demo" }],
        [{ ...radio, handle: "Radio" }],
        [{ ...radio, port: shared }],
        [{ ...radio, pubkey: pins.payer }],
      ])
        await restart(root, { action: "invalid", routes });
    });

    await t.test(
      "shared and retired destinations survive enabling and rotating a route",
      async () => {
        const first = key(),
          second = key();
        await restart(root, { action: "reserve", key: first });
        await restart(root, {
          action: "conflict",
          key: first,
          recipient: old.pubkey,
        });
        await restart(root, { action: "reserve", key: second, routes: [old] });
        // A retry under the new configuration cannot rebind the same key.
        await reserve(first, 1, sql, radio.handle);
        await reserve(second, 1, sql, radio.handle);
        await advance();
        await decide(first, "settle");
        await decide(second, "cancel");
        await advance();
        await expectRoute(first, shared, "paid");
        await expectRoute(second, old.port, "cancelled");
      },
    );

    await t.test(
      "equal pledges for different channels stay isolated through settle and cancel",
      async () => {
        const first = key(),
          second = key();
        await reserve(first, 1, sql, radio.handle);
        await reserve(first, 1, sql, radio.handle);
        await assert.rejects(reserve(first, 1, sql, video.handle));
        await reserve(second, 1, sql, video.handle);
        nodes.identities.set(radio.port, video.pubkey);
        await advance(1);
        const pending = await receipt(first);
        assert.equal(pending.status, "pending");
        assert.ok(!nodes.calls.some((c) => c.hash === pending.hash));
        nodes.identities.set(radio.port, radio.pubkey);
        await advance();
        assert.equal((await receipt(first)).status, "held");
        assert.equal((await receipt(second)).status, "held");
        await decide(first, "settle");
        await decide(second, "cancel");
        await advance();
        await expectRoute(first, radio.port, "paid");
        await expectRoute(second, video.port, "cancelled");
      },
    );

    await t.test(
      "a held payment cannot move to the default or another owner after restart",
      async () => {
        const held = key();
        await reserve(held, 1, sql, radio.handle);
        await advance();
        await decide(held, "settle");
        await restart(root, { action: "conflict", key: held });
        await restart(root, {
          action: "conflict",
          key: held,
          routes: [
            { ...radio, handle: video.handle },
            { ...video, handle: radio.handle },
          ],
        });
        assert.equal((await receipt(held)).status, "held");
        await advance();
        await expectRoute(held, radio.port, "paid");
      },
    );

    await t.test(
      "catalog and sponsor RPCs follow the publisher and room owner",
      async (t) => {
        const { default: Fastify } = await import("fastify");
        const { registerAccounts } = await import("../server/accounts.ts");
        const { registerCatalog, tickCatalog } =
          await import("../server/catalog.ts");
        const { registerRooms } = await import("../server/room.ts");
        const { registerMedia } = await import("../server/media.ts");
        const { examples } = await import("../shared/examples.ts");
        const app = Fastify();
        t.after(() => app.close());
        await registerMedia(app);
        await registerAccounts(app);
        await registerCatalog(app);
        await registerRooms(app);
        const post = async (path: string, payload: object, cookie = "") => {
          const res = await app.inject({
            method: "POST",
            url: "/api/" + path,
            payload,
            headers: { cookie, "x-studio-id": randomUUID() },
          });
          assert.ok(res.statusCode === 200 || res.statusCode === 201, res.body);
          return res;
        };
        const register = async (handle: string) => {
          const result = await post("account/register", {
            handle,
            name: handle,
            password: randomUUID(),
          });
          return String(result.headers["set-cookie"]).split(";")[0];
        };
        const publisher = await register(radio.handle),
          buyer = await register(video.handle);
        const buy = async (cookie: string) => {
          const pack = (
            await post(
              "catalog",
              {
                author: radio.handle,
                name: "Lower third",
                description: "Stage captions",
                price: 6,
                layers: [
                  {
                    kind: "text",
                    x: 50,
                    y: 50,
                    text: "On air",
                    size: 12,
                    color: "#345abc",
                  },
                ],
              },
              cookie,
            )
          ).json<Pack>();
          const order = (
            await post(`catalog/${pack.id}/buy`, {}, buyer)
          ).json<Pack>();
          assert.ok(order.receipt);
          return order.receipt.key;
        };
        const sale = await buy(publisher),
          guestSale = await buy("");
        const room = (
          await post(
            "rooms",
            { scenario: examples[0], mode: "sponsor", amount: 6, goal: 1 },
            buyer,
          )
        ).json<Room>();
        await post(
          "action?channel=video",
          {
            actor: randomUUID(),
            id: room.id,
            stageId: room.run.stageId,
            action: "fund",
            sponsor: radio.handle,
          },
          publisher,
        );
        const pledge = `${room.id}:sponsor`;
        await advance();
        await tickCatalog();
        await decide(pledge, "cancel");
        await advance();
        await expectRoute(sale, radio.port, "paid");
        await expectRoute(guestSale, shared, "paid");
        await expectRoute(pledge, video.port, "cancelled");
      },
    );
  } finally {
    await sql.end();
  }
}

if (workerData) await replay(workerData);
else
  test(
    "isolated Fiber recipient routing",
    {
      skip: ["initdb", "pg_ctl"].every(
        (bin) => spawnSync(bin, ["--version"]).status === 0,
      )
        ? false
        : "Needs PostgreSQL initdb and pg_ctl",
    },
    suite,
  );
