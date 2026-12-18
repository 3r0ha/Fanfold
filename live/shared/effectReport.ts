import { z } from "zod";
import type { EffectKind, EffectReading } from "./contract.ts";
import type { Scenario } from "./scenario.ts";

// Keep only displayed measurements. Never export camera data, votes, source
// identities or playback clocks, even if a future snapshot includes them.
export const effectReadings = z
  .array(
    z.object({
      stageId: z.string().regex(/^[a-z][a-z0-9_-]{0,23}$/),
      kind: z.enum(["mask", "wheel"]),
      observedMs: z.int().nonnegative(),
      requiredMs: z.int().positive(),
    }),
  )
  .max(48);

export function measuredEffects(raw: unknown) {
  const effects = raw == null ? undefined : effectReadings.parse(raw);
  return effects?.length ? effects : undefined;
}

export function possibleEffects({ stages }: Scenario): EffectKind[] {
  const kinds: EffectKind[] = [];
  if (stages.some((s) => s.mask)) kinds.push("mask");
  if (stages.some((s) => s.mode === "random")) kinds.push("wheel");
  return kinds;
}

export const videoTerms =
  "The tip depends on showing the donation alert. The host decides whether to play the clip. YouTube playback is free.";

export function effectTerms(kinds: EffectKind[]) {
  const terms: string[] = [];
  if (kinds.includes("mask"))
    terms.push(
      "Mask camera must show the mask on a face for at least 75% of each mask scene played.",
    );
  if (kinds.includes("wheel"))
    terms.push(
      "Host or the overlay must show the wheel for at least 75% of each spin scene played. The price is independent of the result.",
    );
  return terms;
}

export function effectFacts(readings: EffectReading[]): [string, string][] {
  return readings.map(({ kind, stageId, observedMs, requiredMs }) => [
    `${kind === "mask" ? "Mask on face" : "Wheel"} · ${stageId}`,
    `${observedMs} ms shown · ${requiredMs} ms required`,
  ]);
}
