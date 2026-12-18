import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import Fastify from "fastify";
import type { PlatformAdapter } from "../server/platformStats.ts";
import type {
  PlatformSnapshot,
  Provider,
  StatsSettings,
} from "../shared/platformStats.ts";

const pg = ["pg_ctl", "initdb"].every(
  (cmd) => spawnSync(cmd, ["--version"]).status === 0,
);
const samples: Record<Provider, PlatformSnapshot> = {
  youtube: {
    provider: "youtube",
    channelId: "yt-123",
    name: "Private studio",
    url: "https://www.youtube.com/channel/yt-123",
    startDate: "2026-03-01",
    endDate: "2026-03-28",
    demographics: [
      { ageGroup: "age25-34", gender: "female", viewerPercentage: 24.51 },
    ],
    countries: [{ country: "DE", views: 410 }],
  },
  twitch: {
    provider: "twitch",
    channelId: "tw-321",
    name: "Private studio",
    url: "https://www.twitch.tv/test",
    followers: 42,
    live: null,
  },
  kick: {
    provider: "kick",
    channelId: "204",
    name: "private-studio",
    url: "https://kick.com/private-studio",
    activeSubscribers: 65,
    live: { viewers: 103, category: "Music", language: "en" },
  },
};

function barrier() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, wait };
}

test("Private platform imports", { skip: !pg }, async (t) => {
  const dir = mkdtempSync("/tmp/ff-platform-");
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
  const { sql } = await import("../server/db.ts");
  const { registerAccounts } = await import("../server/accounts.ts");
  const { registerPlatformStats } = await import("../server/platformStats.ts");

  const app = Fastify();
  const origin = "https://fanfold.example";
  const base = "/api/partners/stats";
  const configured = { youtube: true, twitch: false, kick: true };
  const kickCallback = "/api/oauth/kick/callback";
  const reached = barrier(),
    resume = barrier();
  let requests = 0;
  function adapter(provider: Provider): PlatformAdapter {
    const callback =
      origin +
      (provider === "kick"
        ? kickCallback
        : base + "/" + provider + "/callback");
    return {
      configured: () => configured[provider],
      authorization: ({ state, redirectUri }) => {
        assert.equal(redirectUri, callback);
        return "https://provider.example/?state=" + state;
      },
      async fetch({ code, verifier, redirectUri }) {
        requests++;
        assert.equal(verifier.length, 64);
        assert.equal(redirectUri, callback);
        if (code === "drop") throw Error("provider diagnostics");
        if (code === "wrong-service") return samples.twitch;
        if (code === "slow") {
          reached.open();
          await resume.wait;
        }
        return samples[provider];
      },
    };
  }
  const adapters = {
    youtube: adapter("youtube"),
    twitch: adapter("twitch"),
    kick: adapter("kick"),
  };
  const register = async (handle: string) => {
    const res = await app.inject({
      url: "/api/account/register",
      method: "POST",
      payload: { handle, name: handle, password: randomUUID() },
    });
    assert.equal(res.statusCode, 200, res.body);
    return String(res.headers["set-cookie"]).split(";")[0];
  };
  const call = (suffix: string, cookie: string, payload?: object) =>
    app.inject({
      method: payload ? "POST" : "GET",
      url: base + suffix,
      payload,
      headers: { cookie },
    });
  const actor = "creator";
  try {
    await registerAccounts(app);
    await registerPlatformStats(app, origin, adapters);
    const creator = await register(actor),
      other = await register("other");
    const settings = async (cookie = creator) =>
      (await call("", cookie)).json<StatsSettings>();
    async function begin(provider: Provider = "youtube") {
      const res = await call("/" + provider + "/start", creator, { actor });
      assert.equal(res.statusCode, 200, res.body);
      const header = String(res.headers["set-cookie"]);
      assert.match(header, /HttpOnly; SameSite=Strict; Secure/);
      assert.match(header, /Max-Age=600;/);
      assert(header.includes("Path=" + base + "/" + provider + "/finish;"));
      const proof = header.split(";")[0];
      const raw = new URL(res.json().url).searchParams.get("state");
      assert(raw);
      if (provider === "kick") assert.match(raw, /^stats-[\w-]{43}$/);
      const state = provider === "kick" ? raw.slice(6) : raw;
      assert(!res.body.includes(proof.split("=")[1]));
      return {
        state,
        proof,
        finish: async (
          code: string | null = "authorized",
          session = creator,
          cookie = proof,
        ) =>
          (
            await call("/" + provider + "/finish", session + "; " + cookie, {
              code,
              state,
            })
          ).json<{ ok: boolean }>(),
      };
    }

    await t.test(
      "each provider is independently configured and only the account owner may connect",
      async () => {
        assert.equal((await call("", "")).statusCode, 401);
        assert.equal(
          (await call("/youtube/start", other, { actor })).statusCode,
          403,
        );
        assert.equal(
          (await call("/youtube/start", creator, { actor, shared: true }))
            .statusCode,
          400,
        );
        assert.equal(
          (await call("/twitch/start", creator, { actor })).statusCode,
          503,
        );
        assert.deepEqual(await settings(), { actor, configured, records: [] });
      },
    );
    await t.test(
      "cross-site callback returns an inert page that finishes via same-origin JSON",
      async () => {
        const page = await call(
          "/youtube/callback?state=return-state&code=sample-value",
          "",
        );
        assert.equal(page.statusCode, 200);
        assert.equal(page.headers["referrer-policy"], "no-referrer");
        assert.equal(page.headers["cache-control"], "private, no-store");
        assert.match(page.body, /complete\.js/);
        assert.doesNotMatch(page.body, /sample-value|return-state/);
        const script = await call("/complete.js", "");
        async function navigate(
          search: string,
          provider: "youtube" | "kick" = "youtube",
        ) {
          const pathname =
            provider === "kick" ? kickCallback : base + "/youtube/callback";
          let redirected = "";
          let stripped = false;
          let body: unknown;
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
              replaceState(_: null, __: string, path: string) {
                assert.equal(path, pathname);
                stripped = true;
              },
            },
            async fetch(path: string, options: RequestInit) {
              assert(stripped);
              assert.equal(path, base + "/" + provider + "/finish");
              assert.equal(options.method, "POST");
              assert.equal(options.credentials, "same-origin");
              assert.equal(
                new Headers(options.headers).get("Content-Type"),
                "application/json",
              );
              const payload = JSON.parse(String(options.body));
              body = payload;
              return Response.json({ ok: !!payload.code });
            },
          });
          assert(stripped);
          return { redirected, body };
        }
        assert.deepEqual(await navigate("?state=a&code=b"), {
          redirected: "/#partners/list/connected",
          body: { state: "a", code: "b" },
        });
        assert.deepEqual(await navigate("?state=a&error=access_denied"), {
          redirected: "/#partners/list/failed",
          body: { state: "a", code: null },
        });
        assert.deepEqual(await navigate("?state=a&state=b&code=c"), {
          redirected: "/#partners/list/failed",
          body: undefined,
        });
        const kickState = "b".repeat(43);
        assert.deepEqual(
          await navigate("?state=stats-" + kickState + "&code=k", "kick"),
          {
            redirected: "/#partners/list/connected",
            body: { state: kickState, code: "k" },
          },
        );
        assert.deepEqual(
          await navigate("?state=" + kickState + "&code=k", "kick"),
          {
            redirected: "/#partners/list/failed",
            body: undefined,
          },
        );
        assert.equal(requests, 0);
      },
    );
    await t.test(
      "only the correct browser and account can finish the latest attempt, once",
      async () => {
        const old = await begin();
        const attempt = await begin();
        assert.notEqual(old.state, attempt.state);
        assert.notEqual(old.proof, attempt.proof);
        assert.deepEqual(await old.finish(), { ok: false });
        assert.deepEqual(await attempt.finish("authorized", other), {
          ok: false,
        });
        assert.deepEqual(
          await attempt.finish("authorized", creator, old.proof),
          { ok: false },
        );
        assert.deepEqual(await attempt.finish("authorized", creator, ""), {
          ok: false,
        });
        assert.equal(requests, 0);
        const results = await Promise.all([attempt.finish(), attempt.finish()]);
        assert.equal(results.filter((r) => r.ok).length, 1);
        assert.equal(requests, 1);
        const [row] = (await settings()).records;
        assert.deepEqual(row.snapshot, samples.youtube);
        assert.equal(row.shared, false);
        assert.equal(
          Date.parse(row.expiresAt) - Date.parse(row.fetchedAt),
          7 * 86400000,
        );
        assert.deepEqual((await settings(other)).records, []);
        const channel = await app.inject({ url: "/api/channel/creator" });
        assert.equal(channel.statusCode, 200);
        assert.doesNotMatch(
          channel.body,
          /Private studio|demographics|viewerPercentage/,
        );
        const [stored] =
          await sql`SELECT * FROM ff_private_platform_stats WHERE handle='creator'`;
        assert.equal(stored.challenge, null);
        assert.equal(stored.deadline, null);
        assert(!JSON.stringify(stored).includes(attempt.state));
        assert(!JSON.stringify(stored).includes(attempt.proof.split("=")[1]));
      },
    );
    await t.test(
      "a denied, unsuccessful or mismatched refresh keeps the last snapshot private and unchanged",
      async () => {
        const previous = await settings();
        for (const value of [null, "drop", "wrong-service"]) {
          const attempt = await begin();
          assert.deepEqual(await attempt.finish(value), { ok: false });
          assert.deepEqual(await attempt.finish(), { ok: false });
          assert.deepEqual(await settings(), previous);
        }
      },
    );
    await t.test(
      "Twitch and YouTube are independent imports, with different expiry times",
      async () => {
        configured.twitch = true;
        const attempt = await begin("twitch");
        assert.deepEqual(await attempt.finish(), { ok: true });
        const [row, youtube] = (await settings()).records;
        assert.deepEqual(row.snapshot, samples.twitch);
        assert.equal(
          Date.parse(row.expiresAt) - Date.parse(row.fetchedAt),
          86400000,
        );
        assert.deepEqual(youtube.snapshot, samples.youtube);
      },
    );
    await t.test(
      "upgrading the original constraint keeps old snapshots and permits private Kick imports",
      async () => {
        const before = await settings();
        await sql`ALTER TABLE ff_private_platform_stats
          DROP CONSTRAINT ff_stats_provider_v2,
          ADD CHECK (provider IN ('youtube','twitch'))`;
        const restarted = Fastify();
        try {
          await registerPlatformStats(restarted, origin, adapters);
        } finally {
          await restarted.close();
        }
        assert.deepEqual(await settings(), before);
        await assert.rejects(
          sql`INSERT INTO ff_private_platform_stats (handle, provider) VALUES (${actor},'unknown')`,
          { code: "23514" },
        );
        assert.equal((await call("/kick/callback", "")).statusCode, 404);
        const attempt = await begin("kick");
        assert.deepEqual(await attempt.finish("authorized", other), {
          ok: false,
        });
        assert.deepEqual(await attempt.finish(), { ok: true });
        assert.deepEqual(await attempt.finish(), { ok: false });
        const [row, ...others] = (await settings()).records;
        assert.deepEqual(row.snapshot, samples.kick);
        assert.equal(row.shared, false);
        assert.equal(
          Date.parse(row.expiresAt) - Date.parse(row.fetchedAt),
          86400000,
        );
        assert.deepEqual(others, before.records);
        assert.deepEqual((await settings(other)).records, []);
        assert.doesNotMatch(
          (await app.inject({ url: "/api/channel/creator" })).body,
          /activeSubscribers|private-studio/,
        );
        const deleted = await call("/kick/delete", creator, {
          actor,
          fetchedAt: row.fetchedAt,
        });
        assert.equal(deleted.statusCode, 200);
        assert.deepEqual(await settings(), before);
      },
    );
    await t.test(
      "deleting an exact snapshot wins over a refresh already in flight",
      async () => {
        const drop = (cookie: string, fetchedAt: string) =>
          call("/youtube/delete", cookie, { actor, fetchedAt });
        const previous = (await settings()).records[1];
        assert.equal((await drop(other, previous.fetchedAt)).statusCode, 403);
        assert.equal(
          (await drop(creator, new Date(0).toISOString())).statusCode,
          409,
        );
        const refresh = await begin();
        const pending = refresh.finish("slow");
        await Promise.race([
          reached.wait,
          pending.then(() =>
            assert.fail("Import completed before the mock responded"),
          ),
        ]);
        try {
          assert.deepEqual((await drop(creator, previous.fetchedAt)).json(), {
            ok: true,
          });
        } finally {
          resume.open();
        }
        assert.deepEqual(await pending, { ok: false });
        assert.deepEqual(
          (await settings()).records.map((row) => row.snapshot.provider),
          ["twitch"],
        );
      },
    );
    await t.test(
      "expired attempts and snapshots are unavailable and purged on startup",
      async () => {
        const expired = await begin();
        await sql`UPDATE ff_private_platform_stats SET deadline=now()-interval '1 second' WHERE provider='youtube'`;
        await sql`UPDATE ff_private_platform_stats SET expires_at=now()-interval '1 second' WHERE provider='twitch'`;
        assert.deepEqual(await expired.finish(), { ok: false });
        assert.deepEqual((await settings()).records, []);
        const restarted = Fastify();
        try {
          await registerPlatformStats(restarted, origin, adapters);
          assert.equal(
            (await sql`SELECT 1 FROM ff_private_platform_stats`).length,
            0,
          );
        } finally {
          await restarted.close();
        }
      },
    );
  } finally {
    resume.open();
    await app.close();
    await sql.end();
  }
});
