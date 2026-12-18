import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { test } from "node:test";
import Fastify from "fastify";
import { checkRequest, defaultPage, type Channel } from "../shared/channel.ts";
import { buildRequest } from "../shared/buildRequest.ts";
import { newPart } from "../shared/masks.ts";
import { alertSettings } from "../shared/alerts.ts";

const pgAvailable = ["initdb", "pg_ctl"].every(
  (bin) => spawnSync(bin, ["--version"]).status === 0,
);
test(
  "Creator accounts and channel pages",
  { skip: !pgAvailable },
  async (t) => {
    const dir = mkdtempSync("/tmp/ff-accounts-");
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
    process.env.DATABASE_URL = `postgres://ff@localhost/postgres?host=${dir}`;
    delete process.env.FANFOLD_PAYMENTS;
    const { sql } = await import("../server/db.ts");
    const app = Fastify();
    try {
      const { registerMedia } = await import("../server/media.ts");
      const { registerAccounts, readChannel } =
        await import("../server/accounts.ts");
      await registerMedia(app);
      await registerAccounts(app);
      const call = (path: string, payload?: object, cookie?: string) =>
        app.inject({
          url: `/api/${path}`,
          method: payload ? "POST" : "GET",
          payload,
          headers: cookie ? { cookie } : {},
        });
      const registration = {
        name: "Echo",
        handle: "Echo_fm",
        password: randomBytes(20).toString("base64"),
      };
      const credentials = {
        handle: registration.handle,
        password: registration.password,
      };
      const channel: Channel = {
        handle: "echo_fm",
        page: defaultPage("Echo"),
        revision: 1,
      };
      const cookieOf = (response: { headers: Record<string, unknown> }) => {
        const cookie = String(response.headers["set-cookie"]);
        assert.match(cookie, /HttpOnly/);
        assert.match(cookie, /SameSite=Strict/);
        assert.match(cookie, /Path=\/api;/);
        return cookie.split(";")[0];
      };
      let session = "";
      await t.test(
        "anonymous account, reserved handle and registration validation",
        async () => {
          assert.equal((await call("account")).json(), null);
          assert.equal((await call("account/page", {})).statusCode, 401);
          assert.equal((await call("channel/demo")).statusCode, 404);
          assert.equal(
            (
              await call("account/register", {
                ...registration,
                handle: "DEMO",
              })
            ).statusCode,
            409,
          );
          for (const field of [
            { name: "" },
            { handle: "a" },
            { password: "short" },
            { password: "A".repeat(129) },
            { password: " ".repeat(11) },
          ]) {
            assert.equal(
              (await call("account/register", { ...registration, ...field }))
                .statusCode,
              400,
            );
          }
        },
      );
      await t.test(
        "registration automatically signs in and exposes only the public page",
        async () => {
          const created = await call("account/register", registration);
          assert.equal(created.statusCode, 200, created.body);
          session = cookieOf(created);
          assert.deepEqual(created.json(), channel);
          assert.deepEqual(
            (await call("account", undefined, session)).json(),
            channel,
          );
          assert.deepEqual((await call("channel/ECHO_fm")).json(), channel);
          assert.equal(
            (
              await call("account/register", {
                ...registration,
                handle: "echo_fm",
              })
            ).statusCode,
            409,
          );
          assert.deepEqual(
            await sql.begin((tx) => readChannel("echo_fm", tx)),
            channel,
          );
        },
      );
      await t.test(
        "only one simultaneous page edit at the same revision is saved",
        async () => {
          const edits = await Promise.all(
            ["Lilac", "Forest"].map((name) =>
              call(
                "account/page",
                { revision: 1, page: { ...channel.page, name } },
                session,
              ),
            ),
          );
          assert.deepEqual(edits.map((e) => e.statusCode).sort(), [200, 409]);
          const updated = edits
            .find((e) => e.statusCode === 200)
            ?.json<Channel>();
          assert.ok(updated);
          assert.equal(updated.revision, 2);
          assert.deepEqual((await call("channel/echo_fm")).json(), updated);
          assert.equal(
            (
              await call(
                "account/page",
                { revision: 2, page: channel.page, handle: "other" },
                session,
              )
            ).statusCode,
            400,
          );
        },
      );
      await t.test(
        "channel media must exist, with shared PNGs allowed in cover, avatar and masks",
        async () => {
          const asset = "a".repeat(64);
          const alerts = {
            ...alertSettings(channel.page),
            design: { icon: "image", asset },
          };
          const customMasks = [
            {
              name: "Studio",
              mask: { parts: [{ ...newPart("image"), asset }] },
            },
          ];
          const save = (parts: object) =>
            call(
              "account/page",
              { revision: 2, page: { ...channel.page, ...parts } },
              session,
            );
          for (const bad of [
            { avatar: asset },
            { cover: asset },
            { alerts },
            { customMasks },
            { customMasks: [{ name: "Blank", mask: { parts: [] } }] },
            {
              customMasks: [
                { name: "Sticker", mask: { parts: [newPart("image")] } },
              ],
            },
          ]) {
            assert.equal((await save(bad)).statusCode, 400);
          }
          await sql`INSERT INTO ff_media(id,mime,body) VALUES(${asset}, 'image/png',${Buffer.from("fixture")})`;
          const changed = await save({
            avatar: asset,
            cover: asset,
            alerts,
            customMasks,
          });
          assert.equal(changed.statusCode, 200, changed.body);
          assert.equal(changed.json<Channel>().revision, 3);
        },
      );
      await t.test(
        "switching channels keeps page edits tied to the active account",
        async () => {
          const other = await call(
            "account/register",
            { ...registration, handle: "river", name: "River" },
            session,
          );
          assert.equal(other.statusCode, 200, other.body);
          const current = cookieOf(other);
          assert.equal(
            (await call("account", undefined, session)).json(),
            null,
          );
          assert.equal(
            (await call("account", undefined, current)).json<Channel>().handle,
            "river",
          );
          const records = await sql`SELECT salt,password_hash FROM ff_accounts`;
          assert.equal(records.length, 2);
          assert.notDeepEqual(records[0].salt, records[1].salt);
          assert.notDeepEqual(
            records[0].password_hash,
            records[1].password_hash,
          );
          const logout = await call("account/logout", {}, current);
          assert.equal(logout.json().ok, true);
          assert.match(String(logout.headers["set-cookie"]), /Max-Age=0;/);
          assert.equal(
            (await call("account", undefined, current)).json(),
            null,
          );
        },
      );
      await t.test(
        "sign in restores the saved page and sessions expire",
        async () => {
          const bad = await call("account/login", {
            ...credentials,
            password: randomBytes(16).toString("hex"),
          });
          assert.equal(bad.statusCode, 401);
          assert.equal(bad.headers["set-cookie"], undefined);
          const logged = await call("account/login", credentials);
          assert.equal(logged.statusCode, 200, logged.body);
          assert.equal(logged.json<Channel>().revision, 3);
          const current = cookieOf(logged);
          assert.equal(
            (await call("account", undefined, current)).json<Channel>().handle,
            channel.handle,
          );
          await sql`UPDATE ff_creator_sessions SET expires=now()-interval '1 second'`;
          assert.equal(
            (await call("account", undefined, current)).json(),
            null,
          );
        },
      );
      await t.test(
        "payments off starts new channels with free offers and a spoken message, preserving saved prices",
        async () => {
          const previous = await readChannel("echo_fm");
          process.env.FANFOLD_PAYMENTS = "off";
          const created = await call("account/register", {
            ...registration,
            handle: "free_radio",
          });
          assert.equal(created.statusCode, 200, created.body);
          const fresh = created.json<Channel>();
          const { handle, page } = fresh;
          assert(page.offers.every((offer) => offer.enabled && !offer.amount));
          assert.deepEqual(await readChannel("echo_fm"), previous);
          const input = {
            kind: "message" as const,
            name: "Mira",
            message: "Thanks!",
            amount: 0,
          };
          const { seconds } = checkRequest(page, input);
          const show = buildRequest(
            {
              id: "sample",
              handle,
              created: "",
              status: "pending",
              input,
              seconds,
            },
            page,
          );
          assert.equal(
            show.stages.find((s) => s.mode === "win")?.announcement?.text,
            "Mira. Thanks!",
          );
          process.env.FANFOLD_PAYMENTS = "on";
          assert.deepEqual(await readChannel(handle), fresh);
          const next = await call("account/register", {
            ...registration,
            handle: "paid_radio",
          });
          assert.deepEqual(
            next.json<Channel>().page,
            defaultPage(registration.name),
          );
        },
      );
    } finally {
      await app.close();
      await sql.end();
    }
  },
);
