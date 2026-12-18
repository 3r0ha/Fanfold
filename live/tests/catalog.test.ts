import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import Fastify from "fastify";
import {
  alignPack,
  packTiming,
  publishable,
  type Pack,
  type PackInput,
} from "../shared/catalog.ts";

test("aligned component timing preserves relative cues and fixed durations without mutating the purchased pack", () => {
  const layer = {
    kind: "text" as const,
    size: 10,
    x: 30,
    y: 40,
    text: "Hello",
    color: "#ffee33",
  };
  const single = [{ ...layer, delay: 8 }];
  assert.deepEqual(packTiming(single), {
    minimumSeconds: 9,
    alignedSeconds: 2,
  });
  assert.equal(alignPack(single)[0].delay, 0);
  assert.equal(single[0].delay, 8);
  const sequence = [
    { ...layer, delay: 9.2, duration: 2.9 },
    { ...layer, delay: 8.1 },
    { ...layer, delay: 8.3, duration: 0.5 },
  ];
  assert.deepEqual(packTiming(sequence), {
    minimumSeconds: 13,
    alignedSeconds: 4,
  });
  const aligned = alignPack(sequence);
  assert.deepEqual(
    aligned.map((l) => l.delay),
    [1.1, 0, 0.2],
  );
  assert.deepEqual(
    aligned.map((l) => l.duration),
    [2.9, undefined, 0.5],
  );
  assert.deepEqual(packTiming(aligned), {
    minimumSeconds: 4,
    alignedSeconds: 4,
  });
  assert.deepEqual(packTiming([{}, { delay: 8, duration: 3 }]), {
    minimumSeconds: 11,
    alignedSeconds: 11,
  });
  assert.deepEqual(packTiming([{ delay: 4.5 }]), {
    minimumSeconds: 5,
    alignedSeconds: 2,
  });
  assert.deepEqual(packTiming([{ delay: 4.51 }]), {
    minimumSeconds: 6,
    alignedSeconds: 2,
  });
});

const pgAvailable = ["initdb", "pg_ctl"].every(
  (bin) => spawnSync(bin, ["--version"]).status === 0,
);

test(
  "component catalog in an isolated PostgreSQL cluster",
  {
    skip: pgAvailable ? false : "Needs PostgreSQL initdb and pg_ctl",
  },
  async (t) => {
    const root = mkdtempSync("/tmp/ff-catalog-");
    const directory = `${root}/db`;
    let started = false;
    t.after(() => {
      try {
        if (started)
          execFileSync("pg_ctl", ["-D", directory, "-m", "fast", "stop"]);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    });
    execFileSync("initdb", [
      "--locale=C",
      "--encoding=UTF8",
      "--username=ff",
      "--auth=trust",
      "-D",
      directory,
    ]);
    execFileSync("pg_ctl", [
      "-D",
      directory,
      "-l",
      `${root}/pg.log`,
      "-o",
      `-h '' -k ${root}`,
      "start",
    ]);
    started = true;
    process.env.DATABASE_URL = `postgres://ff@localhost/postgres?host=${root}`;
    delete process.env.FANFOLD_DEVNET_FILE;
    delete process.env.FANFOLD_PAYMENTS;
    const { sql } = await import("../server/db.ts");
    const { registerAccounts } = await import("../server/accounts.ts");
    const { initPay, reserve } = await import("../server/pay.ts");
    const { registerCatalog, tickCatalog } =
      await import("../server/catalog.ts");
    const createApi = async () => {
      const api = Fastify();
      await registerAccounts(api);
      await registerCatalog(api);
      return api;
    };
    await initPay();
    let api = await createApi();
    try {
      const author = randomUUID(),
        buyer = randomUUID(),
        other = randomUUID();
      const headers = (id: string) => ({ "x-studio-id": id });
      const list = async (id: string = buyer) => {
        const result = await api.inject({
          url: "/api/catalog",
          headers: headers(id),
        });
        assert.equal(result.statusCode, 200, result.body);
        return result.json<Pack[]>();
      };
      const source = (id: string, user = buyer) =>
        api.inject({
          url: `/api/catalog/${id}/source`,
          headers: headers(user),
        });
      const publish = (payload: object) =>
        api.inject({
          method: "POST",
          url: "/api/catalog",
          headers: headers(author),
          payload,
        });
      const visibility = (id: string, listed: boolean, user = author) =>
        api.inject({
          method: "POST",
          url: `/api/catalog/${id}/visibility`,
          headers: headers(user),
          payload: { listed },
        });
      const preview = (id: string, user?: string) =>
        api.inject({
          url: `/api/catalog/${id}/preview.svg${user ? "?library=1" : ""}`,
          headers: user ? headers(user) : {},
        });
      const buy = async (id: string, user = buyer, payload: object = {}) => {
        const response = await api.inject({
          method: "POST",
          url: `/api/catalog/${id}/buy`,
          headers: headers(user),
          payload,
        });
        assert.equal(response.statusCode, 200, response.body);
        return response.json<Pack>();
      };
      const pack: PackInput = {
        name: "Crowd",
        description: "A pulse",
        author: "Show team",
        price: 6,
        layers: [
          {
            kind: "text",
            x: 50,
            y: 50,
            color: "#fFeEaA",
            size: 10,
            text: 'Rock & "roll"',
            motion: "pulse",
            delay: 1.75,
          },
        ],
      };
      const seeds = await list();
      await t.test(
        "six starters, personal library and strict layer-only inputs",
        async () => {
          assert.equal(seeds.length, 6);
          assert.equal(seeds.filter((s) => s.owned).length, 3);
          for (const row of seeds) {
            assert.equal(row.listed, true);
            assert.equal(row.mine, false);
            assert.equal(row.receipt, null);
            assert.ok(!("layers" in row));
            const svg = await api.inject(`/api/catalog/${row.id}/preview.svg`);
            assert.equal(svg.statusCode, 200);
            assert.match(svg.body, /^<svg/);
            assert.equal(
              (await source(row.id)).statusCode,
              row.price ? 403 : 200,
            );
          }
          assert.equal((await api.inject("/api/catalog")).statusCode, 400);
          assert.equal((await source(randomUUID())).statusCode, 404);
          for (const change of [
            { author: "" },
            { price: -1 },
            { price: 101 },
            { price: 1.3 },
            { layers: [] },
            { layers: Array(25).fill(pack.layers[0]) },
            { creator: author },
            { listed: false },
            { license: "other" },
            { layers: [{ ...pack.layers[0], text: "<markup>" }] },
            { layers: [{ ...pack.layers[0], code: "forbidden" }] },
            { layers: [{ ...pack.layers[0], hidden: true }] },
            { layers: [{ ...pack.layers[0], opacity: 0 }] },
            { layers: [...pack.layers, { ...pack.layers[0], hidden: true }] },
            { layers: [...pack.layers, { ...pack.layers[0], opacity: 0 }] },
            {
              layers: [
                { ...pack.layers[0], kind: "box", asset: "c".repeat(64) },
              ],
            },
            { author: "@channel" },
          ])
            assert.equal(
              (await publish({ ...pack, ...change })).statusCode,
              400,
            );
          const free = (await publish({ ...pack, price: 0 })).json<Pack>();
          assert.equal((await buy(free.id)).receipt, null);
          assert.deepEqual((await source(free.id)).json(), {
            ...pack,
            price: 0,
          });
        },
      );

      await t.test(
        "publication selects visible layers in the original stacking order",
        async () => {
          const layer = pack.layers[0];
          const stage = [
            layer,
            { ...layer, hidden: true, text: "hidden" },
            { ...layer, opacity: 0, text: "transparent" },
            { ...layer, asset: "c".repeat(64) },
            { ...layer, opacity: 0.4, text: "caption" },
          ];
          assert.deepEqual(stage.filter(publishable), [stage[0], stage[4]]);
        },
      );

      const response = await publish(pack);
      assert.equal(response.statusCode, 201, response.body);
      const created = response.json<Pack>();
      const id = created.id;
      await t.test(
        "public listing gives minimum scene length without exposing the source, studio ID or individual cues",
        async () => {
          assert.equal(created.mine, true);
          assert.deepEqual(created.sales, { count: 0, amount: 0 });
          assert.equal((await buy(id, author)).receipt, null);
          assert.deepEqual((await source(id, author)).json(), pack);
          const listing = (await list()).find((row) => row.id === id);
          assert.ok(listing && !listing.mine && !listing.owned);
          assert.equal(listing.minimumSeconds, 3);
          assert.equal(listing.alignedSeconds, 2);
          assert.ok(!JSON.stringify(listing).includes("delay"));
          assert.ok(!("cues" in listing));
          assert.ok(!("sales" in listing));
          assert.ok(!JSON.stringify(listing).includes(author));
          const svg = await api.inject(`/api/catalog/${id}/preview.svg`);
          assert.match(String(svg.headers["content-type"]), /image\/svg\+xml/);
          assert.match(
            String(svg.headers["content-security-policy"]),
            /default-src 'none'/,
          );
          assert.match(svg.body, /Rock &amp; &quot;roll&quot;/);
          assert.doesNotMatch(
            svg.body,
            /script|foreignObject|href|motion|delay|pulse/i,
          );
          assert.equal((await source(id)).statusCode, 403);
        },
      );

      await t.test(
        "concurrent buyers reserve once per studio and recover ownership after restart",
        async () => {
          const attempts = await Promise.all(
            Array.from({ length: 8 }, () => buy(id)),
          );
          const receipt = attempts[0].receipt;
          assert.ok(receipt && receipt.status === "pending");
          assert.equal(receipt.amount, 6);
          assert.ok(attempts.every((p) => p.receipt?.hash === receipt.hash));
          assert.equal((await sql`SELECT 1 FROM ff_payments`).length, 1);
          const room = `${randomUUID()}:sponsor`;
          await reserve(room, 3);
          // Emulate the observation worker only. No live node or payment.
          await sql`UPDATE ff_payments SET status='held',invoice='Received',payment='Inflight'`;
          await Promise.all([tickCatalog(), tickCatalog()]);
          const jobs = await sql`SELECT key,decision FROM ff_payments`;
          assert.equal(
            jobs.find((r) => r.key === receipt.key)?.decision,
            "settle",
          );
          assert.equal(jobs.find((r) => r.key === room)?.decision, null);
          assert.equal((await source(id)).statusCode, 403);
          await sql`UPDATE ff_payments SET status='pending',invoice='Paid' WHERE key=${receipt.key}`;
          assert.equal((await source(id)).statusCode, 403);
          assert.deepEqual(
            (await list(author)).find((p) => p.id === id)?.sales,
            { count: 0, amount: 0 },
          );
          await sql`UPDATE ff_payments SET status='paid',invoice='Paid',payment='Success',preimage=NULL WHERE key=${receipt.key}`;
          await api.close();
          // Simulate the original schema, then upgrade in place with a live
          // guest author, order and receipt already present.
          await sql`ALTER TABLE ff_catalog ALTER COLUMN creator TYPE uuid USING creator::uuid`;
          await sql`ALTER TABLE ff_catalog DROP COLUMN listed`;
          await sql`ALTER TABLE ff_catalog_orders ALTER COLUMN buyer TYPE uuid USING buyer::uuid`;
          api = await createApi();
          assert.equal((await list()).length, 8);
          assert.equal((await source(id, author)).statusCode, 200);
          const owned = await buy(id);
          assert.equal(owned.owned, true);
          assert.equal(owned.listed, true);
          assert.equal(owned.receipt?.hash, receipt.hash);
          assert.ok(!JSON.stringify(owned).includes("preimage"));
          assert.deepEqual((await source(id)).json(), pack);
          assert.equal((await source(id, other)).statusCode, 403);
          assert.equal(
            (await list(other)).find((p) => p.id === id)?.receipt,
            null,
          );
        },
      );

      await t.test(
        "only explicit retries of cancelled attempts create a new reservation",
        async () => {
          const attempt = (await buy(id, other)).receipt;
          assert.ok(attempt);
          const retry = { retryHash: attempt.hash };
          await sql`UPDATE ff_payments SET status='held',invoice='Received',payment='Inflight',deadline=now() WHERE key=${attempt.key}`;
          await tickCatalog();
          const [expired] =
            await sql`SELECT decision FROM ff_payments WHERE key=${attempt.key}`;
          assert.equal(expired.decision, null);
          await sql`UPDATE ff_payments SET status='error' WHERE key=${attempt.key}`;
          assert.equal(
            (await buy(id, other, retry)).receipt?.hash,
            attempt.hash,
          );
          await sql`UPDATE ff_payments SET status='cancelled',decision='cancel',preimage=NULL WHERE key=${attempt.key}`;
          assert.equal((await buy(id, other)).receipt?.hash, attempt.hash);
          const [a, b] = await Promise.all([
            buy(id, other, retry),
            buy(id, other, retry),
          ]);
          assert.notEqual(a.receipt?.hash, attempt.hash);
          assert.equal(a.receipt?.hash, b.receipt?.hash);
          assert.equal((await source(id, other)).statusCode, 403);
          assert.equal(
            (await sql`SELECT 1 FROM ff_catalog_orders WHERE buyer=${other}`)
              .length,
            2,
          );
        },
      );
      await t.test(
        "seller totals include confirmed purchases once and exclude pending, cancelled and unrelated orders",
        async () => {
          const sales = async () =>
            (await list(author)).find((p) => p.id === id);
          const seller = await sales();
          assert.deepEqual(seller?.sales, { count: 1, amount: 6 });
          assert.equal(seller?.receipt, null);
          assert.ok(!JSON.stringify(seller).includes(buyer));
          const receipt = (await buy(id, other)).receipt;
          assert.ok(receipt);
          await sql`UPDATE ff_payments SET status='paid',decision='settle',invoice='Paid',payment='Success',preimage=NULL WHERE key=${receipt.key}`;
          await buy(id, other);
          assert.deepEqual((await sales())?.sales, { count: 2, amount: 12 });
          for (const user of [other, buyer, randomUUID()]) {
            const item = (await list(user)).find((p) => p.id === id);
            assert.ok(item && !("sales" in item));
          }
        },
      );
      await t.test(
        "registered creators and buyers keep ownership across devices, independently of guest studio IDs",
        async () => {
          const account = async (
            handle: string,
            password: string,
            login = false,
          ) => {
            const response = await api.inject({
              method: "POST",
              url: login ? "/api/account/login" : "/api/account/register",
              payload: login
                ? { handle, password }
                : { handle, password, name: handle },
            });
            assert.equal(response.statusCode, 200, response.body);
            return response.cookies
              .map((c) => `${c.name}=${c.value}`)
              .join("; ");
          };
          const authorPassword = randomUUID(),
            buyerPassword = randomUUID();
          const host = await account("lights", authorPassword);
          const viewer = await account("colors", buyerPassword);
          const published = await api.inject({
            method: "POST",
            url: "/api/catalog",
            payload: pack,
            headers: { cookie: host, ...headers(author) },
          });
          assert.equal(published.statusCode, 201, published.body);
          const row = published.json<Pack>();
          assert.equal(row.author, "@lights");
          assert(row.mine);
          assert.equal((await source(row.id, author)).statusCode, 403);
          const getSource = (cookie: string) =>
            api.inject({
              url: `/api/catalog/${row.id}/source`,
              headers: { cookie },
            });
          const secondDevice = await account("lights", authorPassword, true);
          assert.equal((await getSource(secondDevice)).statusCode, 200);
          assert.equal((await getSource(viewer)).statusCode, 403);
          const attempt = await api.inject({
            method: "POST",
            url: `/api/catalog/${row.id}/buy`,
            headers: { cookie: viewer, ...headers(buyer) },
            payload: {},
          });
          assert.equal(attempt.statusCode, 200, attempt.body);
          const receipt = attempt.json<Pack>().receipt;
          assert.ok(receipt);
          await sql`UPDATE ff_payments SET status='paid',decision='settle',invoice='Paid',payment='Success',preimage=NULL WHERE key=${receipt.key}`;
          const newViewer = await account("colors", buyerPassword, true);
          const sellerList = await api.inject({
            url: "/api/catalog",
            headers: { cookie: secondDevice },
          });
          const summary = sellerList
            .json<Pack[]>()
            .find((p) => p.id === row.id);
          assert.deepEqual(summary?.sales, { count: 1, amount: 6 });
          assert.equal(summary?.receipt, null);
          assert.ok(!JSON.stringify(summary).includes(receipt.hash));
          assert.equal((await getSource(newViewer)).statusCode, 200);
          assert.equal((await source(row.id, buyer)).statusCode, 403);
          assert.equal(
            (await list(buyer)).find((p) => p.id === row.id)?.receipt,
            null,
          );
          const deviceList = await api.inject({
            url: "/api/catalog",
            headers: { cookie: newViewer },
          });
          assert.equal(
            deviceList.json<Pack[]>().find((p) => p.id === row.id)?.receipt
              ?.hash,
            receipt.hash,
          );
          const change = (cookie: string) =>
            api.inject({
              method: "POST",
              url: `/api/catalog/${row.id}/visibility`,
              headers: { cookie, ...headers(author) },
              payload: { listed: false },
            });
          assert.equal((await change(viewer)).statusCode, 404);
          assert.equal((await change(secondDevice)).json<Pack>().listed, false);
          assert.equal((await getSource(host)).statusCode, 200);
          assert.equal((await getSource(newViewer)).statusCode, 200);
          assert.equal((await source(row.id, author)).statusCode, 404);
          const privateArt = await api.inject({
            url: `/api/catalog/${row.id}/preview.svg?library=1`,
            headers: { cookie: viewer },
          });
          assert.equal(privateArt.statusCode, 200);
        },
      );
      await t.test(
        "only the publisher can hide a listing, including its public preview, and restore its URL",
        async () => {
          const free = (await publish({ ...pack, price: 0 })).json<Pack>();
          assert.equal((await visibility(seeds[0].id, false)).statusCode, 404);
          assert.equal(
            (await visibility(free.id, false, buyer)).statusCode,
            404,
          );
          for (const payload of [
            {},
            { listed: "false" },
            { listed: false, price: 8 },
          ]) {
            const response = await api.inject({
              method: "POST",
              url: `/api/catalog/${free.id}/visibility`,
              headers: headers(author),
              payload,
            });
            assert.equal(response.statusCode, 400);
          }
          assert.equal((await preview(free.id)).statusCode, 200);
          for (let i = 0; i < 2; i++) {
            const hidden = await visibility(free.id, false);
            assert.equal(hidden.statusCode, 200, hidden.body);
            assert.deepEqual(hidden.json(), { ...free, listed: false });
          }
          assert.equal(
            (await list()).some((p) => p.id === free.id),
            false,
          );
          assert.equal((await source(free.id)).statusCode, 404);
          assert.equal((await preview(free.id)).statusCode, 404);
          assert.equal((await preview(free.id, buyer)).statusCode, 404);
          assert.equal((await preview(free.id, author)).statusCode, 200);
          assert.equal((await source(free.id, author)).statusCode, 200);
          assert.deepEqual((await visibility(free.id, true)).json(), free);
          assert.equal((await source(free.id)).statusCode, 200);
          assert.equal((await preview(free.id)).statusCode, 200);
        },
      );
      await t.test(
        "unlisting preserves sales and licenses and allows pending orders to finish, but prevents new orders and retries",
        async () => {
          const pending = randomUUID(),
            cancelled = randomUUID(),
            visitor = randomUUID();
          const prior = (await buy(id)).receipt;
          const order = (await buy(id, pending)).receipt;
          const failed = (await buy(id, cancelled)).receipt;
          assert(prior && order && failed);
          await sql`UPDATE ff_payments SET status='cancelled',decision='cancel',preimage=NULL WHERE key=${failed.key}`;
          const hidden = (await visibility(id, false)).json<Pack>();
          assert.equal(hidden.listed, false);
          assert.deepEqual(hidden.sales, { count: 2, amount: 12 });
          await api.close();
          api = await createApi();
          const inLibrary = async (user: string) =>
            (await list(user)).find((p) => p.id === id);
          assert.deepEqual(await inLibrary(author), hidden);
          assert.equal(await inLibrary(visitor), undefined);
          assert.equal((await preview(id)).statusCode, 404);
          assert.equal((await preview(id, visitor)).statusCode, 404);
          assert.equal((await preview(id, buyer)).statusCode, 200);
          assert.deepEqual((await inLibrary(buyer))?.receipt, prior);
          assert.deepEqual((await source(id, buyer)).json(), pack);
          assert.deepEqual((await buy(id)).receipt, prior);
          const before = await sql`SELECT count(*) FROM ff_payments`;
          const attempt = (user: string, payload: object) =>
            api.inject({
              method: "POST",
              url: `/api/catalog/${id}/buy`,
              headers: headers(user),
              payload,
            });
          assert.equal((await attempt(visitor, {})).statusCode, 404);
          assert.equal(
            (await attempt(cancelled, { retryHash: failed.hash })).statusCode,
            409,
          );
          assert.equal(
            (await inLibrary(cancelled))?.receipt?.status,
            "cancelled",
          );
          assert.equal((await source(id, cancelled)).statusCode, 403);
          assert.deepEqual((await buy(id, pending)).receipt, order);
          assert.deepEqual(
            (await sql`SELECT count(*) FROM ff_payments`)[0],
            before[0],
          );
          assert.equal((await source(id, pending)).statusCode, 403);
          await sql`UPDATE ff_payments SET status='held',invoice='Received',payment='Inflight' WHERE key=${order.key}`;
          await tickCatalog();
          const [decision] =
            await sql`SELECT decision FROM ff_payments WHERE key=${order.key}`;
          assert.equal(decision.decision, "settle");
          await sql`UPDATE ff_payments SET status='paid',invoice='Paid',payment='Success',preimage=NULL WHERE key=${order.key}`;
          assert.deepEqual((await source(id, pending)).json(), pack);
          assert.deepEqual((await inLibrary(author))?.sales, {
            count: 3,
            amount: 18,
          });
          assert.equal((await visibility(id, true)).json<Pack>().listed, true);
          assert.equal((await inLibrary(visitor))?.owned, false);
          assert.equal(
            (await buy(id, cancelled, { retryHash: failed.hash })).receipt
              ?.status,
            "pending",
          );
        },
      );
      await t.test(
        "concurrent unlisting either preserves an existing order or prevents the first reservation",
        async () => {
          const item = (await publish(pack)).json<Pack>();
          const visitor = randomUUID();
          const purchase = () =>
            api.inject({
              method: "POST",
              url: `/api/catalog/${item.id}/buy`,
              headers: headers(visitor),
              payload: {},
            });
          const [attempt, unlisted] = await Promise.all([
            purchase(),
            visibility(item.id, false),
          ]);
          assert.equal(unlisted.statusCode, 200, unlisted.body);
          assert.ok([200, 404].includes(attempt.statusCode), attempt.body);
          const repeat = await purchase();
          assert.equal(repeat.statusCode, attempt.statusCode);
          const rows =
            await sql`SELECT payment_key FROM ff_catalog_orders WHERE pack_id=${item.id}`;
          if (attempt.statusCode === 200) {
            const receipt = attempt.json<Pack>().receipt;
            assert(receipt);
            assert.equal(rows.length, 1);
            assert.equal(rows[0].payment_key, receipt.key);
            assert.deepEqual(repeat.json<Pack>().receipt, receipt);
          } else {
            assert.equal(rows.length, 0);
          }
        },
      );
      await t.test(
        "the catalog preserves the shape and text bounds of a custom alert",
        async () => {
          const item = (
            await publish({
              ...pack,
              price: 0,
              layers: [
                {
                  kind: "box",
                  x: 50,
                  y: 50,
                  color: "#222222",
                  size: 60,
                  plate: { radius: 8, ticket: true },
                  outline: "#dd1234",
                  stroke: 3,
                },
                { ...pack.layers[0], fit: { width: 10, height: 8 } },
              ],
            })
          ).json<Pack>();
          const svg = await preview(item.id);
          assert.equal(svg.statusCode, 200);
          assert.match(
            svg.body,
            /<path d="M[^"]+a[^"]+a[^"]+" stroke="#dd1234"/,
          );
          assert.doesNotMatch(svg.body, /NaN|Infinity|undefined/);
          assert.match(svg.body, /scale\(0\.1\d+\)"[^>]*><text/);
        },
      );
      await t.test(
        "disabling payments keeps purchased and open source layers available while blocking new reservations",
        async () => {
          process.env.FANFOLD_PAYMENTS = "off";
          try {
            const before = await sql`SELECT count(*) FROM ff_catalog_orders`;
            const payable = seeds.find((p) => p.price);
            const free = seeds.find((p) => !p.price);
            assert.ok(payable && free);
            const response = await api.inject({
              url: `/api/catalog/${payable.id}/buy`,
              method: "POST",
              payload: {},
              headers: headers(other),
            });
            assert.equal(response.statusCode, 409);
            assert.equal((await source(free.id)).statusCode, 200);
            assert.equal((await source(id, buyer)).statusCode, 200);
            const after = await sql`SELECT count(*) FROM ff_catalog_orders`;
            assert.equal(after[0].count, before[0].count);
          } finally {
            delete process.env.FANFOLD_PAYMENTS;
          }
        },
      );
    } finally {
      await api.close();
      await sql.end();
    }
  },
);
