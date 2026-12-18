import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import Fastify from "fastify";
import type { Channel } from "../shared/channel.ts";
import type {
  OAuthAdapter,
  OAuthProvider,
  OAuthSettings,
} from "../shared/oauth.ts";

const pg = ["pg_ctl", "initdb"].every(
  (name) => spawnSync(name, ["--version"]).status === 0,
);
const origin = "https://fanfold.example";
const base = "/api/oauth";
const signup = {
  mode: "register",
  handle: "mixer",
  name: "The Mixing Desk",
  backTo: "#partners/list",
};
const login = { mode: "login", backTo: "#partners" };
const link = (handle: string) => ({ mode: "link", handle });
const configured = { google: true, twitch: true, kick: false };
const oauth = (provider: OAuthProvider, route: string) =>
  base + "/" + provider + "/" + route;

function cookieOf(headers: Record<string, unknown>, path: string) {
  const cookies = [headers["set-cookie"]].flat().map(String);
  const set = cookies.find(
    (c) => c.includes("Path=" + path + ";") && !c.includes("Max-Age=0;"),
  );
  assert(set, "Missing cookie for " + path);
  assert.match(set, /HttpOnly/);
  assert.match(set, /SameSite=Strict/);
  assert.match(set, /Secure/);
  return set.split(";")[0];
}

test(
  "Provider sign-in on an isolated PostgreSQL cluster",
  { skip: !pg },
  async (t) => {
    const dir = mkdtempSync("/tmp/ff-oauth-");
    const ctl = (...args: string[]) =>
      execFileSync("pg_ctl", ["-D", dir + "/db", ...args]);
    let running = false;
    t.after(() => {
      try {
        if (running) ctl("-m", "fast", "stop");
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
    ctl("-l", dir + "/log", "-o", "-h '' -k " + dir, "start");
    running = true;
    process.env.DATABASE_URL = "postgres://ff@localhost/postgres?host=" + dir;
    process.env.FANFOLD_ORIGIN = origin;
    process.env.FANFOLD_PAYMENTS = "off";
    const network = t.mock.method(globalThis, "fetch", async () =>
      Response.error(),
    );
    const { sql } = await import("../server/db.ts");
    const app = Fastify();
    try {
      const { registerAccounts } = await import("../server/accounts.ts");
      const { registerOAuth } = await import("../server/oauth.ts");
      await registerAccounts(app);
      async function call(
        url: string,
        cookie = "",
        payload?: object,
        status: number | number[] = 200,
      ) {
        const res = await app.inject({
          method: payload ? "POST" : "GET",
          url,
          payload,
          headers: { cookie },
        });
        assert(
          [status].flat().includes(res.statusCode),
          url + " returned " + res.statusCode + " · " + res.body.slice(0, 250),
        );
        return res;
      }
      const settings = async (cookie = "") =>
        (await call(base, cookie)).json<OAuthSettings>();
      const current = async (cookie: string) =>
        (await call("/api/account", cookie)).json<Channel | null>();

      let exchanges = 0;
      const adapter = (provider: OAuthProvider): OAuthAdapter => ({
        configured: () => configured[provider],
        authorization({ state, redirectUri }) {
          assert.equal(redirectUri, origin + oauth(provider, "callback"));
          return "https://" + provider + ".example/authorize?state=" + state;
        },
        async subject({ code, redirectUri }) {
          exchanges++;
          assert.equal(redirectUri, origin + oauth(provider, "callback"));
          if (code === "outage") throw Error("private provider diagnostic");
          // Separate provider namespaces may return exactly the same subject.
          return "fixture-subject-" + code;
        },
      });
      await registerOAuth(app, origin, {
        google: adapter("google"),
        twitch: adapter("twitch"),
        kick: adapter("kick"),
      });
      const passwordAccount = {
        handle: "echo",
        name: "Friday Echo",
        password: randomUUID(),
      };
      const registered = await call(
        "/api/account/register",
        "",
        passwordAccount,
      );
      const owner = cookieOf(registered.headers, "/api");
      assert.equal((await current(owner))?.handle, passwordAccount.handle);
      async function begin(
        provider: OAuthProvider,
        payload: object,
        session = "",
      ) {
        const finishPath = oauth(provider, "finish");
        const start = await call(oauth(provider, "start"), session, payload);
        assert.match(String(start.headers["cache-control"]), /no-store/);
        const proof = cookieOf(start.headers, finishPath);
        const authorize = new URL(start.json().url);
        assert.equal(authorize.hostname, provider + ".example");
        const state = authorize.searchParams.get("state");
        assert(state);
        return async (code: string | null, cookie = session) => {
          const result = await call(
            finishPath,
            [cookie, proof].filter(Boolean).join("; "),
            { state, code },
          );
          assert.match(String(result.headers["cache-control"]), /no-store/);
          assert.doesNotMatch(
            result.body,
            /fixture-subject|provider diagnostic/,
          );
          return result;
        };
      }
      const unlink = (
        provider: OAuthProvider,
        handle: string,
        session: string,
        status: number | number[] = 200,
      ) => call(oauth(provider, "unlink"), session, { handle }, status);
      const signedIn = async (
        finish: Awaited<ReturnType<typeof begin>>,
        code: string,
        expectedHandle: string,
        redirect: string,
      ) => {
        const result = await finish(code);
        assert.deepEqual(result.json(), { ok: true, redirect });
        const cookie = cookieOf(result.headers, "/api");
        const channel = await current(cookie);
        assert(channel);
        assert.equal(channel.handle, expectedHandle);
        return { cookie, channel };
      };

      await t.test(
        "Login options are public, linked methods belong to the signed-in account",
        async () => {
          assert.deepEqual(await settings(), {
            actor: null,
            configured,
            linked: [],
            hasPassword: false,
          });
          assert.deepEqual(await settings(owner), {
            actor: "echo",
            configured,
            linked: [],
            hasPassword: true,
          });
          const start = oauth("google", "start");
          await call(oauth("kick", "start"), "", login, 503);
          await call(start, "", { ...signup, handle: "DEMO" }, 409);
          await call(start, "", { ...signup, handle: "echo" }, 409);
          await call(start, "", { ...signup, name: "" }, 400);
          await call(start, "", { ...login, handle: "echo" }, 400);
          await call(
            start,
            "",
            { ...login, backTo: "https://other.example" },
            400,
          );
          await call(start, "", link("echo"), 401);
          await call(start, owner, link("other"), 403);
          await call(start, owner, login, 409);
          await call(start, owner, signup, 409);
          await unlink("google", "echo", "", 401);
          await unlink("twitch", "other", owner, 403);
          assert.equal(exchanges, 0);
        },
      );

      await t.test(
        "The callback removes provider parameters before finishing in the same browser",
        async () => {
          const pathname = oauth("google", "callback");
          const page = await call(
            pathname + "?state=test-state&code=test-code",
          );
          assert.equal(page.headers["referrer-policy"], "no-referrer");
          assert.match(String(page.headers["cache-control"]), /no-store/);
          assert.match(page.body, /complete\.js/);
          assert.doesNotMatch(page.body, /test-state|test-code/);
          const script = await call(base + "/complete.js");
          async function navigate(search: string) {
            let stripped = false;
            let redirected = "";
            let submitted: unknown;
            await runInNewContext(script.body, {
              URLSearchParams,
              location: {
                pathname,
                search,
                replace(path: string) {
                  redirected = path;
                },
              },
              history: {
                replaceState(_data: unknown, _title: string, path: string) {
                  assert.equal(path, pathname);
                  stripped = true;
                },
              },
              async fetch(url: string, options: RequestInit) {
                assert(stripped);
                assert.equal(url, oauth("google", "finish"));
                assert.equal(options.method, "POST");
                assert.equal(options.credentials, "same-origin");
                const body = JSON.parse(String(options.body));
                submitted = body;
                return Response.json({
                  ok: !!body.code,
                  redirect: body.code ? login.backTo : "#account/oauth/failed",
                });
              },
            });
            assert(stripped);
            return { redirected, submitted };
          }
          assert.deepEqual(await navigate("?state=test-state&code=test-code"), {
            redirected: "/" + login.backTo,
            submitted: { state: "test-state", code: "test-code" },
          });
          assert.deepEqual(
            (await navigate("?state=test-state&error=access_denied")).submitted,
            {
              state: "test-state",
              code: null,
            },
          );
        },
      );

      await t.test(
        "Kick returns login and private statistics to separate completion pages",
        async () => {
          const path = oauth("kick", "callback");
          const signIn = await call(path);
          const stats = await call(path + "?state=stats-" + "a".repeat(43));
          assert.match(signIn.body, /\/api\/oauth\/complete\.js/);
          assert.match(stats.body, /\/api\/partners\/stats\/complete\.js/);
        },
      );
      await t.test(
        "Cancelled, expired, unavailable and unregistered sign-ins create no account",
        async () => {
          const declined = await begin("google", signup);
          assert.equal((await declined(null)).json().ok, false);
          const expired = await begin("google", signup);
          await sql`UPDATE ff_oauth_attempts SET deadline=now()-interval '1 second'`;
          assert.equal((await expired("late")).json().ok, false);
          assert.equal(exchanges, 0);
          const failed = await begin("google", signup);
          assert.deepEqual((await failed("outage")).json(), {
            ok: false,
            redirect: "#account/oauth/failed",
          });
          const unknown = await begin("google", login);
          assert.equal((await unknown("unknown")).json().ok, false);
          assert.equal((await sql`SELECT 1 FROM ff_accounts`).length, 1);
          assert.equal(
            (await sql`SELECT 1 FROM ff_oauth_identities`).length,
            0,
          );
          assert.equal(
            (await sql`SELECT 1 FROM ff_creator_sessions`).length,
            1,
          );
        },
      );

      await t.test(
        "Registration returns to the sponsor board and a later provider login opens the original channel",
        async () => {
          const register = await begin("google", signup);
          const { cookie, channel } = await signedIn(
            register,
            "mixer",
            signup.handle,
            signup.backTo,
          );
          assert.equal(channel.page.name, signup.name);
          assert(channel.page.offers.every((o) => o.amount === 0));
          assert.deepEqual(await settings(cookie), {
            actor: signup.handle,
            configured,
            linked: ["google"],
            hasPassword: false,
          });
          const page = await call("/api/channel/" + signup.handle);
          assert.deepEqual(page.json(), channel);
          assert.doesNotMatch(
            page.body,
            /fixture-subject|subject_hash|passwordless/,
          );
          const rows =
            await sql`SELECT * FROM ff_oauth_identities WHERE handle=${signup.handle}`;
          assert.equal(rows.length, 1);
          assert.doesNotMatch(
            JSON.stringify(rows),
            /fixture-subject|access_token|refresh_token|email/,
          );
          assert.equal(rows[0].provider, "google");
          assert.equal(rows[0].subject_hash.length, 32);
          const changed = await begin("twitch", link("echo"), owner);
          assert.deepEqual((await changed("changed", cookie)).json(), {
            ok: false,
            redirect: "#partners/list/link-failed",
          });
          assert.deepEqual((await settings(owner)).linked, []);
          assert.deepEqual((await settings(cookie)).linked, ["google"]);
          await unlink("google", signup.handle, cookie, 409);
          await call("/api/account/logout", cookie, {});
          assert.equal(await current(cookie), null);
          const again = await signedIn(
            await begin("google", login),
            "mixer",
            signup.handle,
            login.backTo,
          );
          assert.deepEqual(again.channel, channel);
          assert.notEqual(again.cookie, cookie);
          await call(
            oauth("google", "start"),
            again.cookie,
            link(signup.handle),
            409,
          );
        },
      );

      await t.test(
        "A password account can add a provider, sign in with it, and remove it without losing password login",
        async () => {
          const started = await begin("google", link("echo"), owner);
          assert.equal((await started("mixer")).json().ok, false);
          assert.deepEqual((await settings(owner)).linked, []);
          const connect = await begin("twitch", link("echo"), owner);
          assert.deepEqual((await connect("mixer")).json(), {
            ok: true,
            redirect: "#partners/list/logins",
          });
          assert.deepEqual(await settings(owner), {
            actor: "echo",
            configured,
            hasPassword: true,
            linked: ["twitch"],
          });
          const { cookie } = await signedIn(
            await begin("twitch", login),
            "mixer",
            "echo",
            login.backTo,
          );
          const removed = await unlink("twitch", "echo", cookie);
          assert.deepEqual(removed.json(), {
            actor: "echo",
            configured,
            hasPassword: true,
            linked: [],
          });
          const after = await begin("twitch", login);
          assert.equal((await after("mixer")).json().ok, false);
          const passwordLogin = await call("/api/account/login", "", {
            handle: "echo",
            password: passwordAccount.password,
          });
          assert.equal(passwordLogin.json().handle, "echo");
        },
      );

      await t.test(
        "Simultaneous unlink requests preserve a usable sign-in for a passwordless account",
        async () => {
          const { cookie } = await signedIn(
            await begin("google", login),
            "mixer",
            signup.handle,
            login.backTo,
          );
          const attach = await begin("twitch", link(signup.handle), cookie);
          assert.equal((await attach("second")).json().ok, true);
          const linked = (await settings(cookie)).linked;
          assert.deepEqual(linked.sort(), ["google", "twitch"]);
          configured.twitch = false;
          try {
            await unlink("google", signup.handle, cookie, 409);
          } finally {
            configured.twitch = true;
          }
          const results = await Promise.all(
            linked.map((provider) =>
              unlink(provider, signup.handle, cookie, [200, 409]),
            ),
          );
          assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409]);
          const remaining = (await settings(cookie)).linked;
          assert.equal(remaining.length, 1);
          const code = remaining[0] === "google" ? "mixer" : "second";
          await signedIn(
            await begin(remaining[0], login),
            code,
            signup.handle,
            login.backTo,
          );
        },
      );

      await t.test(
        "Two callback events for the same consent only complete one account registration",
        async () => {
          const finish = await begin("twitch", {
            mode: "register",
            handle: "keys",
            name: "Keys",
          });
          const before = exchanges;
          const responses = await Promise.all([finish("keys"), finish("keys")]);
          assert.equal(exchanges, before + 1);
          assert.deepEqual(responses.map((r) => r.json().ok).sort(), [
            false,
            true,
          ]);
          assert.equal(
            responses.find((r) => r.json().ok)?.json().redirect,
            "#channel",
          );
        },
      );
      await t.test(
        "Concurrent registrations of the same provider identity leave one channel and one login",
        async () => {
          const before = (await sql`SELECT 1 FROM ff_creator_sessions`).length;
          const first = await begin("google", {
            ...signup,
            handle: "keyboard",
          });
          const second = await begin("google", { ...signup, handle: "guitar" });
          const results = await Promise.all([first("duet"), second("duet")]);
          assert.deepEqual(results.map((r) => r.json().ok).sort(), [
            false,
            true,
          ]);
          const [winner] = results.filter((r) => r.json().ok);
          const accounts =
            await sql`SELECT handle FROM ff_accounts WHERE handle IN ('keyboard', 'guitar')`;
          assert.equal(accounts.length, 1);
          assert.equal(
            (await current(cookieOf(winner.headers, "/api")))?.handle,
            accounts[0].handle,
          );
          assert.equal(
            (await sql`SELECT 1 FROM ff_creator_sessions`).length,
            before + 1,
          );
        },
      );

      assert.equal(network.mock.callCount(), 0);
    } finally {
      await app.close();
      await sql.end();
    }
  },
);
