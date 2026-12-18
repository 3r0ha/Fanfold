import { z } from "zod";
import { AlertCueSchema } from "./alertCue.ts";
import type { Page, RequestInput } from "./channel.ts";
import { AlertDesignSchema } from "./alertDesign.ts";

const volume = z.number().min(0.05).max(1);
const rate = z.number().min(0.6).max(1.6);
const sound = z.enum(["none", "chime", "pluck", "drum", "win"]);
export const AlertSchema = z.strictObject({
  design: AlertDesignSchema.optional(),
  voice: z.enum(["full", "message", "off"]),
  showAmount: z.boolean(),
  sound,
  cue: AlertCueSchema.optional(),
  voiceMinimum: z.int().min(0).max(100).optional(),
  skipSpam: z.boolean().optional(),
  variants: z
    .array(
      z.strictObject({
        minimum: z.int().min(1).max(100),
        accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
        sound,
      }),
    )
    .max(4)
    .refine(
      (list) => new Set(list.map((v) => v.minimum)).size === list.length,
      "Use a different minimum for every alert.",
    )
    .optional(),
  volume,
  rate,
});
export type AlertSettings = z.infer<typeof AlertSchema>;
const standard: AlertSettings = Object.freeze({
  voice: "full",
  showAmount: true,
  sound: "chime",
  volume: 0.9,
  rate: 1.04,
});
export const AnnouncementSchema = z.strictObject({
  text: z
    .string()
    .trim()
    .min(1)
    .max(220)
    .regex(/^[^<>\p{Cc}\u202A-\u202E\u2066-\u2069]*$/u),
  volume,
  rate,
});
export type Announcement = z.infer<typeof AnnouncementSchema>;
// A planning estimate only. A long word or an unfamiliar name may take
// longer than its word count suggests, particularly at slow reading rates.
export function readingSeconds(line: Announcement): number {
  const spoken = line.text
    .trim()
    .split(/\s+/u)
    .reduce((sum, word) => sum + Math.max(1, word.length / 8), 0);
  return Math.ceil(1 + spoken / (2.35 * line.rate));
}
type ChannelSettings = Pick<Page, "alerts">;
export function alertSettings(page: ChannelSettings): AlertSettings {
  return page.alerts ?? standard;
}

export function isTip(kind: RequestInput["kind"]) {
  return kind === "message" || kind === "video";
}

export function alertVariant(
  page: ChannelSettings,
  input: Pick<RequestInput, "kind" | "amount">,
) {
  if (!isTip(input.kind)) return;
  return alertSettings(page)
    .variants?.filter((v) => v.minimum <= input.amount)
    .sort((a, b) => b.minimum - a.minimum)[0];
}

// Keep moderated text on the card. Only the synthesized reading is skipped.
export function voiceSpam(text: string) {
  const folded = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\p{Cf}/gu, "");
  if (/(?:https?:\/\/|www\.)\S|([\p{L}\p{N}])\1{7,}/u.test(folded)) return true;
  let last = "",
    repeats = 0;
  for (const token of folded.match(/[\p{L}\p{N}]+/gu) ?? []) {
    repeats = token === last ? repeats + 1 : 1;
    if (repeats >= 5) return true;
    last = token;
  }
  return false;
}

// The same copy is used for preview, moderation and the approved stage.
// Displayed amounts describe the request and do not imply settlement.
export function announcement(
  page: ChannelSettings,
  input: RequestInput,
  trial = false,
): Announcement | undefined {
  const {
    voice,
    showAmount,
    volume,
    rate,
    voiceMinimum = 0,
    skipSpam = true,
  } = alertSettings(page);
  if (!isTip(input.kind) || voice === "off" || !input.message.trim()) return;
  if (
    input.amount < voiceMinimum ||
    (skipSpam &&
      (voiceSpam(input.message) || (voice === "full" && voiceSpam(input.name))))
  )
    return;
  if (voice === "message") return { text: input.message, volume, rate };
  const russian = /\p{Script=Cyrillic}/u.test(input.message + input.name);
  const name = input.name === "Anonymous" && russian ? "Аноним" : input.name;
  const amount =
    trial || !showAmount || !input.amount
      ? ""
      : russian
        ? `, ${input.amount} ${input.amount % 10 === 1 && input.amount !== 11 ? "тестовый" : "тестовых"} си кей би`
        : `, ${input.amount} test C K B`;
  const prefix = trial ? (russian ? "Тест. " : "Test. ") : "";
  return { text: `${prefix}${name}${amount}. ${input.message}`, volume, rate };
}
