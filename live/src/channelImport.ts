import { z } from "zod";
import { AudienceSchema } from "../shared/audience.ts";
import { creatorTerms } from "../shared/creatorTerms.ts";
import { platforms, categories, languages } from "../shared/partners.ts";
import {
  channelPlatforms,
  type PlatformSnapshot,
} from "../shared/platformStats.ts";

export function profileLink({ provider, url }: PlatformSnapshot) {
  // Do not copy metrics, identity or the listing preference into a sponsor profile.
  return { platform: channelPlatforms[provider], url };
}

export const statsView = (id?: string) =>
  id === "stats" || id === "connected" || id === "failed";

// Only keep unfinished profile fields in this tab during a provider round trip.
// A draft can be incomplete, so it cannot use the stricter publish schema.
const fields = z.object({
  profile: z.object({
    ...creatorTerms,
    platform: z.enum(platforms),
    url: z.string().max(300),
    category: z.enum(categories),
    language: z.enum(languages),
    pitch: z.string().max(180),
    schedule: z.string().max(90),
    targetAudience: AudienceSchema,
    listed: z.boolean(),
  }),
  size: z.string().max(32),
  clips: z
    .array(z.object({ title: z.string().max(300), url: z.string().max(300) }))
    .max(3),
});
const draft = z.object({
  actor: z.string(),
  revision: z.int(),
  until: z.number(),
  provider: z.enum(["youtube", "twitch", "kick"]),
  brief: z.uuid().optional(),
  fields: fields.optional(),
});
const key = "fanfold:profile:import";
export function keepDraft(
  storage: Storage,
  input: Omit<z.infer<typeof draft>, "until">,
) {
  const value = draft.parse({ ...input, until: Date.now() + 600000 });
  storage.setItem(key, JSON.stringify(value));
}
export function readDraft(storage: Storage, actor: string, revision: number) {
  try {
    const raw = storage.getItem(key);
    if (!raw) return;
    const value = draft.parse(JSON.parse(raw));
    if (
      value.actor === actor &&
      value.revision === revision &&
      value.until > Date.now()
    )
      return value;
  } catch {
    // Invalid or unavailable session storage cannot prevent the import.
  }
}
export function clearDraft(storage: Storage) {
  storage.removeItem(key);
}
