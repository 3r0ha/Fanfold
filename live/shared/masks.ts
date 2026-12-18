import type { Mask } from "./scenario.ts";

export type MaskPart = Mask["parts"][number];
type Preset = { name: string; mask: Mask };

// Coordinates and widths are fractions of the span across the cheeks.
// A pair of ears, glasses, etc. acts as one piece, centered on its anchor.
const defaults: Record<
  MaskPart["kind"],
  [MaskPart["anchor"], number, number, string]
> = {
  glasses: ["eyes", 0.96, 0, "#ff8650"],
  visor: ["eyes", 1.14, 0, "#d4ff39"],
  crown: ["forehead", 0.82, -0.07, "#ffcd3e"],
  ears: ["forehead", 1.02, 0.08, "#342441"],
  heart: ["leftEye", 0.2, 0.15, "#fa3269"],
  star: ["rightEye", 0.23, 0.14, "#ffdf40"],
  blush: ["nose", 0.88, -0.08, "#fd5879"],
  mustache: ["mouth", 0.65, -0.07, "#291b31"],
  text: ["forehead", 0.85, -0.13, "#edff53"],
  image: ["forehead", 0.58, 0, "#ffffff"],
  whiskers: ["nose", 1.28, 0.032, "#321d31"],
  gem: ["eyes", 0.15, -0.18, "#64ffd8"],
  spark: ["leftEye", 0.25, -0.2, "#f7ff71"],
};
export function newPart(kind: MaskPart["kind"]): MaskPart {
  const [anchor, size, y, color] = defaults[kind];
  return {
    kind,
    anchor,
    size,
    y,
    color,
    x: 0,
    rotation: 0,
    trigger: "always",
    ...(kind === "text" ? { text: "ON AIR" } : {}),
  };
}
function piece(
  kind: MaskPart["kind"],
  options: Partial<MaskPart> = {},
): MaskPart {
  return { ...newPart(kind), ...options };
}
function pair(
  kind: MaskPart["kind"],
  x: number,
  options: Partial<MaskPart> = {},
): MaskPart[] {
  return [
    piece(kind, {
      ...options,
      anchor: "rightEye",
      x: -x,
      rotation: -(options.rotation ?? 0),
    }),
    piece(kind, { ...options, anchor: "leftEye", x }),
  ];
}
export const masks: Preset[] = [
  {
    name: "Pit lane",
    mask: {
      parts: [
        piece("visor"),
        piece("spark", {
          x: 0.29,
          y: -0.18,
          rotation: 15,
          color: "#fffbe8",
          size: 0.23,
        }),
        ...pair("star", 0.24, {
          y: 0.25,
          size: 0.17,
          rotation: 10,
          color: "#dcff3b",
          trigger: "open",
        }),
      ],
    },
  },
  {
    name: "Alley cat",
    mask: {
      parts: [
        piece("ears"),
        piece("blush"),
        piece("whiskers"),
        piece("heart", { x: 0.31, y: -0.28, rotation: 13, trigger: "blink" }),
      ],
    },
  },
  {
    name: "Crown club",
    mask: {
      parts: [
        piece("crown", { rotation: -10, x: -0.062 }),
        piece("mustache"),
        piece("spark", { x: 0.27, y: -0.29, size: 0.23, color: "#fffacf" }),
        ...pair("gem", 0.17, {
          size: 0.126,
          y: 0.145,
          color: "#63fbf4",
          trigger: "open",
        }),
      ],
    },
  },
  {
    name: "Heartbeat",
    mask: {
      parts: [
        piece("blush", { color: "#ef497a", y: -0.047 }),
        ...pair("heart", 0.056, {
          y: 0.145,
          size: 0.175,
          color: "#fe1456",
          rotation: 10,
        }),
        ...pair("spark", 0.18, {
          size: 0.18,
          y: -0.04,
          color: "#ffed98",
          trigger: "blink",
        }),
        piece("heart", {
          anchor: "forehead",
          x: 0.21,
          y: -0.04,
          size: 0.34,
          rotation: 18,
        }),
        piece("heart", {
          anchor: "forehead",
          x: 0.41,
          y: -0.12,
          size: 0.19,
          rotation: 30,
        }),
      ],
    },
  },
  {
    name: "Midnight",
    mask: {
      parts: [
        piece("gem", { size: 0.183, color: "#86f7ff" }),
        ...pair("gem", 0.06, { size: 0.103, y: 0.16, color: "#edb9ff" }),
        ...pair("spark", 0.175, {
          size: 0.2,
          y: -0.062,
          color: "#fff4a8",
          rotation: 13,
        }),
        piece("spark", {
          anchor: "forehead",
          y: -0.06,
          size: 0.54,
          trigger: "open",
          color: "#c8adff",
        }),
      ],
    },
  },
  {
    name: "Afterparty",
    mask: {
      parts: [
        piece("glasses", { color: "#ff6641" }),
        piece("text", { text: "ENCORE", rotation: 6, y: -0.003 }),
        piece("star", { x: -0.27, y: -0.207, rotation: -14 }),
        piece("spark", {
          x: 0.235,
          y: 0.21,
          size: 0.25,
          color: "#fff9bf",
          trigger: "open",
        }),
      ],
    },
  },
];

// Neutral coordinates for preset icons. These are geometric placeholders,
// independent of the camera or any face detected at runtime.
export const neutralFace = Array.from({ length: 478 }, () => ({
  x: 0.5,
  y: 0.55,
}));
function guide(x: number, y: number, ...indices: number[]) {
  for (const index of indices) neutralFace[index] = { x, y };
}
guide(0.21, 0.57, 234);
guide(0.79, 0.57, 454);
guide(0.5, 0.26, 10);
guide(0.5, 0.89, 152);
guide(0.5, 0.644, 1);
guide(0.32, 0.5, 33);
guide(0.432, 0.5, 133);
guide(0.68, 0.5, 263);
guide(0.568, 0.5, 362);
guide(0.376, 0.48, 159);
guide(0.376, 0.52, 145);
guide(0.624, 0.48, 386);
guide(0.624, 0.52, 374);
guide(0.395, 0.72, 61);
guide(0.605, 0.72, 291);
guide(0.5, 0.711, 13);
guide(0.5, 0.729, 14);
