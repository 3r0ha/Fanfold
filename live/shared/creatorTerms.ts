import { z } from "zod";
import { placements } from "./banner.ts";

export const rateFormats = [
  "Text spot",
  ...Object.values(placements).map((position) => position.label),
] as const;

export const brandCategories = [
  "Gaming",
  "Technology",
  "Entertainment",
  "Food & drink",
  "Sports",
  "Fashion",
  "Beauty",
  "Health",
  "Education",
  "Finance",
  "Crypto",
  "Alcohol",
  "Gambling",
  "Politics",
] as const;

export const maxRates = 8;
export const maxSlots = 16;
export const maxExclusions = 16;
export const maxTermLength = 40;

function clean(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ");
}

function key(value: string) {
  return clean(value).toLowerCase();
}

const label = z
  .string()
  .max(160)
  .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u, "Use a single line of text.")
  .overwrite(clean)
  .min(1, "Enter a name.")
  .max(maxTermLength, `Use at most ${maxTermLength} characters.`)
  .regex(/^[^<>]+$/u, "Use plain text.");

export const categoryName = label.overwrite(
  (value) =>
    brandCategories.find((option) => key(option) === key(value)) ?? value,
);
export const brandCategory = categoryName
  .optional()
  .describe(
    `The advertiser’s industry, used to check creator exclusions. Choose ${brandCategories.join(", ")} or a custom category.`,
  );

export function blocksCategory(
  profile: { excludedCategories?: string[] },
  brief: { brandCategory?: string },
) {
  if (!brief.brandCategory) return false;
  const requested = key(brief.brandCategory);
  return !!profile.excludedCategories?.some((item) => key(item) === requested);
}

export const rate = z.strictObject({
  format: label
    .overwrite(
      (value) =>
        rateFormats.find((option) => key(option) === key(value)) ?? value,
    )
    .describe(
      `Choose ${rateFormats.join(", ")} or a custom format. Quote each format once.`,
    ),
  amount: z
    .int()
    .min(0)
    .max(100)
    .describe("Test CKB per spot. Zero means free."),
  seconds: z.int().min(5).max(90),
});
export type Rate = z.infer<typeof rate>;

// Keep past times valid when a previously saved profile is reloaded. A time
// passing shouldn't prevent the creator from editing unrelated fields.
const slot = z.iso
  .datetime()
  .max(32)
  .refine(
    (value) => Number.isFinite(Date.parse(value)),
    "Choose a valid UTC time.",
  )
  .overwrite((value) =>
    Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : value,
  );

export const creatorTerms = {
  rateCard: z
    .array(rate)
    .max(maxRates)
    .refine(
      (rows) =>
        new Set(rows.map((row) => key(row.format))).size === rows.length,
      "Use a different format for each rate.",
    )
    .optional(),
  availability: z
    .array(slot)
    .max(maxSlots)
    .refine(
      (slots) => new Set(slots).size === slots.length,
      "This time is already listed.",
    )
    .overwrite((slots) => slots.toSorted())
    .optional()
    .describe(
      "Proposed stream start times in UTC. Use a distinct ISO timestamp ending in Z for each time.",
    ),
  excludedCategories: z
    .array(categoryName)
    .max(maxExclusions)
    .refine(
      (items) => new Set(items.map(key)).size === items.length,
      "This category is already excluded.",
    )
    .optional()
    .describe(
      `Exclude advertisers by exact industry name. Presets include ${brandCategories.join(", ")}. Custom names are allowed.`,
    ),
};
