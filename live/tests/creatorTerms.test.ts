import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { placements } from "../shared/banner.ts";
import {
  blocksCategory,
  brandCategory,
  creatorTerms,
  maxExclusions,
  maxRates,
  maxSlots,
  maxTermLength,
  rateFormats,
} from "../shared/creatorTerms.ts";
import { BriefSchema, ProfileSchema } from "../shared/partners.ts";

const { rateCard, availability, excludedCategories } = creatorTerms;
const spot = { format: "Text spot", amount: 0, seconds: 5 };

test("Existing profile and campaign fields are unchanged when no terms are supplied", () => {
  const profile = ProfileSchema.parse({
    pitch: "Piano requests",
    category: "Music",
    language: "English",
    platform: "Twitch",
    url: "https://twitch.tv/piano",
    schedule: "",
    listed: true,
  });
  const campaign = BriefSchema.shape.brandCategory;
  for (const field of Object.keys(creatorTerms))
    assert(!Object.hasOwn(profile, field));
  assert.equal(campaign.parse(undefined), undefined);
  const terms = {
    rateCard: [spot],
    excludedCategories: ["Gaming"],
    availability: ["2099-01-01T10:00:00.000Z"],
  };
  assert.deepEqual(ProfileSchema.parse({ ...profile, ...terms }), {
    ...profile,
    ...terms,
  });
  assert.equal(campaign.parse(" gAMING "), "Gaming");
});

test("Rate presets refer to existing banner positions, and creators can quote custom formats", () => {
  assert.deepEqual(rateFormats, [
    "Text spot",
    ...Object.values(placements).map((p) => p.label),
  ]);
  assert.deepEqual(
    rateCard.parse([
      spot,
      { format: "  corner ", amount: 100, seconds: 90 },
      { format: " Team   Q&A ", amount: 20, seconds: 25 },
    ]),
    [
      spot,
      { format: "Corner", amount: 100, seconds: 90 },
      { format: "Team Q&A", amount: 20, seconds: 25 },
    ],
  );
  for (const entry of [
    { amount: -1 },
    { amount: 101 },
    { amount: 1.5 },
    { amount: "0" },
    { seconds: 4 },
    { seconds: 91 },
    { seconds: 5.5 },
    { currency: "USD" },
  ])
    assert(!rateCard.safeParse([{ ...spot, ...entry }]).success);
  assert(
    !rateCard.safeParse([
      spot,
      { ...spot, format: "  ＴEXT   spot  ", seconds: 30 },
    ]).success,
  );
  assert(
    !rateCard.safeParse(
      Array.from({ length: maxRates + 1 }, (_, i) => ({
        ...spot,
        format: "Format " + i,
      })),
    ).success,
  );
});

test("Availability normalizes UTC instants, keeps expired entries editable, and rejects duplicate or malformed times", () => {
  const past = "2000-02-29T10:00:00Z";
  const future = "2099-01-01T20:00:00.000Z";
  assert.deepEqual(availability.parse([future, past]), [
    "2000-02-29T10:00:00.000Z",
    future,
  ]);
  assert(!availability.safeParse([future, "2099-01-01T20:00:00Z"]).success);
  for (const value of [
    "",
    null,
    {},
    "2027-02-29T18:00:00Z",
    "2099-01-01T20:00:00",
    "2099-01-01T21:00:00+01:00",
  ])
    assert(!availability.safeParse([value]).success);
  assert(
    !availability.safeParse(
      Array.from({ length: maxSlots + 1 }, (_, i) =>
        new Date(i * 60_000).toISOString(),
      ),
    ).success,
  );
});

test("Category exclusions match exact normalized labels, including custom labels", () => {
  const profile = {
    excludedCategories: excludedCategories.parse([
      " ＦINANCE ",
      "  Café   au lait  ",
    ]),
  };
  assert.deepEqual(profile.excludedCategories, ["Finance", "Café au lait"]);
  assert(blocksCategory(profile, { brandCategory: "finance" }));
  assert(blocksCategory(profile, { brandCategory: "CAFE\u0301    au lait" }));
  assert(!blocksCategory(profile, { brandCategory: "Café" }));
  assert(!blocksCategory(profile, {}));
  assert(!blocksCategory({}, { brandCategory: "Finance" }));
  assert(!excludedCategories.safeParse(["Finance", " FINANCE "]).success);
  assert(
    !excludedCategories.safeParse(
      Array.from({ length: maxExclusions + 1 }, (_, i) => "Group " + i),
    ).success,
  );
  for (const label of [
    " ",
    "two\nlines",
    "ab\u202Ecd",
    "＜tag＞",
    "x".repeat(maxTermLength + 1),
  ]) {
    assert(!brandCategory.safeParse(label).success);
    assert(!excludedCategories.safeParse([label]).success);
    assert(!rateCard.safeParse([{ ...spot, format: label }]).success);
  }
});

test("MCP schema advertises the same price, duration and collection limits", () => {
  const schema = z.toJSONSchema(
    z.strictObject({ ...creatorTerms, brandCategory }),
    { io: "input" },
  );
  assert.partialDeepStrictEqual(schema.properties, {
    rateCard: {
      maxItems: maxRates,
      items: {
        additionalProperties: false,
        properties: {
          amount: { type: "integer", minimum: 0, maximum: 100 },
          seconds: { type: "integer", minimum: 5, maximum: 90 },
        },
      },
    },
    availability: { maxItems: maxSlots, items: { format: "date-time" } },
    excludedCategories: {
      maxItems: maxExclusions,
      items: { maxLength: maxTermLength },
    },
    brandCategory: { maxLength: maxTermLength },
  });
});
