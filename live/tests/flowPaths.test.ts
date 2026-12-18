import assert from "node:assert/strict";
import { test } from "node:test";
import { examples } from "../shared/examples.ts";
import {
  initial,
  step,
  limits,
  validateScenario,
  type Scenario,
  type Stage,
} from "../shared/scenario.ts";
import { exits, link, history } from "../src/document.ts";
import {
  canRoute,
  reconnect,
  onlyWayIn,
  insertionPoint,
  planBlock,
  scene,
  success,
  cancellation,
  startingPaths,
} from "../src/flowPaths.ts";

function make(mode: Stage["mode"], id: string, to: string): Stage {
  const [min, , hasTimeout] = limits[mode];
  const count = mode === "host" ? 2 : min;
  return {
    id,
    mode,
    title: id,
    prompt: "Try it",
    target: 1,
    seconds: hasTimeout ? 30 : 6,
    sound: "none",
    layers: [],
    choices: Array.from({ length: count }, (_, i) => ({
      label: i === 0 ? "Red" : "Blue",
      to,
    })),
    ...(hasTimeout ? { timeout: to } : {}),
  };
}
function simple(): Scenario {
  const open = make("timer", "start", "done");
  open.choices[0].set = { turns: "turns + 1" };
  open.choices[0].points = 4;
  return {
    ...examples[0],
    variables: { turns: 2 },
    stages: [open, make("win", "done", "")],
  };
}

test("all built-in paths accept decisions, votes and wheels including on a timeout", () => {
  for (const doc of examples) {
    const before = structuredClone(doc);
    for (const source of doc.stages)
      for (const { to, exit } of exits(source)) {
        for (const mode of [
          "vote",
          "random",
          "host",
          "rally",
          "score",
          "timer",
        ] as const) {
          const block = startingPaths(doc, make(mode, "decision", to), to);
          const plan = planBlock(doc, source, exit, block, make);
          assert(
            plan.next,
            doc.name + " / " + source.id + " / " + mode + " / " + plan.error,
          );
          assert.equal(
            plan.next.stages.find((s) => s.id === source.id)?.choices.length,
            source.choices.length,
          );
          const modified = plan.next.stages.find((s) => s.id === source.id)!;
          assert.deepEqual(modified, link(source, exit, "decision"));
          for (const stage of doc.stages)
            if (stage !== source)
              assert.deepEqual(
                plan.next.stages.find((s) => s.id === stage.id),
                stage,
              );
          assert.doesNotThrow(() => validateScenario(plan.next));
        }
      }
    assert.deepEqual(doc, before);
  }
});

test("a viewer vote creates distinct named scenes, preserves the source action, rejoins and undoes in one step", () => {
  const doc = simple();
  const base = startingPaths(doc, make("vote", "pick", "done"), "done");
  const { next } = planBlock(doc, doc.stages[0], 0, base, make);
  assert(next);
  const named = next.stages[1];
  assert.notEqual(named.choices[0].to, named.choices[1].to);
  const voting = step(next, initial(next), { type: "timeout" }, "");
  assert.equal(voting.stageId, named.id);
  assert.equal(voting.score, 4);
  assert.equal(voting.vars?.turns, 3);
  assert.equal(step(next, voting, { type: "timeout" }, "").outcome, "cancel");
  for (const [index, choice] of named.choices.entries()) {
    const show = step(next, voting, { type: "choose", index }, "guest");
    assert.equal(
      next.stages.find((s) => s.id === show.stageId)?.title,
      choice.label,
    );
    assert.equal(step(next, show, { type: "timeout" }, "").stageId, "done");
  }
  const state = history(
    { past: [], now: doc, future: [], at: 0 },
    { kind: "change", next, at: 1 },
  );
  assert.equal(history(state, { kind: "undo" }).now, doc);
});

test("a wheel can send viewers to a distinct ending or rejoin the prior destination", () => {
  const doc = simple();
  const base = startingPaths(doc, make("random", "draw", "done"), "done");
  const block = link(link(base, 0, success), 1, "done");
  const { next } = planBlock(doc, doc.stages[0], 0, block, make);
  assert(next);
  const draw = step(next, initial(next), { type: "timeout" }, "");
  assert(next.stages[1].wheel);
  const branch = (n: number) =>
    step(next, draw, { type: "timeout" }, "", n).stageId;
  assert.equal(next.stages.find((s) => s.id === branch(0))?.mode, "win");
  assert.equal(next.stages.find((s) => s.id === branch(0))?.title, "Red");
  assert.equal(branch(0.5), "done");
  const alternate = planBlock(
    doc,
    doc.stages[0],
    0,
    { ...base, wheel: undefined },
    make,
  );
  assert(alternate.next);
  assert.equal(alternate.next.stages[1].wheel, undefined);
});

test("host rejection and timeout share one new cancellation block", () => {
  const doc = simple();
  const base = startingPaths(doc, make("host", "host", "done"), "done");
  assert.equal(base.timeout, cancellation);
  const { next } = planBlock(doc, doc.stages[0], 0, base, make);
  assert(next);
  assert.equal(next.stages.length, 4);
  const decision = next.stages[1];
  assert.equal(decision.timeout, decision.choices[1].to);
  const host = step(next, initial(next), { type: "timeout" }, "");
  assert.equal(step(next, host, { type: "timeout" }, "").outcome, "cancel");
  assert.equal(
    step(next, host, { type: "choose", index: 1 }, "streamer").outcome,
    "cancel",
  );
  assert.equal(
    step(next, host, { type: "choose", index: 0 }, "streamer").stageId,
    "done",
  );
});

test("the selected ending resolves to an incoming path, including a timeout, without guessing the first block", () => {
  const doc = examples[0];
  const source = doc.stages.find((s) => s.id === "landing")!;
  assert.deepEqual(insertionPoint(doc.stages, "landed", 0), {
    origin: source,
    path: 0,
  });
  assert.deepEqual(insertionPoint(doc.stages, "miss", 0), {
    origin: doc.stages[0],
    path: "timeout",
  });
  assert.deepEqual(insertionPoint(doc.stages, source.id, 1), {
    origin: source,
    path: 1,
  });
  assert(!canRoute(doc.stages, source.id, "trick"));
  assert(!canRoute(doc.stages, source.id, "flip"));
  assert(!canRoute(doc.stages, source.id, source.id));
  assert(canRoute(doc.stages, source.id, "landed"));
  assert(onlyWayIn(doc.stages, "landed"));
  assert(!onlyWayIn(doc.stages, "miss"));
  assert(!onlyWayIn(doc.stages, source.id));
});

test("unreachable endings, cycles, duplicate labels and excessive paths never produce partial changes", () => {
  const doc = simple();
  const before = structuredClone(doc);
  const reject = (stage: Stage, pattern: RegExp) => {
    const plan = planBlock(doc, doc.stages[0], 0, stage, make);
    assert.equal(plan.next, undefined);
    assert.match(plan.error ?? "", pattern);
  };
  reject(make("win", "end", ""), /only path/);
  const base = startingPaths(doc, make("vote", "pick", "done"), "done");
  reject(link(link(base, 0, cancellation), 1, success), /Keep a path/);
  reject(link(base, 0, "start"), /Cycle/);
  reject(
    { ...base, choices: [...base.choices, { label: " ReD ", to: scene }] },
    /different/,
  );
  assert.deepEqual(doc, before);
  doc.stages[0].seconds = 180;
  for (let i = 0; i < 3; i++) {
    const name = "extra" + i;
    doc.stages.splice(1, 0, {
      ...make("timer", name, doc.stages[0].choices[0].to),
      seconds: 170,
    });
    doc.stages[0].choices[0].to = name;
  }
  validateScenario(doc);
  reject(base, /700/);
});

test("a full graph can fit a fork by reusing existing blocks", () => {
  const doc = simple();
  while (doc.stages.length < 23) {
    const id = "extra" + doc.stages.length;
    doc.stages.splice(1, 0, make("timer", id, doc.stages[0].choices[0].to));
    doc.stages[0].choices[0].to = id;
  }
  const to = doc.stages[1].id;
  const base = startingPaths(doc, make("random", "spin", to), to);
  assert.match(
    planBlock(doc, doc.stages[0], 0, base, make).error ?? "",
    /existing block/,
  );
  const { next } = planBlock(
    doc,
    doc.stages[0],
    0,
    link(link(base, 0, to), 1, "done"),
    make,
  );
  assert(next);
  assert.equal(next.stages.length, 24);
});

test("dragging a connection checks the whole route and never edits the saved stages on failure", () => {
  const branch = (id: string, to: string) => ({
    ...make("timer", id, to),
    seconds: 180,
  });
  const doc: Scenario = {
    ...simple(),
    stages: [
      {
        ...make("host", "start", "done"),
        choices: [
          { label: "Left", to: "left" },
          { label: "Right", to: "right" },
        ],
      },
      branch("left", "second"),
      branch("second", "done"),
      branch("right", "third"),
      branch("third", "done"),
      make("win", "done", ""),
    ],
  };
  const before = structuredClone(doc);
  validateScenario(doc);
  assert.match(reconnect(doc, "start", "0", "right").error ?? "", /only path/);
  assert.match(reconnect(doc, "second", "0", "right").error ?? "", /700/);
  assert.deepEqual(reconnect(doc, "second", "0", "left"), {});
  assert.deepEqual(reconnect(doc, "second", "0", "missing"), {});
  assert.deepEqual(reconnect(doc, "second", "0", "done"), {});
  assert.deepEqual(
    reconnect(doc, "start", "timeout", "right").updated,
    link(doc.stages[0], "timeout", "right"),
  );
  assert.deepEqual(doc, before);
});
