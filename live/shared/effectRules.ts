import type { Stage } from "./scenario.ts";

export function effectIssue(stage: Stage): string | undefined {
  const { id, mask } = stage;
  if (!mask) return;
  if (!mask.parts.length)
    return `Scene "${id}" has an empty mask. Add a mask part or remove the mask.`;
  if (mask.parts.some((part) => part.kind === "image" && !part.asset))
    return `Scene "${id}" has a mask sticker without an image. Choose an image for every sticker in the mask editor.`;
}
