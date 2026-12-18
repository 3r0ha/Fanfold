import {
  isDonation,
  type ObsAudioRequest,
  type ObsAudioReport,
  type Room,
  type Role,
} from "../shared/contract.ts";
import type { Stage } from "../shared/scenario.ts";
import { cueHasSound } from "../shared/alertCue.ts";
import { obsStatus } from "./obs.ts";
import { playSound } from "./sound.ts";
import { speakAnnouncement, stopPrompt } from "./speech.ts";

let audio: AudioContext | undefined;

export function obsAudioChannel(
  room: Room,
  role: Role,
  handle: string | undefined,
) {
  if (
    role === "overlay" &&
    handle === room.owner &&
    room.status === "playing" &&
    room.audioOutput === "obs" &&
    room.obsAudio !== "muted" &&
    isDonation(room)
  )
    return handle;
}

async function report(
  channel: string,
  data: ObsAudioRequest,
  deadline: number,
): Promise<boolean | undefined> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return false;
  try {
    const response = await fetch(
      "/api/obs-audio?channel=" + encodeURIComponent(channel),
      {
        method: "POST",
        mode: "same-origin",
        credentials: "omit",
        redirect: "error",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data),
        signal: AbortSignal.timeout(Math.min(6000, remaining)),
      },
    );
    if (response.status >= 500) return;
    return response.ok && (await response.json()).accepted === true;
  } catch {
    // Transport failure is ambiguous. The server may have committed the claim.
    return;
  }
}

// Called only for an opted-in message on #overlay. Only a visible, active
// source may claim a scene. A lost claim or interruption never retries the
// line from the top, even if another OBS source is active at the same time.
export function watchObsAudio(
  channel: string,
  id: string,
  stage: Stage,
  deadline: number,
) {
  const line = stage.speak && stage.announcement;
  if (
    (!line && !cueHasSound(stage)) ||
    !obsStatus() ||
    Date.now() >= deadline
  )
    return;
  const actor = crypto.randomUUID();
  async function send(state: ObsAudioRequest["state"]) {
    const data = { id, stageId: stage.id, actor, state };
    const accepted = await report(channel, data, deadline);
    if (accepted !== undefined) return accepted;
    if (done && (state === "claim" || state === "started")) return false;
    // A single transport retry uses the same source ID and never replays audio.
    return (await report(channel, data, deadline)) === true;
  }
  const active = () => {
    const status = obsStatus();
    return status === "active" || status === "streaming";
  };
  let attempted = false;
  let claimed = false;
  let done = false;
  let stopAudio: (() => void) | undefined;
  let preparing: ReturnType<typeof setTimeout> | undefined;
  const end = setTimeout(() => finish("stopped"), deadline - Date.now());
  function finish(state: Exclude<ObsAudioReport, "started">) {
    if (done) return;
    done = true;
    clearTimeout(end);
    clearTimeout(preparing);
    stopAudio?.();
    if (claimed) void send(state);
  }
  async function start() {
    // Let an immediately unmounted React effect release its listeners first.
    await Promise.resolve();
    if (done || !active() || Date.now() >= deadline) return;
    claimed = await send("claim");
    if (!claimed) return;
    if (done) {
      void send("stopped");
      return;
    }
    try {
      if (!active()) return finish("stopped");
      if (!audio || audio.state === "closed") audio = new window.AudioContext();
      const ctx = audio;
      if (ctx.state !== "running") {
        // CEF can leave resume() pending indefinitely when autoplay is denied.
        preparing = setTimeout(() => finish("error"), 4000);
        await ctx.resume();
        clearTimeout(preparing);
      }
      if (done) return;
      if (ctx.state !== "running") return finish("error");
      const seconds = Math.min(stage.seconds, (deadline - Date.now()) / 1000);
      if (!active() || seconds <= 0) return finish("stopped");
      const onStart = () => {
        clearTimeout(preparing);
        void send("started");
      };
      if (line) {
        // A cold voice on macOS may still be warming up. Bound the HTTP transfer
        // and CEF decoding too, without reducing the playback window.
        preparing = setTimeout(() => finish("error"), 18_000);
        if (
          !speakAnnouncement(line, seconds, finish, { context: ctx, onStart })
        )
          return finish("error");
        stopAudio = stopPrompt;
      } else {
        stopAudio = playSound(stage.cue ?? stage.sound, ctx, () => finish("ended"));
        onStart();
      }
    } catch {
      finish("error");
    }
  }
  function change() {
    if (done) return;
    if (!active()) {
      if (attempted) finish("stopped");
    } else if (!attempted) {
      attempted = true;
      void start();
    }
  }
  const events = [
    "obsSourceActiveChanged",
    "obsSourceVisibleChanged",
    "obsExit",
  ];
  for (const event of events) window.addEventListener(event, change);
  window.document.addEventListener("visibilitychange", change);
  change();
  return () => {
    for (const event of events) window.removeEventListener(event, change);
    window.document.removeEventListener("visibilitychange", change);
    finish("stopped");
  };
}
