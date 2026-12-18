import { AlertFinish } from "./alertFinish.ts";
import { z } from "zod";
import type { Page } from "./channel.ts";
import type { Layer } from "./scenario.ts";

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const position = z.int().min(0).max(100);

// Explicit custom designs keep the original layout unless a finish is chosen.
// A channel that has never been styled starts with the Studio preset.
export const AlertDesignSchema = z
  .strictObject({
    finish: AlertFinish,
    x: position,
    y: position,
    width: z.int().min(32).max(96),
    shape: z.enum(["panel", "ticket", "pill", "clear"]),
    radius: z.int().min(0).max(50),
    opacity: z.number().min(0).max(1),
    background: color,
    ink: color,
    accent: color,
    outline: color,
    border: z.int().min(0).max(10),
    font: z.enum(["archivo", "mono", "serif", "condensed", "round"]),
    fontSize: z.int().min(60).max(150),
    weight: z.int().min(300).max(900),
    icon: z.enum(["none", "image", "heart", "star", "diamond"]),
    iconSize: z.int().min(40).max(100),
    asset: z.string().regex(/^[a-f0-9]{64}$/),
    motion: z.enum(["still", "float", "pulse", "pop", "spin"]),
  })
  .partial()
  .refine((d) => d.icon !== "image" || !!d.asset, {
    path: ["asset"],
    message: "Choose an image for this alert.",
  });

export type AlertDesign = z.infer<typeof AlertDesignSchema>;
type Layout = Required<Omit<AlertDesign, "asset">> & Pick<AlertDesign, "asset">;

export function resolveAlertDesign(page: Page): Layout {
  const d = page.alerts?.design ?? studioAlert;
  return {
    finish: d?.finish ?? "plain",
    x: d?.x ?? 50,
    y: d?.y ?? 74,
    width: d?.width ?? 78,
    shape: d?.shape ?? "panel",
    radius: d?.radius ?? 14,
    opacity: d?.opacity ?? 1,
    background: d?.background ?? page.surface,
    ink: d?.ink ?? page.ink,
    accent: d?.accent ?? page.accent,
    outline: d?.outline ?? page.background,
    border: d?.border ?? 0,
    font: d?.font ?? page.font,
    fontSize: d?.fontSize ?? 100,
    weight: d?.weight ?? 750,
    icon: d?.icon ?? "heart",
    iconSize: d?.iconSize ?? 100,
    asset: d?.asset,
    motion: d?.motion ?? "pulse",
  };
}

// All external positions use the same 0–100 frame coordinates as Art.
// Short messages use a 4:1 plate. Long copy can grow toward the centre of the frame.
export function alertBounds(
  { x, y, width }: Pick<Layout, "x" | "y" | "width">,
  stretch = 1,
) {
  const height = width * (4 / 9) * stretch;
  const safe = (v: number, span: number) =>
    Math.min(99 - span / 2, Math.max(1 + span / 2, v));
  return { x: safe(x, width), y: safe(y, height), width, height };
}

// SVG coordinates relative to the centre of a 4:1 plate. In ticket mode
// leave straight material between the corner curves and the punched edges.
export function platePath(width: number, plate: NonNullable<Layer["plate"]>) {
  const x = width / 2,
    y = width / 8;
  const cut = plate.ticket ? y * 0.165 : 0;
  const r = Math.min((y * plate.radius) / 50, y - cut * 1.25);
  return [
    `M${-x + r} ${-y}H${x - r}Q${x} ${-y} ${x} ${-y + r}`,
    cut && `V${-cut}a${cut} ${cut} 0 0 0 0 ${2 * cut}`,
    `V${y - r}Q${x} ${y} ${x - r} ${y}H${-x + r}Q${-x} ${y} ${-x} ${y - r}`,
    cut && `V${cut}a${cut} ${cut} 0 0 0 0 ${-2 * cut}`,
    `V${-y + r}Q${-x} ${-y} ${-x + r} ${-y}Z`,
  ]
    .filter(Boolean)
    .join(" ");
}

export const studioAlert: AlertDesign = {
  finish: "fold",
  shape: "panel",
  width: 68,
  y: 80,
  radius: 16,
  font: "archivo",
  background: "#1A1430",
  accent: "#FF9ECD",
  ink: "#FFFAFF",
  outline: "#9A81CE",
  border: 2,
  icon: "heart",
  motion: "pop",
  weight: 570,
  fontSize: 108,
};

export const alertDesignPresets: { name: string; design: AlertDesign }[] = [
  { name: "Studio", design: studioAlert },
  {
    name: "Arcade",
    design: {
      finish: "pixel",
      shape: "ticket",
      radius: 5,
      width: 72,
      y: 79,
      font: "round",
      background: "#F4EEFF",
      accent: "#613ACD",
      ink: "#241542",
      border: 4,
      outline: "#3B2269",
      icon: "star",
      motion: "pop",
      weight: 580,
      fontSize: 109,
    },
  },
  {
    name: "Cinema",
    design: {
      finish: "velvet",
      shape: "pill",
      width: 76,
      y: 79,
      font: "serif",
      background: "#192F34",
      accent: "#F6D6A0",
      ink: "#FFF5DC",
      border: 2,
      outline: "#D9BF87",
      icon: "diamond",
      motion: "still",
      weight: 500,
      fontSize: 115,
    },
  },
  {
    name: "Caption",
    design: {
      finish: "caption",
      shape: "clear",
      width: 80,
      y: 78,
      font: "condensed",
      accent: "#C4FCF4",
      ink: "#FFFFFF",
      border: 10,
      outline: "#160E27",
      icon: "none",
      motion: "still",
      weight: 800,
      fontSize: 127,
    },
  },
];
