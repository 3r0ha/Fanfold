import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { kickAnalytics as kick } from "../server/kickAnalytics.ts";

const authorization = {
  state: `stats-${"s".repeat(43)}`,
  redirectUri: "https://example.test/api/oauth/kick/callback",
  verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
};
const consent = { ...authorization, code: "test-code" };
const oauth = "https://id.kick.com/oauth";
const channels = "https://api.kick.com/public/v1/channels";
const channel = {
  broadcaster_user_id: 929,
  slug: "sound-stage",
  active_subscribers_count: 12,
  active_gifted_subscribers_count: 4,
  channel_description: "not retained",
  category: { name: "Music" },
  stream: { is_live: true, language: "en", viewer_count: 23, url: "omitted" },
};

function setup(
  t: TestContext,
  result = Response.json({ data: [channel] }),
  scope = "channel:read",
) {
  t.mock.property(process, "env", {
    ...process.env,
    FANFOLD_KICK_CLIENT_ID: "test-app",
    FANFOLD_KICK_CLIENT_SECRET: "test-secret",
  });
  const calls: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url === `${oauth}/token`)
      return Response.json({
        token_type: "Bearer",
        access_token: "test-token",
        refresh_token: "not-retained",
      });
    if (url === `${oauth}/token/introspect`)
      return Response.json({
        data: {
          active: true,
          client_id: "test-app",
          token_type: "user",
          scope,
          exp: Math.floor(Date.now() / 1000) + 3600,
        },
      });
    if (url === channels) return result;
    return Response.error();
  });
  return calls;
}

test("Kick requests channel read access only and a PKCE challenge on the shared callback", async (t) => {
  const calls = setup(t);
  assert(kick.configured());
  const url = new URL(kick.authorization(authorization));
  assert.equal(url.origin + url.pathname, `${oauth}/authorize`);
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    client_id: "test-app",
    response_type: "code",
    redirect_uri: authorization.redirectUri,
    state: authorization.state,
    scope: "channel:read",
    code_challenge_method: "S256",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  });
  delete process.env.FANFOLD_KICK_CLIENT_SECRET;
  assert.equal(kick.configured(), false);
  assert.throws(() => kick.authorization(authorization));
  await assert.rejects(kick.fetch(consent));
  assert.equal(calls.length, 0);
});

test("Kick imports the authenticated broadcaster once, retaining only the channel and reported totals", async (t) => {
  const calls = setup(t);
  assert.deepEqual(await kick.fetch(consent), {
    provider: "kick",
    channelId: "929",
    name: "sound-stage",
    url: "https://kick.com/sound-stage",
    activeSubscribers: 12,
    live: { viewers: 23, category: "Music", language: "en" },
  });
  assert.deepEqual(
    calls.map((c) => c.url),
    [`${oauth}/token`, `${oauth}/token/introspect`, channels],
  );
  const exchange = calls[0].init;
  assert.equal(exchange.method, "POST");
  assert(exchange.body instanceof URLSearchParams);
  assert.deepEqual(Object.fromEntries(exchange.body), {
    client_id: "test-app",
    client_secret: "test-secret",
    grant_type: "authorization_code",
    code: consent.code,
    code_verifier: consent.verifier,
    redirect_uri: consent.redirectUri,
  });
  for (const { init } of calls) {
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert(init.signal);
  }
  assert.equal(calls[1].init.method, "POST");
  for (const { init } of calls.slice(1))
    assert.equal(
      new Headers(init.headers).get("Authorization"),
      "Bearer test-token",
    );
});

test("Kick preserves an explicit zero and ignores stale offline viewer counts", async (t) => {
  setup(
    t,
    Response.json({
      data: [
        {
          ...channel,
          active_subscribers_count: 0,
          stream: { is_live: false, viewer_count: 200 },
        },
      ],
    }),
  );
  const snapshot = await kick.fetch(consent);
  assert(snapshot.provider === "kick");
  assert.equal(snapshot.activeSubscribers, 0);
  assert.equal(snapshot.live, null);
});

test("Kick leaves optional figures unavailable and preserves zero live viewers", async (t) => {
  setup(
    t,
    Response.json({
      data: [
        {
          broadcaster_user_id: 929,
          slug: "sound-stage",
          stream: { is_live: true, viewer_count: 0 },
        },
      ],
    }),
  );
  const snapshot = await kick.fetch(consent);
  assert(snapshot.provider === "kick");
  assert(!("activeSubscribers" in snapshot));
  assert.deepEqual(snapshot.live, { viewers: 0, category: "", language: "" });
});

test("A Kick sign-in grant cannot import statistics", async (t) => {
  const calls = setup(t, undefined, "user:read");
  await assert.rejects(kick.fetch(consent));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, `${oauth}/token/introspect`);
});

for (const [name, response] of Object.entries({
  "an ambiguous channel": Response.json({ data: [channel, channel] }),
  "an invalid channel URL": Response.json({
    data: [{ ...channel, slug: "../other" }],
  }),
  "a missing live count": Response.json({
    data: [{ ...channel, stream: { is_live: true } }],
  }),
  "an API error": new Response("provider diagnostics", { status: 429 }),
})) {
  test(`Kick rejects ${name} without exposing provider details`, async (t) => {
    setup(t, response);
    await assert.rejects(kick.fetch(consent), {
      message:
        "Could not import Kick channel statistics. Reconnect and try again.",
    });
  });
}
