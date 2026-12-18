import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { test } from "node:test";
import Fastify from "fastify";
import type { RoundReport } from "../server/history.ts";
import type { Room } from "../shared/contract.ts";
import { examples } from "../shared/examples.ts";

const pgAvailable = ["initdb", "pg_ctl"].every(
  (bin) => spawnSync(bin, ["--version"]).status === 0,
);

test(
  "Round reports retain launch times and reconcile test CKB in the owning studio",
  { skip: !pgAvailable },
  async (t) => {
    const dir = mkdtempSync("/tmp/ff-history-");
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
    pg("-l", dir + "/log", "-o", `-h '' -k ${dir}`, "start");
    started = true;
    process.env.DATABASE_URL = "postgres://ff@localhost/postgres?host=" + dir;
    delete process.env.FANFOLD_DEVNET_FILE;
    delete process.env.FANFOLD_PAYMENTS;
    t.mock.method(globalThis, "fetch", async () => Response.error());
    const { sql } = await import("../server/db.ts");
    const app = Fastify();
    try {
      const { registerAccounts } = await import("../server/accounts.ts");
      const { registerRooms, tickRooms } = await import("../server/room.ts");
      const { registerHistory } = await import("../server/history.ts");
      await registerAccounts(app);
      await registerRooms(app);
      await registerHistory(app);
      async function register(handle: string) {
        const res = await app.inject({
          url: "/api/account/register",
          method: "POST",
          payload: {
            handle,
            name: handle,
            password: randomBytes(16).toString("base64"),
          },
        });
        assert.equal(res.statusCode, 200);
        return String(res.headers["set-cookie"]).split(";")[0];
      }
      const owner = await register("tuner");
      const other = await register("viola");
      const startedAt = Date.parse("2026-03-05T07:09:10.246Z");
      const read = (id = "", cookie = owner) =>
        app.inject({
          url: "/api/history" + (id ? "/" + id : ""),
          headers: { cookie },
        });
      async function record(
        room: Record<string, unknown> = {},
        clocks: Record<string, number | string> = {
          startedAt,
          playUntil: startedAt + 700000,
        },
      ) {
        const id = typeof room.id === "string" ? room.id : randomUUID();
        const state = {
          ...clocks,
          playbackActor: "private-playback-id",
          room: {
            id,
            owner: "tuner",
            mode: "free",
            status: "complete",
            amount: 0,
            goal: 0,
            sponsor: "",
            reason: "",
            observedMs: 3840,
            receipts: [],
            scenario: {
              name: "Premiere",
              stages: [
                { id: "cue", title: "Starting", mode: "timer", seconds: 3 },
                { id: "finish", title: "On air", mode: "win", seconds: 4 },
              ],
              description: "private-description",
            },
            run: { trace: ["cue", "finish"], votes: { "private-actor": 1 } },
            ...room,
          },
        };
        await sql`INSERT INTO ff_rooms(id,state) VALUES (${id},${sql.json(state)})`;
        return id;
      }
      const token = randomBytes(32).toString("hex");
      const browser = "fanfold_guest=" + token;
      const sponsorBrowser = createHash("sha256").update(token).digest("hex");
      const banner = { asset: "c".repeat(64), placement: "corner" };
      await t.test(
        "A declined pledge remains accessible in the original browser after the next show",
        async () => {
          const opened = await app.inject({
            method: "POST",
            url: "/api/rooms",
            headers: { cookie: owner },
            payload: {
              scenario: examples[0],
              mode: "sponsor",
              amount: 1,
              goal: 1,
            },
          });
          assert.equal(opened.statusCode, 200, opened.body);
          const { id, run } = opened.json<Room>();
          const act = (action: string, cookie: string) =>
            app.inject({
              method: "POST",
              url: "/api/action?channel=tuner",
              headers: { cookie },
              payload: {
                id,
                actor: randomUUID(),
                stageId: run.stageId,
                action,
                ...(action === "fund" && { sponsor: "Studio logo" }),
              },
            });
          const funded = await act("fund", "");
          assert.equal(funded.statusCode, 200, funded.body);
          const cookie = String(funded.headers["set-cookie"]).split(";")[0];
          assert.match(cookie, /^fanfold_guest=/);
          const sponsored = async (value: string) => {
            const result = await app.inject({
              url: "/api/sponsorships",
              headers: { cookie: value },
            });
            assert.equal(result.statusCode, 200);
            return result.json<{ id: string }[]>().map((item) => item.id);
          };
          assert.deepEqual(await sponsored(cookie), []);
          assert.equal((await read(id, cookie)).statusCode, 404);
          const stopped = await act("stop", owner);
          assert.equal(stopped.statusCode, 200, stopped.body);
          await sql`UPDATE ff_payments SET status='cancelled', preimage=NULL
          WHERE key=${id + ":sponsor"} AND decision = 'cancel'`;
          await tickRooms();
          await record();
          assert.deepEqual(await sponsored(cookie), [id]);
          assert.deepEqual(await sponsored(browser), []);
          assert.deepEqual(await sponsored(""), []);
          const report = await read(id, cookie);
          assert.equal(report.statusCode, 200, report.body);
          const row = report.json<RoundReport>();
          assert.equal(row.sponsoredChannel, "tuner");
          assert.equal(row.outcome, "cancelled");
          assert.equal(row.sponsor, "");
          assert.equal((await read(id, browser)).statusCode, 404);
          assert.equal((await read(id, other)).statusCode, 404);
          assert.equal(
            (await read(id, owner)).json<RoundReport>().sponsor,
            "Studio logo",
          );
        },
      );
      await t.test(
        "A standalone sponsor sees its own finished creative but cannot list a creator's other rounds",
        async () => {
          const campaign = {
            mode: "sponsor",
            status: "cancelled",
            goal: 1,
            amount: 3,
            sponsor: "Radio Two",
            banner,
          };
          const id = await record(campaign, { startedAt, sponsorBrowser });
          for (const cookie of [browser, other + "; " + browser]) {
            const result = await read(id, cookie);
            assert.equal(result.statusCode, 200, result.body);
            const row = result.json<RoundReport>();
            assert.deepEqual(row.banner, banner);
            assert.equal(row.sponsoredChannel, "tuner");
            assert(!result.body.includes(token));
            assert(!result.body.includes(sponsorBrowser));
            assert(!result.body.includes("private-"));
            assert(!(await read("", cookie)).body.includes(id));
          }
          for (const cookie of ["", "fanfold_guest=invalid", other]) {
            const result = await read(id, cookie);
            assert.equal(result.statusCode, 404, result.body);
            assert(!result.headers["set-cookie"]);
            assert(!result.body.includes(banner.asset));
          }
          for (const change of [
            { mode: "crowd" },
            { ticket: true },
            { status: "ready" },
          ]) {
            const hidden = await record(
              { ...campaign, ...change },
              { startedAt, sponsorBrowser },
            );
            assert.equal((await read(hidden, browser)).statusCode, 404);
          }
          const rejected = await record(campaign, {
            playUntil: 0,
            sponsorBrowser,
          });
          const viewer = (await read(rejected, browser)).json<RoundReport>();
          assert.equal(viewer.banner, null);
          assert.equal(viewer.sponsor, "");
          assert.deepEqual(
            (await read(rejected)).json<RoundReport>().banner,
            banner,
          );
        },
      );
      await t.test(
        "A guest studio keeps browser-bound sponsorships out of shared history",
        async () => {
          const campaign = {
            owner: "",
            mode: "sponsor",
            sponsor: "Guest brand",
            amount: 2,
            goal: 1,
            status: "cancelled",
            banner,
          };
          const id = await record(campaign, { startedAt, sponsorBrowser });
          assert.equal((await read(id, "")).statusCode, 404);
          assert.equal((await read(id, other)).statusCode, 404);
          assert(!(await read("", "")).body.includes(id));
          assert((await read("", browser)).body.includes(id));
          const own = (await read(id, browser)).json<RoundReport>();
          assert.equal(own.sponsoredChannel, "");
          assert.deepEqual(own.banner, banner);
          const legacy = await record(campaign, { playUntil: 0 });
          const shared = (await read(legacy, "")).json<RoundReport>();
          assert.equal(shared.sponsor, "");
          assert.equal(shared.banner, null);
        },
      );
      const old = await record({}, { playUntil: startedAt + 700000 });
      await t.test(
        "The owner can reopen a round outside the latest 30",
        async () => {
          for (let i = 0; i < 31; i++) await record({ obsMs: 0, streamMs: 0 });
          const rows = (await read()).json<RoundReport[]>();
          assert.equal(rows.length, 30);
          assert.equal(
            rows.some((r) => r.id === old),
            false,
          );
          assert.equal(rows[0].obsMs, 0);
          const res = await read(old);
          assert.equal(res.statusCode, 200, res.body);
          const row = res.json<RoundReport>();
          assert.equal(row.id, old);
          assert.equal(row.winMs, 4000);
          assert.deepEqual(row.trace, ["Starting", "On air"]);
          assert.equal(row.startedAt, "2026-03-05T07:09:10.246Z");
          assert.equal(row.obsMs, null);
          assert.equal(row.streamMs, null);
          assert.equal(row.requireObs, false);
          assert.equal(row.witnessMs, null);
          assert.equal(row.requireWitness, false);
          assert.equal(row.outcome, "complete");
          assert.equal(row.paidCKB, 0);
          assert(!res.body.includes("private-"));
        },
      );
      await t.test(
        "Finished reports are scoped to their guest or creator studio",
        async () => {
          const guest = await record({ owner: "" });
          assert.equal((await read(guest, "")).statusCode, 200);
          assert.equal((await read(guest)).statusCode, 404);
          assert.equal((await read(old, "")).statusCode, 404);
          assert.equal((await read(old, other)).statusCode, 404);
          assert.deepEqual((await read("", other)).json(), []);
          assert.equal((await read("unknown")).statusCode, 400);
          for (const status of ["funding", "ready", "playing", "settling"]) {
            assert.equal(
              (await read(await record({ status }))).statusCode,
              404,
            );
          }
        },
      );
      await t.test(
        "operator readings stay separate from OBS and private feed data",
        async () => {
          for (const ms of [0, 2999, 3000, undefined]) {
            const id = await record({
              mode: "sponsor",
              ticket: true,
              amount: 5,
              goal: 1,
              status: "cancelled",
              banner,
              requireObs: true,
              requireWitness: true,
              streamMs: 4000,
              witnessMs: ms,
              witnessSource: "private-feed",
            });
            const response = await read(id);
            const row = response.json<RoundReport>();
            assert.equal(row.streamMs, 4000);
            assert.equal(row.requireWitness, true);
            assert.equal(row.witnessMs, ms ?? null);
            assert.doesNotMatch(response.body, /private-feed|witnessSource/);
          }
          const waiting = await record(
            {
              mode: "sponsor",
              status: "cancelled",
              requireObs: true,
              requireWitness: true,
              witnessMs: 0,
            },
            { playUntil: 0 },
          );
          const report = (await read(waiting)).json<RoundReport>();
          assert.equal(report.requireWitness, true);
          assert.equal(report.witnessMs, null);
        },
      );
      await t.test(
        "A cancelled wait has no start time or measurements",
        async () => {
          const id = await record(
            { status: "cancelled", requireObs: true, obsMs: 0, streamMs: 0 },
            { playUntil: 0 },
          );
          const row = (await read(id)).json<RoundReport>();
          assert.equal(row.startedAt, null);
          assert.equal(row.winMs, null);
          assert.equal(row.streamMs, null);
          assert.equal(row.observedMs, null);
          assert.equal(row.requireObs, true);
          assert.equal(row.outcome, "cancelled");
          assert.deepEqual(row.trace, []);
        },
      );
      async function payment(id: string) {
        const key = id + ":" + randomUUID();
        const hash = "0x" + randomBytes(32).toString("hex");
        await sql`INSERT INTO ff_payments(key, hash, status, amount, invoice, payment, decision)
          VALUES (${key},${hash},'paid',3,'Paid','Success','settle')`;
        return {
          key,
          amount: 3,
          hash,
          status: "paid",
          invoice: "Paid",
          payment: "Success",
        };
      }
      await t.test(
        "Streaming seconds and a matched payment remain separate facts",
        async () => {
          const id = randomUUID();
          const receipt = await payment(id);
          await record(
            {
              id,
              mode: "sponsor",
              amount: 3,
              goal: 1,
              status: "paid",
              receipts: [receipt],
              obsMs: 3600,
              streamMs: 3000,
              requireObs: true,
            },
            { startedAt, playUntil: startedAt + 800000 },
          );
          const response = await read(id);
          assert(!response.body.includes(receipt.key));
          const row = response.json<RoundReport>();
          assert.equal(row.startedAt, new Date(startedAt).toISOString());
          assert.equal(row.obsMs, 3600);
          assert.equal(row.streamMs, 3000);
          assert.equal(row.requireObs, true);
          assert.equal(row.outcome, "paid");
          assert.equal(row.paidCKB, 3);
          assert.equal(row.receipts[0].confirmed, true);
        },
      );
      await t.test(
        "External viewer and sponsor tickets use receiver evidence, never a fabricated sender status",
        async () => {
          for (const variant of [
            "crowd",
            "sponsor",
            "shared",
            "wrongHash",
            "wrongAmount",
            "wrongOwner",
            "noFlag",
            "missingPayment",
            "falseSuccess",
            "standalone",
          ]) {
            const id = randomUUID();
            const hash = "0x" + randomBytes(32).toString("hex");
            const key = id + ":" + randomUUID();
            const shared = variant === "shared";
            await sql`INSERT INTO ff_payments(key, hash, status, amount, invoice, payment, decision, external, beneficiary)
              VALUES (${key},${hash},'paid',3,'Paid',${shared ? "Success" : null},'settle',
                ${!shared},${variant === "wrongOwner" ? "viola" : "tuner"})`;
            await record({
              id,
              ticket: variant !== "standalone",
              externalPayer: true,
              mode: variant === "sponsor" ? "sponsor" : "crowd",
              amount: 3,
              goal: 1,
              status: "paid",
              receipts: [
                {
                  key,
                  hash: variant === "wrongHash" ? "0x" + "0".repeat(64) : hash,
                  amount: variant === "wrongAmount" ? 9 : 3,
                  external: variant !== "noFlag",
                  status: "paid",
                  invoice: "Paid",
                  ...(variant === "missingPayment"
                    ? {}
                    : {
                        payment: variant === "falseSuccess" ? "Success" : null,
                      }),
                  invoice_address: "fibdPrivate",
                },
              ],
            });
            const res = await read(id);
            assert.equal(res.statusCode, 200, res.body);
            const row = res.json<RoundReport>();
            const valid = variant === "crowd" || variant === "sponsor";
            assert.equal(row.outcome, valid ? "paid" : "unverified", variant);
            assert.equal(row.paidCKB, valid ? 3 : null, variant);
            assert.equal(row.receipts[0].confirmed, valid, variant);
            assert.equal(row.receipts[0].external, true);
            assert.equal(row.receipts[0].payment, null);
            assert.doesNotMatch(
              res.body,
              /fibdPrivate|invoice_address|Success|Failed/,
            );
            assert(!res.body.includes(key));
          }
        },
      );
      await t.test(
        "Mixed outcomes report only the settled part of a group",
        async () => {
          const id = randomUUID();
          const paid = await payment(id);
          const cancelled = {
            hash: "other",
            status: "cancelled",
            amount: 3,
            invoice: "Cancelled",
            payment: "Failed",
          };
          await record({
            id,
            mode: "crowd",
            amount: 3,
            goal: 2,
            receipts: [paid, cancelled],
          });
          const row = (await read(id)).json<RoundReport>();
          assert.equal(row.outcome, "partial");
          assert.equal(row.paidCKB, 3);
        },
      );
      await t.test(
        "Unmatched, duplicate or unverified receipts cannot prove a paid total",
        async () => {
          for (const variant of [
            "missing",
            "amount",
            "hash",
            "other",
            "duplicate",
          ]) {
            const id = randomUUID();
            const receipt = await payment(
              variant === "other" ? randomUUID() : id,
            );
            if (variant === "hash") receipt.hash = "other";
            if (variant === "amount") receipt.amount += 1;
            const receipts =
              variant === "missing"
                ? []
                : variant === "duplicate"
                  ? [receipt, receipt]
                  : [receipt];
            await record({
              id,
              mode: "crowd",
              status: "paid",
              amount: 3,
              goal: receipts.length || 1,
              receipts,
            });
            const row = (await read(id)).json<RoundReport>();
            assert.equal(row.status, "paid");
            assert.equal(row.outcome, "unverified", variant);
            assert.equal(row.paidCKB, null, variant);
          }
        },
      );
      await t.test(
        "a cancelled scene retains its mask reading even before the finale",
        async () => {
          const effect = {
            stageId: "cue",
            kind: "mask",
            requiredMs: 2250,
            observedMs: 2249,
          };
          const id = await record({
            mode: "sponsor",
            status: "cancelled",
            run: { trace: ["cue"] },
            effects: [{ ...effect, actor: "private-actor" }],
          });
          const result = (await read(id)).json<RoundReport>();
          assert.deepEqual(result.effects, [effect]);
          assert.equal(result.winMs, null);
          assert.equal(
            (await read(old)).json<RoundReport>().effects,
            undefined,
          );
        },
      );
    } finally {
      await app.close();
      await sql.end();
    }
  },
);
