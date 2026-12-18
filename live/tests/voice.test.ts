import { strict as assert } from "node:assert";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { pcmSamples, renderVoice } from "../server/voice.ts";

test("voice requests accept only short plain text and a bounded speed", async () => {
  for (const text of [
    "",
    "  ",
    "\rHello",
    "a\0b",
    "a\u202eb",
    "a\u2028b",
    "<speak>Hi</speak>",
    "＜break＞",
    "［［ ］］",
    "a".repeat(221),
  ]) {
    await assert.rejects(renderVoice({ text, rate: 1 }), { statusCode: 400 });
  }
  for (const rate of [0.59, 1.61, NaN, "1", null, undefined]) {
    await assert.rejects(renderVoice({ text: "Hello", rate }), {
      statusCode: 400,
    });
  }
  await assert.rejects(
    renderVoice({ text: "Hello", rate: 1, file: "line.wav" }),
    {
      statusCode: 400,
    },
  );
});

function assertAudible(wav: Buffer) {
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.toString("ascii", 8, 12), "WAVE");
  const format = wav.indexOf("fmt ") + 8;
  assert.ok(format > 8);
  assert.equal(wav.readUInt16LE(format), 1); // PCM
  assert.equal(wav.readUInt16LE(format + 2), 1); // mono
  assert.equal(wav.readUInt32LE(format + 4), 22050);
  assert.equal(wav.readUInt16LE(format + 14), 16);
  const start = wav.indexOf("data") + 8;
  assert.ok(start > format);
  assert.equal(wav.readUInt32LE(start - 4), wav.length - start);
  assert.ok(wav.length - start > 44100 / 4);
  assert.ok(wav.length - start <= 60 * 44100);
  let peak = 0;
  for (let i = start; i < wav.length; i += 2)
    peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
  assert.ok(peak > 100, "expected audible PCM samples");
  const samples = pcmSamples(wav);
  assert.equal(samples.length, (wav.length - start) / 2);
  samples.fill(0);
  assert.ok(wav.subarray(start).every((byte) => byte === 0));
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  wav.writeUInt32LE(wav.length, start - 4);
  assert.throws(() => pcmSamples(wav));
}

test("two local voices render audible WAVs without queueing stale speech", async () => {
  const english = { text: "Ava, 1 test C K B. Thank you!", rate: 1.6 };
  const russian = {
    text: "Мира, 2 тестовых си кей би. Спасибо за стрим!",
    rate: 0.6,
  };
  const installed =
    (process.platform === "darwin" && existsSync("/usr/bin/say")) ||
    (process.platform === "linux" && existsSync("/usr/bin/espeak-ng"));
  if (!installed) {
    await assert.rejects(renderVoice(english), { statusCode: 503 });
    return;
  }
  const [en, ru] = await Promise.all([
    renderVoice(english),
    renderVoice(russian),
    assert.rejects(renderVoice(english), { statusCode: 429 }),
  ]);
  assertAudible(en);
  assertAudible(ru);
  assertAudible(
    await renderVoice({ text: "Here comes the next one.", rate: 1 }),
  );
});
