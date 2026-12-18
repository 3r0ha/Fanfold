import { useEffect, useRef, useState } from "react";
import { trackFor, trackUrl } from "../shared/music.ts";
import type { Stage } from "../shared/scenario.ts";

type Transport = {
  element: HTMLAudioElement;
  owner: symbol;
  stop: () => void;
  clock: number;
  wall: number;
  progress: number;
};
let current: Transport | undefined;
let player: HTMLAudioElement | undefined;
let preparing: AbortController | undefined;
let authorized: string | undefined;
let warmTimer: number | undefined;

export function releaseAudio(el: HTMLAudioElement) {
  el.pause();
  el.removeAttribute("src");
  el.load();
}
export function stopMusic() {
  preparing?.abort();
  preparing = undefined;
  authorized = undefined;
  window.clearTimeout(warmTimer);
  current?.stop();
  current = undefined;
  if (player?.hasAttribute("src")) releaseAudio(player);
}

// Prime one reusable media element during the click with 40 ms of local silence.
// This avoids previewing a paid cue while borrowing the host's play gesture.
function silence() {
  const view = new DataView(new ArrayBuffer(364));
  function tag(at: number, text: string) {
    for (let i = 0; i < text.length; i++)
      view.setUint8(at + i, text.charCodeAt(i));
  }
  tag(0, "RIFF");
  view.setUint32(4, 356, true);
  tag(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  tag(36, "data");
  view.setUint32(40, 320, true);
  new Uint8Array(view.buffer, 44).fill(128);
  return URL.createObjectURL(new Blob([view.buffer], { type: "audio/wav" }));
}

export async function prepareMusic(
  stage: Stage,
  trackId?: string,
): Promise<void> {
  stopMusic();
  const track = trackFor(stage, trackId);
  const url = track && trackUrl(track);
  player ??= new Audio();
  const el = player;
  const task = new AbortController();
  preparing = task;
  const pulse = silence();
  const signal = task.signal;
  const timer = window.setTimeout(
    () =>
      task.abort(Error("Music took too long to start. Try another source.")),
    7000,
  );
  try {
    el.loop = false;
    el.muted = false;
    el.preload = "metadata";
    el.src = pulse;
    await new Promise<void>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
      el.play().then(resolve, reject);
    });
    signal.throwIfAborted();
    el.pause();
    if (url) {
      await new Promise<void>((resolve, reject) => {
        el.addEventListener("canplay", () => resolve(), { once: true, signal });
        el.addEventListener(
          "error",
          () => reject(Error("This source did not return playable audio.")),
          { once: true, signal },
        );
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
        el.preload = "auto";
        el.src = url;
        el.load();
      });
      signal.throwIfAborted();
      authorized = track?.stream;
      warmTimer = window.setTimeout(() => {
        if (!current) releaseAudio(el);
      }, 8000);
    } else releaseAudio(el);
  } catch (error) {
    if (preparing === task) releaseAudio(el);
    throw error;
  } finally {
    task.abort();
    if (preparing === task) preparing = undefined;
    window.clearTimeout(timer);
    URL.revokeObjectURL(pulse);
  }
}

// Sample only audible, advancing media time. Never count wall time spent
// buffering, paused, seeking or muted. A decoder timestamp jump cannot earn
// credit for more than the real time since the preceding sample.
export function musicPosition(): number | undefined {
  const t = current;
  if (!t) return;
  const el = t.element;
  const now = performance.now();
  const last = t.clock;
  const dt = now - t.wall;
  t.wall = now;
  t.clock = el.currentTime;
  if (
    el.paused ||
    el.ended ||
    el.seeking ||
    el.muted ||
    el.volume <= 0 ||
    el.readyState < 2 ||
    el.error ||
    !Number.isFinite(t.clock)
  )
    return;
  let delta = t.clock - last;
  if (
    delta < 0 &&
    el.loop &&
    Number.isFinite(el.duration) &&
    last >= el.duration - 1 &&
    t.clock < 1
  )
    delta += el.duration;
  if (!(delta > 0) || dt <= 0) return;
  t.progress += Math.min(delta * 1000, dt);
  return Math.floor(t.progress);
}

function start(
  owner: symbol,
  url: string,
  remote: boolean,
  volume: number,
  cue: number,
  elapsed: number,
  seconds: number,
  fail: (reason: string) => void,
) {
  if (remote && authorized !== url)
    throw Error("Allow this stream to start playback.");
  if (preparing) throw Error("Wait for the music check, then enable music.");
  player ??= new Audio();
  const el = player;
  const left = seconds - elapsed;
  if (left <= 0) return;
  current?.stop();
  window.clearTimeout(warmTimer);
  const events = new AbortController();
  const signal = events.signal;
  const began = performance.now();
  let audibleAt: number | undefined;
  let lastAdvance = began;
  let watched = -1;
  let watchdog: number;
  const stop = () => {
    if (current?.owner !== owner) return;
    current = undefined;
    window.clearInterval(watchdog);
    events.abort();
    releaseAudio(el);
  };
  const failed = (message: string) => {
    if (signal.aborted) return;
    stop();
    fail(message);
  };
  el.loop = !remote;
  el.preload = "auto";
  el.volume = volume * 0.1;
  if (el.getAttribute("src") !== url) el.src = url;
  if (!remote) el.currentTime = cue;
  current = {
    owner,
    element: el,
    stop,
    clock: el.currentTime,
    wall: began,
    progress: 0,
  };
  el.addEventListener(
    "playing",
    () => {
      audibleAt = performance.now();
    },
    { once: true, signal },
  );
  el.addEventListener(
    "error",
    () => failed("Audio unavailable. Choose a playable source."),
    { signal },
  );
  el.addEventListener(
    "ended",
    () => failed("The stream ended before this scene finished."),
    { signal },
  );
  watchdog = window.setInterval(() => {
    const now = performance.now();
    const remaining = left - (now - began) / 1000;
    if (remaining <= 0) {
      stop();
      return;
    }
    if (el.currentTime !== watched) {
      watched = el.currentTime;
      lastAdvance = now;
    }
    if (now - lastAdvance > 4000) {
      failed("The stream stalled. Enable music again to retry.");
      return;
    }
    if (audibleAt !== undefined) {
      const gain = Math.min(1, (now - audibleAt) / 160 + 0.1, remaining / 0.25);
      if (el.volume !== volume * gain) el.volume = volume * gain;
    }
  }, 50);
  void el.play().catch(() => failed("Enable music to allow audio playback."));
}
export function useMusic(
  stage: Stage,
  trackId: string | undefined,
  playing: boolean,
  elapsed: number,
): string {
  const [error, setError] = useState("");
  const latest = useRef(elapsed);
  latest.current = elapsed;
  const track = trackFor(stage, trackId);
  const id = track?.id;
  const stream = track?.stream;
  const duration = track?.seconds;
  const volume = stage.music?.volume;
  const offset = stage.music?.offset;
  const { id: stageId, seconds } = stage;
  useEffect(() => {
    setError("");
    if (
      !playing ||
      !id ||
      !duration ||
      volume === undefined ||
      offset === undefined
    )
      return;
    const token = Symbol(stageId);
    try {
      const age = Math.max(0, latest.current);
      start(
        token,
        trackUrl({ id, stream }),
        !!stream,
        volume,
        (offset + age) % duration,
        age,
        seconds,
        setError,
      );
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Could not start music.",
      );
    }
    return () => {
      if (current?.owner === token) current.stop();
    };
  }, [playing, id, stream, duration, stageId, seconds, volume, offset]);
  return error;
}
