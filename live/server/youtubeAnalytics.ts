import { createHash } from "node:crypto";
import { z } from "zod";
import { PlatformSnapshotSchema } from "../shared/platformStats.ts";
import type { PlatformAdapter } from "./platformStats.ts";

const scopes = [
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
];

function credentials() {
  const client_id = process.env.FANFOLD_GOOGLE_CLIENT_ID?.trim();
  const client_secret = process.env.FANFOLD_GOOGLE_CLIENT_SECRET?.trim();
  return client_id && client_secret ? { client_id, client_secret } : undefined;
}

// Analytics calendar dates are Pacific dates, even if the host or server is
// elsewhere. Subtract calendar days, not 24 hours across a DST change.
function reportDates() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
  }).formatToParts(Date.now());
  const part = (key: "year" | "month" | "day") =>
    Number(parts.find((p) => p.type === key)?.value);
  const midnight = Date.UTC(part("year"), part("month") - 1, part("day"));
  const prior = (days: number) =>
    new Date(midnight - days * 86400000).toISOString().slice(0, 10);
  return { startDate: prior(28), endDate: prior(1) };
}

const tokenSchema = z.object({
  token_type: z.literal("Bearer"),
  access_token: z.string().min(1),
  scope: z.string(),
});
const channelSchema = z.object({
  // Refuse an ambiguous identity rather than attributing a report to the
  // first result of a multi-channel account.
  items: z.tuple([
    z.object({
      id: z.string().regex(/^UC[A-Za-z0-9_-]{22}$/),
      snippet: z.object({ title: z.string() }),
      statistics: z.object({
        subscriberCount: z.string().regex(/^\d+$/).optional(),
        hiddenSubscriberCount: z.boolean(),
      }),
    }),
  ]),
});

const count = z.int().nonnegative();
const cohorts = z.tuple([
  z.enum([
    "age13-17",
    "age18-24",
    "age25-34",
    "age35-44",
    "age45-54",
    "age55-64",
    "age65-",
  ]),
  z.enum(["female", "male", "user_specified"]),
  z.number().min(0).max(100),
]);

async function request(url: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(url, {
    ...init,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Error("YouTube request failed.");
  }
  return response.json();
}

// YouTube omits the rows field for empty reports, including small cohorts.
// Preserve those gaps. Only a reported zero counts as zero.
async function reports(access: string) {
  const headers = { Authorization: `Bearer ${access}` };
  const params = new URLSearchParams({
    mine: "true",
    part: "id,snippet,statistics",
    fields:
      "items(id,snippet/title,statistics(subscriberCount,hiddenSubscriberCount))",
  });
  const {
    items: [channel],
  } = channelSchema.parse(
    await request(`https://www.googleapis.com/youtube/v3/channels?${params}`, {
      headers,
    }),
  );
  const dates = reportDates();
  async function query<T extends z.ZodType>(
    row: T,
    metrics: string,
    dimensions?: string,
    max = 1,
  ) {
    const q = new URLSearchParams({ ids: "channel==MINE", ...dates, metrics });
    if (dimensions) q.set("dimensions", dimensions);
    if (dimensions === "country") {
      q.set("sort", "-views");
      q.set("maxResults", String(max));
    }
    const result = z
      .object({
        columnHeaders: z.array(z.object({ name: z.string() })),
        rows: z.array(row).max(max).optional(),
      })
      .parse(
        await request(
          `https://youtubeanalytics.googleapis.com/v2/reports?${q}`,
          { headers },
        ),
      );
    const expected = dimensions ? `${dimensions},${metrics}` : metrics;
    if (result.columnHeaders.map((c) => c.name).join(",") !== expected)
      throw Error("Unexpected YouTube report columns.");
    return result.rows ?? [];
  }
  const [total, demographics, countries] = await Promise.all([
    query(z.tuple([count]), "views"),
    query(cohorts, "viewerPercentage", "ageGroup,gender", 21),
    query(
      z.tuple([z.string().regex(/^[A-Z]{2}$/), count]),
      "views",
      "country",
      10,
    ),
  ]);
  const { subscriberCount, hiddenSubscriberCount } = channel.statistics;
  return PlatformSnapshotSchema.parse({
    provider: "youtube",
    channelId: channel.id,
    name: channel.snippet.title,
    url: `https://www.youtube.com/channel/${channel.id}`,
    ...dates,
    ...(!hiddenSubscriberCount &&
      subscriberCount !== undefined && {
        subscribers: Number(subscriberCount),
      }),
    ...(total.length && { views: total[0][0] }),
    demographics: demographics.map(([ageGroup, gender, viewerPercentage]) => ({
      ageGroup,
      gender,
      viewerPercentage,
    })),
    countries: countries.map(([country, views]) => ({ country, views })),
  });
}

export const youtubeAnalytics: PlatformAdapter = {
  configured: () => !!credentials(),
  authorization({ state, verifier, redirectUri }) {
    const config = credentials();
    if (!config) throw Error("YouTube Analytics is not configured.");
    const params = new URLSearchParams({
      client_id: config.client_id,
      redirect_uri: redirectUri,
      response_type: "code",
      access_type: "online",
      prompt: "select_account",
      scope: scopes.join(" "),
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
  },
  async fetch({ code, verifier, redirectUri }) {
    const config = credentials();
    if (!config) throw Error("YouTube Analytics is not configured.");
    try {
      const token = tokenSchema.parse(
        await request("https://oauth2.googleapis.com/token", {
          method: "POST",
          body: new URLSearchParams({
            ...config,
            code,
            redirect_uri: redirectUri,
            code_verifier: verifier,
            grant_type: "authorization_code",
          }),
        }),
      );
      const granted = new Set(token.scope.split(/\s+/));
      if (!scopes.every((scope) => granted.has(scope)))
        throw Error("Missing scope.");
      // This is a single online pull. No refresh token is requested or saved.
      return await reports(token.access_token);
    } catch {
      // Provider errors and validation issues can contain account data.
      throw Error(
        "Could not import YouTube Analytics. Choose a channel you own and allow both read permissions.",
      );
    }
  },
};
