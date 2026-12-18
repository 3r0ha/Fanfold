import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { test } from "node:test";
import Fastify from "fastify";
import {
  assertSandboxAccounts,
  partnerPayments,
  sandboxAccounts,
  sandboxEnabled,
} from "../server/partnerSandbox.ts";
import type { Ticket } from "../shared/channel.ts";
import type { Room } from "../shared/contract.ts";
import type { PartnerBoard } from "../shared/partners.ts";
import pins from "../shared/devnet.json" with { type: "json" };

const config = {
  FANFOLD_PARTNER_SANDBOX: "on",
  FANFOLD_PAYMENTS: "off",
  FANFOLD_VIEWER_PAYER: "external",
  FANFOLD_ORIGIN: "https://studio.example.org",
  FANFOLD_SANDBOX_ACCOUNTS: "alice,bob",
};

test("Sandbox requires a public HTTPS origin, external payer and distinct explicit account names", () => {
  Object.assign(process.env, config);
  assert.deepEqual(sandboxAccounts(), ["alice", "bob"]);
  assert(partnerPayments("alice", "bob"));
  assert(!partnerPayments(null));
  assert(!partnerPayments("alice", "alice"));
  assert(!partnerPayments("alice", "outsider"));
  assert(!partnerPayments("outsider", "bob"));
  for (const [name, values] of Object.entries({
    FANFOLD_PARTNER_SANDBOX: ["true"],
    FANFOLD_PAYMENTS: ["on", undefined],
    FANFOLD_VIEWER_PAYER: ["shared", undefined],
    FANFOLD_ORIGIN: [
      undefined,
      "http://studio.example.org",
      "https://localhost",
      "https://127.0.0.1",
      "https://studio.example.org/path",
    ],
    FANFOLD_SANDBOX_ACCOUNTS: [
      undefined,
      "alice",
      "alice,alice",
      "alice,bob,",
      "alice,*",
      "demo,bob",
      "alice,BOB",
    ],
  })) {
    for (const value of values) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
      assert.throws(sandboxAccounts, /FANFOLD_/);
      Object.assign(process.env, config);
    }
  }
  delete process.env.FANFOLD_PARTNER_SANDBOX;
  assert(!sandboxEnabled());
  assert(!partnerPayments("alice", "bob"));
  process.env.FANFOLD_PAYMENTS = "on";
  assert(partnerPayments(null));
});

const pgAvailable = ["initdb", "pg_ctl"].every(
  (bin) => spawnSync(bin, ["--version"]).status === 0,
);
test(
  "The public sandbox authorizes one booked external sponsor and never runs a shared payer",
  { skip: !pgAvailable },
  async (t) => {
    const dir = mkdtempSync("/tmp/ff-partner-sandbox-");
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
    Object.assign(process.env, config, {
      DATABASE_URL: `postgres://ff@localhost/postgres?host=${dir}`,
      FIBER_PAYER_PORT: "18221",
      FIBER_RECIPIENT_PORT: "18222",
    });
    delete process.env.FANFOLD_DEVNET_FILE;
    delete process.env.FANFOLD_RECIPIENTS_FILE;
    const calls: string[] = [];
    let opened = false;
    let invoice = "Open";
    const address = "fibd1private";
    // All RPCs stay in memory. A call to either payer method or to any other
    // node will appear in the exact call sequence assertion below.
    t.mock.method(
      globalThis,
      "fetch",
      async (url: unknown, init?: RequestInit) => {
        const {
          method,
          params: [input],
        } = JSON.parse(String(init?.body));
        calls.push(`${new URL(String(url)).port} ${method}`);
        const ok = (result: unknown) =>
          Response.json({ jsonrpc: "2.0", id: 1, result });
        if (method === "node_info")
          return ok({
            chain_hash: pins.chain,
            pubkey: pins.recipient,
            version: pins.version,
          });
        if (method === "new_invoice") opened = true;
        if (method === "cancel_invoice") {
          invoice = "Cancelled";
          return ok(null);
        }
        if (!opened)
          return Response.json({
            jsonrpc: "2.0",
            id: 1,
            error: { message: "invoice not found" },
          });
        return ok({
          invoice_address: address,
          status: invoice,
          invoice: {
            currency: "Fibd",
            amount: `0x${(7n * 100_000_000n).toString(16)}`,
            data: {
              payment_hash: input.payment_hash,
              timestamp: `0x${Date.now().toString(16)}`,
              attrs: [{ hash_algorithm: "sha256" }, { expiry_time: "0xe10" }],
            },
          },
        });
      },
    );
    const { sql } = await import("../server/db.ts");
    const app = Fastify();
    try {
      const { registerAccounts } = await import("../server/accounts.ts");
      const { registerRooms } = await import("../server/room.ts");
      const { registerQueue, preparePartnerTicket, partnerTicketAction } =
        await import("../server/queue.ts");
      const { registerPartners } = await import("../server/partners.ts");
      const { registerCatalog } = await import("../server/catalog.ts");
      const { reserve, tickPay, decide } = await import("../server/pay.ts");
      await registerAccounts(app);
      await registerRooms(app);
      await registerQueue(app);
      await registerPartners(app);
      await registerCatalog(app);
      await assert.rejects(assertSandboxAccounts(sql), /Register and verify/);
      const request = async (
        path: string,
        cookie = "",
        payload?: object,
        status = 200,
      ) => {
        const response = await app.inject({
          method: payload ? "POST" : "GET",
          url: `/api/${path}`,
          headers: { cookie },
          payload,
        });
        assert.equal(
          response.statusCode,
          status,
          `${path} ${response.body.slice(0, 250)}`,
        );
        return response;
      };
      const register = async (handle: string) =>
        String(
          (
            await request("account/register", "", {
              handle,
              name: handle,
              password: randomUUID(),
            })
          ).headers["set-cookie"],
        ).split(";")[0];
      const board = async (cookie = "") =>
        (await request("partners", cookie)).json<PartnerBoard>();
      const id = randomUUID();
      const publish = (actor: string, target: string) => ({
        action: "publish",
        actor,
        id,
        brief: {
          target,
          title: "Album launch",
          brand: "Nightingale",
          description: "A spot between two songs.",
          category: "Music",
          language: "Any",
          message: "Listen to the new single",
          slots: 1,
          amount: 7,
          seconds: 9,
          requireObs: false,
          endsAt: new Date(Date.now() + 86400000).toISOString(),
        },
      });
      // Seed ordinary reservations before switching the same database to a
      // restricted process. Even a preexisting external invoice is out of scope.
      process.env.FANFOLD_PARTNER_SANDBOX = "off";
      process.env.FANFOLD_PAYMENTS = "on";
      const alice = await register("alice");
      const bob = await register("bob");
      const outsider = await register("outsider");
      await reserve(`${randomUUID()}:sponsor`, 7, sql, "bob");
      await reserve(`${randomUUID()}:sponsor`, 7, sql, "bob", true);
      process.env.FANFOLD_PAYMENTS = "off";
      assert.equal((await board(alice)).payments, false);
      await request("partners", alice, publish("alice", "bob"), 409);
      Object.assign(process.env, config);
      await assertSandboxAccounts(sql);
      const session = await request("partners", alice);
      const sponsor = `${alice}; ${String(session.headers["set-cookie"]).split(";")[0]}`;
      const allowed = session.json<PartnerBoard>();
      assert(allowed.payments && allowed.externalPayer);
      assert.equal(allowed.operatorSandbox, true);
      assert.equal((await board()).operatorSandbox, undefined);
      const { target: _recipient, ...publicBrief } = publish(
        "alice",
        "bob",
      ).brief;
      const pilotId = randomUUID();
      await request("partners", sponsor, {
        action: "publish",
        actor: "alice",
        id: pilotId,
        brief: publicBrief,
      });
      const visibleTo = async (session = "") =>
        (await board(session)).campaigns.some((c) => c.id === pilotId);
      assert(await visibleTo(bob));
      assert(!(await visibleTo()));
      assert(!(await visibleTo(outsider)));
      process.env.FANFOLD_PARTNER_SANDBOX = "off";
      assert(!(await visibleTo()));
      assert(await visibleTo(sponsor));
      Object.assign(process.env, config);
      await request("partners", sponsor, {
        action: "close",
        actor: "alice",
        id: pilotId,
      });
      assert.equal((await board()).payments, false);
      assert.equal((await board(outsider)).payments, false);
      await request("partners", bob, {
        action: "profile",
        actor: "bob",
        revision: 0,
        profile: {
          listed: true,
          pitch: "Live music",
          category: "Music",
          language: "English",
          platform: "Twitch",
          url: "https://www.twitch.tv/bob",
          schedule: "Fridays",
        },
      });
      await request("partners", outsider, publish("outsider", "bob"), 409);
      await request("partners", sponsor, publish("alice", "outsider"), 409);
      await request("partners", outsider, publish("alice", "bob"), 403);
      const input = {
        kind: "sponsor" as const,
        amount: 7,
        message: "A spot",
        name: "alice",
      };
      const guest = await request(
        "channel/bob/request",
        sponsor,
        { id: randomUUID(), input, revision: 1 },
        409,
      );
      assert.match(guest.body, /payments turned off/);
      const standalone = await request(
        "rooms",
        bob,
        { scenario: {}, amount: 7, mode: "sponsor", goal: 1 },
        400,
      );
      assert.match(standalone.body, /payments are disabled/);
      const [pack] = await sql`SELECT id FROM ff_catalog WHERE price>0 LIMIT 1`;
      await request(`catalog/${pack.id}/buy`, sponsor, {}, 409);
      await assert.rejects(
        sql.begin((tx) =>
          preparePartnerTicket(tx, randomUUID(), "bob", "outsider", input, 9),
        ),
        /payments turned off/,
      );
      await assert.rejects(
        reserve(`${randomUUID()}:sponsor`, 7, sql, "bob"),
        /unavailable/,
      );
      await assert.rejects(
        reserve(`${randomUUID()}:sponsor`, 7, sql, "bob", true, "alice"),
        /unavailable/,
      );
      await tickPay();
      assert.deepEqual(calls, []);
      await request("partners", sponsor, publish("alice", "bob"));
      const action = async (
        name: string,
        actor = "bob",
        cookie = bob,
        status = 200,
      ) => {
        const deal = (await board(cookie)).deals.find((row) => row.id === id);
        assert(deal);
        await request(
          "partners",
          cookie,
          { actor, id, action: name, revision: deal.revision },
          status,
        );
      };
      await action("accept");
      await action("prepare");
      const receipt = async (cookie: string) =>
        (await request(`partners/deals/${id}/receipt`, cookie)).json<Ticket>();
      assert.equal((await receipt(sponsor)).externalPayer, true);
      await request(`tickets/${id}/fund`, sponsor, {}, 404);
      process.env.FANFOLD_SANDBOX_ACCOUNTS = "alice,outsider";
      await action("fund", "alice", sponsor, 409);
      await assert.rejects(
        sql.begin((tx) => partnerTicketAction(tx, id, "alice", "fund")),
        /payments turned off/,
      );
      const [unfunded] =
        await sql`SELECT payer_browser FROM ff_partner_deals WHERE id=${id}`;
      assert.equal(unfunded.payer_browser, null);
      Object.assign(process.env, config);
      await action("fund", "alice", sponsor);
      await action("fund", "alice", sponsor);
      await action("fund", "alice", alice, 409);
      const rows =
        await sql`SELECT key,hash,external,beneficiary,sandbox_sponsor,dispatched FROM ff_payments WHERE sandbox_sponsor IS NOT NULL`;
      assert.equal(rows.length, 1);
      const [payment] = rows;
      assert.equal(payment.external, true);
      assert.equal(payment.dispatched, false);
      assert.equal(payment.beneficiary, "bob");
      assert.equal(payment.sandbox_sponsor, "alice");
      await tickPay();
      assert.deepEqual(calls, [
        "18222 node_info",
        "18222 get_invoice",
        "18222 new_invoice",
        "18222 get_invoice",
      ]);
      assert.deepEqual((await receipt(sponsor)).externalInvoice, {
        address,
        hash: payment.hash,
      });
      assert.equal((await receipt(alice)).externalInvoice, undefined);
      assert(!JSON.stringify(await board(sponsor)).includes(address));
      assert(!JSON.stringify(await board(bob)).includes(address));
      await sql`UPDATE ff_payments SET due=now()`;
      process.env.FANFOLD_SANDBOX_ACCOUNTS = "outsider,bob";
      await tickPay();
      assert.equal((await receipt(sponsor)).externalInvoice, undefined);
      process.env.FANFOLD_PARTNER_SANDBOX = "off";
      await tickPay();
      assert.equal((await receipt(sponsor)).externalInvoice, undefined);
      assert.equal(calls.length, 4);
      process.env.FANFOLD_PAYMENTS = "on";
      assert.equal((await receipt(sponsor)).externalInvoice, undefined);
      await sql`UPDATE ff_payments SET due='infinity' WHERE sandbox_sponsor IS NULL`;
      await tickPay();
      assert.equal(calls.length, 4);

      // Even if a held invoice appears before a restart, disabling the
      // sandbox permits cancellation but cannot turn that hold into a sale.
      process.env.FANFOLD_PAYMENTS = "off";
      invoice = "Received";
      await sql`UPDATE ff_payments SET status='held',invoice='Received',invoice_address=NULL WHERE key=${payment.key}`;
      await assert.rejects(
        decide(payment.key, "settle"),
        /decision unavailable/,
      );
      const room = (await request("room?channel=bob", bob)).json<Room>();
      const command = {
        id: room.id,
        actor: randomUUID(),
        stageId: room.run.stageId,
      };
      const blocked = await request(
        "action?channel=bob",
        bob,
        { ...command, action: "start" },
        400,
      );
      assert.match(blocked.body, /placement is unavailable/);
      await request("action?channel=bob", bob, { ...command, action: "stop" });
      await tickPay();
      assert.equal(calls.length, 4);
      Object.assign(process.env, config);
      await tickPay();
      assert.deepEqual(calls.slice(4), [
        "18222 node_info",
        "18222 get_invoice",
        "18222 cancel_invoice",
      ]);
      await sql`UPDATE ff_payments SET due=now() WHERE key=${payment.key}`;
      await tickPay();
      const [closed] =
        await sql`SELECT decision,status,preimage IS NULL AS cleared FROM ff_payments WHERE key=${payment.key}`;
      assert.equal(closed.status, "cancelled");
      assert.equal(closed.decision, "cancel");
      assert.equal(closed.cleared, true);
      assert.deepEqual(calls.slice(7), [
        "18222 node_info",
        "18222 get_invoice",
      ]);
    } finally {
      await app.close();
      await sql.end();
    }
  },
);
