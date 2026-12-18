import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import type { PartnerBoard } from "../shared/partners.ts";
import type { Ticket } from "../shared/channel.ts";
import fixture from "../shared/devnet.json" with { type: "json" };

const pgAvailable = ["initdb", "pg_ctl"].every(
  (bin) => spawnSync(bin, ["--version"]).status === 0,
);

test(
  "Pudge sponsorship · private Fibt invoice, immutable network, no devnet reconciliation",
  { skip: !pgAvailable },
  async (t) => {
    const dir = mkdtempSync("/tmp/ff-pudge-test-");
    const app = Fastify();
    const pg = (...args: string[]) =>
      execFileSync("pg_ctl", ["-D", dir + "/db", ...args]);
    let started = false;
    t.after(async () => {
      await app.close();
      if (started) pg("-m", "fast", "stop");
      rmSync(dir, { recursive: true, force: true });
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
    pg("-l", dir + "/log", "-o", `-h '' -k ${dir}`, "start");
    started = true;
    const pins = {
      network: "CKB testnet Pudge",
      chain:
        "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606",
      recipient: fixture.recipient,
      version: "0.10.1",
    };
    writeFileSync(dir + "/pins.json", JSON.stringify(pins));
    Object.assign(process.env, {
      DATABASE_URL: `postgres://ff@localhost/postgres?host=${dir}`,
      FANFOLD_FIBER_NETWORK: "pudge",
      FANFOLD_PAYMENTS: "off",
      FANFOLD_VIEWER_PAYER: "external",
      FANFOLD_PARTNER_SANDBOX: "on",
      FANFOLD_SANDBOX_ACCOUNTS: "brand,creator",
      FANFOLD_ORIGIN: "https://studio.example.org",
      FANFOLD_DEVNET_FILE: dir + "/pins.json",
      FIBER_RECIPIENT_PORT: "18222",
    });
    delete process.env.FANFOLD_RECIPIENTS_FILE;
    const calls: string[] = [];
    let opened = false;
    const address = "fibt1fixture";
    t.mock.method(
      globalThis,
      "fetch",
      async (url: unknown, init?: RequestInit) => {
        assert.equal(String(url), "http://127.0.0.1:18222");
        const {
          method,
          params: [input],
        } = JSON.parse(String(init?.body));
        calls.push(method);
        const ok = (result: unknown) =>
          Response.json({ id: 1, jsonrpc: "2.0", result });
        if (method === "node_info")
          return ok({
            chain_hash: pins.chain,
            pubkey: pins.recipient,
            version: pins.version,
          });
        if (method === "new_invoice") {
          assert.equal(input.currency, "Fibt");
          assert.equal(input.amount, "0x5f5e100");
          opened = true;
        } else assert.equal(method, "get_invoice");
        if (!opened)
          return Response.json({
            jsonrpc: "2.0",
            id: 1,
            error: { message: "invoice not found" },
          });
        return ok({
          invoice_address: address,
          status: "Open",
          invoice: {
            currency: "Fibt",
            amount: "0x5f5e100",
            data: {
              payment_hash: input.payment_hash,
              timestamp: "0x" + Date.now().toString(16),
              attrs: [{ hash_algorithm: "sha256" }, { expiry_time: "0xe10" }],
            },
          },
        });
      },
    );
    const { sql } = await import("../server/db.ts");
    try {
      const { registerAccounts } = await import("../server/accounts.ts");
      const { registerPartners } = await import("../server/partners.ts");
      const { registerRooms } = await import("../server/room.ts");
      const { registerQueue } = await import("../server/queue.ts");
      const { tickPay, initPay } = await import("../server/pay.ts");
      await registerAccounts(app);
      await registerRooms(app);
      await registerQueue(app);
      await registerPartners(app);
      const account = async (handle: string) => {
        const cookies = new Map<string, string>();
        async function api(path: string, payload?: object) {
          const result = await app.inject({
            method: payload ? "POST" : "GET",
            url: "/api/" + path,
            headers: {
              cookie: [...cookies].map(([k, v]) => k + "=" + v).join("; "),
            },
            payload,
          });
          assert.equal(result.statusCode, 200, path + " " + result.statusCode);
          for (const cookie of result.cookies)
            cookies.set(cookie.name, cookie.value);
          return result.json();
        }
        await api("account/register", {
          handle,
          name: handle,
          password: randomUUID(),
        });
        return {
          board: async (): Promise<PartnerBoard> => api("partners"),
          post: (command: object) =>
            api("partners", { actor: handle, ...command }),
          api,
        };
      };
      const brand = await account("brand"),
        creator = await account("creator");
      assert.equal((await brand.board()).fiberNetwork, "pudge");
      const campaignId = randomUUID(),
        id = randomUUID();
      await brand.post({
        action: "publish",
        id: campaignId,
        brief: {
          title: "Session",
          brand: "Label",
          description: "Between songs",
          message: "New album",
          category: "Music",
          language: "Any",
          amount: 1,
          seconds: 5,
          slots: 1,
          requireObs: false,
          endsAt: new Date(Date.now() + 3600000).toISOString(),
        },
      });
      assert.equal((await creator.board()).campaigns[0].fiberNetwork, "pudge");
      await creator.post({
        action: "apply",
        campaignId,
        id,
        amount: 1,
        note: "",
        profileRevision: 0,
        initialProfile: {
          listed: false,
          category: "Music",
          language: "English",
          pitch: "Live music",
          schedule: "",
          platform: "Other",
          url: "https://radio.example.org",
        },
      });
      await brand.post({ action: "accept", id, revision: 1 });
      await creator.post({ action: "prepare", id, revision: 2 });
      await brand.post({ action: "fund", id, revision: 3 });
      await brand.post({ action: "fund", id, revision: 3 });
      const [saved] = await sql`SELECT network,hash FROM ff_payments`;
      assert.equal(saved.network, "pudge");
      await assert.rejects(sql`UPDATE ff_payments SET network='devnet'`, {
        code: "23514",
      });
      // A pre-upgrade devnet payment remains untouched, even with matching handles.
      await sql`INSERT INTO ff_payments(key,amount,hash,preimage,external,beneficiary,sandbox_sponsor) VALUES(${randomUUID() + ":sponsor"},1,${randomUUID()},'fixture',true,'creator','brand')`;
      await initPay();
      await tickPay();
      assert.deepEqual(calls, [
        "node_info",
        "get_invoice",
        "new_invoice",
        "get_invoice",
      ]);
      const receipt: Ticket = await brand.api(
        "partners/deals/" + id + "/receipt",
      );
      assert.equal(receipt.fiberNetwork, "pudge");
      assert.deepEqual(receipt.externalInvoice, { address, hash: saved.hash });
      for (const user of [creator, brand]) {
        const ticket = (await user.board()).deals[0].ticket;
        assert.equal(ticket?.fiberNetwork, "pudge");
        assert.equal(ticket?.externalInvoice, undefined);
      }
      const [untouched] =
        await sql`SELECT invoice,issue,errors FROM ff_payments WHERE network='devnet'`;
      assert.equal(untouched.invoice, null);
      assert.equal(untouched.issue, null);
      assert.equal(untouched.errors, 0);
    } finally {
      await sql.end();
    }
  },
);
