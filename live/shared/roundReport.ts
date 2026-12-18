import { requiredMs as minimumFor } from "./playback.ts";

export const witnessLabel = "Banner in operator feed";
export const witnessNote =
  "Fanfold looks for the booked banner in a separate video feed chosen by the operator. It can miss or misidentify artwork. A match cannot verify the feed’s origin or audience reach.";

// Keep a missing observation distinct from a measured zero. Browser and OBS
// readings cannot fill any missing time in the operator’s video feed.
export function witnessCheck(
  required: boolean,
  ms: number | null | undefined,
  minimum: number | null,
) {
  return {
    requireWitness: required,
    witnessMet: !required
      ? undefined
      : ms == null || minimum === null
        ? null
        : ms >= minimum,
  };
}

// The creator’s downloaded report and the MCP copy use the same comparisons.
// Payment evidence stays independent of these playback measurements.
export function roundThreshold(r: {
  mode: "sponsor" | "crowd" | "free";
  winMs: number | null;
  observedMs: number | null;
  audioMs: number | null;
  trackTitle: string | null;
  requireObs: boolean;
  streamMs: number | null;
  requireWitness?: boolean;
  witnessMs?: number | null;
  effects?: { observedMs: number; requiredMs: number }[];
}) {
  if (r.mode === "free") return null;
  const requiredMs = r.winMs === null ? null : minimumFor(r.winMs / 1000);
  const met = (ms: number | null) =>
    ms === null || requiredMs === null ? null : ms >= requiredMs;
  const audioRequired = r.trackTitle !== null || r.audioMs !== null;
  return {
    percent: 75,
    requiredMs,
    visibilityMet: met(r.observedMs),
    ...(r.effects?.length && {
      effectsMet: r.effects.every((e) => e.observedMs >= e.requiredMs),
    }),
    audioRequired,
    audioMet: audioRequired ? met(r.audioMs) : undefined,
    requireObs: r.requireObs,
    streamMet: r.requireObs ? met(r.streamMs) : undefined,
    ...witnessCheck(!!r.requireWitness, r.witnessMs, requiredMs),
  };
}
