import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { BriefSchema, ProfileSchema } from "../shared/partners.ts";
import {
  ageBands,
  AudienceSchema,
  emptyAudience,
  genderOptions,
  interestKey,
  InterestSchema,
  matchAudience,
  maxInterestLength,
  maxInterests,
  regionOptions,
} from "../shared/audience.ts";

const open = {
  category: "Any",
  language: "Any",
  targetAudience: emptyAudience(),
} as const;
const creator = {
  category: "Music",
  language: "English",
  targetAudience: {
    ages: ["18–24", "25–34"],
    genders: ["Women"],
    interests: ["Drum & Bass", "Synths"],
    regions: ["Europe", "Oceania"],
  },
} as const;
const profile = {
  ...creator,
  targetAudience: AudienceSchema.parse(creator.targetAudience),
};

test("Profile and campaign accept the same aggregate audience and default to unrestricted fields", () => {
  const host = {
    pitch: "Weekly DJ set",
    category: "Music",
    language: "English",
    platform: "Twitch",
    url: "https://www.twitch.tv/music-room",
    schedule: "",
    listed: true,
  };
  const brief = {
    brand: "Needle",
    title: "Record release",
    description: "One release announcement",
    category: "Music",
    language: "Any",
    message: "Out now",
    requireObs: false,
    amount: 10,
    seconds: 15,
    slots: 3,
    endsAt: "2099-02-01T00:00:00Z",
  };
  assert.deepEqual(ProfileSchema.parse(host).targetAudience, emptyAudience());
  assert.deepEqual(BriefSchema.parse(brief).targetAudience, emptyAudience());
  const targetAudience = {
    ...emptyAudience(),
    interests: ["drum & bass", "Folk"],
  };
  const saved = ProfileSchema.parse({
    ...host,
    targetAudience: profile.targetAudience,
  });
  const targeted = BriefSchema.parse({ ...brief, targetAudience });
  assert.deepEqual(matchAudience(targeted, saved).matches, [
    "Category",
    "Interests",
  ]);
  assert.deepEqual(matchAudience(targeted, ProfileSchema.parse(host)).unknown, [
    "Interests",
  ]);
});

test("Creator and sponsor drafts have independent arrays and a strict MCP schema", () => {
  const untouched = emptyAudience(),
    next = emptyAudience();
  next.ages.push(ageBands[0]);
  assert.equal(untouched.ages.length, 0);
  assert.deepEqual(AudienceSchema.parse(untouched), untouched);
  assert(
    AudienceSchema.safeParse({
      ...untouched,
      ages: ageBands,
      genders: genderOptions,
      regions: regionOptions,
    }).success,
  );
  const schema = z.toJSONSchema(AudienceSchema, { io: "input" });
  assert.equal(schema.additionalProperties, false);
  assert.partialDeepStrictEqual(schema.properties, {
    interests: {
      maxItems: maxInterests,
      items: { maxLength: maxInterestLength },
    },
  });
});

test("Interests share spelling rules across preset selection, free entry and matching", () => {
  const audience = AudienceSchema.parse({
    ...emptyAudience(),
    interests: ["  gaＭing ", "  新しい   音楽 ", "C++", "Cafe\u0301"],
  });
  assert.deepEqual(audience.interests, [
    "Gaming",
    "新しい 音楽",
    "C++",
    "Café",
  ]);
  assert.deepEqual(AudienceSchema.parse(audience), audience);
  assert.equal(interestKey("  Синий  ＪＡＺＺ  "), interestKey("синий jazz"));
  for (const tag of [
    " ",
    "a\nb",
    "\u200b",
    "x\u202Ey",
    "<ad>",
    "＜ad＞",
    "x".repeat(maxInterestLength + 1),
  ])
    assert(!InterestSchema.safeParse(tag).success);
});

test("The public description rejects personal details outside its schema and duplicate criteria", () => {
  for (const invalid of [
    { emails: ["somebody@example.com"] },
    { ages: ["18"] },
    { ages: [ageBands[1], ageBands[1]] },
    { regions: ["Anywhere"] },
    { genders: [null] },
    { interests: ["Gaming", " GAMING"] },
    { interests: ["Lo  Fi", "Lo fi"] },
    {
      interests: Array.from(
        { length: maxInterests + 1 },
        (_, i) => "Style " + i,
      ),
    },
  ])
    assert(
      !AudienceSchema.safeParse({ ...emptyAudience(), ...invalid }).success,
    );
});

test("An unrestricted brief and an unknown profile yield no score", () => {
  assert.deepEqual(matchAudience(open, profile), {
    score: null,
    matches: [],
    misses: [],
    unknown: [],
  });
  const wanted = { ...open, targetAudience: profile.targetAudience };
  assert.deepEqual(
    matchAudience(wanted, { ...profile, targetAudience: emptyAudience() }),
    {
      score: null,
      matches: [],
      misses: [],
      unknown: ["Age", "Gender", "Interests", "Region"],
    },
  );
});

test("Each field has equal weight and multiple selections within one field are alternatives", () => {
  const brief = {
    category: "Gaming",
    language: "English",
    targetAudience: {
      ages: ["25–34", "45–54"],
      genders: ["Men"],
      regions: ["Oceania", "South Asia"],
      interests: ["Bass", "Synths", "DRUM &  bass"],
    },
  } as const;
  const wanted = {
    ...brief,
    targetAudience: AudienceSchema.parse(brief.targetAudience),
  };
  assert.deepEqual(matchAudience(wanted, profile), {
    score: 67,
    matches: ["Language", "Age", "Interests", "Region"],
    misses: ["Category", "Gender"],
    unknown: [],
  });
  assert.equal(matchAudience(profile, profile).score, 100);
});

test("A missing field is explicit and does not change the denominator, substring tags do not match", () => {
  const brief = {
    ...open,
    language: "English" as const,
    targetAudience: {
      ...emptyAudience(),
      ages: ["35–44"],
      interests: ["bass"],
    },
  };
  assert.deepEqual(
    matchAudience(brief, {
      ...profile,
      targetAudience: { ...profile.targetAudience, ages: [] },
    }),
    {
      score: 50,
      matches: ["Language"],
      misses: ["Interests"],
      unknown: ["Age"],
    },
  );
  assert.equal(matchAudience({ ...brief, language: "Any" }, profile).score, 0);
  assert.equal(
    matchAudience(
      {
        ...open,
        targetAudience: { ...emptyAudience(), interests: ["  DRUM &   bass "] },
      },
      profile,
    ).score,
    100,
  );
});
