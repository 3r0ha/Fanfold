import { createHash } from "node:crypto";
import { z } from "zod";
import { PlatformSnapshotSchema } from "../shared/platformStats.ts";
import type { PlatformAdapter } from "./platformStats.ts";

const oauth = "https://id.twitch.tv/oauth2";
const helix = "https://api.twitch.tv/helix";
const count = z.int().nonnegative();
const subject = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const ownerSchema = z.object({
  client_id: z.string(),
  user_id: subject,
  login: z.string().regex(/^[a-z0-9_]{1,25}$/),
  expires_in: z.int().positive(),
  scopes: z.array(z.string()).max(0).nullable(),
});
const streamsSchema = z.object({
  data: z
    .array(
      z.object({
        user_id: subject,
        type: z.literal("live"),
        viewer_count: count,
        game_name: z.string(),
        language: z.string(),
      }),
    )
    .max(1),
});

function credentials() {
  const client_id = process.env.FANFOLD_TWITCH_CLIENT_ID?.trim();
  const client_secret = process.env.FANFOLD_TWITCH_CLIENT_SECRET?.trim();
  return client_id && client_secret ? { client_id, client_secret } : undefined;
}

async function request(url: string, init: RequestInit, optional = false) {
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok) {
    await response.body?.cancel();
    if (optional && response.status === 403) return undefined;
    throw Error("Twitch request failed.");
  }
  return response.json() as Promise<unknown>;
}

async function snapshot(clientId: string, access: string, signal: AbortSignal) {
  // Bind both queries to the user who authorized this app, never to a
  // broadcaster name typed in the profile or supplied in the callback.
  const owner = ownerSchema.parse(
    await request(oauth + "/validate", {
      headers: { Authorization: "OAuth " + access },
      signal,
    }),
  );
  if (owner.client_id !== clientId) throw Error("Wrong Twitch application.");
  const options = {
    headers: { "Client-Id": clientId, Authorization: "Bearer " + access },
    signal,
  };
  const {
    data: [live],
  } = streamsSchema.parse(
    await request(helix + "/streams?user_id=" + owner.user_id, options),
  );
  if (live && live.user_id !== owner.user_id)
    throw Error("Wrong Twitch broadcaster.");
  // https://dev.twitch.tv/docs/api/reference/channels#get-channel-followers
  // Without moderator:read:followers Twitch returns the total only. Never
  // request the identities of followers or read the data array.
  const totals = await request(
    helix + "/channels/followers?broadcaster_id=" + owner.user_id,
    options,
    true,
  );
  return PlatformSnapshotSchema.parse({
    provider: "twitch",
    channelId: owner.user_id,
    name: owner.login,
    url: "https://www.twitch.tv/" + owner.login,
    ...(totals !== undefined && {
      followers: z.object({ total: count }).parse(totals).total,
    }),
    live: live
      ? {
          viewers: live.viewer_count,
          category: live.game_name,
          language: live.language,
        }
      : null,
  });
}

export const twitchAnalytics: PlatformAdapter = {
  configured: () => !!credentials(),
  authorization({ state, verifier, redirectUri }) {
    const app = credentials();
    if (!app) throw Error("Twitch is not configured.");
    const params = new URLSearchParams({
      client_id: app.client_id,
      response_type: "code",
      redirect_uri: redirectUri,
      state,
      scope: "",
      force_verify: "true",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    });
    return oauth + "/authorize?" + params;
  },
  async fetch({ code, verifier, redirectUri }) {
    const app = credentials();
    if (!app) throw Error("Twitch is not configured.");
    const signal = AbortSignal.timeout(12000);
    let access: string | undefined;
    try {
      const body = new URLSearchParams({
        ...app,
        code,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code_verifier: verifier,
      });
      const result = await request(oauth + "/token", {
        method: "POST",
        body,
        signal,
      });
      access = z
        .object({ access_token: z.string().min(1) })
        .parse(result).access_token;
      return await snapshot(app.client_id, access, signal);
    } catch {
      // Do not surface response bodies, failed schema inputs or OAuth details.
      throw Error(
        "Could not read the Twitch snapshot. Reconnect and try again.",
      );
    } finally {
      // Nothing is retained for background refresh. A failed revocation
      // request must not leak the token via an error or retry queue.
      if (access) {
        await fetch(oauth + "/revoke", {
          method: "POST",
          body: new URLSearchParams({
            client_id: app.client_id,
            token: access,
          }),
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(3000),
        })
          .then((res) => res.body?.cancel())
          .catch(() => {});
      }
    }
  },
};
