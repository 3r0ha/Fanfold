import { test } from "node:test";
import assert from "node:assert/strict";
import { voiceBuffer } from "../server/voice.ts";

test("approval and playback share speech without merging rates or invalid utterances", async () => {
  let made = 0;
  const synth = voiceBuffer(async () => Buffer.from([++made]), 2);
  const a = { text: "Мира", rate: 1 };
  const twins = await Promise.all([synth(a), synth(a)]);
  assert.equal(twins[0], twins[1]);
  assert.equal((await synth(a))[0], 1);
  assert.equal((await synth({ ...a, rate: 1.2 }))[0], 2);
  await assert.rejects(synth({ ...a, rate: 5 }), { statusCode: 400 });
  assert.equal((await synth({ ...a, text: "Hello" }))[0], 3);
  assert.equal((await synth(a))[0], 4);
});
test("an unsuccessful warm-up leaves speech available for retry", async () => {
  let calls = 0;
  const synth = voiceBuffer(async () => {
    if (!calls++) throw Error("busy");
    return Buffer.of(1);
  });
  const line = { text: "Hello!", rate: 1 };
  await assert.rejects(synth(line), /busy/);
  assert.equal((await synth(line))[0], 1);
});
