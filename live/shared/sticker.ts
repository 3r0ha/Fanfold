import type { Layer, Scenario } from "./scenario.ts";
export const stickerColors = {
  Lime: "#dcfa65",
  Iris: "#af9bf9",
  Rose: "#ffb6db",
  Tide: "#9ae9e2",
};
export type Tone = keyof typeof stickerColors;

// This is a regular Studio document. The interactive example and the
// editable version use exactly the same layer coordinates and typography.
export function stickerShow(label: string, tone: Tone): Scenario {
  const text =
    label
      .trim()
      .replace(/[{}<>\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, "")
      .slice(0, 12) || "REPLAY";
  const accent = stickerColors[tone];
  const ink = "#25173e",
    cream = "#fffaf4";
  function piece(
    kind: Layer["kind"],
    x: number,
    y: number,
    size: number,
    color: string,
    extra: Partial<Layer> = {},
  ): Layer {
    return { kind, x, y, size, color, ...extra };
  }
  const layers: Layer[] = [
    piece("ring", 50, 50, 48, cream, { opacity: 0.75 }),
    piece("ring", 50, 50, 50, cream, { opacity: 0.42 }),
    piece("burst", 50, 50, 45, ink, { motion: "spin" }),
    piece("burst", 50, 50, 42, accent, { motion: "spin" }),
    piece("disc", 50, 50, 31, ink),
    piece("disc", 50, 50, 29, accent),
    piece("star", 50, 34, 7, ink, { motion: "pulse", rotation: 12 }),
    piece("text", 50, 52, Math.min(17, 88 / text.length), ink, {
      outline: cream,
      stroke: 8,
      text,
      rotation: -9,
      weight: 900,
      font: "condensed",
    }),
    piece("text", 51, 67, 2.1, ink, {
      text: "ON AIR",
      tracking: 0.28,
      font: "mono",
      stroke: 0,
      weight: 700,
    }),
    piece("diamond", 17, 35, 6, cream, { motion: "float" }),
    piece("diamond", 83, 61, 6, cream, { motion: "float" }),
    piece("star", 22, 68, 5, accent, { motion: "spin" }),
    piece("star", 78, 29, 5, accent, { motion: "spin" }),
  ];
  return {
    name: text + " · " + tone,
    accent,
    description:
      "Edit the sticker in Design. Choose Catalog, then Publish component to share selected layers.",
    stages: [
      {
        id: "sticker",
        mode: "timer",
        title: text,
        prompt: "Watch the sticker",
        seconds: 8,
        target: 1,
        choices: [{ label: "Finish", to: "outro" }],
        layers,
        sound: "none",
      },
      {
        id: "outro",
        mode: "win",
        title: "Back to the show",
        prompt: "Return to the stream",
        seconds: 3,
        target: 1,
        choices: [],
        sound: "none",
        layers: [piece("star", 50, 50, 13, accent, { motion: "pop" })],
      },
    ],
  };
}
