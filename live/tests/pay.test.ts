import { test } from "node:test";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import pins from "../shared/devnet.json" with { type: "json" };

// No live RPCs or configured database. The native PostgreSQL tools are
// optional for contributors who only work on the browser client.
const hasPg = () => {
  try {
    execFileSync("initdb", ["--version"]);
    return true;
  } catch {
    return false;
  }
};
test(
  "isolated Fanfold ledger reconciles lost replies and expires unpaid holds",
  { skip: !hasPg() },
  async (t) => {
    const root = mkdtempSync("/tmp/ff-pay-");
    const db = `${root}/db`;
    const pg = (...args: string[]) =>
      execFileSync("pg_ctl", ["-D", db, ...args]);
    t.after(() => {
      try {
        pg("-m", "fast", "stop");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
    execFileSync("initdb", [
      "--locale=C",
      "--encoding=UTF8",
      "--username=ff",
      "--auth=trust",
      "-D",
      db,
    ]);
    pg("-l", `${root}/pg.log`, "-o", `-h '' -k ${root}`, "start");
    process.env.DATABASE_URL = `postgres://ff@localhost/postgres?host=${root}`;
    delete process.env.FANFOLD_DEVNET_FILE;
    process.env.FIBER_PAYER_PORT = "18221";
    process.env.FIBER_RECIPIENT_PORT = "18222";
    const { sql } = await import("../server/db.ts");
    const { reserve, initPay, receipts, tickPay, decide } =
      await import("../server/pay.ts");
    let hash = "",
      invoice = "",
      payment = "",
      sends = 0,
      settles = 0;
    let wrongChain = true;
    let dropBeforeSend = false;
    t.mock.method(
      globalThis,
      "fetch",
      async (url: unknown, init?: RequestInit) => {
        const { method, params } = JSON.parse(String(init?.body));
        const ok = (result: unknown) =>
          Response.json({ jsonrpc: "2.0", id: 1, result });
        const absent = (message: string) =>
          Response.json({ jsonrpc: "2.0", id: 1, error: { message } });
        if (method === "node_info")
          return ok({
            pubkey: String(url).endsWith("18221") ? pins.payer : pins.recipient,
            chain_hash: wrongChain ? `0x${"aa".repeat(32)}` : pins.chain,
            version: "0.10.1",
          });
        const bill = () => ({
          invoice_address: "fibd1test",
          invoice: {
            currency: "Fibd",
            amount: "0x5f5e100",
            data: {
              timestamp: `0x${Date.now().toString(16)}`,
              attrs: [{ hash_algorithm: "sha256" }, { expiry_time: "0xe10" }],
              payment_hash: hash,
            },
          },
          status: invoice,
        });
        switch (method) {
          case "new_invoice":
            hash = params[0].payment_hash;
            invoice = "Open";
            payment = "";
            return ok(bill());
          case "get_invoice":
            return params[0].payment_hash === hash
              ? ok(bill())
              : absent("invoice not found");
          case "get_payment":
            return payment && params[0].payment_hash === hash
              ? ok({ payment_hash: hash, status: payment })
              : absent("InvalidParameter: Payment session not found");
          case "send_payment":
            sends++;
            if (!dropBeforeSend) {
              invoice = "Received";
              payment = "Inflight";
            }
            throw Error("lost send");
          case "settle_invoice":
            settles++;
            invoice = "Paid";
            payment = "Success";
            throw Error("lost settle");
          case "cancel_invoice":
            invoice = "Cancelled";
            if (payment) payment = "Failed";
            return ok({});
          default:
            throw Error("unexpected RPC");
        }
      },
    );
    const round = randomUUID(),
      key = `${round}:sponsor`;
    const tick = async () => {
      await sql`UPDATE ff_payments SET due=now()`;
      await tickPay();
    };
    try {
      await initPay();
      await initPay();
      await assert.rejects(
        sql.begin(async (tx) => {
          await reserve(key, 1, tx);
          assert.equal((await receipts(round, tx)).length, 1);
          await decide(key, "cancel", tx);
          throw Error("rollback round");
        }),
        /rollback round/,
      );
      assert.equal((await receipts(round)).length, 0);
      await Promise.all([reserve(key, 1), reserve(key, 1)]);
      await assert.rejects(reserve(key, 2));
      await tick();
      assert.equal(sends, 0);
      assert.equal(hash, "");
      wrongChain = false;
      await tick();
      await tick();
      const [held] = await receipts(round);
      assert.equal(held.status, "held");
      assert.equal(sends, 1);
      assert(!("preimage" in held));
      await decide(key, "settle");
      await decide(key, "settle");
      await assert.rejects(decide(key, "cancel"));
      await tick();
      await tick();
      assert.equal((await receipts(round))[0].status, "paid");
      assert.equal(settles, 1);
      const next = `${round}:${randomUUID()}`;
      await reserve(next, 1);
      await tick();
      await tick();
      await sql`UPDATE ff_payments SET deadline=now() WHERE key=${next}`;
      await assert.rejects(decide(next, "settle"));
      await tick();
      await tick();
      assert.equal((await receipts(round))[1].status, "cancelled");
      await sql.begin(async (tx) => {
        await decide(next, "cancel", tx);
      });
      dropBeforeSend = true;
      await reserve(`${round}:${randomUUID()}`, 1);
      for (let i = 0; i < 6; i++) await tick();
      assert.equal(sends, 3);
      assert.equal((await receipts(`${round}:`))[2].status, "cancelled");
      assert.equal(
        (await sql`SELECT 1 FROM ff_payments WHERE preimage IS NOT NULL`)
          .length,
        0,
      );
    } finally {
      await sql.end();
    }
  },
);
