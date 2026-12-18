import { z } from "zod";

export const oauthProvider = z.enum(["google", "twitch", "kick"]);
export type OAuthProvider = z.infer<typeof oauthProvider>;
export type OAuthSettings = {
  actor: string | null;
  configured: Record<OAuthProvider, boolean>;
  linked: OAuthProvider[];
  hasPassword: boolean;
};
export type OAuthAdapter = {
  configured(): boolean;
  authorization(input: {
    state: string;
    verifier: string;
    redirectUri: string;
  }): string;
  subject(input: {
    code: string;
    verifier: string;
    redirectUri: string;
  }): Promise<string>;
};
