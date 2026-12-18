import { z } from "zod";

// Percentages of the 16:9 canvas. Preserve the full creative at every size.
export const placements = {
  lower: { x: 8, y: 72, width: 84, height: 24, label: "Lower strip" },
  upper: { x: 8, y: 6, width: 84, height: 24, label: "Upper strip" },
  corner: { x: 69, y: 72, width: 28, height: 24, label: "Corner" },
  full: { x: 2, y: 6, width: 96, height: 90, label: "Full frame" },
} as const;
export const BannerSchema = z.strictObject({
  asset: z
    .string()
    .regex(/^[a-f0-9]{64}$/, "Choose an image from this studio."),
  placement: z.enum(["lower", "upper", "corner", "full"]),
});
export type Banner = z.infer<typeof BannerSchema>;
