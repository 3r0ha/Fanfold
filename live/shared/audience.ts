import { z } from "zod";
import type { Brief, Profile } from "./partners.ts";

// Aggregate audience descriptions supplied by creators and sponsors.
export const ageBands = [
  "Under 18",
  "18–24",
  "25–34",
  "35–44",
  "45–54",
  "55–64",
  "65+",
] as const;
export const genderOptions = [
  "Women",
  "Men",
  "Non-binary",
  "Another gender",
] as const;
export const regionOptions = [
  "US & Canada",
  "Latin America & Caribbean",
  "Europe",
  "Middle East & North Africa",
  "Sub-Saharan Africa",
  "Central Asia",
  "South Asia",
  "East Asia",
  "Southeast Asia",
  "Oceania",
] as const;
export const interestOptions = [
  "Gaming",
  "Esports",
  "Music",
  "Art",
  "Technology",
  "Sports",
  "Fitness",
  "Fashion",
  "Beauty",
  "Food",
  "Travel",
  "Education",
  "Film & TV",
  "Anime",
  "Comedy",
  "Tabletop games",
] as const;
export const maxInterests = 12;
export const maxInterestLength = 36;

function cleanInterest(text: string) {
  return text.normalize("NFKC").trim().replace(/\s+/gu, " ");
}

export function interestKey(text: string) {
  return cleanInterest(text).toLowerCase();
}

const presets = new Map(
  interestOptions.map((label) => [interestKey(label), label]),
);
export const InterestSchema = z
  .string()
  .max(160)
  .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u, "Use a single line of text.")
  .overwrite(cleanInterest)
  .min(1, "Enter an interest.")
  .max(
    maxInterestLength,
    `Use at most ${maxInterestLength} characters per interest.`,
  )
  .regex(/^[^<>]+$/u, "Use plain text.")
  .overwrite((value) => presets.get(interestKey(value)) ?? value);

function choices(options: readonly string[]) {
  return z
    .array(z.enum(options))
    .max(options.length)
    .refine(
      (list) => new Set(list).size === list.length,
      "Choose each option once.",
    );
}

export const AudienceSchema = z.strictObject({
  ages: choices(ageBands),
  genders: choices(genderOptions),
  interests: z
    .array(InterestSchema)
    .max(maxInterests, `Choose up to ${maxInterests} interests.`)
    .refine(
      (list) => new Set(list.map(interestKey)).size === list.length,
      "Choose each interest once.",
    ),
  regions: choices(regionOptions),
});
export type Audience = z.infer<typeof AudienceSchema>;

export function emptyAudience(): Audience {
  return { ages: [], genders: [], interests: [], regions: [] };
}

export type AudienceMatch = {
  score: number | null;
  matches: string[];
  unknown: string[];
  misses: string[];
};

// One vote per requested field. Choices in one field are alternatives.
// Missing creator data never earns a match or counts as a mismatch.
export function matchAudience(
  brief: Pick<Brief, "targetAudience" | "category" | "language">,
  profile: Pick<Profile, "targetAudience" | "category" | "language">,
): AudienceMatch {
  const matches: string[] = [],
    unknown: string[] = [],
    misses: string[] = [];
  function compare(field: string, wanted: string[], actual: string[]) {
    if (!wanted.length) return;
    if (!actual.length) unknown.push(field);
    else if (wanted.some((value) => actual.includes(value)))
      matches.push(field);
    else misses.push(field);
  }
  if (brief.category !== "Any")
    compare("Category", [brief.category], [profile.category]);
  if (brief.language !== "Any")
    compare("Language", [brief.language], [profile.language]);
  const wanted = brief.targetAudience ?? emptyAudience();
  const actual = profile.targetAudience ?? emptyAudience();
  compare("Age", wanted.ages, actual.ages);
  compare("Gender", wanted.genders, actual.genders);
  compare(
    "Interests",
    wanted.interests.map(interestKey),
    actual.interests.map(interestKey),
  );
  compare("Region", wanted.regions, actual.regions);
  const compared = matches.length + misses.length;
  const score = compared ? Math.round((100 * matches.length) / compared) : null;
  return { score, matches, unknown, misses };
}
