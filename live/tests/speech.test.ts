import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { Stage } from "../shared/scenario.ts";
import {
  prepareSpeech,
  speakAnnouncement,
  speakPrompt,
  stopPrompt,
} from "../src/speech.ts";

const ru = { lang: "ru_RU", localService: true, default: false };
const en = { lang: "en-US", localService: true, default: true };
const cloud = { lang: "ru-RU", localService: false, default: true };
const line = {
  text: "Мария, 5 тестовых си кей би. Привет!",
  rate: 1.15,
  volume: 0.6,
};
const stage: Stage = {
  id: "show",
  title: "Test",
  mode: "win",
  prompt: "Visible prompt",
  choices: [],
  layers: [],
  sound: "none",
  target: 1,
  seconds: 5,
  speak: true,
};

function browser(t: TestContext, voices = [en, cloud]) {
  const spoken: SpeechSynthesisUtterance[] = [];
  const completed: string[] = [];
  const finish = (result: string) => completed.push(result);
  const started = t.mock.fn();
  const stopped = t.mock.fn();
  const cancel = t.mock.fn();
  const gain = { gain: { value: 0 }, connect() {}, disconnect: t.mock.fn() };
  const source = {
    connect: () => gain,
    disconnect: t.mock.fn(),
    start: started,
    stop: stopped,
    onended: null as null | (() => void),
  };
  const ctx = {
    state: "running",
    resume: t.mock.fn(async () => {
      ctx.state = "running";
    }),
    decodeAudioData: async () => ({ duration: 2 }),
  };
  const win = {
    navigator: { userActivation: { isActive: false } },
    SpeechSynthesisUtterance: class {
      text: string;
      constructor(text: string) {
        this.text = text;
      }
    },
    speechSynthesis: {
      getVoices: () => voices,
      speak: (utterance: SpeechSynthesisUtterance) => spoken.push(utterance),
      cancel,
    },
    AudioContext: class {
      get state() {
        return ctx.state;
      }
      resume = ctx.resume;
      createGain = () => gain;
      createBufferSource = () => source;
      decodeAudioData = ctx.decodeAudioData;
    },
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    value: win,
    configurable: true,
  });
  const requests = t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response("wave", { headers: { "content-type": "audio/wav" } }),
  );
  t.after(() => {
    stopPrompt();
    ctx.state = "closed";
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  });
  return {
    win,
    spoken,
    cancel,
    completed,
    finish,
    started,
    stopped,
    ctx,
    gain,
    source,
    requests,
  };
}

test("donation selects a local language match and reads the announcement once", (t) => {
  const b = browser(t, [en, cloud, ru]);
  assert.ok(speakPrompt({ ...stage, announcement: line }, b.finish));
  const utterance = b.spoken[0];
  assert.equal(utterance.voice, ru);
  assert.equal(utterance.text, line.text);
  assert.equal(utterance.volume, line.volume);
  assert.equal(utterance.rate, line.rate);
  utterance.onend?.({} as SpeechSynthesisEvent);
  stopPrompt();
  assert.deepEqual(b.completed, ["ended"]);
  assert.equal(b.requests.mock.callCount(), 0);
});

test("muted, malformed and empty announcements never start speech or send text", (t) => {
  const b = browser(t, [ru]);
  assert.equal(
    speakPrompt({ ...stage, speak: false, announcement: line }),
    false,
  );
  for (const text of [" ", "<speak>Do not read</speak>", "a".repeat(221)])
    assert.equal(speakAnnouncement({ ...line, text }, 4), false);
  assert.equal(speakAnnouncement(line, 0), false);
  assert.equal(b.spoken.length + b.requests.mock.callCount(), 0);
});

test("manual scene prompts never go to the server even without local voices", (t) => {
  const voices = [cloud];
  const b = browser(t, voices);
  assert.equal(speakPrompt(stage), false);
  voices.push(en);
  assert.ok(speakPrompt(stage));
  assert.equal(b.spoken[0].text, stage.prompt);
  b.spoken[0].onerror?.({
    error: "synthesis-failed",
  } as SpeechSynthesisErrorEvent);
  assert.equal(b.requests.mock.callCount(), 0);
});

test("native donation voices receive plain text instead of inline voice commands", (t) => {
  const b = browser(t, [en]);
  assert.ok(speakAnnouncement({ ...line, text: "［［rate 10］］ hello" }, 5));
  assert.equal(b.spoken[0].text, "rate 10   hello");
});

test("startup gesture prepares audio and a missing language uses same-origin WAV", async (t) => {
  const b = browser(t);
  b.ctx.state = "suspended";
  b.win.navigator.userActivation.isActive = true;
  prepareSpeech();
  assert.equal(b.ctx.resume.mock.callCount(), 1);
  b.win.navigator.userActivation.isActive = false;
  assert.ok(speakAnnouncement(line, 5, b.finish));
  await setImmediate();
  assert.equal(b.spoken.length, 0);
  const [url, options] = b.requests.mock.calls[0].arguments;
  assert.equal(url, "/api/voice");
  assert.equal(options?.method, "POST");
  assert.equal(options?.mode, "same-origin");
  assert.equal(options?.redirect, "error");
  assert.deepEqual(JSON.parse(options?.body as string), {
    text: line.text,
    rate: line.rate,
  });
  assert.equal(b.started.mock.callCount(), 1);
  assert.equal(b.gain.gain.value, line.volume);
  b.source.onended?.();
  assert.deepEqual(b.completed, ["ended"]);
  assert.equal(b.source.disconnect.mock.callCount(), 1);
  assert.equal(b.gain.disconnect.mock.callCount(), 1);
});

test("a failed local start falls back once, ignoring stale speech events", async (t) => {
  const b = browser(t, [ru]);
  speakAnnouncement(line, 5, b.finish);
  const old = b.spoken[0];
  const ended = old.onend;
  old.onerror?.({ error: "voice-unavailable" } as SpeechSynthesisErrorEvent);
  ended?.call(old, {} as SpeechSynthesisEvent);
  await setImmediate();
  assert.equal(b.requests.mock.callCount(), 1);
  assert.equal(b.started.mock.callCount(), 1);
  stopPrompt();
  assert.equal(b.stopped.mock.callCount(), 1);
  assert.deepEqual(b.completed, ["stopped"]);
});

test("a silent native engine is canceled before switching to WAV", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const b = browser(t, [ru]);
  speakAnnouncement(line, 5, b.finish);
  t.mock.timers.tick(1650);
  await setImmediate();
  assert.equal(b.cancel.mock.callCount(), 1);
  assert.equal(b.started.mock.callCount(), 1);
  t.mock.timers.tick(4000);
  assert.equal(b.stopped.mock.callCount(), 1);
  assert.deepEqual(b.completed, ["stopped"]);
});

test("interruptions and mid-speech errors never replay a donation", (t) => {
  const b = browser(t, [ru]);
  speakAnnouncement(line, 5, b.finish);
  b.spoken[0].onerror?.({ error: "interrupted" } as SpeechSynthesisErrorEvent);
  speakAnnouncement(line, 5, b.finish);
  b.spoken[1].onstart?.({} as SpeechSynthesisEvent);
  b.spoken[1].onerror?.({ error: "audio-busy" } as SpeechSynthesisErrorEvent);
  assert.deepEqual(b.completed, ["stopped", "error"]);
  assert.equal(b.requests.mock.callCount(), 0);
});

test("stopping an in-flight render aborts the request and ignores a late response", async (t) => {
  const b = browser(t);
  speakAnnouncement(line, 5, b.finish);
  const signal = b.requests.mock.calls[0].arguments[1]?.signal;
  stopPrompt();
  assert.equal(signal?.aborted, true);
  await setImmediate();
  assert.equal(b.started.mock.callCount(), 0);
  assert.deepEqual(b.completed, ["stopped"]);
});

test("late decoding cannot play over a new scene", async (t) => {
  const b = browser(t);
  let release: (() => void) | undefined;
  b.ctx.decodeAudioData = () =>
    new Promise((resolve) => {
      release = () => resolve({ duration: 2 });
    });
  speakAnnouncement(line, 5, b.finish);
  await setImmediate();
  assert.ok(release);
  speakPrompt(stage, b.finish);
  release();
  await setImmediate();
  assert.equal(b.started.mock.callCount(), 0);
  assert.equal(b.spoken.length, 1);
  assert.deepEqual(b.completed, ["stopped"]);
});

test("render and playback failures finish cleanly without deferred autoplay", async (t) => {
  const b = browser(t);
  b.requests.mock.mockImplementationOnce(async () => Response.error());
  speakAnnouncement(line, 5, b.finish);
  await setImmediate();
  b.ctx.state = "suspended";
  speakAnnouncement(line, 5, b.finish);
  await setImmediate();
  assert.deepEqual(b.completed, ["error", "error"]);
  assert.equal(b.started.mock.callCount(), 0);
});
