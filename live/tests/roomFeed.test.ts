import { test } from "node:test";
import assert from "node:assert/strict";
import { initial } from "../shared/scenario.ts";
import { buildRequest } from "../shared/buildRequest.ts";
import { defaultPage } from "../shared/channel.ts";
import type { Room } from "../shared/contract.ts";
import { mergeRoom } from "../src/roomFeed.ts";

function ready(): Room {
  const scenario = buildRequest(
    {
      id: crypto.randomUUID(),
      created: "",
      handle: "studio",
      status: "accepted",
      seconds: 15,
      input: {
        kind: "video",
        name: "Nika",
        message: "Play this at the end?",
        source: "M7lc1UVf-VE",
        amount: 1,
      },
    },
    defaultPage("Host"),
  );
  return {
    id: crypto.randomUUID(),
    status: "ready",
    ticket: true,
    alertKind: "video",
    mode: "crowd",
    goal: 1,
    amount: 1,
    observedMs: 0,
    run: initial(scenario),
    scenario,
    sponsor: "",
    deadline: 1000,
    receipts: [],
    reason: "",
  };
}

test("Host drops a skipped video cue and keeps the alert stable on later polls", () => {
  const before = ready();
  const after = structuredClone(before);
  after.status = "playing";
  after.videoChoice = "alert-only";
  delete after.scenario.stages.at(-1)!.video;
  const merged = mergeRoom(before, after)!;
  assert.ok(before.scenario.stages.at(-1)?.video);
  assert.equal(merged.scenario.stages.at(-1)?.video, undefined);
  assert.equal(merged.scenario, after.scenario);
  assert.equal(
    mergeRoom(merged, structuredClone(merged))?.scenario,
    merged.scenario,
  );
});
test("Host retains an approved clip and reads the new stage on a different request", () => {
  const before = ready();
  const after = structuredClone(before);
  after.status = "playing";
  after.videoChoice = "with-clip";
  assert.equal(
    mergeRoom(before, after)?.scenario.stages.at(-1)?.video?.youtube,
    "M7lc1UVf-VE",
  );
  const other = ready();
  assert.equal(mergeRoom(after, other), other);
  assert.equal(mergeRoom(after, null), null);
});
