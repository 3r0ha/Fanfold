import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import Fastify from "fastify";
import type { Pack } from "../shared/catalog.ts";
import type { Room } from "../shared/contract.ts";
import { examples } from "../shared/examples.ts";
import type { Statement, StatementStatus } from "../shared/statement.ts";

const postgres = ["initdb", "pg_ctl"].every(
  (bin) => spawnSync(bin, ["--version"]).status === 0,
);

test(
  "creator statement on isolated PostgreSQL",
  { skip: !postgres },
  async (t) => {
    const dir = mkdtempSync("/tmp/ff-statement-");
    const pg = (...args: string[]) =>
      execFileSync("pg_ctl", ["-D", `${dir}/db`, ...args]);
    let started = false;
    t.after(() => {
      try {
        if (started) pg("-m", "fast", "stop");
      } finally {
        rmSync(dir, { force: true, recursive: true });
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
    pg("-l", `${dir}/pg.log`, "-o", `-h '' -k ${dir}`, "start");
    started = true;
    process.env.DATABASE_URL = `postgres://ff@localhost/postgres?host=${dir}`;
    delete process.env.FANFOLD_PAYMENTS;
    delete process.env.FANFOLD_DEVNET_FILE;
    process.env.FIBER_PAYER_PORT = "18221";
    process.env.FIBER_RECIPIENT_PORT = "18222";
    // Keep the tested studio on the default recipient. The other studio
    // has its own local receiver and also acts as a buyer in these tests.
    const nodeKey = "03" + "cd".repeat(32);
    const file = `${dir}/recipients.json`;
    writeFileSync(
      file,
      JSON.stringify({
        network: "local Fiber devnet",
        recipients: [{ handle: "listener", pubkey: nodeKey, port: 18223 }],
      }),
    );
    process.env.FANFOLD_RECIPIENTS_FILE = file;
    const { sql } = await import("../server/db.ts");
    const app = Fastify();
    try {
      const { registerAccounts } = await import("../server/accounts.ts");
      const { registerRooms } = await import("../server/room.ts");
      const { registerCatalog } = await import("../server/catalog.ts");
      const { reserve, receipts } = await import("../server/pay.ts");
      const { registerStatement } = await import("../server/statement.ts");
      await registerAccounts(app);
      await registerRooms(app);
      await registerCatalog(app);
      await registerStatement(app);
      const register = async (handle: string) => {
        const res = await app.inject({
          method: "POST",
          url: "/api/account/register",
          payload: { handle, name: handle, password: randomUUID() },
        });
        assert.equal(res.statusCode, 200, res.body);
        return String(res.headers["set-cookie"]).split(";")[0];
      };
      const studio = await register("tide");
      const buyer = await register("listener");
      const load = (query = "", cookie = studio) =>
        app.inject({ url: `/api/statement${query}`, headers: { cookie } });
      async function read(query = "", cookie = studio) {
        const result = await load(query, cookie);
        assert.equal(result.statusCode, 200, result.body);
        assert.equal(result.headers["cache-control"], "no-store");
        return result.json<Statement>();
      }

      await t.test(
        "only the signed-in creator can load a statement, with strict filters",
        async () => {
          assert.equal((await app.inject("/api/statement")).statusCode, 401);
          for (const q of [
            "handle=listener",
            "source=guest",
            "network=mainnet",
            "status=free",
            "days=1",
            "limit=0",
            "limit=101",
            "limit=2.1",
            "cursor=bad",
            "days=7&days=30",
          ])
            assert.equal((await load("?" + q)).statusCode, 400, q);
          const empty = await read();
          assert.equal(empty.handle, "tide");
          assert.equal(empty.dedicatedRecipient, false);
          const other = await read("", buyer);
          assert.equal(other.dedicatedRecipient, true);
          assert.ok(!JSON.stringify(other).includes(nodeKey));
          assert.deepEqual(empty.entries, []);
          assert.equal(empty.nextCursor, null);
          for (const stat of Object.values(empty.totals))
            assert.deepEqual(stat, { count: 0, amount: 0 });
        },
      );

      // The test uses reserve() and the actual catalog schema. Only the two
      // nodes' outcomes are fixtures, with no background worker or RPC involved.
      async function result(key: string, status: StatementStatus) {
        if (status === "paid")
          await sql`UPDATE ff_payments SET status='paid',decision='settle',preimage=NULL,invoice='Paid',payment='Success' WHERE key=${key}`;
        else if (status === "cancelled")
          await sql`UPDATE ff_payments SET status='cancelled',decision='cancel',preimage=NULL,invoice='Cancelled',payment='Failed' WHERE key=${key}`;
        else if (status === "held")
          await sql`UPDATE ff_payments SET status='held',invoice='Received',payment='Inflight' WHERE key=${key}`;
        else if (status === "error")
          await sql`UPDATE ff_payments SET status='error', issue='test-issue' WHERE key=${key}`;
      }
      const crowd = randomUUID();
      const actor = randomUUID();
      const states = [
        "paid",
        "paid",
        "cancelled",
        "pending",
        "held",
        "error",
      ] as const;
      for (const [i, status] of states.entries()) {
        const key = `${crowd}:${i === 0 ? actor : randomUUID()}`;
        await reserve(key, 3);
        await result(key, status);
      }
      const all = await receipts(crowd);
      const stale = all.map((p) => ({
        ...p,
        status: "paid",
        invoice: "Paid",
        payment: "Success",
      }));
      const state = {
        room: {
          id: crowd,
          owner: "tide",
          amount: 3,
          mode: "crowd",
          status: "cancelled",
          scenario: { name: "Midnight show", stages: ["not-in-statement"] },
          receipts: [...stale, stale[0]],
        },
        playbackActor: actor,
      };
      await sql`INSERT INTO ff_rooms(id,state) VALUES (${crowd},${sql.json(state)})`;
      const sponsor = randomUUID();
      await reserve(`${sponsor}:sponsor`, 5);
      await result(`${sponsor}:sponsor`, "paid");
      const [backer] = await receipts(sponsor);
      await sql`UPDATE ff_payments SET created_at=now()-interval '31 days' WHERE key=${backer.key}`;
      const ad = {
        room: {
          id: sponsor,
          owner: "tide",
          amount: 5,
          mode: "sponsor",
          status: "settling",
          scenario: { name: "Radio" },
          receipts: [{ ...backer, status: "held" }],
        },
      };
      await sql`INSERT INTO ff_rooms(id,state) VALUES (${sponsor},${sql.json(ad)})`;
      await t.test(
        "uses each real pledge once, regardless of partial settlement and stale snapshots",
        async () => {
          const statement = await read();
          assert.deepEqual(statement.totals, {
            paid: { count: 3, amount: 11 },
            cancelled: { count: 1, amount: 3 },
            held: { count: 1, amount: 3 },
            pending: { count: 1, amount: 3 },
            error: { count: 1, amount: 3 },
          });
          assert.deepEqual(statement.confirmed, {
            sponsor: { count: 1, amount: 5 },
            crowd: { count: 2, amount: 6 },
            catalog: { count: 0, amount: 0 },
          });
          assert.equal(statement.entries.length, 7);
          assert.deepEqual((await read("", buyer)).entries, []);
          for (const entry of statement.entries) {
            assert.deepEqual(Object.keys(entry).sort(), [
              "amount",
              "created",
              "dedicatedRecipient",
              "hash",
              "inHistory",
              "invoice",
              "payment",
              "reference",
              "source",
              "status",
              "title",
            ]);
            assert.equal(new Date(entry.created).toISOString(), entry.created);
            assert.equal(entry.inHistory, entry.reference === crowd);
            assert.equal(entry.dedicatedRecipient, false);
          }
          assert.ok(!JSON.stringify(statement).includes(actor));
          assert.doesNotMatch(
            JSON.stringify(statement),
            /test-issue|not-in-statement|preimage/,
          );
        },
      );

      async function publish(cookie: string) {
        const published = await app.inject({
          method: "POST",
          url: "/api/catalog",
          headers: { cookie },
          payload: {
            name: "Color burst",
            author: "Tide",
            description: "Scene overlay",
            price: 8,
            layers: [
              {
                kind: "text",
                x: 50,
                y: 50,
                color: "#FFFFFF",
                size: 9,
                text: "Catch it!",
              },
            ],
          },
        });
        assert.equal(published.statusCode, 201, published.body);
        return published.json<Pack>();
      }
      async function buy(pack: Pack, cookie: string, payload: object = {}) {
        const res = await app.inject({
          method: "POST",
          url: `/api/catalog/${pack.id}/buy`,
          headers: { cookie },
          payload,
        });
        assert.equal(res.statusCode, 200, res.body);
        const receipt = res.json<Pack>().receipt;
        assert(receipt);
        return receipt;
      }
      await t.test(
        "catalog retries retain cancellations, with a single sale for the creator only",
        async () => {
          const pack = await publish(studio);
          const first = await buy(pack, buyer);
          await result(first.key, "cancelled");
          const second = await buy(pack, buyer, { retryHash: first.hash });
          assert.notEqual(first.hash, second.hash);
          await result(second.key, "paid");
          const statement = await read("?source=catalog");
          assert.deepEqual(
            statement.entries.map((r) => r.hash),
            [second.hash, first.hash],
          );
          assert.equal(statement.entries[0].reference, pack.id);
          assert.equal(statement.entries[0].inHistory, false);
          assert.equal(statement.entries[0].dedicatedRecipient, false);
          assert.equal(statement.entries[0].title, pack.name);
          assert.deepEqual(statement.confirmed.catalog, {
            count: 1,
            amount: 8,
          });
          assert.deepEqual(statement.totals.cancelled, { count: 1, amount: 8 });
          assert.deepEqual(statement.totals.paid, { count: 1, amount: 8 });
          assert.deepEqual((await read("", buyer)).entries, []);
          assert.ok(!JSON.stringify(statement).includes("listener"));
        },
      );

      await t.test(
        "the stored route survives an operator change without disclosing node keys",
        async () => {
          // Both payment sources had a dedicated receiver in an earlier run.
          const pinned = "02" + "ab".repeat(32);
          await sql`UPDATE ff_payments SET recipient_pubkey=${pinned},beneficiary='tide'
            WHERE key=${backer.key} OR key IN
              (SELECT payment_key FROM ff_catalog_orders WHERE NOT superseded)`;
          const report = await read();
          assert.equal(report.dedicatedRecipient, false);
          assert.deepEqual(
            report.entries
              .filter((entry) => entry.dedicatedRecipient)
              .map((entry) => entry.source)
              .sort(),
            ["catalog", "sponsor"],
          );
          assert.deepEqual(report.totals.paid, { count: 4, amount: 19 });
          assert.ok(!JSON.stringify(report).includes(pinned));
          assert.doesNotMatch(JSON.stringify(report), /beneficiary|pubkey/i);
        },
      );
      await t.test(
        "status, source and rolling time apply before both summary and paging",
        async () => {
          const filtered = await read("?days=30&status=paid&limit=1");
          assert.equal(filtered.entries.length, 1);
          assert.deepEqual(filtered.confirmed.sponsor, { count: 0, amount: 0 });
          assert.deepEqual(filtered.totals.paid, { count: 3, amount: 14 });
          assert.deepEqual(filtered.totals.cancelled, { count: 0, amount: 0 });
          const ad = await read("?days=90&source=sponsor&status=paid");
          assert.equal(ad.entries.length, 1);
          assert.equal(ad.entries[0].reference, sponsor);
          assert.equal(ad.entries[0].hash, backer.hash);
          assert.equal(
            (await read("?days=7&source=crowd&status=held")).entries.length,
            1,
          );
          assert.equal(
            (await read("?source=all&days=all&status=all")).entries.length,
            9,
          );
        },
      );

      await t.test(
        "keyset pages handle identical timestamps without duplicates or changed totals",
        async () => {
          await sql`UPDATE ff_payments SET created_at=now()`;
          const first = await read("?limit=4");
          assert(first.nextCursor);
          const second = await read(`?limit=4&cursor=${first.nextCursor}`);
          assert(second.nextCursor);
          const third = await read(`?limit=4&cursor=${second.nextCursor}`);
          assert.equal(third.nextCursor, null);
          assert.deepEqual(first.totals, second.totals);
          assert.deepEqual(second.totals, third.totals);
          const all = [
            ...first.entries,
            ...second.entries,
            ...third.entries,
          ].map((r) => r.hash);
          assert.equal(all.length, 9);
          assert.equal(new Set(all).size, 9);
          assert.deepEqual(all, [...all].sort().reverse());
          assert.equal((await read("?limit=9")).nextCursor, null);
        },
      );

      await t.test(
        "mismatched room or catalog amounts and copied receipt references never count",
        async () => {
          await sql`UPDATE ff_catalog SET price=9 WHERE creator='account:tide'`;
          await sql`UPDATE ff_rooms SET state=jsonb_set(state,'{room,amount}','6') WHERE id=${sponsor}`;
          const id = randomUUID();
          await sql`INSERT INTO ff_rooms(id,state) VALUES (${id},${sql.json({ room: { ...state.room, owner: "listener", id } })})`;
          assert.deepEqual((await read("", buyer)).entries, []);
          const statement = await read();
          assert.deepEqual(statement.totals.paid, { count: 2, amount: 6 });
          assert.equal(statement.entries.length, 6);
        },
      );
      await t.test(
        "cursor still finds the next hold if the previous one settles between requests",
        async () => {
          await sql`UPDATE ff_payments SET status='held',invoice='Received',payment='Inflight' WHERE status='pending'`;
          const first = await read("?status=held&limit=1");
          assert(first.nextCursor);
          const prior = all.find((row) => row.hash === first.nextCursor);
          assert(prior);
          await result(prior.key, "paid");
          const second = await read(
            `?status=held&limit=1&cursor=${first.nextCursor}`,
          );
          assert.equal(second.entries.length, 1);
          assert.notEqual(second.entries[0].hash, prior.hash);
          assert.equal(second.nextCursor, null);
          assert.deepEqual(second.totals.held, { count: 1, amount: 3 });
        },
      );
      await t.test(
        "a dedicated seller uses its configured route for a new catalog order",
        async () => {
          const pack = await publish(buyer);
          const purchase = await buy(pack, studio);
          const sales = await read("", buyer);
          assert.equal(sales.dedicatedRecipient, true);
          assert.equal(sales.entries.length, 1);
          assert.equal(sales.entries[0].hash, purchase.hash);
          assert.equal(sales.entries[0].dedicatedRecipient, true);
          assert.equal(sales.entries[0].status, "pending");
          assert.deepEqual(sales.confirmed.catalog, { amount: 0, count: 0 });
          assert.ok(!JSON.stringify(sales).includes(nodeKey));
        },
      );
      await t.test(
        "a new show preserves the owner's route for a sponsor reservation",
        async () => {
          const created = await app.inject({
            method: "POST",
            url: "/api/rooms",
            headers: { cookie: buyer },
            payload: {
              mode: "sponsor",
              amount: 4,
              goal: 1,
              scenario: examples[0],
            },
          });
          assert.equal(created.statusCode, 200, created.body);
          const room = created.json<Room>();
          const funded = await app.inject({
            method: "POST",
            url: "/api/action?channel=listener",
            payload: {
              id: room.id,
              stageId: room.run.stageId,
              action: "fund",
              actor: randomUUID(),
              sponsor: "Demo sponsor",
            },
          });
          assert.equal(funded.statusCode, 200, funded.body);
          const report = await read("?source=sponsor", buyer);
          assert.equal(report.entries.length, 1);
          assert.equal(report.entries[0].reference, room.id);
          assert.equal(report.entries[0].dedicatedRecipient, true);
          assert.deepEqual(report.totals.pending, { count: 1, amount: 4 });
          assert.ok(!JSON.stringify(report).includes(nodeKey));
        },
      );
      await t.test(
        "external tickets retain receiver-only confirmation in the statement, without invoice addresses or operator data",
        async () => {
          const creator = await register("mercury");
          for (const variant of [
            "crowd",
            "sponsor",
            "pending",
            "wrongHash",
            "wrongAmount",
            "wrongOwner",
            "wrongRoom",
            "noFlag",
            "standalone",
          ]) {
            const id = randomUUID();
            const key = id + ":" + randomUUID();
            const hash = "0x" + randomUUID().replaceAll("-", "").repeat(2);
            const pending = variant === "pending";
            await sql`INSERT INTO ff_payments(key, hash, status, amount, invoice, payment, decision,
                  external, beneficiary, invoice_address, preimage)
              VALUES (${key},${hash},${pending ? "pending" : "paid"},4,${pending ? "Open" : "Paid"},NULL,
                ${pending ? null : "settle"},true,${variant === "wrongOwner" ? "tide" : "mercury"},
                ${pending ? "fibdPrivate" : null},${pending ? "test-preimage" : null})`;
            const room = {
              id,
              owner: "mercury",
              scenario: { name: "Program" },
              mode: variant === "sponsor" ? "sponsor" : "crowd",
              amount: 4,
              status: pending ? "funding" : "paid",
              externalPayer: variant !== "wrongRoom",
              ticket: variant !== "standalone",
              receipts: [
                {
                  key,
                  hash: variant === "wrongHash" ? "different" : hash,
                  amount: variant === "wrongAmount" ? 9 : 4,
                  external: variant !== "noFlag",
                  payment: null,
                },
              ],
            };
            await sql`INSERT INTO ff_rooms(id,state) VALUES (${id},${sql.json({ room })})`;
          }
          const report = await read("", creator);
          assert.equal(report.entries.length, 3);
          assert.deepEqual(report.totals.paid, { count: 2, amount: 8 });
          assert.deepEqual(report.totals.pending, { count: 1, amount: 4 });
          assert.deepEqual(report.confirmed.sponsor, { count: 1, amount: 4 });
          assert.deepEqual(report.confirmed.crowd, { count: 1, amount: 4 });
          for (const row of report.entries) {
            assert.equal(row.external, true);
            assert.equal(row.payment, null);
            assert.equal(row.invoice, row.status === "paid" ? "Paid" : "Open");
          }
          assert.doesNotMatch(
            JSON.stringify(report),
            /fibdPrivate|invoice_address|preimage|beneficiary|Success|Failed|"key"/,
          );
        },
      );
      await t.test(
        "network labels and totals stay bound to the original reservation across pages",
        async () => {
          const owner = await register("lumen");
          for (const [network, roomNetwork] of [
            ["devnet", undefined],
            ["pudge", "pudge"],
            ["pudge", undefined],
            ["devnet", "pudge"],
          ] as const) {
            const id = randomUUID();
            const key = id + ":sponsor";
            const hash = "0x" + randomUUID().replaceAll("-", "").repeat(2);
            const amount = network === "pudge" ? 9 : 3;
            await sql`INSERT INTO ff_payments(key, hash, status, amount, invoice, decision,
                  external, beneficiary, network, sandbox_sponsor)
            VALUES (${key},${hash},'paid',${amount},'Paid','settle',true,'lumen',${network},'listener')`;
            const room = {
              id,
              owner: "lumen",
              mode: "sponsor",
              status: "paid",
              amount,
              ...(roomNetwork && { fiberNetwork: roomNetwork }),
              scenario: { name: "Set break" },
              ticket: true,
              externalPayer: true,
              receipts: [{ key, hash, amount, external: true }],
            };
            await sql`INSERT INTO ff_rooms(id,state) VALUES (${id},${sql.json({ room })})`;
          }
          const first = await read("?limit=1", owner);
          assert(first.nextCursor);
          const second = await read(
            `?limit=1&cursor=${first.nextCursor}`,
            owner,
          );
          assert.equal(second.nextCursor, null);
          assert.deepEqual(
            first.entries.map((r) => r.fiberNetwork),
            ["pudge"],
          );
          assert.equal(second.entries[0].fiberNetwork, undefined);
          for (const page of [first, second]) {
            assert.deepEqual(page.totals.paid, { count: 1, amount: 3 });
            assert.equal(page.additionalNetwork?.fiberNetwork, "pudge");
            assert.deepEqual(page.additionalNetwork?.totals.paid, {
              count: 1,
              amount: 9,
            });
            assert.deepEqual(page.additionalNetwork?.confirmed.sponsor, {
              count: 1,
              amount: 9,
            });
          }
          const onlyPudge = await read("?network=pudge", owner);
          assert.equal(onlyPudge.fiberNetwork, "pudge");
          assert.equal(onlyPudge.additionalNetwork, undefined);
          assert.deepEqual(onlyPudge.totals.paid, { count: 1, amount: 9 });
          assert.equal(onlyPudge.entries.length, 1);
          assert.deepEqual(
            (await read("?network=devnet", owner)).entries,
            second.entries,
          );
          assert.equal(
            (await read("?network=pudge&status=held", owner)).fiberNetwork,
            "pudge",
          );
        },
      );
    } finally {
      await app.close();
      await sql.end();
    }
  },
);
