import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { oauthProviders } from "../server/oauthProviders.ts";
import type { OAuthProvider } from "../shared/oauth.ts";

const auth = {
  state: "session-bound-state",
  redirectUri: "https://example.test/callback",
  verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
};
const exchange = { ...auth, code: "authorization-code" };
const providers = {
  google: [
    "https://accounts.google.com/o/oauth2/v2/auth",
    "https://oauth2.googleapis.com/token",
    "openid",
  ],
  twitch: [
    "https://id.twitch.tv/oauth2/authorize",
    "https://id.twitch.tv/oauth2/token",
    "",
  ],
  kick: [
    "https://id.kick.com/oauth/authorize",
    "https://id.kick.com/oauth/token",
    "user:read",
  ],
};
const jwks = "https://www.googleapis.com/oauth2/v3/certs";
const verifyTwitch = "https://id.twitch.tv/oauth2/validate";
const revokeTwitch = "https://id.twitch.tv/oauth2/revoke";
const verifyKick = "https://id.kick.com/oauth/token/introspect";
const kickUsers = "https://api.kick.com/public/v1/users";
const bearer = {
  access_token: "test-access",
  token_type: "bearer",
  refresh_token: "ignored",
};
const failure = { message: "Could not verify the connected account." };

function setup(t: TestContext, provider: OAuthProvider) {
  const [authorization, tokenUrl, scope] = providers[provider];
  const prefix = "FANFOLD_" + provider.toUpperCase() + "_CLIENT_";
  const client = provider + "-app";
  t.mock.property(process, "env", {
    ...process.env,
    [prefix + "ID"]: client,
    [prefix + "SECRET"]: "test-secret",
  });
  const calls: { url: string; init: RequestInit }[] = [];
  const responses: Record<string, unknown> = {
    [tokenUrl]: bearer,
    [revokeTwitch]: {},
  };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const value = responses[url];
    if (value instanceof Response) return value;
    return value === undefined ? Response.error() : Response.json(value);
  });
  return {
    adapter: oauthProviders[provider],
    prefix,
    client,
    authorization,
    tokenUrl,
    scope,
    calls,
    responses,
  };
}

for (const name of ["google", "twitch", "kick"] as const) {
  test(
    name + " sign-in uses a confidential PKCE exchange and minimal scopes",
    async (t) => {
      const {
        adapter,
        prefix,
        client,
        authorization,
        tokenUrl,
        scope,
        calls,
        responses,
      } = setup(t, name);
      assert(adapter.configured());
      const url = new URL(adapter.authorization(auth));
      assert.equal(url.origin + url.pathname, authorization);
      const params = url.searchParams;
      assert.equal(params.get("scope"), scope);
      assert.equal(params.get("response_type"), "code");
      assert.equal(params.get("client_id"), client);
      assert.equal(params.get("state"), auth.state);
      assert.equal(params.get("redirect_uri"), auth.redirectUri);
      assert.equal(params.get("code_challenge_method"), "S256");
      assert.equal(
        params.get("code_challenge"),
        "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      );
      assert(!url.href.includes(auth.verifier));
      assert(!url.href.includes("test-secret"));
      if (name === "google") {
        assert.equal(params.get("access_type"), "online");
        assert.equal(params.get("prompt"), "select_account");
        assert.match(params.get("nonce") ?? "", /^[A-Za-z0-9_-]{43}$/);
        assert.notEqual(params.get("nonce"), params.get("code_challenge"));
      }
      if (name === "twitch") assert.equal(params.get("force_verify"), "true");
      const insecure = {
        ...exchange,
        redirectUri: "http://example.test/callback",
      };
      assert.throws(
        () => adapter.authorization(insecure),
        /Invalid sign-in callback/,
      );
      await assert.rejects(
        adapter.subject(insecure),
        /Invalid sign-in callback/,
      );
      responses[tokenUrl] = new Response("private error text", { status: 400 });
      await assert.rejects(adapter.subject(exchange), failure);
      const [{ url: target, init }] = calls;
      assert.equal(target, tokenUrl);
      assert.equal(init.method, "POST");
      assert.equal(init.cache, "no-store");
      assert.equal(init.redirect, "error");
      assert(init.signal);
      assert(init.body instanceof URLSearchParams);
      assert.deepEqual(Object.fromEntries(init.body), {
        client_id: client,
        client_secret: "test-secret",
        grant_type: "authorization_code",
        code: exchange.code,
        redirect_uri: exchange.redirectUri,
        code_verifier: exchange.verifier,
      });
      delete process.env[prefix + "SECRET"];
      assert.equal(adapter.configured(), false);
      assert.throws(() => adapter.authorization(auth), /not configured/);
      await assert.rejects(adapter.subject(exchange), /not configured/);
      assert.equal(calls.length, 1);
    },
  );
}

test("Kick preserves the exact registered local callback", (t) => {
  const { adapter } = setup(t, "kick");
  const redirectUri = "http://127.0.0.1:4320/api/oauth/kick/callback";
  const url = new URL(adapter.authorization({ ...auth, redirectUri }));
  assert.equal(url.searchParams.get("redirect_uri"), redirectUri);
  assert.match(url.search, /redirect=127\.0\.0\.1&redirect_uri=/);
  assert(!new URL(adapter.authorization(auth)).searchParams.has("redirect"));
});

test("Google verifies the signed subject, audience and nonce without fetching profile data", async (t) => {
  const { client, adapter, calls, responses, tokenUrl } = setup(t, "google");
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const kid = "test-key";
  responses[jwks] = {
    keys: [{ ...(await exportJWK(publicKey)), kid, alg: "RS256", use: "sig" }],
  };
  const nonce = new URL(adapter.authorization(auth)).searchParams.get("nonce");
  const now = Math.floor(Date.now() / 1000);
  function sign(overrides: Record<string, unknown> = {}) {
    return new SignJWT({
      iss: "https://accounts.google.com",
      aud: client,
      azp: client,
      iat: now,
      exp: now + 3600,
      nonce,
      sub: "stable-google-id",
      email: "ignored@example.test",
      ...overrides,
    })
      .setProtectedHeader({ alg: "RS256", kid })
      .sign(privateKey);
  }
  const signed = await sign();
  responses[tokenUrl] = { id_token: signed };
  assert.equal(await adapter.subject(exchange), "stable-google-id");
  assert.deepEqual(
    calls.map((c) => c.url),
    [tokenUrl, jwks],
  );
  assert.equal(new Headers(calls[1].init.headers).has("Authorization"), false);
  await assert.rejects(
    adapter.subject({ ...exchange, verifier: "a".repeat(43) }),
    failure,
  );
  const parts = signed.split(".");
  parts[1] = Buffer.from(
    JSON.stringify({
      ...JSON.parse(Buffer.from(parts[1], "base64url").toString()),
      sub: "other-user",
    }),
  ).toString("base64url");
  responses[tokenUrl] = { id_token: parts.join(".") };
  await assert.rejects(adapter.subject(exchange), failure);
  for (const invalid of [
    { iss: "https://other.example" },
    { aud: "another-client" },
    { aud: [client, "another-client"] },
    { azp: "another-client" },
    { exp: now - 120 },
    { iat: now - 900 },
    { nonce: undefined },
    { sub: undefined },
    { sub: "" },
  ]) {
    responses[tokenUrl] = { id_token: await sign(invalid) };
    await assert.rejects(adapter.subject(exchange), failure);
  }
  assert.equal(calls.filter((c) => c.url === jwks).length, 1);
});

test("Twitch accepts only this app's unprivileged user token and attempts revocation", async (t) => {
  const { client, adapter, calls, responses, tokenUrl } = setup(t, "twitch");
  const user = {
    client_id: client,
    user_id: "8912",
    scopes: null,
    login: "can_change",
    expires_in: 3600,
  };
  responses[verifyTwitch] = user;
  assert.equal(await adapter.subject(exchange), "8912");
  assert.deepEqual(
    calls.map((c) => c.url),
    [tokenUrl, verifyTwitch, revokeTwitch],
  );
  assert.equal(
    new Headers(calls[1].init.headers).get("Authorization"),
    "OAuth test-access",
  );
  const cleanup = calls[2].init;
  assert.equal(cleanup.method, "POST");
  assert(cleanup.body instanceof URLSearchParams);
  assert.deepEqual(Object.fromEntries(cleanup.body), {
    client_id: client,
    token: bearer.access_token,
  });
  for (const invalid of [
    { client_id: "other" },
    { user_id: null },
    { scopes: ["user:read:email"] },
    { expires_in: 0 },
  ]) {
    responses[verifyTwitch] = { ...user, ...invalid };
    await assert.rejects(adapter.subject(exchange), failure);
    assert.equal(calls.at(-1)?.url, revokeTwitch);
  }
});

test("Kick verifies a user grant before requesting a single stable ID", async (t) => {
  const { client, adapter, calls, responses, tokenUrl } = setup(t, "kick");
  const grant = {
    active: true,
    client_id: client,
    token_type: "user",
    scope: "user:read",
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
  responses[verifyKick] = { data: grant };
  const user = { user_id: 445, name: "ignored", email: "ignored@example.test" };
  responses[kickUsers] = { data: [user] };
  assert.equal(await adapter.subject(exchange), "445");
  assert.deepEqual(
    calls.map((c) => c.url),
    [tokenUrl, verifyKick, kickUsers],
  );
  assert.equal(calls[1].init.method, "POST");
  for (const { init } of calls.slice(1)) {
    assert.equal(
      new Headers(init.headers).get("Authorization"),
      "Bearer test-access",
    );
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert(init.signal);
  }
  for (const data of [
    [],
    [user, user],
    [{ user_id: Number.MAX_SAFE_INTEGER + 1 }],
    [{ user_id: 0 }],
    [{ name: "missing" }],
  ]) {
    responses[kickUsers] = { data };
    await assert.rejects(adapter.subject(exchange), failure);
  }
  for (const invalid of [
    { active: false },
    { client_id: "other" },
    { token_type: "app" },
    { scope: "channel:read" },
    { exp: 1 },
  ]) {
    responses[verifyKick] = { data: { ...grant, ...invalid } };
    await assert.rejects(adapter.subject(exchange), failure);
    assert.equal(calls.at(-1)?.url, verifyKick);
  }
});
