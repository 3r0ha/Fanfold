import { z } from "zod";

// Up to eight eighth notes. Even at 100 BPM the final decay fits inside
// the three-second arrival scene and leaves space for the spoken message.
export const AlertCueSchema = z.strictObject({
  instrument: z.enum(["bell", "keys", "synth", "marimba"]),
  steps: z
    .array(z.int().min(0).max(8))
    .min(1)
    .max(8)
    .refine((notes) => notes.some(Boolean), "Choose at least one note."),
  bpm: z.int().min(100).max(240),
  volume: z.number().min(0.05).max(1),
});

export type AlertCue = z.infer<typeof AlertCueSchema>;

export function defaultCue(): AlertCue {
  return { instrument: "bell", steps: [1, 3, 5, 0, 8], bpm: 160, volume: 0.75 };
}

export function cueHasSound(stage: { sound: string; cue?: AlertCue }) {
  return !!stage.cue || stage.sound !== "none";
}
