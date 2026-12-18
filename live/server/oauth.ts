import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Sql, TransactionSql } from "postgres";
import { z } from "zod";
import { Handle, PageSchema } from "../shared/channel.ts";
import {
  type OAuthAdapter,
  type OAuthProvider,
  type OAuthSettings,
  oauthProvider,
} from "../shared/oauth.ts";
import {
  cookie,
  current,
  insertAccount,
  requireChannel,
  sessionId,
  startSession,
} from "./accounts.ts";
import { sql } from "./db.ts";
import { oauthProviders } from "./oauthProviders.ts";
import { statsCallback } from "./platformStats.ts";

const base = "/api/oauth";
const ttl = 600;
const backTo = z
  .string()
  .regex(/^#partners(?:\/[a-zA-Z0-9_-]{1,64}){0,2}$/)
  .optional();
const start = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("login"), backTo }),
  z.strictObject({
    mode: z.literal("register"),
    handle: Handle,
    name: PageSchema.shape.name,
    backTo,
  }),
  z.strictObject({ mode: z.literal("link"), handle: Handle }),
]);
const finish = z.strictObject({
  state: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code: z.string().min(1).max(4096).nullable(),
});
const unlink = z.strictObject({ handle: Handle });
type Intent = z.infer<typeof start>;
type Adapters = Record<OAuthProvider, OAuthAdapter>;

function fail(statusCode: number, message: string): never {
  throw Object.assign(Error(message), { statusCode });
}
function hash(value: string) {
  return createHash("sha256").update(value).digest();
}

async function settings(
  db: Sql | TransactionSql,
  adapters: Adapters,
  actor: string | null,
): Promise<OAuthSettings> {
  const configured = {
    google: adapters.google.configured(),
    twitch: adapters.twitch.configured(),
    kick: adapters.kick.configured(),
  };
  if (!actor) return { actor, configured, linked: [], hasPassword: false };
  const [account] = await db`SELECT passwordless, ARRAY(
    SELECT provider FROM ff_oauth_identities WHERE handle=${actor}
  ) AS linked FROM ff_accounts WHERE handle=${actor}`;
  if (!account) fail(401, "Sign in again.");
  const linked = oauthProvider.options.filter((provider) =>
    account.linked.includes(provider),
  );
  return { actor, configured, linked, hasPassword: !account.passwordless };
}

// Serialize changes per account. Read methods only after taking the lock so
// simultaneous removals cannot leave a passwordless user without a login.
async function lockOwner(
  tx: TransactionSql,
  req: FastifyRequest,
  handle: string,
) {
  const [owner] = await tx`
    SELECT a.handle FROM ff_accounts a JOIN ff_creator_sessions s ON s.handle=a.handle
    WHERE a.handle=${handle} AND s.id=${sessionId(req)} AND s.expires>clock_timestamp()
    FOR NO KEY UPDATE OF a FOR SHARE OF s`;
  if (!owner) fail(403, "The signed-in account changed. Reload your profile.");
}

async function complete(
  req: FastifyRequest,
  provider: OAuthProvider,
  intent: Intent,
  subject: string,
) {
  if (typeof subject !== "string" || !subject.trim() || subject.length > 512)
    throw Error("Invalid identity.");
  const digest = hash(provider + ":" + subject);
  return sql.begin(async (tx) => {
    if (intent.mode === "login") {
      const [identity] = await tx`SELECT handle FROM ff_oauth_identities
        WHERE provider=${provider} AND subject_hash=${digest} FOR SHARE`;
      if (!identity) fail(401, "This sign-in method is not linked.");
      return startSession(tx, req, identity.handle);
    }
    const { handle } = intent;
    if (intent.mode === "register")
      await insertAccount(tx, handle, intent.name, null);
    else await lockOwner(tx, req, handle);
    const [saved] =
      await tx`INSERT INTO ff_oauth_identities(handle,provider,subject_hash)
      VALUES(${handle},${provider},${digest}) ON CONFLICT DO NOTHING RETURNING 1`;
    if (!saved) fail(409, "This sign-in method is already linked.");
    return intent.mode === "register" ? startSession(tx, req, handle) : null;
  });
}

// The cross-site callback cannot use SameSite=Strict cookies. Clear the query
// before finishing from this origin, without reflecting any provider input.
const page = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Returning to Fanfold</title>
<script defer src="/api/oauth/complete.js"></script>
</head><body><main>
<p role="status">Returning to Fanfold…</p>
<noscript>Enable JavaScript and try again.</noscript>
<a href="/">Back to Fanfold</a>
</main></body></html>`;

const script = `(async () => {
  let redirect = "#account/oauth/failed";
  try {
    const query = new URLSearchParams(location.search);
    const path = location.pathname;
    history.replaceState(null, "", path);
    if (!/^\\/api\\/oauth\\/(${oauthProvider.options.join("|")})\\/callback$/.test(path)) return;
    if (query.getAll("state").length !== 1) return;
    const state = query.get("state");
    const code = query.has("error") || query.getAll("code").length !== 1 ? null : query.get("code");
    const response = await fetch(path.replace(/callback$/, "finish"), {
      method: "POST", cache: "no-store", credentials: "same-origin", redirect: "error", referrerPolicy: "origin",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({state, code})
    });
    if (response.ok) {
      const data = await response.json();
      if (typeof data.redirect === "string" && data.redirect.startsWith("#")) redirect = data.redirect;
    }
  } finally { location.replace("/" + redirect); }
})();`;

export async function registerOAuth(
  app: FastifyInstance,
  origin: string,
  adapters: Adapters = oauthProviders,
) {
  await sql`CREATE TABLE IF NOT EXISTS ff_oauth_identities(
    handle text NOT NULL REFERENCES ff_accounts(handle) ON DELETE CASCADE,
    provider text NOT NULL, subject_hash bytea NOT NULL,
    PRIMARY KEY(provider,subject_hash), UNIQUE(handle,provider))`;
  await sql`CREATE TABLE IF NOT EXISTS ff_oauth_attempts(
    proof bytea PRIMARY KEY, intent jsonb NOT NULL,
    session_id bytea REFERENCES ff_creator_sessions(id) ON DELETE CASCADE,
    deadline timestamptz NOT NULL)`;
  await sql`CREATE INDEX IF NOT EXISTS ff_oauth_attempts_expiry ON ff_oauth_attempts(deadline)`;
  const purge = () =>
    sql`DELETE FROM ff_oauth_attempts WHERE deadline <= now()`;
  await purge();
  const timer = setInterval(() => {
    purge().catch(() => app.log.warn("Could not clear expired sign-ins."));
  }, 60000);
  timer.unref();
  app.addHook("onClose", async () => {
    clearInterval(timer);
  });

  app.get(base, async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return settings(sql, adapters, (await current(req))?.handle ?? null);
  });
  app.get(base + "/complete.js", async (_, reply) =>
    reply
      .header("Cache-Control", "no-store")
      .type("text/javascript; charset=utf-8")
      .send(script),
  );

  for (const provider of oauthProvider.options) {
    const adapter = adapters[provider];
    const path = base + "/" + provider;
    const redirectUri = origin + path + "/callback";
    const key = "ff_oauth_" + provider;
    const proof = (state: string, verifier: string) =>
      hash(provider + ":" + state + ":" + verifier);

    app.post(path + "/start", { bodyLimit: 2048 }, async (req, reply) => {
      const parsed = start.safeParse(req.body);
      if (!parsed.success)
        fail(400, "Check the account details and return page.");
      const intent = parsed.data;
      if (intent.mode === "link") {
        const { handle } = await requireChannel(req);
        if (handle !== intent.handle)
          fail(403, "The signed-in account changed. Reload your profile.");
        if ((await settings(sql, adapters, handle)).linked.includes(provider))
          fail(409, "This sign-in method is already linked.");
      } else {
        if (await current(req))
          fail(409, "Sign out first or link this method from your profile.");
        if (
          intent.mode === "register" &&
          (intent.handle === "demo" ||
            (await sql`SELECT 1 FROM ff_accounts WHERE handle=${intent.handle}`)
              .length)
        )
          fail(409, "This channel handle is already taken.");
      }
      if (!adapter.configured())
        fail(503, "This sign-in method is unavailable.");
      const state = randomBytes(32).toString("base64url");
      const verifier = randomBytes(48).toString("base64url");
      let url: string;
      try {
        url = adapter.authorization({ state, verifier, redirectUri });
      } catch {
        fail(503, "This sign-in method is unavailable.");
      }
      await sql`INSERT INTO ff_oauth_attempts(proof,intent,session_id,deadline)
        VALUES(${proof(state, verifier)},${sql.json(intent)},${intent.mode === "link" ? sessionId(req) : null},
        clock_timestamp()+${ttl}*interval '1 second')`;
      reply.header("Cache-Control", "private, no-store");
      reply.header(
        "Set-Cookie",
        `${key}=${verifier}; Path=${path}/finish; Max-Age=${ttl}; HttpOnly; SameSite=Strict${origin.startsWith("https:") ? "; Secure" : ""}`,
      );
      return { url };
    });

    app.get<{ Querystring: { state?: unknown } }>(
      path + "/callback",
      async (req, reply) => {
        const state = req.query.state;
        if (
          provider === "kick" &&
          typeof state === "string" &&
          /^stats-[\w-]{43}$/.test(state)
        )
          return statsCallback(reply);
        return reply
          .header("Cache-Control", "private, no-store")
          .header("Referrer-Policy", "no-referrer")
          .header(
            "Content-Security-Policy",
            "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
          )
          .type("text/html; charset=utf-8")
          .send(page);
      },
    );

    app.post(path + "/finish", { bodyLimit: 8192 }, async (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      const parsed = finish.safeParse(req.body);
      const verifier = req.headers.cookie
        ?.split(";")
        .map((c) => c.trim())
        .find((c) => c.startsWith(key + "="))
        ?.slice(key.length + 1);
      // If the proof expired, return signed-in users to their sign-in settings.
      const active = await current(req);
      const failed = {
        ok: false,
        redirect: active
          ? "#partners/list/link-failed"
          : "#account/oauth/failed",
      };
      if (!parsed.success || !verifier || !/^[\w-]{64}$/.test(verifier))
        return failed;
      const { state, code } = parsed.data;
      // Consume the attempt exactly once before contacting the provider.
      const [attempt] = await sql<
        { intent: Intent; session_id: Buffer | null }[]
      >`
        DELETE FROM ff_oauth_attempts WHERE proof=${proof(state, verifier)}
          AND deadline>clock_timestamp() RETURNING intent,session_id`;
      if (!attempt) return failed;
      const intent = attempt.intent;
      const link = intent.mode === "link";
      failed.redirect = link
        ? "#partners/list/link-failed"
        : "#account/oauth/failed";
      if (!code || !adapter.configured()) return failed;
      if (link) {
        const id = sessionId(req);
        if (
          active?.handle !== intent.handle ||
          !id ||
          !attempt.session_id?.equals(id)
        )
          return failed;
      } else if (active) return failed;
      try {
        const subject = await adapter.subject({ code, verifier, redirectUri });
        const token = await complete(req, provider, intent, subject);
        if (token) cookie(reply, token, origin);
        return {
          ok: true,
          redirect: link
            ? "#partners/list/logins"
            : (intent.backTo ?? "#channel"),
        };
      } catch {
        // Never log provider errors, codes or identity data.
        return failed;
      }
    });

    app.post(path + "/unlink", { bodyLimit: 1024 }, async (req) => {
      const body = unlink.safeParse(req.body);
      if (!body.success) fail(400, "Check the account handle.");
      const { handle } = await requireChannel(req);
      if (body.data.handle !== handle)
        fail(403, "The signed-in account changed. Reload your profile.");
      return sql.begin(async (tx) => {
        await lockOwner(tx, req, handle);
        const info = await settings(tx, adapters, handle);
        if (!info.linked.includes(provider))
          fail(409, "This sign-in method is not linked.");
        const linked = info.linked.filter((p) => p !== provider);
        if (!info.hasPassword && !linked.some((p) => info.configured[p]))
          fail(
            409,
            "Link another available sign-in method before removing this one.",
          );
        await tx`DELETE FROM ff_oauth_identities WHERE handle=${handle} AND provider=${provider}`;
        return { ...info, linked };
      });
    });
  }
}
