import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { twitchAnalytics as twitch } from "../server/twitchAnalytics.ts";

const auth = {
  state: "session-bound-state",
  redirectUri: "https://example.test/twitch/callback",
  verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
};
const consent = { ...auth, code: "test-code" };
const owner = {
  client_id: "example-app",
  user_id: "12345",
  login: "studio_5",
  scopes: [],
  expires_in: 3600,
};
const live = {
  user_id: owner.user_id,
  type: "live",
  viewer_count: 21,
  game_name: "Creative",
  language: "en",
  title: "Not retained",
};
const oauth = "https://id.twitch.tv/oauth2";
const streams = "https://api.twitch.tv/helix/streams?user_id=12345";
const followers =
  "https://api.twitch.tv/helix/channels/followers?broadcaster_id=12345";
const revoke = oauth + "/revoke";

function setup(t: TestContext, responses: Record<string, Response> = {}) {
  t.mock.property(process, "env", {
    ...process.env,
    FANFOLD_TWITCH_CLIENT_ID: owner.client_id,
    FANFOLD_TWITCH_CLIENT_SECRET: "test-secret",
  });
  const fixtures: Record<string, Response> = {
    [oauth + "/token"]: Response.json({
      access_token: "test-token",
      refresh_token: "not-retained",
      token_type: "bearer",
    }),
    [oauth + "/validate"]: Response.json(owner),
    [streams]: Response.json({ data: [live] }),
    [followers]: Response.json({
      total: 32,
      data: [{ user_name: "not-retained" }],
    }),
    [revoke]: new Response(),
    ...responses,
  };
  const calls: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return fixtures[url] ?? Response.error();
  });
  return calls;
}

test("Twitch requires server credentials and requests consent with S256 and no scopes", async (t) => {
  const calls = setup(t);
  assert(twitch.configured());
  const url = new URL(twitch.authorization(auth));
  assert.equal(url.origin + url.pathname, oauth + "/authorize");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    client_id: owner.client_id,
    response_type: "code",
    redirect_uri: auth.redirectUri,
    state: auth.state,
    scope: "",
    force_verify: "true",
    code_challenge_method: "S256",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  });
  delete process.env.FANFOLD_TWITCH_CLIENT_SECRET;
  assert.equal(twitch.configured(), false);
  assert.throws(() => twitch.authorization(auth), /not configured/);
  await assert.rejects(twitch.fetch(consent), /not configured/);
  assert.equal(calls.length, 0);
});

test("Twitch reads the verified broadcaster's totals and live details, then revokes access", async (t) => {
  const calls = setup(t);
  assert.deepEqual(await twitch.fetch(consent), {
    provider: "twitch",
    channelId: owner.user_id,
    name: owner.login,
    url: "https://www.twitch.tv/studio_5",
    followers: 32,
    live: { viewers: 21, category: "Creative", language: "en" },
  });
  assert.deepEqual(
    calls.map((c) => c.url),
    [oauth + "/token", oauth + "/validate", streams, followers, revoke],
  );
  for (const { init } of calls) {
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert(init.signal);
  }
  const exchange = calls[0].init;
  assert.equal(exchange.method, "POST");
  assert(exchange.body instanceof URLSearchParams);
  assert.deepEqual(Object.fromEntries(exchange.body), {
    client_id: owner.client_id,
    client_secret: "test-secret",
    grant_type: "authorization_code",
    code: consent.code,
    code_verifier: auth.verifier,
    redirect_uri: auth.redirectUri,
  });
  assert.equal(
    new Headers(calls[1].init.headers).get("Authorization"),
    "OAuth test-token",
  );
  for (const { init } of calls.slice(2, 4)) {
    const headers = new Headers(init.headers);
    assert.equal(headers.get("Authorization"), "Bearer test-token");
    assert.equal(headers.get("Client-Id"), owner.client_id);
  }
  const cleanup = calls[4].init;
  assert.equal(cleanup.method, "POST");
  assert(cleanup.body instanceof URLSearchParams);
  assert.deepEqual(Object.fromEntries(cleanup.body), {
    client_id: owner.client_id,
    token: "test-token",
  });
});

test("Twitch preserves zero followers and an offline stream", async (t) => {
  setup(t, {
    [oauth + "/validate"]: Response.json({ ...owner, scopes: null }),
    [streams]: Response.json({ data: [] }),
    [followers]: Response.json({ total: 0 }),
  });
  const result = await twitch.fetch(consent);
  assert(result.provider === "twitch");
  assert.equal(result.live, null);
  assert.equal(result.followers, 0);
});

test("Twitch omits unavailable follower counts without requesting additional access", async (t) => {
  const calls = setup(t, { [followers]: new Response(null, { status: 403 }) });
  const result = await twitch.fetch(consent);
  assert.equal("followers" in result, false);
  assert.equal(calls.length, 5);
  assert.equal(calls.at(-1)?.url, revoke);
});

for (const [name, invalid] of Object.entries({
  "wrong application": { client_id: "other" },
  "app token": { user_id: null },
  "expired token": { expires_in: 0 },
  "unexpected permissions": { scopes: ["moderator:read:followers"] },
})) {
  test("Twitch rejects " + name + " before accessing Helix", async (t) => {
    const calls = setup(t, {
      [oauth + "/validate"]: Response.json({ ...owner, ...invalid }),
    });
    await assert.rejects(
      twitch.fetch(consent),
      /Could not read the Twitch snapshot/,
    );
    assert.deepEqual(
      calls.map((c) => c.url),
      [oauth + "/token", oauth + "/validate", revoke],
    );
  });
}

test("Twitch rejects a mismatched stream and revokes access", async (t) => {
  const calls = setup(t, {
    [streams]: Response.json({ data: [{ ...live, user_id: "777" }] }),
  });
  await assert.rejects(
    twitch.fetch(consent),
    /Could not read the Twitch snapshot/,
  );
  assert.equal(calls.at(-1)?.url, revoke);
  assert(!calls.some((c) => c.url === followers));
});

test("Twitch does not surface response details or report a failed fetch as offline", async (t) => {
  const calls = setup(t, {
    [streams]: new Response("private response", { status: 429 }),
  });
  await assert.rejects(twitch.fetch(consent), {
    message: "Could not read the Twitch snapshot. Reconnect and try again.",
  });
  assert.equal(calls.at(-1)?.url, revoke);
});
