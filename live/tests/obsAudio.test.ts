import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { Room } from "../shared/contract.ts";
import type { Stage } from "../shared/scenario.ts";
import { obsAudioChannel, watchObsAudio } from "../src/obsAudio.ts";

const line = { text: "Hello!", rate: 1.15, volume: 0.62 };
const card: Stage = {
  id: "show",
  title: "Test",
  mode: "win",
  prompt: "Card",
  choices: [],
  layers: [],
  sound: "none",
  target: 1,
  seconds: 5,
  speak: true,
  announcement: line,
};
const cue: Stage = { ...card, id: "cue", sound: "chime", speak: false };

test("only the correct channel overlay can play an opted-in donation, test or replay", () => {
  const room = {
    owner: "echo",
    status: "playing",
    donation: true,
    audioOutput: "obs",
  } as Room;
  const route = (patch: Partial<Room>) =>
    obsAudioChannel({ ...room, ...patch }, "overlay", "echo");
  assert.equal(route({}), "echo");
  assert.equal(route({ donation: undefined, replay: true }), "echo");
  assert.equal(route({ donation: undefined, messageTrial: true }), "echo");
  for (const role of ["host", "view", "sponsor"] as const)
    assert.equal(obsAudioChannel(room, role, "echo"), undefined);
  assert.equal(obsAudioChannel(room, "overlay", "other"), undefined);
  assert.equal(route({ obsAudio: "preparing" }), "echo");
  assert.equal(route({ obsAudio: "started" }), "echo");
  assert.equal(route({ donation: undefined, ticket: true }), undefined);
  assert.equal(route({ audioOutput: undefined }), undefined);
  assert.equal(route({ audioOutput: "host" }), undefined);
  assert.equal(route({ obsAudio: "muted" }), undefined);
  assert.equal(route({ status: "ready" }), undefined);
  assert.equal(route({ status: "cancelled" }), undefined);
});

function browser(t: TestContext) {
  const reports: string[] = [];
  const voice: { text: string; rate: number }[] = [];
  const speak = t.mock.fn();
  const notes = t.mock.fn();
  const started = t.mock.fn();
  const stop = t.mock.fn();
  const gain = {
    gain: {
      value: 0,
      setValueAtTime() {},
      linearRampToValueAtTime() {},
      exponentialRampToValueAtTime() {},
    },
    connect() {},
    disconnect() {},
  };
  const source = {
    connect: () => gain,
    disconnect() {},
    start: started,
    stop,
    onended: null as null | (() => void),
  };
  const ctx = {
    state: "running",
    resume: t.mock.fn(async () => {
      ctx.state = "running";
    }),
    currentTime: 0,
    createGain: () => gain,
    createBufferSource: () => source,
    createOscillator: () => ({
      frequency: { setValueAtTime() {} },
      connect: () => gain,
      start: notes,
      stop,
      disconnect() {},
    }),
    decodeAudioData: async () => ({ duration: 2 }),
  };
  const bridge = { pluginVersion: "2.17.0" };
  const win = Object.assign(new EventTarget(), {
    document: Object.assign(new EventTarget(), { visibilityState: "visible" }),
    obsstudio: bridge,
    fanfoldObs: {
      bridge,
      active: true,
      visible: true,
      output: { phase: "unknown" },
    },
    SpeechSynthesisUtterance: class {},
    speechSynthesis: {
      getVoices: () => [{ lang: "en", localService: true }],
      speak,
    },
    AudioContext: class {
      get state() {
        return ctx.state;
      }
      currentTime = ctx.currentTime;
      resume = ctx.resume;
      createGain = ctx.createGain;
      createBufferSource = ctx.createBufferSource;
      createOscillator = ctx.createOscillator;
      decodeAudioData = ctx.decodeAudioData;
    },
  });
  const prev = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    value: win,
    configurable: true,
  });
  const response = { grant: true, wav: true, drop: "" };
  const actors: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    const data = JSON.parse(String(opts.body));
    if (url === "/api/voice") {
      voice.push(data);
      return response.wav
        ? new Response("pcm", { headers: { "content-type": "audio/wav" } })
        : Response.error();
    }
    assert.equal(url, "/api/obs-audio?channel=echo");
    reports.push(data.state);
    actors.push(data.actor);
    if (response.drop === data.state) {
      response.drop = "";
      throw new Error("Response lost after commit");
    }
    return Response.json({ accepted: response.grant });
  });
  const active = (value: boolean) => {
    win.fanfoldObs.active = value;
    win.dispatchEvent(new Event("obsSourceActiveChanged"));
  };
  const cleanups: (() => void)[] = [];
  const watch = (stage: Stage = card, ms = 5000) => {
    const dispose = watchObsAudio("echo", "room", stage, Date.now() + ms);
    if (dispose) cleanups.push(dispose);
    return dispose;
  };
  t.after(() => {
    for (const dispose of cleanups) dispose();
    ctx.state = "closed";
    if (prev) Object.defineProperty(globalThis, "window", prev);
    else Reflect.deleteProperty(globalThis, "window");
  });
  return {
    win,
    response,
    watch,
    active,
    speak,
    notes,
    started,
    stop,
    gain,
    source,
    ctx,
    reports,
    actors,
    voice,
  };
}

test("ordinary pages, silent scenes and expired stages do not claim or request speech", async (t) => {
  const b = browser(t);
  assert.equal(b.watch({ ...card, speak: false }), undefined);
  assert.equal(watchObsAudio("echo", "id", card, Date.now()), undefined);
  Reflect.deleteProperty(b.win, "obsstudio");
  assert.equal(b.watch(), undefined);
  await setImmediate();
  assert.deepEqual(b.reports, []);
  assert.deepEqual(b.voice, []);
});

test("OBS activation starts WAV directly, even with a matching system voice, and deactivation stops it once", async (t) => {
  const b = browser(t);
  b.active(false);
  b.ctx.state = "suspended";
  b.watch();
  await setImmediate();
  assert.deepEqual(b.reports, []);
  b.active(true);
  await setImmediate();
  assert.equal(b.ctx.resume.mock.callCount(), 1);
  assert.equal(b.speak.mock.callCount(), 0);
  assert.deepEqual(b.voice, [{ text: line.text, rate: line.rate }]);
  assert.equal(b.gain.gain.value, line.volume);
  assert.equal(b.started.mock.callCount(), 1);
  b.active(false);
  b.active(true);
  await setImmediate();
  assert.deepEqual(b.reports, ["claim", "started", "stopped"]);
  assert.equal(b.started.mock.callCount(), 1);
  assert.equal(b.stop.mock.callCount(), 1);
});

test("a second source cannot replay a scene and a detached cue cannot keep ringing", async (t) => {
  const b = browser(t);
  b.response.grant = false;
  b.watch();
  await setImmediate();
  assert.equal(b.started.mock.callCount(), 0);
  assert.deepEqual(b.voice, []);
  b.response.grant = true;
  b.watch(cue);
  await setImmediate();
  assert.equal(b.notes.mock.callCount(), 2);
  assert.deepEqual(b.voice, []);
  b.win.document.visibilityState = "hidden";
  b.win.document.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(b.reports, ["claim", "claim", "started", "stopped"]);
  assert.equal(b.stop.mock.callCount(), 4);
});

test("a custom melody claims OBS even if the basic alert tone is silent", async (t) => {
  const b = browser(t);
  const detach = b.watch({
    ...cue,
    sound: "none",
    cue: { steps: [1, 0, 5, 8], instrument: "keys", bpm: 160, volume: 0.6 },
  });
  await setImmediate();
  assert.deepEqual(b.reports, ["claim", "started"]);
  assert.equal(b.notes.mock.callCount(), 6);
  assert.deepEqual(b.voice, []);
  detach?.();
  await setImmediate();
  assert.equal(b.stop.mock.callCount(), 12);
  assert.deepEqual(b.reports, ["claim", "started", "stopped"]);
});

test("a completed voice reports once and stays finished through source changes", async (t) => {
  const b = browser(t);
  const detach = b.watch();
  await setImmediate();
  b.source.onended?.();
  b.active(false);
  b.active(true);
  detach?.();
  assert.deepEqual(b.reports, ["claim", "started", "ended"]);
  assert.equal(b.started.mock.callCount(), 1);
});

test("a detached source cannot start a WAV that finishes decoding late", async (t) => {
  const b = browser(t);
  let release!: () => void;
  b.ctx.decodeAudioData = () =>
    new Promise((resolve) => {
      release = () => resolve({ duration: 2 });
    });
  const detach = b.watch();
  await setImmediate();
  detach?.();
  release();
  await setImmediate();
  assert.deepEqual(b.reports, ["claim", "stopped"]);
  assert.equal(b.started.mock.callCount(), 0);
});

test("OBS reports missing Web Audio or an unavailable WAV without invoking native speech", async (t) => {
  const b = browser(t);
  const context = b.win.AudioContext;
  Reflect.deleteProperty(b.win, "AudioContext");
  b.watch(cue);
  await setImmediate();
  b.win.AudioContext = context;
  b.response.wav = false;
  b.watch();
  await setImmediate();
  assert.deepEqual(b.reports, ["claim", "error", "claim", "error"]);
  assert.equal(
    b.started.mock.callCount() +
      b.notes.mock.callCount() +
      b.speak.mock.callCount(),
    0,
  );
});

test("a CEF resume that never resolves times out and cannot start late", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const b = browser(t);
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  b.ctx.state = "suspended";
  b.ctx.resume.mock.mockImplementation(() => delayed);
  b.watch();
  await setImmediate();
  t.mock.timers.tick(4100);
  b.ctx.state = "running";
  release();
  await setImmediate();
  assert.deepEqual(b.reports, ["claim", "error"]);
  assert.deepEqual(b.voice, []);
});

test("a lost claim response or completion report retries with the original actor without replaying", async (t) => {
  const b = browser(t);
  b.response.drop = "claim";
  b.watch();
  await setImmediate();
  b.response.drop = "ended";
  b.source.onended?.();
  await setImmediate();
  assert.deepEqual(b.reports, ["claim", "claim", "started", "ended", "ended"]);
  assert.equal(new Set(b.actors).size, 1);
  assert.equal(b.started.mock.callCount(), 1);
  assert.equal(b.voice.length, 1);
});

test("slow CEF activation reaches the renderer and a stalled decoder reports an error", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const b = browser(t);
  b.ctx.state = "suspended";
  b.ctx.resume.mock.mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 2100));
    b.ctx.state = "running";
  });
  b.ctx.decodeAudioData = () => new Promise(() => {});
  b.watch({ ...card, seconds: 30 }, 30_000);
  await setImmediate();
  t.mock.timers.tick(2300);
  await setImmediate();
  assert.equal(b.voice.length, 1);
  assert.deepEqual(b.reports, ["claim"]);
  t.mock.timers.tick(17_900);
  assert.deepEqual(b.reports, ["claim"]);
  t.mock.timers.tick(200);
  assert.deepEqual(b.reports, ["claim", "error"]);
  assert.equal(b.started.mock.callCount(), 0);
});
