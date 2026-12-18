import { z } from "zod";

const durationMs = 30_000;
const requiredMs = (durationMs * 3) / 4;
const sample = z.strictObject({
  id: z.uuidv4().toLowerCase(),
  hash: z.string().regex(/^0x[a-f0-9]{64}$/),
  createdAt: z.iso.datetime({ offset: true }),
  observedMs: z.int().positive().max(durationMs),
  obsMs: z.int().positive().max(durationMs),
  streamMs: z.literal(0),
  obsAudio: z.literal("ended"),
});

// These two saved donations used the visible time rule. The Browser Source
// also reported OBS activity and audio state, independently of settlement.
const messageRuns = z.strictObject({
  network: z.literal("local Fiber devnet"),
  currency: z.literal("Fibd"),
  amount: z.literal(1),
  durationMs: z.literal(durationMs),
  requiredMs: z.literal(requiredMs),
  runs: z.tuple([
    sample.extend({
      status: z.literal("cancelled"),
      invoice: z.literal("Cancelled"),
      payment: z.literal("Failed"),
    }),
    sample.extend({
      status: z.literal("paid"),
      invoice: z.literal("Paid"),
      payment: z.literal("Success"),
    }),
  ]),
});

export function validateMessageRuns(data: unknown) {
  const record = messageRuns.parse(data);
  const [cancelled, paid] = record.runs;
  if (cancelled.id === paid.id || cancelled.hash === paid.hash)
    throw Error(
      "The two donations must have different IDs and payment hashes.",
    );
  if (Date.parse(cancelled.createdAt) >= Date.parse(paid.createdAt))
    throw Error("The cancelled run must precede the paid run.");
  for (const run of record.runs) {
    if (run.obsMs > run.observedMs)
      throw Error("OBS activity exceeds the visible time.");
    if (run.observedMs >= requiredMs !== (run.status === "paid"))
      throw Error("Donation outcome disagrees with the 75% visibility rule.");
  }
  if (paid.obsMs < requiredMs)
    throw Error("The paid run lacks 75% OBS coverage.");
  return record;
}
