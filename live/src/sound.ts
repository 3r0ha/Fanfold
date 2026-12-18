import type { Stage } from "../shared/scenario.ts";
import type { AlertCue } from "../shared/alertCue.ts";

let audio: AudioContext | undefined;
export function enableAudio() {
  try {
    if (!audio || audio.state === "closed") audio = new AudioContext();
    if (audio.state !== "running") void audio.resume().catch(() => {});
  } catch {
    /* Browsers without Web Audio can still display every cue. */
  }
}
export function playSound(
  sound: Stage["sound"] | AlertCue,
  ctx = audio,
  ended?: () => void,
) {
  if (!ctx || ctx.state === "closed" || sound === "none") return;
  const voices = new Set<OscillatorNode>();
  const t = ctx.currentTime + 0.008;
  function note(
    hz: number,
    at: number,
    duration: number,
    level: number,
    type: OscillatorType = "sine",
    end?: number,
  ) {
    if (!ctx) return;
    const osc = ctx.createOscillator(),
      gain = ctx.createGain(),
      start = t + at;
    osc.type = type;
    osc.frequency.setValueAtTime(hz, start);
    if (end)
      osc.frequency.exponentialRampToValueAtTime(end, start + duration * 0.55);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(level, start + 0.009);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain).connect(ctx.destination);
    voices.add(osc);
    osc.onended = () => {
      voices.delete(osc);
      osc.disconnect();
      gain.disconnect();
      if (!voices.size) ended?.();
    };
    osc.start(start);
    osc.stop(start + duration + 0.01);
  }
  if (typeof sound === "object") {
    const beats = 30 / sound.bpm;
    const level = sound.volume * 0.095;
    const scale = [
      0, 523.25, 587.33, 659.25, 698.46, 783.99, 880, 987.77, 1046.5,
    ];
    sound.steps.forEach((key, index) => {
      if (!key) return;
      const hz = scale[key];
      const at = index * beats;
      switch (sound.instrument) {
        case "bell":
          note(hz, at, 0.56, level);
          note(hz * 2.01, at, 0.22, level * 0.26);
          break;
        case "keys":
          note(hz / 2, at, 0.39, level, "triangle");
          note(hz, at, 0.23, level * 0.48);
          break;
        case "synth":
          note(hz, at, beats * 1.15, level * 0.67, "triangle");
          note(hz * 1.007, at, beats * 1.15, level * 0.48, "triangle");
          break;
        case "marimba":
          note(hz / 2, at, 0.23, level * 1.4);
          note(hz * 2, at, 0.065, level * 0.31);
          break;
      }
    });
  } else {
    switch (sound) {
      case "drum":
        note(156, 0, 0.24, 0.18, "sine", 46);
        note(390, 0, 0.035, 0.025, "triangle", 140);
        break;
      case "pluck":
        note(440, 0, 0.23, 0.09, "triangle");
        note(880, 0, 0.11, 0.027);
        break;
      case "chime":
        note(659.25, 0, 0.48, 0.085);
        note(987.77, 0.08, 0.54, 0.065);
        break;
      case "win":
        [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
          note(freq, i * 0.092, 0.48, 0.073, "triangle");
        });
        break;
    }
  }
  return () => {
    ended = undefined;
    for (const voice of voices) {
      voice.disconnect();
      voice.stop();
    }
  };
}
