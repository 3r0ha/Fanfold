import { AudienceSchema, emptyAudience } from "./audience.ts";
import { creatorTerms, brandCategory } from "./creatorTerms.ts";
import { z } from "zod";
import { BannerSchema } from "./banner.ts";
import { Handle, type Ticket } from "./channel.ts";

const line = (max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .regex(
      /^[^<>\p{Cc}\u202A-\u202E\u2066-\u2069]*$/u,
      "Use plain text on one line.",
    );
const id = z.uuidv4().toLowerCase();
const amount = z.int().min(0).max(100);
const revision = z.int().positive();
export const PARTNER_CUE_SECONDS = 3;
export const SPONSOR_READY_MINUTES = 5;
export const WITNESS_FRESH_MS = 3000;
export type WitnessFeed =
  "recent" | "stale" | "missing" | "disabled" | "unknown";

export type HostQueue = {
  handle: string;
  pending: number;
  now: number;
  next?: { id: string; until: number };
};
export const categories = [
  "Gaming",
  "Music",
  "Art",
  "Sports",
  "Talk",
  "Education",
  "Technology",
  "Lifestyle",
  "Other",
] as const;
export const languages = [
  "English",
  "Spanish",
  "Portuguese",
  "French",
  "German",
  "Russian",
  "Chinese",
  "Japanese",
  "Korean",
  "Turkish",
  "Hindi",
  "Arabic",
  "Other",
] as const;
export const platforms = ["Twitch", "YouTube", "Kick", "Other"] as const;
// Keep only the public ID. Shared clip URLs may also carry tracking parameters.
function canonicalHighlight(raw: string) {
  const url = URL.parse(raw);
  if (
    !url ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port
  )
    return;
  const host = url.hostname.replace(/^www\./, "");
  if (
    host === "youtube.com" ||
    host === "m.youtube.com" ||
    host === "youtu.be"
  ) {
    const id =
      host === "youtu.be"
        ? url.pathname.match(/^\/([\w-]{11})\/?$/)?.[1]
        : url.pathname === "/watch"
          ? url.searchParams.get("v")
          : url.pathname.match(/^\/(?:shorts|live)\/([\w-]{11})\/?$/)?.[1];
    if (id && /^[\w-]{11}$/.test(id))
      return "https://www.youtube.com/watch?v=" + id;
  }
  const slug =
    host === "clips.twitch.tv"
      ? url.pathname.match(/^\/([\w-]{3,150})\/?$/)?.[1]
      : host === "twitch.tv"
        ? url.pathname.match(/^\/[\w]+\/clip\/([\w-]{3,150})\/?$/)?.[1]
        : null;
  if (slug) return "https://clips.twitch.tv/" + slug;
}
export const HighlightSchema = z.strictObject({
  title: line(70),
  url: z
    .string()
    .trim()
    .max(300)
    .overwrite((url) => canonicalHighlight(url) ?? url)
    .refine(
      (url) => !!canonicalHighlight(url),
      "Use a public HTTPS YouTube video or Twitch clip link.",
    ),
});
export const ProfileSchema = z
  .strictObject({
    ...creatorTerms,
    targetAudience: AudienceSchema.default(emptyAudience),
    highlights: z
      .array(HighlightSchema)
      .max(3)
      .refine(
        (entries) => new Set(entries.map((e) => e.url)).size === entries.length,
        "Choose different clips.",
      )
      .optional(),
    pitch: line(180),
    category: z.enum(categories),
    language: z.enum(languages),
    platform: z.enum(platforms),
    url: z
      .url({ protocol: /^https$/ })
      .max(300)
      .refine((s) => {
        const u = URL.parse(s);
        if (!u) return false;
        return !u.username && !u.password && !u.port;
      }, "Use a public HTTPS channel link."),
    schedule: line(90, 0),
    audience: z.int().min(0).max(100000000).optional(),
    listed: z.boolean(),
  })
  .superRefine((p, ctx) => {
    const u = URL.parse(p.url);
    if (!u) return;
    const domain = {
      Twitch: "twitch.tv",
      YouTube: "youtube.com",
      Kick: "kick.com",
      Other: null,
    }[p.platform];
    if (
      domain &&
      (!u.pathname.replaceAll("/", "") ||
        (u.hostname !== domain && !u.hostname.endsWith("." + domain)))
    )
      ctx.addIssue({
        code: "custom",
        path: ["url"],
        message: "Enter your channel URL on " + domain + ".",
      });
  });
export type Profile = z.infer<typeof ProfileSchema>;
export type Creator = Profile & {
  paidEligible?: boolean;
  witnessReady?: boolean;
  handle: string;
  name: string;
  avatar?: string;
  cover?: string;
  amount: number;
  seconds: number;
  placements: z.infer<typeof BannerSchema>["placement"][];
  completed: number;
  revision: number;
};
export const BriefSchema = z
  .strictObject({
    targetAudience: AudienceSchema.default(emptyAudience),
    brand: line(32),
    brandCategory,
    destination: z
      .url({ protocol: /^https$/ })
      .max(500)
      .refine((raw) => {
        const url = URL.parse(raw);
        return (
          !!url &&
          !url.username &&
          !url.password &&
          !url.port &&
          url.hostname.includes(".") &&
          !/[\s\\]/u.test(raw)
        );
      }, "Choose a public HTTPS page.")
      .optional(),
    title: line(68),
    description: line(480),
    category: z.enum([...categories, "Any"]),
    language: z.enum([...languages, "Any"]),
    message: line(120, 0),
    banner: BannerSchema.optional(),
    requireObs: z.boolean(),
    requireWitness: z.boolean().optional(),
    amount,
    seconds: z.int().min(5).max(90),
    slots: z.int().min(1).max(25),
    endsAt: z.iso.datetime(),
    target: Handle.optional(),
  })
  .superRefine((b, c) => {
    const issue = (m: string, key: string) =>
      c.addIssue({ code: "custom", message: m, path: [key] });
    if (!b.banner && !b.message)
      issue("Add a banner or the text you want on screen.", "message");
    if (b.target && b.slots !== 1)
      issue("A direct invitation has one spot.", "slots");
    if (b.requireObs && !b.amount)
      issue("The OBS live requirement is for paid spots.", "requireObs");
    if (b.requireWitness && (!b.requireObs || !b.banner || !b.amount))
      issue(
        "Independent verification requires a paid banner and live OBS.",
        "requireWitness",
      );
    if (b.destination && (!b.banner || b.target))
      issue("Campaign links require a public banner.", "destination");
  });
export type Brief = z.infer<typeof BriefSchema>;
export type Campaign = Brief & {
  fiberNetwork?: "pudge";
  clicks?: number;
  id: string;
  sponsor: string;
  createdAt: string;
  closed: boolean;
  remaining: number;
};
export type PriceOffer = {
  by: string;
  amount: number;
  note: string;
  at: string;
};
export type Deal = {
  /** Private, advisory input freshness. No banner or broadcast claim. */
  witnessFeed?: WitnessFeed;
  messages?: { by: string; at: string; note: string }[];
  /** Incoming notes unseen by the signed-in participant only. */
  unreadMessages?: number;
  sponsorReadyUntil?: string;
  scheduledAt?: string;
  proposedTime?: { by: string; at: string };
  id: string;
  campaignId: string;
  creatorProfile: Creator;
  creator: string;
  sponsor: string;
  revision: number;
  status:
    | "negotiating"
    | "booked"
    | "started"
    | "declined"
    | "withdrawn"
    | "cancelled"
    | "expired";
  offers: PriceOffer[];
  updatedAt: string;
  ticket?: Ticket;
};
export type PartnerBoard = {
  fiberNetwork?: "pudge";
  operatorSandbox?: true;
  witnessEnabled?: boolean;
  witnessReady?: boolean;
  payments: boolean;
  externalPayer: boolean;
  actor: string | null;
  profile: Profile | null;
  profileRevision: number;
  creators: Creator[];
  campaigns: Campaign[];
  deals: Deal[];
};
const actor = Handle;
export const PartnerCommandSchema = z.discriminatedUnion("action", [
  z.strictObject({
    actor,
    action: z.literal("profile"),
    revision: z.int().nonnegative(),
    profile: ProfileSchema,
  }),
  z.strictObject({
    actor,
    action: z.literal("publish"),
    id,
    brief: BriefSchema,
    expectedNetwork: z.enum(["devnet", "pudge"]).optional(),
  }),
  z.strictObject({ actor, action: z.literal("close"), id }),
  z.strictObject({
    actor,
    action: z.literal("apply"),
    id,
    campaignId: id,
    profileRevision: z.int().nonnegative().optional(),
    initialProfile: ProfileSchema.optional(),
    amount,
    note: line(240, 0),
  }),
  z.strictObject({
    actor,
    action: z.literal("invite"),
    id,
    campaignId: id,
    creator: Handle,
    profileRevision: revision,
    amount,
    note: line(240, 0),
  }),
  z.strictObject({
    actor,
    action: z.literal("discuss"),
    id,
    revision,
    note: line(320),
  }),
  z.strictObject({
    actor,
    action: z.literal("schedule"),
    id,
    revision,
    at: z.iso.datetime(),
  }),
  z.strictObject({
    actor,
    action: z.literal("confirmTime"),
    id,
    revision,
  }),
  z.strictObject({
    actor,
    action: z.literal("declineTime"),
    id,
    revision,
  }),
  z.strictObject({
    actor,
    action: z.literal("withdrawTime"),
    id,
    revision,
  }),
  z.strictObject({
    actor,
    action: z.literal("readiness"),
    ready: z.boolean(),
    id,
    revision,
  }),
  z.strictObject({
    actor,
    action: z.literal("counter"),
    id,
    revision,
    amount,
    note: line(240, 0),
  }),
  z.strictObject({
    actor,
    action: z.literal("prepare"),
    id,
    revision,
    expectedReadyUntil: z.iso.datetime().optional(),
  }),
  z.strictObject({
    actor,
    action: z.enum([
      "accept",
      "decline",
      "withdraw",
      "cancel",
      "fund",
      "release",
    ]),
    id,
    revision,
  }),
]);
export type PartnerCommand = z.infer<typeof PartnerCommandSchema>;
export type PartnerResult = { id?: string };
export function priceOf(deal: Deal) {
  return deal.offers[deal.offers.length - 1];
}
export function partnerPrice(value: number) {
  return value ? value + " test CKB" : "Free";
}
