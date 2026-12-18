import { z } from "zod";
import { LayerSchema, type Layer, type Scenario } from "./scenario.ts";
import type { Receipt } from "./contract.ts";
export function publishable(layer: Layer) {
  return (
    !layer.sourcePack && !layer.asset && !layer.hidden && layer.opacity !== 0
  );
}

type Timing = { delay?: number | null; duration?: number | null };
export type PackTiming = { minimumSeconds: number; alignedSeconds: number };

function firstCue(layers: Timing[]) {
  return layers.length ? Math.min(...layers.map((l) => l.delay ?? 0)) : 0;
}

// Keep decimal cues such as 0.3 - 0.1 on the editor timeline, including
// when an exact whole-second end would otherwise be rounded up twice.
const cue = (n: number) => Number(n.toPrecision(14));

export function packTiming(layers: Timing[]): PackTiming {
  const first = firstCue(layers);
  let minimumSeconds = 2;
  let alignedSeconds = 2;
  for (const layer of layers) {
    // Fixed clips need their entire window. Open-ended layers need at least
    // the editor's smallest display interval before the stage cuts away.
    const end = (layer.delay ?? 0) + (layer.duration ?? 0.5);
    minimumSeconds = Math.max(minimumSeconds, Math.ceil(cue(end)));
    alignedSeconds = Math.max(alignedSeconds, Math.ceil(cue(end - first)));
  }
  return { minimumSeconds, alignedSeconds };
}

export function alignPack(layers: Layer[]): Layer[] {
  const first = firstCue(layers);
  if (!first) return layers;
  return layers.map((l) => ({ ...l, delay: cue((l.delay ?? 0) - first) }));
}

export type Sales = { count: number; amount: number };
const plain = (limit: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(limit)
    .regex(/^[^<>\p{Cc}\u202A-\u202E\u2066-\u2069]+$/u);
const layers = z.array(LayerSchema).min(1).max(24);
export const PackInputSchema = z.strictObject({
  name: plain(48),
  author: plain(40),
  description: plain(160),
  price: z.int().min(0).max(100),
  layers,
});
export type PackInput = z.infer<typeof PackInputSchema>;

export function publicationIssue(layers: Layer[]) {
  if (layers.some((layer) => layer.sourcePack))
    return "Purchased layers are licensed for shows in your studio only. Use your own work or CC0 layers.";
  if (layers.some((layer) => layer.asset))
    return "Image layers stay in your studio. Choose text and shape layers to publish.";
  if (!layers.every(publishable))
    return "Remove hidden and fully transparent layers before publishing.";
}

// Only the first scene is proposed for sale. A preview must show exactly
// those layers at their original timing, including the last cue.
export function listingIssue(
  scenario: Scenario,
  listing: PackInput,
): string | undefined {
  const issue = publicationIssue(listing.layers);
  if (issue) return issue;
  const first = scenario.stages[0];
  if (!first || JSON.stringify(first.layers) !== JSON.stringify(listing.layers))
    return "The listing must match the first scene’s layers. Prepare the listing again after editing.";
  const minimum = packTiming(listing.layers).minimumSeconds;
  if (first.seconds < minimum)
    return `The first scene needs at least ${minimum} seconds to preview every layer.`;
}

export type Pack = Omit<PackInput, "layers"> &
  PackTiming & {
    id: string;
    // Unlisted items remain visible to the creator and studios with an order.
    listed: boolean;
    owned: boolean;
    mine: boolean;
    layerCount: number;
    receipt: Receipt | null;
    // Only for the creator of a paid design. This is devnet volume.
    sales?: Sales;
  };
// Guest JSON calls use X-Studio-Id. Signed-in creators use their session.
// GET /api/catalog => Pack[]
// POST /api/catalog PackInput => Pack; POST /api/catalog/:id/buy {} => Pack (poll list)
// POST /api/catalog/:id/visibility { listed: boolean } => Pack (creator only)
// GET /api/catalog/:id/source => PackInput; GET /api/catalog/:id/preview.svg
// Public previews require a listed item. Use ?library=1 with the studio for private previews.
