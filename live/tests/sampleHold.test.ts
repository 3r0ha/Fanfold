import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import Fastify from "fastify";
import { z } from "zod";

const pgAvailable = ["initdb", "pg_ctl"].every(
  (bin) => spawnSync(bin, ["--version"]).status === 0,
);
const pudgeGenesis =
  "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606";
const recipient = "03" + "cd".repeat(32);

test(
  "the Pudge sample deal holds, settles and cancels a visitor's own payment",
  { skip: !pgAvailable },
  async (t) => {
    const root = mkdtempSync("/tmp/ff-sample-hold-");
    const pg = (...args: string[]) =>
      execFileSync("pg_ctl", ["-D", `${root}/db`, ...args]);
    let started = false;
    t.after(() => {
      try {
        if (started) pg("-m", "fast", "stop");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
    execFileSync("initdb", [
      ...["--locale=C", "--encoding=UTF8", "-U", "ff", "-A", "trust"],
      ...["-D", `${root}/db`],
    ]);
    pg("-l", `${root}/pg.log`, "-o", `-h '' -k ${root}`, "start");
    started = true;
    writeFileSync(
      `${root}/pins.json`,
      JSON.stringify({
        network: "CKB testnet Pudge",
        chain: pudgeGenesis,
        version: "0.10.1",
        recipient,
      }),
    );
    Object.assign(process.env, {
      DATABASE_URL: `postgres://ff@localhost/postgres?host=${root}`,
      FANFOLD_FIBER_NETWORK: "pudge",
      FANFOLD_PARTNER_SANDBOX: "on",
      FANFOLD_PAYMENTS: "off",
      FANFOLD_VIEWER_PAYER: "external",
      FANFOLD_ORIGIN: "https://studio.example.org",
      FANFOLD_SANDBOX_ACCOUNTS: "alice,bob",
      FANFOLD_DEVNET_FILE: `${root}/pins.json`,
      FIBER_PAYER_PORT: "18221",
      FIBER_RECIPIENT_PORT: "18222",
    });
    delete process.env.FANFOLD_RECIPIENTS_FILE;

    // A fake receiver: the visitor's payment arrives by flipping Open to Received.
    const books = new Map<string, { status: string; amount: string }>();
    const calls: string[] = [];
    let down = false;
    t.mock.method(
      globalThis,
      "fetch",
      async (url: unknown, init?: RequestInit) => {
        assert.equal(new URL(String(url)).port, "18222");
        if (down) throw Error("receiver unreachable");
        const {
          method,
          params: [input],
        } = JSON.parse(String(init?.body));
        calls.push(method);
        const ok = (result: unknown) =>
          Response.json({ jsonrpc: "2.0", id: 1, result });
        if (method === "node_info")
          return ok({
            chain_hash: pudgeGenesis,
            version: "0.10.1",
            pubkey: recipient,
          });
        const hash = input.payment_hash;
        if (method === "new_invoice") {
          assert.equal(input.currency, "Fibt");
          assert.ok(!("payment_preimage" in input));
          books.set(hash, { status: "Open", amount: input.amount });
        }
        const bill = books.get(hash);
        if (!bill)
          return Response.json({
            jsonrpc: "2.0",
            id: 1,
            error: { message: "invoice not found" },
          });
        if (method === "settle_invoice") {
          assert.equal(bill.status, "Received");
          bill.status = "Paid";
          return ok(null);
        }
        if (method === "cancel_invoice") {
          bill.status = "Cancelled";
          return ok(null);
        }
        return ok({
          invoice_address: "fibt1" + hash.slice(2),
          invoice: {
            currency: "Fibt",
            amount: bill.amount,
            data: {
              payment_hash: hash,
              timestamp: "0x" + Date.now().toString(16),
              attrs: [{ hash_algorithm: "sha256" }, { expiry_time: "0xe10" }],
            },
          },
          status: bill.status,
        });
      },
    );

    const { sql } = await import("../server/db.ts");
    const { initPay, tickPay } = await import("../server/pay.ts");
    const { registerSampleHolds, sampleHolds } =
      await import("../server/sampleHold.ts");
    t.after(() => sql.end());
    assert.ok(sampleHolds());
    await initPay();
    const app = Fastify();
    app.setErrorHandler((err: Error & { statusCode?: number }, _req, res) => {
      const code = err instanceof z.ZodError ? 400 : (err.statusCode ?? 500);
      res.code(code).send({ message: err.message });
    });
    await registerSampleHolds(app);

    type Hold = {
      status: string;
      invoice: string | null;
      decision: string | null;
      address: string | null;
      hash: string;
      deadline: number;
      now: number;
    };
    const browser = (ip: string) => {
      let cookie = "";
      return async (method: "GET" | "POST", url: string, payload?: object) => {
        const res = await app.inject({
          method,
          url: `/api/partners/sample/holds${url}`,
          headers: { cookie, "x-forwarded-for": `203.0.113.9, ${ip}` },
          ...(payload && { payload }),
        });
        const set = res.headers["set-cookie"];
        if (set) cookie = String(set).split(";")[0];
        return { code: res.statusCode, body: res.json() };
      };
    };
    // One pass acts on the receiver, the next records what it reports.
    const tick = async () => {
      for (let i = 0; i < 2; i++) {
        await sql`UPDATE ff_payments SET due=now()`;
        await tickPay();
      }
    };
    const hashOf = async (id: string) =>
      (await sql`SELECT hash FROM ff_payments WHERE key=${`${id}:sponsor`}`)[0]
        .hash as string;

    const judge = browser("198.51.100.1");
    assert.equal(
      (await judge("POST", "", { amount: 4 })).code,
      400,
      "only the sample prices can be held",
    );
    const { body: created } = await judge("POST", "", { amount: 6 });
    await tick();
    let hold = (await judge("GET", `/${created.id}`)).body as Hold;
    assert.equal(hold.status, "pending");
    assert.match(hold.address ?? "", /^fibt1/);
    assert.ok(hold.deadline - hold.now > 14 * 60_000);

    assert.equal(
      (await browser("198.51.100.2")("GET", `/${created.id}`)).code,
      404,
      "another browser cannot read the invoice",
    );
    assert.equal(
      (await judge("POST", `/${created.id}/finish`, { pass: true })).code,
      409,
      "nothing settles before the payment arrives",
    );

    const hash = await hashOf(created.id);
    books.get(hash)!.status = "Received";
    await tick();
    hold = (await judge("GET", `/${created.id}`)).body;
    assert.equal(hold.status, "held");
    assert.equal(hold.address, null);

    // A short receiver outage must not cancel a paid hold before its deadline.
    down = true;
    for (let i = 0; i < 4; i++) await tick();
    down = false;
    hold = (await judge("GET", `/${created.id}`)).body;
    assert.equal(hold.decision, null);
    await tick();
    hold = (await judge("GET", `/${created.id}`)).body;
    assert.equal(hold.status, "held");

    const settled = await judge("POST", `/${created.id}/finish`, {
      pass: true,
    });
    assert.equal(settled.code, 200);
    assert.equal(settled.body.decision, "settle");
    await tick();
    hold = (await judge("GET", `/${created.id}`)).body;
    assert.equal(hold.status, "paid");
    assert.equal(books.get(hash)!.status, "Paid");
    assert.equal(
      (await judge("POST", `/${created.id}/finish`, { pass: false })).code,
      409,
      "a settled hold cannot be cancelled",
    );

    // A second hold from the same browser is cancelled and the payer is released.
    const { body: second } = await judge("POST", "", { amount: 7 });
    await tick();
    const secondHash = await hashOf(second.id);
    books.get(secondHash)!.status = "Received";
    await tick();
    await judge("POST", `/${second.id}/finish`, { pass: false });
    await tick();
    assert.equal(
      (await judge("GET", `/${second.id}`)).body.status,
      "cancelled",
    );
    assert.equal(books.get(secondHash)!.status, "Cancelled");
    assert.ok(!calls.includes("send_payment"), "Fanfold never pays itself");

    // Limits: four per browser an hour, three unpaid invoices per address.
    await judge("POST", "", { amount: 5 });
    await judge("POST", "", { amount: 5 });
    assert.equal((await judge("POST", "", { amount: 5 })).code, 429);
    const spammer = "192.0.2.50";
    for (let i = 0; i < 3; i++)
      assert.equal(
        (await browser(spammer)("POST", "", { amount: 5 })).code,
        200,
      );
    const blocked = await browser(spammer)("POST", "", { amount: 5 });
    assert.equal(blocked.code, 429);
    assert.match(blocked.body.message, /open sample invoices/);
    await app.close();
  },
);
