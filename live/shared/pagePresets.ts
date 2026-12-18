import type { Page } from "./channel.ts";
export type Theme = Pick<
  Page,
  | "background"
  | "surface"
  | "ink"
  | "accent"
  | "radius"
  | "layout"
  | "pattern"
  | "font"
>;
export const styles: Record<string, Theme> = {
  Backstage: {
    background: "#2b223e",
    surface: "#fffaf0",
    ink: "#251b30",
    accent: "#d7f65e",
    radius: 20,
    layout: "split",
    font: "archivo",
    pattern: "waves",
  },
  Daybreak: {
    background: "#eac7bc",
    surface: "#fff8f4",
    ink: "#391820",
    accent: "#9d1c48",
    radius: 5,
    layout: "poster",
    font: "serif",
    pattern: "none",
  },
  Broadcast: {
    background: "#132a3c",
    surface: "#102336",
    ink: "#eff9ff",
    accent: "#85f7ce",
    radius: 2,
    layout: "stack",
    font: "mono",
    pattern: "lines",
  },
  Lido: {
    background: "#1b52ae",
    surface: "#fffaf1",
    ink: "#112453",
    accent: "#ffbb44",
    radius: 32,
    layout: "split",
    font: "round",
    pattern: "dots",
  },
};
