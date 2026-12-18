import { AnnouncementSchema, type Announcement } from "../shared/alerts.ts";
import type { Stage } from "../shared/scenario.ts";

type Result = "ended" | "stopped" | "error";
type Finish = (result: Result) => void;
type WavOutput = { context: AudioContext; onStart: () => void };

let active: Finish | undefined;
let audio: AudioContext | undefined;

function localVoices() {
  try {
    if (typeof window !== "undefined" && window.SpeechSynthesisUtterance)
      return window.speechSynthesis
        .getVoices()
        .filter((v) => v.localService === true);
  } catch {
    // Voice access can be disabled by the browser.
  }
  return [];
}

function context() {
  if (!audio || audio.state === "closed") audio = new window.AudioContext();
  return audio;
}

function unlockAudio() {
  try {
    if (
      typeof window === "undefined" ||
      !window.navigator?.userActivation?.isActive
    )
      return;
    const ctx = context();
    if (ctx.state !== "running") void ctx.resume().catch(() => {});
  } catch {
    // Local speech can work even without Web Audio.
  }
}

// Call on the Start gesture. A donation may reach its speaking scene later,
// after the browser's transient permission to start audio has expired.
export function prepareSpeech(): void {
  localVoices();
  unlockAudio();
}

export function stopPrompt(): void {
  active?.("stopped");
}

async function render(
  line: Announcement,
  signal: AbortSignal,
  ctx = context(),
) {
  const response = await fetch("/api/voice", {
    method: "POST",
    mode: "same-origin",
    redirect: "error",
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: line.text, rate: line.rate }),
    signal,
  });
  if (
    !response.ok ||
    !response.headers.get("content-type")?.startsWith("audio/wav")
  )
    throw new Error("Voice unavailable");
  const bytes = await response.arrayBuffer();
  signal.throwIfAborted();
  const buffer = await ctx.decodeAudioData(bytes);
  signal.throwIfAborted();
  // Never leave audio queued to start on an unrelated click.
  if (ctx.state !== "running") throw new Error("Audio blocked");
  return { ctx, buffer };
}

function play(
  line: Announcement,
  seconds: number,
  allowRender: boolean,
  onFinish?: Finish,
  wav?: WavOutput,
): boolean {
  stopPrompt();
  if (
    typeof window === "undefined" ||
    !line.text ||
    /[<>]/.test(line.text) ||
    !Number.isFinite(seconds) ||
    seconds <= 0
  )
    return false;

  // OBS captures audio from its browser renderer. System speech can bypass it.
  if (allowRender && !wav) unlockAudio();
  const voices = wav ? [] : localVoices();
  const language = /\p{Script=Cyrillic}/u.test(line.text) ? "ru" : "en";
  const matching = voices.filter(
    (v) => v.lang.toLowerCase().split(/[-_]/)[0] === language,
  );
  const pool = matching.length || allowRender ? matching : voices;
  const voice = pool.find((v) => v.default) ?? pool[0];
  if (!voice && !allowRender) return false;

  const deadline = performance.now() + seconds * 1000;
  const timer = setTimeout(() => finish("stopped"), seconds * 1000);
  let cleanup: ((result: Result) => void) | undefined;

  function finish(result: Result) {
    if (active !== finish) return;
    active = undefined;
    clearTimeout(timer);
    cleanup?.(result);
    onFinish?.(result);
  }
  active = finish;

  async function fallback() {
    const controller = new AbortController();
    cleanup = () => controller.abort();
    try {
      const { ctx, buffer } = await render(
        line,
        controller.signal,
        wav?.context,
      );
      if (active !== finish) return;
      const remaining = (deadline - performance.now()) / 1000;
      if (remaining <= 0) return finish("stopped");
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      let scheduled = false;
      cleanup = () => {
        source.onended = null;
        source.disconnect();
        gain.disconnect();
        if (scheduled) source.stop();
      };
      gain.gain.value = line.volume;
      source.connect(gain).connect(ctx.destination);
      source.buffer = buffer;
      source.onended = () =>
        finish(buffer.duration > remaining ? "stopped" : "ended");
      source.start(0, 0, remaining);
      scheduled = true;
      wav?.onStart();
    } catch {
      finish("error");
    }
  }

  if (!voice) {
    void fallback();
    return true;
  }

  let started = false;
  let usingNative = true;
  const current = () => active === finish && usingNative;
  function failed() {
    if (!current()) return;
    // Once the first word was spoken, replaying from the top would duplicate it.
    if (!allowRender || started) return finish("error");
    usingNative = false;
    cleanup?.("stopped");
    void fallback();
  }
  try {
    const engine = window.speechSynthesis;
    const utterance = new window.SpeechSynthesisUtterance(line.text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.volume = line.volume;
    utterance.rate = line.rate;
    // Some WebViews expose voices but never deliver a start or error event.
    const watchdog = allowRender ? setTimeout(failed, 1600) : undefined;
    cleanup = (result) => {
      clearTimeout(watchdog);
      utterance.onstart =
        utterance.onboundary =
        utterance.onend =
        utterance.onerror =
          null;
      if (result !== "ended") {
        try {
          engine.cancel();
        } catch {
          // A closing document may have lost its synthesis service.
        }
      }
    };
    utterance.onstart = utterance.onboundary = () => {
      if (!current()) return;
      if (performance.now() >= deadline) return finish("stopped");
      started = true;
      clearTimeout(watchdog);
    };
    utterance.onend = () => {
      if (current()) finish("ended");
    };
    utterance.onerror = (event) => {
      if (!current()) return;
      if (event.error === "canceled" || event.error === "interrupted")
        finish("stopped");
      else failed();
    };
    engine.speak(utterance);
    return true;
  } catch {
    failed();
    return active === finish;
  }
}

export function speakAnnouncement(
  line: Announcement,
  seconds: number,
  onFinish?: Finish,
  wav?: WavOutput,
): boolean {
  // Keep platform voices in plain-text mode, consistent with /api/voice.
  // Some engines treat [[...]] as commands even without SSML.
  const parsed = AnnouncementSchema.safeParse({
    ...line,
    text: line.text.normalize("NFKC").replace(/[[\]]/g, " "),
  });
  if (!parsed.success) {
    stopPrompt();
    return false;
  }
  return play(parsed.data, seconds, true, onFinish, wav);
}

export function speakPrompt(stage: Stage, onFinish?: Finish): boolean {
  if (stage.speak !== true) {
    stopPrompt();
    return false;
  }
  if (stage.announcement)
    return speakAnnouncement(stage.announcement, stage.seconds, onFinish);
  return play(
    { text: stage.prompt.trim(), rate: 1, volume: 1 },
    stage.seconds,
    false,
    onFinish,
  );
}
