import { alertDesignPresets } from "./alertDesign.ts";
import { defaultCue } from "./alertCue.ts";
import { alertSettings } from "./alerts.ts";
import { defaultPage } from "./channel.ts";
import { requiredMs } from "./playback.ts";

export const duration = 30;
export const minimum = requiredMs(duration);
export const limit = duration * 1000;

export function rehearsalPage(style: string) {
  const page = defaultPage("Studio Echo");
  const preset = alertDesignPresets.find((p) => p.name === style);
  if (!preset) throw Error("Choose a known alert design.");
  page.offers.find((o) => o.kind === "message")!.seconds = duration;
  page.alerts = {
    ...alertSettings(page),
    cue: { ...defaultCue(), instrument: "marimba" },
    sound: "none",
    design: { ...preset.design, x: 50 },
  };
  return page;
}

export type RehearsalStep =
  | "compose"
  | "review"
  | "confirm"
  | "playing"
  | "declined"
  | "released"
  | "settled";
export type RehearsalAction =
  "submit" | "approve" | "decline" | "hold" | "reset" | { visibleMs: number };

// Only the browser rehearsal uses this state machine. No payment is created.
export function rehearse(
  step: RehearsalStep,
  action: RehearsalAction,
): RehearsalStep {
  if (action === "reset") return "compose";
  if (step === "compose" && action === "submit") return "review";
  if (step === "review" && action === "approve") return "confirm";
  if (step === "review" && action === "decline") return "declined";
  if (step === "confirm" && action === "hold") return "playing";
  if (step === "playing" && typeof action === "object") {
    const ms = action.visibleMs;
    return Number.isInteger(ms) && ms >= minimum && ms <= limit
      ? "settled"
      : "released";
  }
  return step;
}
