import assert from "node:assert/strict";
import { test } from "node:test";
import { liveVoice, voiceBuffer, voiceSlots } from "../server/voice.ts";

test("the Mac starts one engine at a time and a failed render releases the next line", async () => {
  const schedule = voiceSlots(true, 24_000);
  const starts: number[] = [];
  let release!: () => void;
  const running = new Promise<void>((done) => {
    release = done;
  });
  const first = schedule(async (ms) => {
    starts.push(ms);
    await running;
    throw Error("Engine failed");
  });
  const next = schedule(async (ms) => {
    starts.push(ms);
    return Buffer.of(2);
  });
  await assert.rejects(
    schedule(async () => Buffer.of(3)),
    { statusCode: 429 },
  );
  assert.deepEqual(starts, [24_000]);
  release();
  await assert.rejects(first, /Engine failed/);
  assert.deepEqual(await next, Buffer.of(2));
  assert.deepEqual(starts, [24_000, 24_000]);
});

test("an expired request never starts the engine and a fresh request has only its remaining time", async () => {
  const schedule = voiceSlots(true, 24_000);
  const starts: number[] = [];
  async function render(ms: number) {
    starts.push(ms);
    return Buffer.of(1);
  }
  const pending = schedule(render);
  const stale = schedule(render, performance.now() - 1);
  await pending;
  await assert.rejects(stale, { statusCode: 503 });
  assert.deepEqual(starts, [24_000]);
  await schedule(render, performance.now() + 16_000);
  assert.ok(starts[1] > 0 && starts[1] <= 16_000);
});

test("a playback timeout neither cancels shared preparation nor launches a second render", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let release!: (wav: Buffer) => void;
  let renders = 0;
  const prepare = voiceBuffer(async () => {
    renders++;
    return new Promise<Buffer>((resolve) => {
      release = resolve;
    });
  });
  const play = liveVoice(prepare, 16_000);
  const line = { text: "Hello", rate: 1 };
  const approved = prepare(line);
  const timedOut = assert.rejects(play(line), { statusCode: 503 });
  t.mock.timers.tick(16_000);
  await timedOut;
  release(Buffer.of(42));
  assert.equal(await play(line), await approved);
  assert.equal(renders, 1);
});

test("the Linux engine still renders two lines in parallel", async () => {
  const schedule = voiceSlots(false, 6000);
  let active = 0;
  async function render(ms: number) {
    active++;
    assert.equal(ms, 6000);
    await Promise.resolve();
    active--;
    return Buffer.of(1);
  }
  const both = Promise.all([schedule(render), schedule(render)]);
  assert.equal(active, 2);
  await both;
});
