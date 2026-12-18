import { test } from "node:test";
import assert from "node:assert/strict";
import {
  alertSettings,
  announcement,
  readingSeconds,
  voiceSpam,
  AlertSchema,
} from "../shared/alerts.ts";
import type { RequestInput } from "../shared/channel.ts";
const input: RequestInput = {
  kind: "message",
  name: "Мира",
  message: "Какой классный стрим!",
  amount: 5,
};
const alerts = alertSettings({});
test("An ordinary Russian message reads the sender, quoted amount and text only", () => {
  const spoken = announcement({}, input);
  assert(spoken);
  assert.equal(
    spoken.text,
    "Мира, 5 тестовых си кей би. Какой классный стрим!",
  );
  assert.equal(
    announcement({}, { ...input, name: "Anonymous", amount: 1 })?.text,
    "Аноним, 1 тестовый си кей би. Какой классный стрим!",
  );
  assert.equal(
    announcement({}, input, true)?.text,
    "Тест. Мира. Какой классный стрим!",
  );
  assert(readingSeconds({ ...spoken, rate: 0.6 }) > readingSeconds(spoken));
  assert.equal(
    announcement({ alerts: { ...alerts, voiceMinimum: 6 } }, input),
    undefined,
  );
  assert(announcement({ alerts: { ...alerts, voiceMinimum: 5 } }, input));
  assert.equal(announcement({}, { ...input, kind: "sponsor" }), undefined);
});
test("Spam detection suppresses only the voice and ignores unspoken sender names", () => {
  for (const sample of [
    "www.example.org",
    "HTTPS://example.org",
    "абв АБВ абв,абв абв",
    "ггггггггг",
    "go go go go g\u200bo",
  ]) {
    assert(voiceSpam(sample));
    assert(!announcement({}, { ...input, name: sample }));
    assert(!announcement({}, { ...input, message: sample }));
    assert(
      announcement(
        { alerts: { ...alerts, voice: "message" } },
        { ...input, name: sample },
      ),
    );
    assert(
      announcement(
        { alerts: { ...alerts, skipSpam: false } },
        { ...input, message: sample },
      ),
    );
  }
  assert(!voiceSpam("Ура!!! 2026"));
  const v = { minimum: 10, accent: "#ff00ee", sound: "win" };
  assert(!AlertSchema.safeParse({ ...alerts, variants: [v, v] }).success);
});
