import { z } from "zod";
import type { RequestInput } from "./channel.ts";
import { parseVideo } from "./video.ts";

// Both request text and blocked phrases use the same normalized spelling.
// Treat phrases as literal substrings. User input never becomes a regex.
function folded(text: string) {
  return text
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(/\s+/gu, " ")
    .trim()
    .toLowerCase();
}

const phrase = z
  .string()
  .max(512)
  .transform(folded)
  .pipe(
    z
      .string()
      .min(1, "Enter a word or phrase.")
      .max(64, "Use phrases of 64 characters or fewer.")
      .regex(/^[^\p{Cc}]+$/u, "Use plain text."),
  );

const video = z
  .string()
  .trim()
  .max(2048)
  .transform((value, ctx) => {
    try {
      return parseVideo(value).youtube;
    } catch {
      ctx.addIssue({
        code: "custom",
        message: "Enter a YouTube link or an 11-character video ID.",
      });
      return z.NEVER;
    }
  });

function hostname(url: URL) {
  return url.hostname.toLowerCase().replace(/\.$/, "");
}

const domain = z
  .string()
  .trim()
  .max(2048)
  .transform((value, ctx) => {
    try {
      const link = /^https?:\/\//i.test(value);
      if (!value || /[\s\\]/u.test(value) || (!link && /[?#@:]/.test(value)))
        throw Error();
      const url = new URL(link ? value : `https://${value}`);
      const host = hostname(url);
      const labels = host.split(".");
      if (
        url.username ||
        url.password ||
        (!link && url.pathname !== "/") ||
        host.length > 253 ||
        labels.length < 2 ||
        /^[0-9.]+$/.test(host) ||
        !labels.every((label) =>
          /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label),
        )
      )
        throw Error();
      return host;
    } catch {
      ctx.addIssue({
        code: "custom",
        message: "Enter an audio domain or a link to the stream.",
      });
      return z.NEVER;
    }
  });

function unique(values: string[]) {
  return Array.from(new Set(values));
}

export const PolicySchema = z.strictObject({
  blockedWords: z.array(phrase).max(100).transform(unique),
  blockedVideos: z.array(video).max(100).transform(unique),
  blockedHosts: z.array(domain).max(50).transform(unique),
  cooldown: z.int().min(0).max(3600),
});

export type Policy = z.infer<typeof PolicySchema>;

export function defaultPolicy(): Policy {
  return { blockedWords: [], blockedVideos: [], blockedHosts: [], cooldown: 0 };
}

export function parsePolicy(input: unknown): Policy {
  return PolicySchema.parse(input);
}

// This explanation is for the channel owner. Never include a matched phrase,
// private policy entry or media URL in the public submission response.
export function moderationIssue(
  policy: Policy,
  input: RequestInput,
): string | undefined {
  const name = folded(input.name);
  const message = folded(input.message);
  if (policy.blockedWords.some((p) => name.includes(p)))
    return "Blocked phrase in name";
  if (policy.blockedWords.some((p) => message.includes(p)))
    return "Blocked phrase in message";
  if (
    input.kind === "video" &&
    input.source &&
    policy.blockedVideos.includes(parseVideo(input.source).youtube)
  )
    return "Blocked YouTube video";
  if (
    input.kind === "music" &&
    input.source &&
    /^https:\/\//i.test(input.source)
  ) {
    const host = hostname(new URL(input.source));
    if (
      policy.blockedHosts.some(
        (entry) => host === entry || host.endsWith(`.${entry}`),
      )
    )
      return "Blocked audio domain";
  }
}
