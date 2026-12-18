import { neutralFace } from "../shared/masks.ts";

// These landmarks are measured once on the bundled sample. Both previews
// operate offline without initializing a camera or a vision runtime.
export const portrait = neutralFace.map(({ x, y }) => ({
  x: (824 + (x - 0.5) * 736) / 1672,
  y: (373 + (y - 0.5) * 825) / 941,
}));
portrait[1] = { x: 824 / 1672, y: 465 / 941 };
portrait[10] = { x: 821 / 1672, y: 165 / 941 };
