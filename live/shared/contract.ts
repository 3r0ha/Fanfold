import type { Banner } from "./banner.ts";
import type { Scenario, Event, Run } from "./scenario.ts";
export type Receipt = {
  key: string;
  amount: number;
  hash: string;
  status: "pending" | "held" | "paid" | "cancelled" | "error";
  invoice: string | null;
  payment: string | null;
  external?: true;
};
export type Funding = {
  mode: "sponsor" | "crowd" | "free";
  amount: number;
  goal: number;
  requireObs?: boolean;
};
export type AudioOutput = "host" | "obs";
export type EffectKind = "mask" | "wheel";
export type EffectReading = {
  stageId: string;
  kind: EffectKind;
  requiredMs: number;
  observedMs: number;
};
export type ObsAudioReport = "started" | "ended" | "stopped" | "error";
export type ObsAudioRequest = {
  id: string;
  stageId: string;
  actor: string;
  state: "claim" | ObsAudioReport;
};
export type Room = Funding & {
  fiberNetwork?: "pudge";
  id: string;
  scenario: Scenario;
  sponsor: string;
  banner?: Banner;
  status:
    | "funding"
    | "ready"
    | "playing"
    | "settling"
    | "paid"
    | "cancelled"
    | "complete";
  run: Run;
  deadline: number;
  receipts: Receipt[];
  effects?: EffectReading[];
  reason: string;
  observedMs: number;
  obsMs?: number;
  streamMs?: number;
  // Only for paid sponsor tickets checked against an operator's video feed.
  requireWitness?: true;
  witnessMs?: number;
  draw?: number;
  trackId?: string;
  audioMs?: number;
  owner?: string;
  ticket?: boolean;
  externalPayer?: true;
  donation?: true;
  // Only direct viewer requests. Creator-authored video scenes keep their cues.
  alertKind?: "video" | "mask";
  messageTrial?: true;
  audioOutput?: AudioOutput;
  obsAudio?: "preparing" | "muted" | ObsAudioReport;
  hideAmount?: true;
  replay?: true;
  ownSponsorship?: true;
  videoChoice?: "alert-only" | "with-clip";
  videoStopped?: boolean;
};
export type Action = {
  id: string;
  stageId: string;
  actor: string;
  action:
    "cut" | "fund" | "start" | "stop" | "event" | "frame" | "effect" | "mute";
  effect?: EffectKind;
  playVideo?: boolean;
  audioOutput?: AudioOutput;
  event?: Event;
  sponsor?: string;
  banner?: Banner;
  trackId?: string;
  positionMs?: number;
  obs?: "active" | "streaming";
};
export type Role = "host" | "view" | "sponsor" | "overlay";

export function isDonation(room: Room) {
  return !!(
    room.donation ||
    room.messageTrial ||
    room.replay ||
    room.alertKind === "video"
  );
}
