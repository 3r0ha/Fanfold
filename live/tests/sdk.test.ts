import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { defineShow, dryRun, exportShow, type Cue } from "../sdk.ts";
import { buildShow, rehearsal } from "../tools/build-show.ts";

test("the CLI prints just the scenario, with generated art and expressions", () => {
  const output = execFileSync(
    process.execPath,
    [fileURLToPath(new URL("../tools/build-show.ts", import.meta.url))],
    { encoding: "utf8" },
  );
  const show = buildShow();
  assert.deepEqual(JSON.parse(output), show);
  assert.equal(
    show.stages[0].layers.filter(
      (layer) => layer.kind === "text" && /^\d$/.test(layer.text ?? ""),
    ).length,
    8,
  );
  assert.equal(
    show.stages[0].layers.some((layer) => layer.text === "{dial}"),
    true,
  );
});

test("rehearsal crosses zero, keeps independent state and waits for playback", () => {
  const show = buildShow();
  const { run, timeline } = dryRun(show, rehearsal([2, 1, -2]));
  assert.deepEqual(
    [0, 3, 6, 9].map((index) => timeline[index].vars?.dial),
    [7, 1, 2, 0],
  );
  assert.equal(timeline.at(-2)?.stageId, "air");
  assert.equal(timeline.at(-2)?.outcome, "active");
  assert.equal(run.outcome, "win");
  assert.deepEqual(run.vars, { dial: 0, locks: 3 });
  assert.deepEqual(show.variables, { dial: 7, locks: 0 });
  assert.equal(dryRun(show, rehearsal([1, 2, -2])).run.outcome, "win");
  const missed = dryRun(show, [
    { type: "timeout" },
    { type: "timeout" },
    { type: "timeout" },
    { type: "timeout" },
  ]);
  assert.equal(missed.run.outcome, "cancel");
  assert.deepEqual(missed.run.vars, show.variables);
});

test("generated custom routes are playable within engine limits", () => {
  const route = Array.from({ length: 21 }, (_, i) => [-1, 2, -2, 1][i % 4]);
  const show = buildShow(route);
  assert.equal(show.stages.length, 24);
  assert.equal(dryRun(show, rehearsal(route)).run.vars?.locks, route.length);
  assert.throws(() => buildShow([3]), /turns/);
  assert.throws(() => buildShow([...route, 1]), /turns/);
});

test("reports invalid rules and ignored votes with cue context", () => {
  const show = buildShow();
  const vote: Cue = { type: "choose", index: 0, actor: "alice" };
  assert.throws(() => dryRun(show, [vote, vote]), /Cue 2 .*tune-1/);
  show.stages[0].choices[0].set = { dial: "missing + 1" };
  assert.throws(() => defineShow(show), /missing/);
  assert.throws(() => dryRun(show, []), /missing/);
});

test("only an explicit save writes a validated Studio snapshot to loopback", async (t) => {
  const id = "a98e1079-1427-44b4-a0d3-7072dc949bc0";
  const request = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ id }),
  );
  const show = buildShow();
  assert.deepEqual(JSON.parse(await exportShow(show)), show);
  await assert.rejects(exportShow(show, ["--save", "--other"]), /omit/);
  await assert.rejects(exportShow({ ...show, stages: [] }, ["--save"]));
  assert.equal(request.mock.callCount(), 0);
  assert.equal(
    await exportShow(show, ["--save"]),
    `http://127.0.0.1:4320/#edit/${id}`,
  );
  assert.equal(request.mock.callCount(), 1);
  const [url, init] = request.mock.calls[0].arguments;
  assert.equal(url, "http://127.0.0.1:4320/api/draft");
  assert.equal(init?.method, "POST");
  assert.equal(init?.redirect, "error");
  assert.deepEqual(init?.headers, {
    "Content-Type": "application/json",
    Origin: "http://127.0.0.1:4320",
  });
  assert.deepEqual(JSON.parse(String(init?.body)), {
    source: "studio",
    scenario: show,
  });
});

test("a failed or unconfirmed save is never retried", async (t) => {
  const request = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 503 }),
  );
  await assert.rejects(exportShow(buildShow(), ["--save"]), /503/);
  assert.equal(request.mock.callCount(), 1);
  request.mock.mockImplementation(async () => Response.json({ id: "oops" }));
  await assert.rejects(
    exportShow(buildShow(), ["--save"]),
    /Check Studio drafts/,
  );
  assert.equal(request.mock.callCount(), 2);
});
