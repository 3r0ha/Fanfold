import { z } from "zod";
import { requiredMs } from "./playback.ts";

export const placementSimulation =
  "Synthetic browser visibility, OBS streaming signals and video frames. Two separate Fiber nodes held the test payments. One hold was cancelled and the other settled. No broadcast or audience measurement.";

const seconds = 5;
const duration = seconds * 1000;
const minimum = requiredMs(seconds);
const qualified = z.int().min(minimum).max(duration);
const sample = z.strictObject({
  hash: z.string().regex(/^0x[a-f0-9]{64}$/),
  createdAt: z.iso.datetime({ precision: 3 }),
  heldInvoice: z.literal("Received"),
  heldPayment: z.literal("Inflight"),
  observedMs: qualified,
  streamMs: qualified,
});

// In this particular experiment only banner visibility changes the outcome.
// The clocks are separate. A match in the video may outlast a browser report.
const placements = z.strictObject({
  network: z.literal("local Fiber devnet"),
  currency: z.literal("Fibd"),
  amount: z.literal(1),
  durationMs: z.literal(duration),
  requiredMs: z.literal(minimum),
  simulation: z.literal(placementSimulation),
  runs: z.tuple([
    sample.extend({
      witnessMs: z.literal(0),
      status: z.literal("cancelled"),
      invoice: z.literal("Cancelled"),
      payment: z.literal("Failed"),
    }),
    sample.extend({
      witnessMs: qualified,
      status: z.literal("paid"),
      invoice: z.literal("Paid"),
      payment: z.literal("Success"),
    }),
  ]),
});

export function validatePlacementRuns(data: unknown) {
  const record = placements.parse(data);
  const [cancelled, paid] = record.runs;
  if (cancelled.hash === paid.hash)
    throw Error("The two holds must use different payment hashes.");
  if (Date.parse(cancelled.createdAt) >= Date.parse(paid.createdAt))
    throw Error("The cancelled invoice must precede the paid invoice.");
  for (const run of record.runs) {
    if (run.streamMs > run.observedMs)
      throw Error("Streaming time exceeds browser visibility.");
  }
  return record;
}
