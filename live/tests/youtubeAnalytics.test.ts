import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { youtubeAnalytics as youtube } from "../server/youtubeAnalytics.ts";

const scopes =
  "https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly";
const client = "test-app.apps.googleusercontent.com";
const auth = {
  state: "state-bound-to-local-session",
  redirectUri: "https://example.test/callback",
  verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
};
const consent = { ...auth, code: "test-code" };
const token = {
  access_token: "online-test-token",
  token_type: "Bearer",
  scope: scopes,
};
const channel = {
  id: `UC${"a".repeat(22)}`,
  snippet: { title: "Small Studio" },
  statistics: {
    hiddenSubscriberCount: false,
    subscriberCount: "1800",
    viewCount: "910000",
  },
};

function setup(t: TestContext, responder: (url: URL) => Response) {
  const env = process.env;
  process.env = {
    ...env,
    FANFOLD_GOOGLE_CLIENT_ID: client,
    FANFOLD_GOOGLE_CLIENT_SECRET: "local-fixture",
  };
  t.after(() => {
    process.env = env;
  });
  const calls: { url: URL; init: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (uri: string, init: RequestInit) => {
    const url = new URL(uri);
    calls.push({ url, init });
    return responder(url);
  });
  return calls;
}

function report(headers: string, rows?: unknown[]) {
  return Response.json({
    columnHeaders: headers.split(",").map((name) => ({ name })),
    rows,
  });
}

test("YouTube requests exactly two read scopes and a one-time PKCE code", (t) => {
  const calls = setup(t, () => Response.error());
  assert.equal(youtube.configured(), true);
  const url = new URL(youtube.authorization(auth));
  assert.equal(
    url.origin + url.pathname,
    "https://accounts.google.com/o/oauth2/v2/auth",
  );
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    response_type: "code",
    client_id: client,
    scope: scopes,
    redirect_uri: auth.redirectUri,
    state: auth.state,
    access_type: "online",
    prompt: "select_account",
    code_challenge_method: "S256",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  });
  delete process.env.FANFOLD_GOOGLE_CLIENT_SECRET;
  assert.equal(youtube.configured(), false);
  assert.throws(() => youtube.authorization(auth), /not configured/);
  assert.equal(calls.length, 0);
});

test("YouTube reads only the selected owner's reports over 28 Pacific calendar dates, including DST", async (t) => {
  // Still March 15 in California, where clocks went forward on March 8.
  t.mock.method(Date, "now", () => Date.parse("2026-03-16T01:00:00Z"));
  const calls = setup(t, (url) => {
    if (url.pathname === "/token")
      return Response.json({ ...token, refresh_token: "must-not-persist" });
    if (url.pathname === "/youtube/v3/channels")
      return Response.json({ items: [channel] });
    switch (url.searchParams.get("dimensions")) {
      case "ageGroup,gender":
        return report("ageGroup,gender,viewerPercentage", [
          ["age18-24", "male", 12.34],
          ["age65-", "user_specified", 0.01],
        ]);
      case "country":
        return report("country,views", [
          ["US", 600],
          ["GB", 410],
        ]);
      default:
        return report("views", [[1384]]);
    }
  });
  assert.deepEqual(await youtube.fetch(consent), {
    provider: "youtube",
    channelId: channel.id,
    name: "Small Studio",
    url: `https://www.youtube.com/channel/${channel.id}`,
    subscribers: 1800,
    views: 1384,
    startDate: "2026-02-15",
    endDate: "2026-03-14",
    demographics: [
      { ageGroup: "age18-24", gender: "male", viewerPercentage: 12.34 },
      { ageGroup: "age65-", gender: "user_specified", viewerPercentage: 0.01 },
    ],
    countries: [
      { country: "US", views: 600 },
      { country: "GB", views: 410 },
    ],
  });
  assert.equal(calls.length, 5);
  const exchange = calls[0];
  assert.equal(exchange.url.href, "https://oauth2.googleapis.com/token");
  assert.equal(exchange.init.method, "POST");
  assert(exchange.init.body instanceof URLSearchParams);
  assert.deepEqual(Object.fromEntries(exchange.init.body), {
    client_id: client,
    client_secret: "local-fixture",
    grant_type: "authorization_code",
    code_verifier: auth.verifier,
    redirect_uri: auth.redirectUri,
    code: consent.code,
  });
  assert.equal(calls[1].url.origin, "https://www.googleapis.com");
  assert.equal(calls[1].url.searchParams.get("mine"), "true");
  for (const { init, url } of calls) {
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert(init.signal);
    assert(!url.searchParams.has("access_token"));
    if (init.method !== "POST")
      assert.equal(
        new Headers(init.headers).get("Authorization"),
        "Bearer online-test-token",
      );
  }
  for (const { url } of calls.slice(2)) {
    assert.equal(
      url.origin + url.pathname,
      "https://youtubeanalytics.googleapis.com/v2/reports",
    );
    const params = url.searchParams;
    assert.equal(params.get("startDate"), "2026-02-15");
    assert.equal(params.get("endDate"), "2026-03-14");
    assert.equal(params.get("ids"), "channel==MINE");
    const group = params.get("dimensions");
    assert.equal(
      params.get("metrics"),
      group === "ageGroup,gender" ? "viewerPercentage" : "views",
    );
    if (group === "country") {
      assert.equal(params.get("sort"), "-views");
      assert.equal(params.get("maxResults"), "10");
    }
  }
});

test("suppressed cohorts and hidden subscriber counts stay absent, distinct from an observed zero", async (t) => {
  setup(t, (url) => {
    if (url.pathname === "/token") return Response.json(token);
    if (url.pathname === "/youtube/v3/channels")
      return Response.json({
        items: [
          {
            ...channel,
            statistics: { ...channel.statistics, hiddenSubscriberCount: true },
          },
        ],
      });
    if (!url.searchParams.has("dimensions")) return report("views", [[0]]);
    return report(
      url.searchParams.get("dimensions") +
        "," +
        url.searchParams.get("metrics"),
    );
  });
  const snapshot = await youtube.fetch(consent);
  assert(snapshot.provider === "youtube");
  assert.equal(snapshot.views, 0);
  assert(!("subscribers" in snapshot));
  assert.deepEqual(snapshot.demographics, []);
  assert.deepEqual(snapshot.countries, []);
});

test("incomplete consent, ambiguous channel, malformed reports and provider errors never expose private data", async (t) => {
  let failure = "consent";
  const calls = setup(t, (url) => {
    if (failure === "http")
      return Response.json(
        { error_description: consent.code },
        { status: 400 },
      );
    if (failure === "network") throw Error(token.access_token);
    if (url.pathname === "/token")
      return Response.json(
        failure === "consent"
          ? { ...token, scope: scopes.split(" ")[0] }
          : token,
      );
    if (url.pathname === "/youtube/v3/channels")
      return Response.json({
        items: failure === "channel" ? [channel, channel] : [channel],
      });
    if (url.searchParams.get("dimensions") === "ageGroup,gender")
      return report("gender,ageGroup,viewerPercentage", [
        ["age25-34", "female", 40],
      ]);
    return url.searchParams.has("dimensions")
      ? report("country,views")
      : report("views");
  });
  for (failure of ["consent", "channel", "columns", "http", "network"]) {
    calls.length = 0;
    await assert.rejects(youtube.fetch(consent), {
      message:
        "Could not import YouTube Analytics. Choose a channel you own and allow both read permissions.",
    });
    if (failure === "consent") assert.equal(calls.length, 1);
    if (failure === "channel") assert.equal(calls.length, 2);
  }
});
