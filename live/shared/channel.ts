import { AlertSchema } from "./alerts.ts";
import { BannerSchema } from "./banner.ts";
import { z } from "zod";
import { routeChallenge } from "./challenge.ts";
import { Color, LayerSchema, MaskSchema, ScenarioSchema } from "./scenario.ts";
import { packTiming, publicationIssue } from "./catalog.ts";
import type { EffectReading, EffectKind, Room } from "./contract.ts";
import { masks } from "./masks.ts";
import { tracks } from "./music.ts";
import { isStream } from "./streams.ts";
import { parseVideo } from "./video.ts";

const plain = (n: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(n)
    .regex(/^[^<>\p{Cc}\u202A-\u202E\u2066-\u2069]*$/u, "Use plain text.");
export const Handle = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z][a-z0-9_-]{2,23}$/,
    "Use 3–24 letters, numbers, dashes or underscores, starting with a letter.",
  );
export const kinds = [
  "message",
  "music",
  "video",
  "mask",
  "challenge",
  "sponsor",
] as const;
export type Kind = (typeof kinds)[number];
export const names: Record<Kind, string> = {
  message: "Message",
  music: "Music",
  video: "YouTube",
  mask: "Face mask",
  challenge: "Challenge",
  sponsor: "Sponsor",
};
const Asset = z.string().regex(/^[a-f0-9]{64}$/);
export const PageSchema = z
  .strictObject({
    paused: z.boolean().optional(),
    alerts: AlertSchema.optional(),
    messageArt: z.array(LayerSchema).min(1).max(8).optional(),
    name: plain(32),
    headline: plain(72),
    bio: plain(240, 0),
    button: plain(32),
    thanks: plain(150),
    placeholder: plain(100),
    rules: plain(200, 0),
    background: Color,
    surface: Color,
    ink: Color,
    accent: Color,
    font: z.enum(["archivo", "round", "serif", "mono", "condensed"]),
    layout: z.enum(["split", "stack", "poster"]),
    radius: z.int().min(0).max(38),
    pattern: z.enum(["none", "waves", "dots", "lines"]),
    avatar: Asset.optional(),
    cover: Asset.optional(),
    offers: z
      .array(
        z.strictObject({
          kind: z.enum(kinds),
          label: plain(24),
          amount: z.int().min(0).max(100),
          seconds: z.int().min(5).max(90),
          enabled: z.boolean(),
        }),
      )
      .length(kinds.length),
    bannerSlots: z
      .array(BannerSchema.shape.placement)
      .max(4)
      .refine(
        (slots) => new Set(slots).size === slots.length,
        "Use each banner position once.",
      )
      .optional(),
    challenge: ScenarioSchema.optional(),
    customMasks: z
      .array(z.strictObject({ name: plain(28), mask: MaskSchema }))
      .max(8),
  })
  .superRefine((page, ctx) => {
    if (
      page.customMasks.some(
        ({ mask }) =>
          !mask.parts.length ||
          mask.parts.some((part) => part.kind === "image" && !part.asset),
      )
    )
      ctx.addIssue({
        code: "custom",
        message: "Add at least one part and choose an image for each sticker.",
      });
    if (new Set(page.offers.map((o) => o.kind)).size !== kinds.length)
      ctx.addIssue({
        code: "custom",
        message: "Use each request type exactly once.",
      });
    if (page.messageArt) {
      const problem = publicationIssue(page.messageArt);
      const duration = page.offers.find((o) => o.kind === "message")?.seconds;
      const minimum = packTiming(page.messageArt).minimumSeconds;
      if (problem || (duration && duration < minimum))
        ctx.addIssue({
          code: "custom",
          path: ["messageArt"],
          message:
            problem ??
            `Message artwork needs ${minimum}s. Extend the alert or change the artwork.`,
        });
    }
    const offer = page.offers.find((o) => o.kind === "challenge");
    if (page.challenge && offer) {
      try {
        routeChallenge(page.challenge, offer.amount, offer.seconds);
      } catch (error) {
        ctx.addIssue({
          code: "custom",
          path: ["challenge"],
          message: (error as Error).message,
        });
      }
    }
    if (
      new Set([...masks, ...page.customMasks].map((m) => m.name.toLowerCase()))
        .size !==
      masks.length + page.customMasks.length
    )
      ctx.addIssue({
        code: "custom",
        message: "Use different names for each mask.",
      });
  });
export type Page = z.infer<typeof PageSchema>;
export function defaultPage(name: string): Page {
  return {
    name,
    headline: "What should I do next?",
    bio: "Pick a request for the live show.",
    button: "Send request",
    thanks: "Your request is in the queue.",
    placeholder: "Write a message for the stream",
    rules: "Keep it kind. Send only media you can share on stream.",
    background: "#2b223e",
    surface: "#fffaf0",
    ink: "#251b30",
    accent: "#d7f65e",
    font: "archivo",
    layout: "split",
    radius: 20,
    pattern: "waves",
    offers: kinds.map((kind) => ({
      kind,
      label: names[kind],
      amount: kind === "sponsor" ? 5 : 1,
      seconds: kind === "challenge" ? 30 : kind === "music" ? 14 : 15,
      enabled: true,
    })),
    customMasks: [],
  };
}
export type Channel = { handle: string; page: Page; revision: number };
export const RequestSchema = z
  .strictObject({
    kind: z.enum(kinds),
    name: plain(32),
    message: plain(120, 0),
    banner: BannerSchema.optional(),
    requireObs: z.literal(true).optional(),
    requireWitness: z.literal(true).optional(),
    source: z.string().trim().max(2048).optional(),
    amount: z.int().min(0).max(100),
  })
  .superRefine((v, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    if (v.banner && v.kind !== "sponsor")
      fail("Only a sponsor spot accepts a banner.");
    if (v.requireObs && (v.kind !== "sponsor" || v.amount === 0))
      fail("Only a paid sponsor spot can require a live OBS signal.");
    if (v.requireWitness && !(v.requireObs && v.banner))
      fail("Independent verification requires a banner and live OBS.");
    if (
      ["message", "challenge", "sponsor"].includes(v.kind) &&
      !v.message &&
      !v.banner
    )
      fail("Write a message first.");
    if (!["music", "video", "mask"].includes(v.kind) && v.source)
      fail("This request does not accept a source.");
    if (
      v.kind === "music" &&
      !tracks.some((t) => t.id === v.source) &&
      !isStream(v.source || "")
    )
      fail("Choose a track or paste a direct HTTPS audio link.");
    if (v.kind === "video") {
      try {
        parseVideo(v.source || "");
      } catch (e) {
        fail((e as Error).message);
      }
    }
    if (v.kind === "mask" && !v.source) fail("Choose a mask.");
  });
export type RequestInput = z.infer<typeof RequestSchema>;
export const stageBusyNotice =
  "The stage is busy. No hold placed. Try again before the countdown ends.";
export type Ticket = {
  fiberNetwork?: "pudge";
  id: string;
  handle: string;
  input: RequestInput;
  seconds: number;
  created: string;
  status: "pending" | "rejected" | "accepted" | "withdrawn";
  roomId?: string;
  deadline?: number;
  interactive?: boolean;
  requiredEffects?: EffectKind[];
  videoChoice?: Room["videoChoice"];
  videoStopped?: boolean;
  fundingRequested?: boolean;
  externalPayer?: true;
  // Only the submitting browser's individual receipt can carry an open invoice.
  externalInvoice?: { address: string; hash: string };
  stageBusy?: true;
  receipt?: { hash: string; amount: number; status: "paid" };
  trial?: boolean;
  report?: {
    startedAt?: string;
    firstVisibleAt?: string;
    observedMs: number;
    effects?: EffectReading[];
    audioMs?: number;
    obsMs?: number;
    streamMs?: number;
    witnessMs?: number;
    seconds: number;
  };
  roomStatus?: Room["status"];
  reason?: string;
};
export function checkRequest(page: Page, input: RequestInput) {
  const offer = page.offers.find((o) => o.kind === input.kind && o.enabled);
  if (!offer) throw Error("This request is not available.");
  if (
    input.banner &&
    page.bannerSlots &&
    !page.bannerSlots.includes(input.banner.placement)
  )
    throw Error("This banner position is unavailable on the channel.");
  const fixedPrice = offer.amount === 0 || input.kind === "sponsor";
  if (fixedPrice ? input.amount !== offer.amount : input.amount < offer.amount)
    throw Error("Check the current price before sending.");
  if (
    input.kind === "mask" &&
    ![...masks, ...page.customMasks].some((m) => m.name === input.source)
  )
    throw Error("Choose an available mask.");
  return offer;
}
