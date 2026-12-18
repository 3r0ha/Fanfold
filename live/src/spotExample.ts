import { requiredMs } from "../shared/playback.ts";

// The landing preview uses only the browser clock. The full sample can
// also model OBS and the operator feed. Neither creates a room or invoice.
export const sampleSeconds = 12;
export const sampleThreshold = requiredMs(sampleSeconds);
export const sampleCounteroffer = 6;
export const sampleVisibleMs = 10_000;
export function qualifies(ms: number) {
  return ms >= sampleThreshold && ms <= sampleSeconds * 1000;
}
