import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { Handle } from "../shared/channel.ts";
import {
  PlatformSnapshotSchema,
  type PlatformSnapshot,
  type Provider,
  type StatsSettings,
} from "../shared/platformStats.ts";
import { current, requireChannel } from "./accounts.ts";
import { sql } from "./db.ts";
import { kickAnalytics } from "./kickAnalytics.ts";
import { twitchAnalytics } from "./twitchAnalytics.ts";
import { youtubeAnalytics } from "./youtubeAnalytics.ts";

type AuthRequest = { verifier: string; redirectUri: string };
export type PlatformAdapter = {
  configured(): boolean;
  authorization(args: AuthRequest & { state: string }): string;
  fetch(args: AuthRequest & { code: string }): Promise<PlatformSnapshot>;
};

const providers = {
  youtube: youtubeAnalytics,
  twitch: twitchAnalytics,
  kick: kickAnalytics,
};
export function availableImports(
  adapters: Record<Provider, PlatformAdapter> = providers,
): StatsSettings["configured"] {
  return {
    youtube: adapters.youtube.configured(),
    twitch: adapters.twitch.configured(),
    kick: adapters.kick.configured(),
  };
}
const providerName = z.enum(["youtube", "twitch", "kick"]);
const actor = z.strictObject({ actor: Handle });
const removal = actor.extend({ fetchedAt: z.iso.datetime() });
const response = z.strictObject({
  state: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code: z.string().min(1).max(4096).nullable(),
});
const endpoint = "/api/partners/stats";
const kickCallback = "/api/oauth/kick/callback";
const maxAge = { youtube: 7 * 86400, twitch: 86400, kick: 86400 };
const challengeLifetime = 600;

function fail(statusCode: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode });
}
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) fail(400, "Invalid statistics request.");
  return result.data;
}
async function owner(req: FastifyRequest, expected: string) {
  const { handle } = await requireChannel(req);
  if (handle !== expected)
    fail(403, "The signed-in account changed. Reload your profile.");
  return handle;
}

function digest(state: string, verifier: string) {
  return createHash("sha256").update(state).update(verifier).digest();
}

// The first cross-site navigation has no Strict account cookie. The callback
// page loads a same-origin script and removes the query before a same-origin
// POST. No query parameter becomes HTML, a redirect target or a log message.
const callbackPage = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Returning to Fanfold</title>
<script defer src="/api/partners/stats/complete.js"></script>
</head><body><main>
<p role="status">Importing your private channel statistics…</p>
<noscript>Enable JavaScript and start again from Channel statistics.</noscript>
<a href="/#partners/list/stats">Back to channel statistics</a>
</main></body></html>`;
const callbackScript = `(async () => {
  let ok = false;
  try {
    const query = new URLSearchParams(location.search);
    const path = location.pathname;
    history.replaceState(null, "", path);
    const kick = path === "${kickCallback}";
    if (!kick && !/^\\/api\\/partners\\/stats\\/(youtube|twitch)\\/callback$/.test(path)) return;
    if (query.getAll("state").length !== 1) return;
    const raw = query.get("state");
    if (kick && !/^stats-[A-Za-z0-9_-]{43}$/.test(raw)) return;
    const state = kick ? raw.slice(6) : raw;
    const code = query.has("error") || query.getAll("code").length !== 1 ? null : query.get("code");
    const finish = kick ? "${endpoint}/kick/finish" : path.replace(/callback$/, "finish");
    const response = await fetch(finish, {
      method: "POST", cache: "no-store", credentials: "same-origin", redirect: "error", referrerPolicy: "origin",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({state, code})
    });
    ok = response.ok && (await response.json()).ok === true;
  } finally {
    location.replace("/#partners/list/" + (ok ? "connected" : "failed"));
  }
})();`;

// Kick uses the same registered callback as sign-in. The prefix selects
// this page only. The owner, verifier and one-time challenge are still
// checked independently by the statistics finish handler.
export function statsCallback(reply: FastifyReply) {
  return reply
    .header("Cache-Control", "private, no-store")
    .header("Referrer-Policy", "no-referrer")
    .header(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    )
    .type("text/html; charset=utf-8")
    .send(callbackPage);
}

async function sweep() {
  // A refresh can still be in progress when the preceding sample expires.
  await sql`UPDATE ff_private_platform_stats SET snapshot=NULL, fetched_at=NULL, expires_at=NULL
    WHERE expires_at <= now() AND deadline > now()`;
  await sql`UPDATE ff_private_platform_stats SET challenge=NULL, deadline=NULL
    WHERE deadline <= now() AND expires_at > now()`;
  await sql`DELETE FROM ff_private_platform_stats
    WHERE (expires_at IS NULL OR expires_at <= now())
      AND (deadline IS NULL OR deadline <= now())`;
}

export async function registerPlatformStats(
  app: FastifyInstance,
  origin: string,
  adapters: Record<Provider, PlatformAdapter> = providers,
) {
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('ff_private_platform_stats'))`;
    await tx`CREATE TABLE IF NOT EXISTS ff_private_platform_stats (
      handle text NOT NULL REFERENCES ff_accounts(handle) ON DELETE CASCADE,
      provider text NOT NULL CONSTRAINT ff_stats_provider_v2 CHECK (provider IN ('youtube','twitch','kick')),
      snapshot jsonb, fetched_at timestamptz, expires_at timestamptz,
      challenge bytea, deadline timestamptz,
      PRIMARY KEY (handle,provider),
      CHECK ((snapshot IS NULL)=(fetched_at IS NULL) AND (snapshot IS NULL)=(expires_at IS NULL)),
      CHECK ((challenge IS NULL)=(deadline IS NULL))
    )`;
    // Upgrade the original two-provider check once, retaining snapshots and
    // pending imports. Leave unrelated checks untouched.
    const [legacy] = await tx`SELECT 1 FROM pg_constraint
      WHERE conrelid='ff_private_platform_stats'::regclass
        AND conname='ff_private_platform_stats_provider_check' AND contype='c'`;
    if (legacy)
      await tx`ALTER TABLE ff_private_platform_stats
      DROP CONSTRAINT ff_private_platform_stats_provider_check,
      ADD CONSTRAINT ff_stats_provider_v2 CHECK (provider IN ('youtube','twitch','kick'))`;
  });
  await sweep();
  let sweeping: Promise<void> | undefined;
  const timer = setInterval(() => {
    sweeping ??= sweep()
      .catch(() => {
        app.log.warn("Could not purge expired channel statistics.");
      })
      .finally(() => {
        sweeping = undefined;
      });
  }, 60000);
  timer.unref();
  app.addHook("onClose", async () => {
    clearInterval(timer);
    await sweeping;
  });

  app.get(endpoint, async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const { handle } = await requireChannel(req);
    const rows = await sql<
      {
        snapshot: PlatformSnapshot;
        fetched_at: Date;
        expires_at: Date;
      }[]
    >`SELECT snapshot, fetched_at, expires_at FROM ff_private_platform_stats
       WHERE handle=${handle} AND expires_at > clock_timestamp() ORDER BY provider`;
    return {
      actor: handle,
      configured: availableImports(adapters),
      records: rows.map((row) => ({
        snapshot: PlatformSnapshotSchema.parse(row.snapshot),
        fetchedAt: row.fetched_at.toISOString(),
        expiresAt: row.expires_at.toISOString(),
        shared: false,
      })),
    } satisfies StatsSettings;
  });

  app.get(endpoint + "/complete.js", async (_, reply) => {
    return reply
      .type("text/javascript; charset=utf-8")
      .header("Cache-Control", "no-store")
      .send(callbackScript);
  });

  for (const provider of providerName.options) {
    const adapter = adapters[provider];
    const path = endpoint + "/" + provider;
    const redirectUri =
      origin + (provider === "kick" ? kickCallback : path + "/callback");
    const key = "ff_stats_" + provider;
    const secure = origin.startsWith("https:") ? "; Secure" : "";
    const cookieSuffix =
      "; Path=" + path + "/finish; HttpOnly; SameSite=Strict" + secure;
    app.post(path + "/start", { bodyLimit: 1024 }, async (req, reply) => {
      const handle = await owner(req, parse(actor, req.body).actor);
      if (!adapter.configured())
        fail(503, "This statistics provider is not configured on this server.");
      const state = randomBytes(32).toString("base64url");
      const verifier = randomBytes(48).toString("base64url");
      let url: string;
      try {
        url = adapter.authorization({
          state: provider === "kick" ? "stats-" + state : state,
          verifier,
          redirectUri,
        });
      } catch {
        fail(503, "Could not start this channel import.");
      }
      // Keep the verifier only in the initiating browser. A new request by
      // this owner invalidates the previous callback, even mid-import.
      await sql`INSERT INTO ff_private_platform_stats (handle,provider,challenge,deadline)
        VALUES (${handle},${provider},${digest(state, verifier)},clock_timestamp()+${challengeLifetime}*interval '1 second')
        ON CONFLICT (handle,provider) DO UPDATE SET challenge=EXCLUDED.challenge, deadline=EXCLUDED.deadline`;
      reply.header(
        "Set-Cookie",
        key + "=" + verifier + "; Max-Age=" + challengeLifetime + cookieSuffix,
      );
      reply.header("Cache-Control", "private, no-store");
      return { url };
    });

    if (provider !== "kick")
      app.get(path + "/callback", async (_, reply) => statsCallback(reply));

    app.post(path + "/finish", { bodyLimit: 8192 }, async (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      const { handle } = await requireChannel(req);
      const { code, state } = parse(response, req.body);
      const verifier = req.headers.cookie
        ?.split(";")
        .map((c) => c.trim())
        .find((c) => c.startsWith(key + "="))
        ?.slice(key.length + 1);
      if (!verifier || !/^[\w-]{64}$/.test(verifier)) return { ok: false };
      // Claim once before contacting the provider. Do not hold a database
      // connection during the exchange or block account deletion.
      const claim = randomBytes(32);
      const [claimed] =
        await sql`UPDATE ff_private_platform_stats SET challenge=${claim}
        WHERE handle=${handle} AND provider=${provider} AND deadline>clock_timestamp()
          AND challenge=${digest(state, verifier)} RETURNING 1`;
      if (!claimed) return { ok: false };
      let saved = false;
      try {
        if (!code || !adapter.configured()) return { ok: false };
        const snapshot = PlatformSnapshotSchema.parse(
          await adapter.fetch({ code, verifier, redirectUri }),
        );
        if (
          snapshot.provider !== provider ||
          (await current(req))?.handle !== handle
        )
          return { ok: false };
        // An intervening delete or a more recent connection invalidates
        // this claim. Never recreate the row in a finish callback.
        const [row] =
          await sql`UPDATE ff_private_platform_stats SET snapshot=${sql.json(snapshot)},
          fetched_at=date_trunc('milliseconds',statement_timestamp()),
          expires_at=date_trunc('milliseconds',statement_timestamp())+${maxAge[provider]}*interval '1 second', challenge=NULL,deadline=NULL
          WHERE handle=${handle} AND provider=${provider} AND challenge=${claim}
            AND deadline>clock_timestamp() RETURNING 1`;
        saved = !!row;
        return { ok: saved };
      } catch {
        // OAuth errors can contain identifiers and provider credentials.
        return { ok: false };
      } finally {
        if (!saved)
          await sql`UPDATE ff_private_platform_stats SET challenge=NULL,deadline=NULL
          WHERE handle=${handle} AND provider=${provider} AND challenge=${claim}`;
      }
    });

    app.post(path + "/delete", { bodyLimit: 1024 }, async (req) => {
      const body = parse(removal, req.body);
      const handle = await owner(req, body.actor);
      const [deleted] = await sql`DELETE FROM ff_private_platform_stats
        WHERE handle=${handle} AND provider=${provider} AND fetched_at=${body.fetchedAt} RETURNING 1`;
      if (!deleted) fail(409, "The snapshot changed. Reload your profile.");
      return { ok: true };
    });
  }
}
