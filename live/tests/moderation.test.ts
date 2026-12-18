import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaultPolicy,
  PolicySchema,
  parsePolicy,
  moderationIssue,
} from "../shared/moderation.ts";
import type { RequestInput } from "../shared/channel.ts";

const policy = parsePolicy({
  blockedWords: ["  GREY     FOX ", "Grey fox", "ХОСТ", "literal.*"],
  blockedVideos: ["https://youtu.be/M7lc1UVf-VE?t=5", "M7lc1UVf-VE"],
  blockedHosts: [
    " Example.ORG. ",
    "https://example.org:8080/sample.mp3",
    "Radio.Example.net",
  ],
  cooldown: 60,
});
const sample: RequestInput = {
  kind: "message",
  name: "Nia",
  message: "Make a wish",
  amount: 2,
};

test("Normalize and deduplicate domain names, phrases and video links", () => {
  assert.deepEqual(policy, {
    blockedWords: ["grey fox", "хост", "literal.*"],
    blockedVideos: ["M7lc1UVf-VE"],
    blockedHosts: ["example.org", "radio.example.net"],
    cooldown: 60,
  });
  assert.deepEqual(parsePolicy(policy), policy);
  assert.deepEqual(parsePolicy(defaultPolicy()), {
    blockedWords: [],
    blockedVideos: [],
    blockedHosts: [],
    cooldown: 0,
  });
});

test("Compare normalized literal phrases with names and messages", () => {
  assert.equal(moderationIssue(policy, sample), undefined);
  assert.equal(
    moderationIssue(policy, { ...sample, name: "x ХоСТ x" }),
    "Blocked phrase in name",
  );
  assert.equal(
    moderationIssue(policy, { ...sample, message: "A grey   fＯx!" }),
    "Blocked phrase in message",
  );
  assert.equal(
    moderationIssue(policy, { ...sample, message: "GRey f\u200box" }),
    "Blocked phrase in message",
  );
  assert.equal(
    moderationIssue(policy, { ...sample, message: "Literal text" }),
    undefined,
  );
  assert.equal(
    moderationIssue(policy, { ...sample, message: "My literal.*" }),
    "Blocked phrase in message",
  );
});

test("YouTube IDs keep case while hostnames include exact labels and subdomains", () => {
  const issue = (source: string, kind: RequestInput["kind"] = "music") =>
    moderationIssue(policy, { ...sample, kind, source });
  assert.equal(
    issue("https://www.youtube.com/shorts/M7lc1UVf-VE", "video"),
    "Blocked YouTube video",
  );
  assert.equal(issue("m7lc1UVf-VE", "video"), undefined);
  assert.equal(
    issue("https://listen.example.org./mix"),
    "Blocked audio domain",
  );
  assert.equal(issue("https://EXAMPLE.ORG/live"), "Blocked audio domain");
  assert.equal(issue("https://myexample.org/live"), undefined);
  assert.equal(issue("https://radio.example.net.example.com/live"), undefined);
  assert.equal(issue("drift"), undefined);
});
test("Reject invalid, oversized and unknown policy entries", () => {
  for (const patch of [
    { blockedWords: [""] },
    { blockedWords: ["X".repeat(65)] },
    { blockedWords: Array(101).fill("X") },
    { blockedVideos: ["example.org"] },
    { blockedVideos: Array(101).fill("M7lc1UVf-VE") },
    { blockedHosts: ["127.0.0.1"] },
    { blockedHosts: ["localhost"] },
    { blockedHosts: ["https://abc@audio.example.org"] },
    { blockedHosts: ["low..org"] },
    { blockedHosts: Array(51).fill("example.org") },
    { cooldown: -1 },
    { cooldown: 3601 },
    { cooldown: 5.2 },
    { other: 0 },
  ])
    assert(!PolicySchema.safeParse({ ...policy, ...patch }).success);
});
