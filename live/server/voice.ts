import { execFile } from "node:child_process";
import { mkdtempDisposable, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { AnnouncementSchema } from "../shared/alerts.ts";

const request = z.strictObject({
  text: z
    .string()
    .max(220)
    .regex(/^[^\p{Cc}\p{Cs}\p{Zl}\p{Zp}]*$/u)
    // Both synthesizers can interpret [[...]] as instructions or phonemes.
    // Replace brackets even when supplied as compatibility characters.
    .transform((s) => s.normalize("NFKC").replace(/[[\]]/g, " "))
    .pipe(AnnouncementSchema.shape.text),
  rate: AnnouncementSchema.shape.rate,
});
const run = promisify(execFile);
const maxSamples = 60 * 22050;
const maxBytes = maxSamples * 2 + 4096; // one minute of mono PCM plus WAV header
const mac = process.platform === "darwin";
const playbackMs = mac ? 16_000 : 6_000;

function fail(statusCode: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode });
}

// Two simultaneous cold starts of macOS say can starve both voices. Admit
// at most two lines, but start one system voice at a time there. A queued
// playback request spends its existing budget while waiting for the engine.
export function voiceSlots(serial: boolean, renderMs: number) {
  let active = 0;
  let available = Promise.resolve();
  return async (
    synth: (ms: number) => Promise<Buffer>,
    deadline = Infinity,
  ) => {
    if (active >= 2) fail(429, "Voices are busy. Try again shortly.");
    active++;
    async function start() {
      const ms = Math.min(renderMs, Math.floor(deadline - performance.now()));
      if (ms <= 0) fail(503, "Local speech is unavailable.");
      return synth(ms);
    }
    try {
      const task = serial ? available.then(start) : start();
      if (serial)
        available = task.then(
          () => {},
          () => {},
        );
      return await task;
    } finally {
      active--;
    }
  };
}
// A cold voice can take over 16 seconds under memory pressure. Give approved
// pre-renders and offline exports more time, never an on-air listener.
const schedule = voiceSlots(mac, mac ? 24_000 : playbackMs);

async function synthesize(
  path: string,
  args: string[],
  text: string,
  timeout: number,
) {
  const task = run(path, args, {
    encoding: "buffer",
    timeout,
    killSignal: "SIGKILL",
    maxBuffer: maxBytes,
    env: { LANG: process.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8" },
  });
  // An unavailable or terminated voice may close its pipe early. The task
  // reports that failure without forwarding engine diagnostics to the caller.
  task.child.stdin?.on("error", () => task.child.kill("SIGKILL")).end(text);
  return (await task).stdout;
}

async function render(text: string, rate: number, timeout: number) {
  const russian = /\p{Script=Cyrillic}/u.test(text);
  const speed = String(Math.round(rate * 175));
  if (process.platform === "darwin") {
    // say needs a seekable output. Dispose of the private directory on every
    // exit, including a failed conversion, timeout or oversized result.
    await using dir = await mkdtempDisposable(join(tmpdir(), "ff-voice-"));
    const file = join(dir.path, "line.wav");
    await synthesize(
      "/usr/bin/say",
      [
        "-v",
        russian ? "Milena" : "Samantha",
        "-r",
        speed,
        "--data-format=LEI16@22050",
        "-o",
        file,
      ],
      text,
      timeout,
    );
    if ((await stat(file)).size > maxBytes) throw Error();
    return await readFile(file);
  }
  if (process.platform !== "linux") throw Error();
  // The Linux web container has a read-only filesystem. eSpeak emits a
  // streaming WAV with placeholder lengths that need finalizing for playback.
  const wav = await synthesize(
    "/usr/bin/espeak-ng",
    [
      "--stdin",
      "--stdout",
      "-b",
      "1",
      "-v",
      russian ? "ru" : "en-us",
      "-s",
      speed,
    ],
    text,
    timeout,
  );
  if (wav.toString("ascii", 36, 40) !== "data") throw Error();
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.writeUInt32LE(wav.length - 44, 40);
  return wav;
}

// A writable view for volume adjustment in a local preview. macOS pads
// the audio with JUNK and FLLR chunks, so sample data needn't start at 44.
export function pcmSamples(wav: Buffer): Int16Array {
  if (
    wav.toString("ascii", 0, 4) !== "RIFF" ||
    wav.toString("ascii", 8, 12) !== "WAVE" ||
    wav.readUInt32LE(4) !== wav.length - 8
  )
    throw Error("Invalid WAV header.");
  let mono = false;
  for (let offset = 12; offset + 8 <= wav.length;) {
    const tag = wav.toString("ascii", offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + size > wav.length) break;
    if (tag === "fmt " && size >= 16) {
      mono =
        wav.readUInt16LE(start) === 1 &&
        wav.readUInt16LE(start + 2) === 1 &&
        wav.readUInt32LE(start + 4) === 22050 &&
        wav.readUInt16LE(start + 14) === 16;
    }
    if (
      tag === "data" &&
      mono &&
      size > 0 &&
      size % 2 === 0 &&
      size <= maxSamples * 2
    )
      return new Int16Array(wav.buffer, wav.byteOffset + start, size / 2);
    offset = start + size + (size % 2);
  }
  throw Error("Expected mono 22.05 kHz PCM audio.");
}

export async function renderVoice(
  input: unknown,
  deadline?: number,
): Promise<Buffer> {
  const result = request.safeParse(input);
  if (!result.success) fail(400, "Check the announcement text and speed.");
  const { text, rate } = result.data;
  return schedule(async (timeout) => {
    try {
      const wav = await render(text, rate, timeout);
      if (!pcmSamples(wav).some((sample) => Math.abs(sample) > 32))
        throw Error();
      return wav;
    } catch {
      fail(503, "Local speech is unavailable.");
    }
  }, deadline);
}

// Prepare only approved speech. The voice endpoint shares an in-flight
// render with the approval path. No database rows, public files or URLs.
type Voice = z.output<typeof request>;
type Clip = { sound: Promise<Buffer>; bytes: number };
export function voiceBuffer(
  produce: (input: Voice, deadline?: number) => Promise<Buffer>,
  maxBytes = 8 * 1024 * 1024,
  retainMs = 4 * 60_000,
) {
  const clips = new Map<string, Clip>();
  let total = 0;
  function forget(key: string, clip: Clip) {
    if (clips.get(key) !== clip) return;
    clips.delete(key);
    total -= clip.bytes;
  }
  return async (input: unknown, deadline?: number) => {
    const parsed = request.safeParse(input);
    if (!parsed.success) fail(400, "Check the announcement text and speed.");
    const key = JSON.stringify(parsed.data);
    const cached = clips.get(key);
    if (cached) return cached.sound;
    const clip: Clip = { sound: produce(parsed.data, deadline), bytes: 0 };
    clips.set(key, clip);
    try {
      const sound = await clip.sound;
      clip.bytes = sound.length;
      total += clip.bytes;
      for (const [old, c] of clips) {
        if (total <= maxBytes && clips.size <= 32) break;
        if (c.bytes) forget(old, c);
      }
      if (clips.has(key)) {
        const removal = setTimeout(() => forget(key, clip), retainMs);
        removal.unref();
      }
      return sound;
    } catch (e) {
      forget(key, clip);
      throw e;
    }
  };
}
const prepare = voiceBuffer(renderVoice);

// A listener joining an earlier warm-up may wait less than the producer.
// Leave the shared job alive for other listeners and future playback.
export function liveVoice(
  prepare: (input: unknown, deadline: number) => Promise<Buffer>,
  budgetMs: number,
) {
  return async (input: unknown) => {
    const deadline = performance.now() + budgetMs;
    let timer: NodeJS.Timeout | undefined;
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(
          Object.assign(Error("Local speech is unavailable."), {
            statusCode: 503,
          }),
        );
      }, budgetMs);
    });
    try {
      return await Promise.race([prepare(input, deadline), expired]);
    } finally {
      clearTimeout(timer);
    }
  };
}

export const preparedVoice = liveVoice(prepare, playbackMs);
export function prepareLine(
  scenario: import("../shared/scenario.ts").Scenario,
) {
  const line = scenario.stages.find(
    (stage) => stage.speak && stage.announcement,
  )?.announcement;
  if (line)
    void prepare({ text: line.text, rate: line.rate }).catch(() => {
      /* Playback can retry a busy local voice. */
    });
}
