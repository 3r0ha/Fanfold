import assert from "node:assert/strict";
import { test } from "node:test";
import { examples } from "../shared/examples.ts";
import { validateScenario } from "../shared/scenario.ts";
import { history } from "../src/document.ts";
import { guestHandoff } from "../src/GuestProjectModel.ts";

test("signup skips an untouched starter before and after autosave", () => {
  const starter = examples[0];
  assert.equal(guestHandoff("echo", starter), undefined);
  const loaded = validateScenario(JSON.parse(JSON.stringify(starter)));
  assert.equal(guestHandoff("echo", loaded), undefined);
});

test("the guest copy belongs to a single channel and is independent of later edits", () => {
  const guest = structuredClone(examples[0]);
  guest.stages[0].title = "Friday group";
  const offered = guestHandoff("echo", guest);
  assert(offered);
  assert.equal(offered.handle, "echo");
  assert.equal(offered.needsReview, false);
  guest.stages[0].title = "Saturday group";
  assert.equal(offered.scenario.stages[0].title, "Friday group");
  offered.scenario.stages[0].title = "Friday at 9";
  assert.equal(guest.stages[0].title, "Saturday group");
});

test("declining leaves both projects intact, opening can be undone in Studio", () => {
  const guest = structuredClone(examples[1]);
  const own = structuredClone(examples[2]);
  const offered = guestHandoff("echo", guest);
  assert(offered);
  assert.deepEqual(guest, examples[1]);
  assert.deepEqual(own, examples[2]);
  const opened = history(
    { past: [], now: own, future: [], at: 0 },
    { kind: "change", next: offered.scenario, at: 1 },
  );
  assert.deepEqual(opened.now, validateScenario(guest));
  assert.deepEqual(history(opened, { kind: "undo" }).now, own);
});

test("unfinished branches can be fixed in Studio, malformed scenes are never opened", () => {
  const guest = structuredClone(examples[0]);
  guest.stages[0].choices[0].to = "unwired";
  const offered = guestHandoff("echo", guest);
  assert(offered);
  assert.equal(offered.needsReview, true);
  assert.equal(offered.scenario.stages[0].choices[0].to, "unwired");
  assert.equal(guestHandoff("echo", { ...guest, stages: [] }), undefined);
});

test("a missing or different local save offers backup without replacing another guest's work", () => {
  const guest = examples[1];
  for (const raw of [null, "invalid", JSON.stringify(examples[2])])
    assert.equal(guestHandoff("echo", guest, () => raw)?.savedLocally, false);
  assert.equal(
    guestHandoff("echo", guest, () => {
      throw Error("Storage unavailable");
    })?.savedLocally,
    false,
  );
  assert.equal(
    guestHandoff("echo", guest, () => JSON.stringify(guest))?.savedLocally,
    true,
  );
});
