import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import pins from "../shared/devnet.json" with { type: "json" };

const key = () => `${randomUUID()}:${randomUUID()}`;
const radio = { handle: "radio", pubkey: "03" + "ab".repeat(32), port: 18223 };

test(
  "external viewer payments use only pinned receiver evidence",
  {
    skip: spawnSync("initdb", ["--version"]).status !== 0,
  },
  async (t) => {
    const root = mkdtempSync("/tmp/ff-external-");
    const db = root + "/db";
    const pg = (...args: string[]) =>
      execFileSync("pg_ctl", ["-D", db, ...args]);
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
    pg("-l", root + "/pg.log", "-o", `-h '' -k ${root}`, "start");
    started = true;
    process.env.DATABASE_URL = `postgres://ff@localhost/postgres?host=${root}`;
    process.env.FIBER_PAYER_PORT = "18221";
    process.env.FIBER_RECIPIENT_PORT = "18222";
    delete process.env.FANFOLD_DEVNET_FILE;
    process.env.FANFOLD_RECIPIENTS_FILE = root + "/recipients.json";
    writeFileSync(
      process.env.FANFOLD_RECIPIENTS_FILE,
      JSON.stringify({
        network: pins.network,
        recipients: [radio],
      }),
    );

    const calls: { method: string; port: number }[] = [];
    const books = new Map<
      string,
      { status: string; amount: string; port: number }
    >();
    let version = pins.version;
    let chain = pins.chain;
    let currency = "Fibd";
    let drop = "";
    t.mock.method(
      globalThis,
      "fetch",
      async (url: unknown, init?: RequestInit) => {
        const port = Number(new URL(String(url)).port);
        const {
          method,
          params: [input],
        } = JSON.parse(String(init?.body));
        calls.push({ method, port });
        if (port !== radio.port && port !== 18222)
          throw Error("Unexpected RPC node");
        const ok = (result: unknown) => {
          if (method === drop) {
            drop = "";
            throw Error("Lost acknowledgement");
          }
          return Response.json({ jsonrpc: "2.0", id: 1, result });
        };
        if (method === "node_info")
          return ok({
            chain_hash: chain,
            version,
            pubkey: port === radio.port ? radio.pubkey : pins.recipient,
          });
        const hash = input.payment_hash;
        if (method === "new_invoice") {
          assert.equal(input.currency, "Fibd");
          assert.equal(input.hash_algorithm, "sha256");
          assert.ok(!("payment_preimage" in input));
          books.set(hash, { status: "Open", amount: input.amount, port });
        }
        const bill = books.get(hash);
        if (!bill || bill.port !== port)
          return Response.json({
            jsonrpc: "2.0",
            id: 1,
            error: { message: "invoice not found" },
          });
        if (method === "settle_invoice" || method === "cancel_invoice") {
          bill.status = method === "settle_invoice" ? "Paid" : "Cancelled";
          return ok(null);
        }
        return ok({
          invoice_address: "fibd1" + hash,
          invoice: {
            currency,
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
    const { initPay, reserve, receipts, tickPay, decide } =
      await import("../server/pay.ts");
    async function tick(k: string) {
      await sql`UPDATE ff_payments SET due=CASE WHEN key=${k} THEN now() ELSE 'infinity' END`;
      await tickPay();
    }
    async function state(k: string) {
      const [row] =
        await sql`SELECT status, invoice, payment, external, dispatched, invoice_address, issue,
       decision, hash, preimage IS NULL AS cleared FROM ff_payments WHERE key=${k}`;
      return row;
    }
    try {
      await t.test(
        "migrate the old check exactly and keep old receipts and unrelated constraints",
        async () => {
          await sql`CREATE TABLE ff_payments (
        key text PRIMARY KEY, amount integer NOT NULL CHECK(amount BETWEEN 1 AND 100),
        hash text UNIQUE NOT NULL, preimage text, created_at timestamptz NOT NULL DEFAULT now(),
        deadline timestamptz NOT NULL DEFAULT now()+interval '20 minutes', due timestamptz NOT NULL DEFAULT now(),
        dispatched boolean NOT NULL DEFAULT false, decision text, invoice text, payment text,
        errors integer NOT NULL DEFAULT 0, issue text, status text NOT NULL DEFAULT 'pending',
        CHECK((status IN ('paid','cancelled')) = (preimage IS NULL)),
        CONSTRAINT was_paid CHECK(status <> 'paid' OR (decision IS NOT DISTINCT FROM 'settle'
          AND invoice IS NOT DISTINCT FROM 'Paid' AND payment IS NOT DISTINCT FROM 'Success')),
        CONSTRAINT operator_policy CHECK(status <> 'paid' OR amount > 0)
      )`;
          const k = key();
          await sql`INSERT INTO ff_payments(key,amount,hash,status,decision,invoice,payment)
        VALUES(${k},1,'old','paid','settle','Paid','Success')`;
          await Promise.all([initPay(), initPay()]);
          const old = await state(k);
          assert.equal(old.external, false);
          assert.ok(!("external" in (await receipts(k.split(":")[0]))[0]));
          await assert.rejects(
            sql`UPDATE ff_payments SET payment=NULL WHERE key=${k}`,
            { code: "23514" },
          );
          await assert.rejects(
            sql`UPDATE ff_payments SET external=true WHERE key=${k}`,
            { code: "23514" },
          );
          const names =
            await sql`SELECT conname FROM pg_constraint WHERE conrelid='ff_payments'::regclass`;
          assert.ok(names.some((c) => c.conname === "operator_policy"));
          assert.ok(!names.some((c) => c.conname === "was_paid"));
        },
      );

      await t.test(
        "a dedicated receiver exposes one private invoice, holds once and settles after a lost response",
        async () => {
          const k = key();
          const round = k.split(":")[0];
          await sql.begin(async (tx) => {
            await reserve(k, 2, tx, "radio", true);
            assert.equal((await receipts(round, tx))[0].external, true);
          });
          await reserve(k, 2, sql, "radio", true);
          await assert.rejects(reserve(k, 2, sql, "radio"), /payment source/);
          await assert.rejects(
            sql`UPDATE ff_payments SET external=false WHERE key=${k}`,
            { code: "23514" },
          );
          await assert.rejects(
            sql`UPDATE ff_payments SET payment='Success' WHERE key=${k}`,
            { code: "23514" },
          );
          await assert.rejects(
            sql`UPDATE ff_payments SET dispatched=true WHERE key=${k}`,
            { code: "23514" },
          );
          drop = "new_invoice";
          await tick(k);
          assert.equal((await state(k)).invoice_address, null);
          await tick(k);
          const open = await state(k);
          assert.equal(open.invoice_address, "fibd1" + open.hash);
          assert.equal(open.status, "pending");
          assert.equal(open.payment, null);
          await assert.rejects(decide(k, "settle"));
          const [receipt] = await receipts(round);
          assert.deepEqual(receipt, {
            key: k,
            hash: open.hash,
            invoice: "Open",
            amount: 2,
            payment: null,
            external: true,
            status: "pending",
          });
          assert.equal(books.get(open.hash)?.amount, "0xbebc200");
          books.get(open.hash)!.status = "Received";
          await tick(k);
          const held = await state(k);
          assert.equal(held.status, "held");
          assert.equal(held.invoice_address, null);
          assert.equal(held.payment, null);
          assert.equal(held.dispatched, false);
          await initPay();
          await decide(k, "settle");
          await decide(k, "settle");
          await assert.rejects(decide(k, "cancel"));
          drop = "settle_invoice";
          await tick(k);
          assert.equal((await state(k)).decision, "settle");
          await tick(k);
          const paid = await state(k);
          assert.equal(paid.status, "paid");
          assert.equal(paid.invoice, "Paid");
          assert.equal(paid.payment, null);
          assert.equal(paid.cleared, true);
          assert.equal(
            calls.filter((c) => c.method === "settle_invoice").length,
            1,
          );
          assert.equal(
            calls.filter((c) => c.method === "new_invoice").length,
            1,
          );
          assert.ok(calls.every((c) => c.port === radio.port));
        },
      );

      await t.test(
        "withdrawal clears the address immediately and waits for actual cancellation",
        async () => {
          const k = key();
          await reserve(k, 1, sql, "shared", true);
          await tick(k);
          assert.ok((await state(k)).invoice_address);
          await decide(k, "cancel");
          assert.equal((await state(k)).invoice_address, null);
          drop = "cancel_invoice";
          await tick(k);
          assert.notEqual((await state(k)).status, "cancelled");
          await tick(k);
          const closed = await state(k);
          assert.equal(closed.invoice, "Cancelled");
          assert.equal(closed.status, "cancelled");
          assert.equal(closed.payment, null);
          assert.equal(closed.cleared, true);
        },
      );

      await t.test(
        "reject wrong versions, chain, currency and an unsolicited Paid status",
        async () => {
          const k = key();
          await reserve(k, 1, sql, "shared", true);
          const count = calls.length;
          version = "0.9.9";
          await tick(k);
          version = pins.version;
          chain = "0x" + "ff".repeat(32);
          await tick(k);
          chain = pins.chain;
          assert.deepEqual(
            calls.slice(count).map((c) => c.method),
            ["node_info", "node_info"],
          );
          assert.equal((await state(k)).issue, "state_conflict");
          await tick(k);
          const open = await state(k);
          assert.ok(open.invoice_address);
          currency = "Fibt";
          await tick(k);
          assert.equal((await state(k)).issue, "invalid_response");
          currency = "Fibd";
          books.get(open.hash)!.status = "Paid";
          await tick(k);
          const conflict = await state(k);
          assert.equal(conflict.issue, "state_conflict");
          assert.notEqual(conflict.status, "paid");
          assert.equal(conflict.invoice_address, null);
          assert.equal(conflict.cleared, false);
        },
      );

      await t.test(
        "a regressed invoice cannot be displayed or settled as a previous hold",
        async () => {
          const k = key();
          await reserve(k, 1, sql, "radio", true);
          await tick(k);
          const { hash } = await state(k);
          const bill = books.get(hash)!;
          bill.status = "Received";
          await tick(k);
          assert.equal((await state(k)).status, "held");
          bill.status = "Open";
          await tick(k);
          const disputed = await state(k);
          assert.equal(disputed.issue, "state_conflict");
          assert.equal(disputed.invoice_address, null);
          assert.notEqual(disputed.status, "held");
          await assert.rejects(decide(k, "settle"));
          await decide(k, "cancel");
          await tick(k);
          await tick(k);
          assert.equal((await state(k)).status, "cancelled");
        },
      );
      await t.test(
        "a changed recipient pin blocks RPC, and a missing invoice cannot be issued again",
        async () => {
          const k = key();
          await reserve(k, 1, sql, "radio", true);
          await tick(k);
          const { hash } = await state(k);
          const [original] =
            await sql`SELECT route_pin FROM ff_payments WHERE key=${k}`;
          const count = calls.length;
          await sql`UPDATE ff_payments SET route_pin='different' WHERE key=${k}`;
          await tick(k);
          assert.equal(calls.length, count);
          assert.equal((await state(k)).issue, "state_conflict");
          await sql`UPDATE ff_payments SET route_pin=${original.route_pin} WHERE key=${k}`;
          books.delete(hash);
          await tick(k);
          assert.equal((await state(k)).issue, "invoice_missing");
          assert.deepEqual(
            calls.slice(count).map((c) => c.method),
            ["node_info", "get_invoice"],
          );
        },
      );
      await t.test(
        "expiry on the recipient cancels the invoice without claiming a payer outcome",
        async () => {
          const k = key();
          await reserve(k, 3, sql, "shared", true);
          await tick(k);
          const { hash } = await state(k);
          books.get(hash)!.status = "Expired";
          await tick(k);
          const closed = await state(k);
          assert.equal(closed.status, "cancelled");
          assert.equal(closed.invoice, "Expired");
          assert.equal(closed.payment, null);
          assert.equal(closed.invoice_address, null);
          assert.equal(closed.cleared, true);
        },
      );
      assert.ok(
        calls.every(
          ({ port, method }) =>
            port !== 18221 &&
            [
              "node_info",
              "new_invoice",
              "get_invoice",
              "cancel_invoice",
              "settle_invoice",
            ].includes(method),
        ),
      );
    } finally {
      await sql.end();
    }
  },
);
