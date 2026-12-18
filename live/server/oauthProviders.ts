import { createHash } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import type { OAuthAdapter, OAuthProvider } from "../shared/oauth.ts";

type Authorization = Parameters<OAuthAdapter["authorization"]>[0];
type Exchange = Parameters<OAuthAdapter["subject"]>[0];
type Session = {
  clientId: string;
  token: unknown;
  nonce: string;
  signal: AbortSignal;
};
const endpoints = {
  google: {
    authorization: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
  },
  twitch: {
    authorization: "https://id.twitch.tv/oauth2/authorize",
    token: "https://id.twitch.tv/oauth2/token",
  },
  kick: {
    authorization: "https://id.kick.com/oauth/authorize",
    token: "https://id.kick.com/oauth/token",
  },
};
const bearer = z.object({
  access_token: z.string().regex(/^[A-Za-z0-9._~+\/-]+=*$/),
  token_type: z.string().regex(/^bearer$/i),
});

function hash(value: string) {
  return createHash("sha256").update(value).digest("base64url");
}

function nonce(verifier: string) {
  return hash("fanfold:google:nonce:" + verifier);
}

function credentials(provider: OAuthProvider) {
  const prefix = "FANFOLD_" + provider.toUpperCase() + "_CLIENT_";
  const client_id = process.env[prefix + "ID"]?.trim();
  const client_secret = process.env[prefix + "SECRET"]?.trim();
  return client_id && client_secret ? { client_id, client_secret } : undefined;
}

function settings(provider: OAuthProvider, redirectUri: string) {
  const app = credentials(provider);
  if (!app) throw Error("Sign-in provider is not configured.");
  const url = new URL(redirectUri);
  const local =
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (!local && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.hash
  )
    throw Error("Invalid sign-in callback.");
  return app;
}

async function request(url: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(url, {
    ...init,
    redirect: "error",
    cache: "no-store",
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Error("Provider request failed.");
  }
  return response.json();
}

function client<T>(
  provider: OAuthProvider,
  scope: string,
  read: (session: Session) => Promise<T>,
) {
  const urls = endpoints[provider];
  return {
    configured: () => !!credentials(provider),
    authorization({ state, verifier, redirectUri }: Authorization) {
      const { client_id } = settings(provider, redirectUri);
      const params = new URLSearchParams({
        client_id,
        response_type: "code",
        // Kick's local development guidance places this before redirect_uri
        // because its frontend rewrites the first 127.0.0.1 to localhost.
        ...(provider === "kick" && new URL(redirectUri).hostname === "127.0.0.1"
          ? { redirect: "127.0.0.1" }
          : {}),
        redirect_uri: redirectUri,
        state,
        scope,
        code_challenge_method: "S256",
        code_challenge: hash(verifier),
      });
      if (provider === "google") {
        params.set("access_type", "online");
        params.set("prompt", "select_account");
        params.set("nonce", nonce(verifier));
      }
      if (provider === "twitch") params.set("force_verify", "true");
      return urls.authorization + "?" + params;
    },
    async read({ code, verifier, redirectUri }: Exchange) {
      const app = settings(provider, redirectUri);
      const signal = AbortSignal.timeout(10000);
      try {
        const token = await request(urls.token, {
          method: "POST",
          signal,
          body: new URLSearchParams({
            ...app,
            code,
            grant_type: "authorization_code",
            redirect_uri: redirectUri,
            code_verifier: verifier,
          }),
        });
        return await read({
          token,
          signal,
          clientId: app.client_id,
          nonce: nonce(verifier),
        });
      } catch {
        // Do not forward provider payloads, validation inputs or OAuth codes.
        throw Error("Could not verify the connected account.");
      }
    },
  };
}

// Pin the discovery document's key source. Only public signing keys are
// cached. The ID token is the complete identity proof; no profile is needed.
const googleKeys = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
  { timeoutDuration: 4000 },
);
const google = client(
  "google",
  "openid",
  async ({ token, clientId, nonce }) => {
    const { id_token } = z.object({ id_token: z.string().min(1) }).parse(token);
    const { payload } = await jwtVerify(id_token, googleKeys, {
      algorithms: ["RS256"],
      issuer: "https://accounts.google.com",
      audience: clientId,
      requiredClaims: ["sub", "exp", "iat", "nonce"],
      maxTokenAge: 600,
      clockTolerance: 30,
    });
    if (
      payload.aud !== clientId ||
      (payload.azp !== undefined && payload.azp !== clientId) ||
      payload.nonce !== nonce
    )
      throw Error("Unexpected Google identity.");
    return z
      .string()
      .regex(/^[!-~]{1,255}$/)
      .parse(payload.sub);
  },
);

const twitch = client("twitch", "", async ({ token, clientId, signal }) => {
  const { access_token } = bearer.parse(token);
  try {
    const result = await request("https://id.twitch.tv/oauth2/validate", {
      signal,
      headers: { Authorization: "OAuth " + access_token },
    });
    return z
      .object({
        client_id: z.literal(clientId),
        user_id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
        expires_in: z.int().positive(),
        scopes: z.array(z.string()).max(0).nullable(),
      })
      .parse(result).user_id;
  } finally {
    // Revoke this access token even if validation fails. Never persist it.
    await fetch("https://id.twitch.tv/oauth2/revoke", {
      method: "POST",
      body: new URLSearchParams({ client_id: clientId, token: access_token }),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(2000),
    })
      .then((res) => res.body?.cancel())
      .catch(() => {});
  }
});

// Kick's sign-in and channel imports each require one distinct scope.
// Both endpoints with no query parameters select the authorizing user.
export function kickProvider(scope: "user:read" | "channel:read") {
  return client("kick", scope, async ({ token, clientId, signal }) => {
    const { access_token } = bearer.parse(token);
    const headers = { Authorization: "Bearer " + access_token };
    const result = await request("https://id.kick.com/oauth/token/introspect", {
      method: "POST",
      headers,
      signal,
    });
    z.object({
      data: z.object({
        active: z.literal(true),
        client_id: z.literal(clientId),
        token_type: z.literal("user"),
        scope: z.literal(scope),
        exp: z.int().gt(Date.now() / 1000),
      }),
    }).parse(result);
    const resource = scope === "user:read" ? "users" : "channels";
    return request("https://api.kick.com/public/v1/" + resource, {
      headers,
      signal,
    });
  });
}

const kick = kickProvider("user:read");
const kickIdentity = z.object({
  data: z.tuple([z.object({ user_id: z.int().positive() })]),
});
export const oauthProviders: Record<OAuthProvider, OAuthAdapter> = {
  google: {
    configured: google.configured,
    authorization: google.authorization,
    subject: google.read,
  },
  twitch: {
    configured: twitch.configured,
    authorization: twitch.authorization,
    subject: twitch.read,
  },
  kick: {
    configured: kick.configured,
    authorization: kick.authorization,
    async subject(input) {
      const result = kickIdentity.safeParse(await kick.read(input));
      if (!result.success)
        throw Error("Could not verify the connected account.");
      return String(result.data.data[0].user_id);
    },
  },
};
