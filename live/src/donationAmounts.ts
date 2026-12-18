import {
  alertSettings,
  isTip,
  alertVariant,
  announcement,
  type AlertSettings,
} from "../shared/alerts.ts";
import type { Page } from "../shared/channel.ts";
import { lineForStream } from "./requestReview.ts";

export const cueNames: Record<AlertSettings["sound"], string> = {
  none: "No tone",
  chime: "Chime",
  pluck: "Pluck",
  drum: "Drum",
  win: "Fanfare",
};

// Check the public draft at the voice threshold. A larger amount never
// overrides the host's filter. A blank draft can still have a filtered name.
export function messageVoice(
  page: Page,
  name: string,
  message: string,
): number | "off" | "filtered" {
  const { voice, voiceMinimum = 0 } = alertSettings(page);
  if (voice === "off") return "off";
  const eligible = announcement(page, {
    kind: "message",
    name,
    message: lineForStream(message) || "…",
    amount: voiceMinimum,
  });
  return eligible ? voiceMinimum : "filtered";
}

export function quickAmounts(
  page: Page,
  offer: Pick<Page["offers"][number], "kind" | "amount">,
  name: string,
  message: string,
) {
  const { kind, amount: min } = offer;
  if (!min || min === 100 || kind === "sponsor") return [];
  const amounts = new Set([min]);
  const variants = isTip(kind) ? alertSettings(page).variants : undefined;
  const voice =
    kind === "message" || (kind === "video" && message.trim())
      ? messageVoice(page, name, message)
      : "off";
  if (typeof voice === "number" && voice > min) amounts.add(voice);
  for (const { minimum } of variants ?? [])
    if (minimum > min) amounts.add(minimum);

  // Keep the familiar shortcuts where there are few or no channel rules.
  for (const factor of [2, 5])
    if (amounts.size < 3) amounts.add(Math.min(100, min * factor));
  return [...amounts]
    .sort((a, b) => a - b)
    .map((amount) => ({
      amount,
      startsVoice:
        typeof voice === "number" &&
        voice > 0 &&
        amount === Math.max(min, voice),
      variant:
        amount === min
          ? alertVariant(page, { kind, amount })
          : variants?.find((v) => v.minimum === amount),
    }));
}
