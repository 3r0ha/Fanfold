import { test } from "node:test";
import assert from "node:assert/strict";
import { examples } from "../shared/examples.ts";
import {
  initial,
  step,
  simulate,
  validateScenario,
  type Stage,
  type Event,
  type Scenario,
} from "../shared/scenario.ts";

const choose = (index: number): Event => ({ type: "choose", index });
const tap: Event = { type: "tap" };
const timeout: Event = { type: "timeout" };
const stop: Event = { type: "stop" };
function stage(
  id: string,
  mode: Stage["mode"],
  edges: [string, number?][] = [],
  fallback?: string,
): Stage {
  return {
    id,
    mode,
    title: id,
    prompt: id,
    seconds: 10,
    target: 2,
    sound: "none",
    layers: [],
    choices: edges.map(([to, points]) => ({ label: to, to, points })),
    timeout: fallback,
  };
}
function scenario(...stages: Stage[]): Scenario {
  return {
    name: "Test",
    description: "A test scenario",
    accent: "#123456",
    stages,
  };
}
const win = stage("won", "win");
const cancel = stage("lost", "cancel");

test("all shipped templates validate, expire and replay deterministically", () => {
  for (const sample of examples) {
    const game = validateScenario(sample);
    const events: Event[] = game.stages.map(() => timeout);
    const run = simulate(game, events);
    assert.notEqual(run.outcome, "active");
    assert.deepEqual(run, simulate(game, events));
    assert.deepEqual(simulate(game, [stop]), {
      ...initial(game),
      outcome: "cancel",
    });
  }
});

test("rejects unknown, duplicate, reserved and unreachable nodes, cycles and missing wins", () => {
  const start = stage("start", "timer", [["won"]]);
  assert.throws(() => validateScenario(scenario(start, cancel)), /unknown/i);
  assert.throws(
    () => validateScenario(scenario(start, win, win)),
    /duplicate/i,
  );
  assert.throws(
    () => validateScenario(scenario(start, win, cancel)),
    /unreachable/i,
  );
  assert.throws(
    () => validateScenario(scenario(start, { ...win, mode: "cancel" })),
    /win/i,
  );
  const a = stage("a", "host", [["won"]], "b");
  assert.throws(() => validateScenario(scenario(a, win)), /unknown/i);
  assert.throws(
    () => validateScenario(scenario(a, stage("b", "timer", [["a"]]), win)),
    /cycle/i,
  );
  for (const key of ["constructor", "prototype", "__proto__"]) {
    assert.throws(() => validateScenario(scenario({ ...start, id: key }, win)));
    assert.throws(() =>
      validateScenario({ ...scenario(start, win), [key]: 0 }),
    );
  }
});

test("counts the longest path including fallback and terminal scenes, not the sum of all scenes", () => {
  const s = scenario(
    stage("start", "host", [["left"]], "right"),
    stage("left", "timer", [["last"]]),
    stage("right", "timer", [["last"]]),
    stage("last", "timer", [["won"]]),
    { ...win },
  );
  for (const node of s.stages) node.seconds = 175;
  assert.doesNotThrow(() => validateScenario(s));
  s.stages[2].seconds++;
  assert.throws(() => validateScenario(s), /701/);
});

test("validates choice count and timeout rules for every mode", () => {
  const rules: [Stage["mode"], number, number, boolean][] = [
    ["vote", 2, 5, true],
    ["host", 1, 5, true],
    ["rally", 1, 1, true],
    ["timer", 1, 1, false],
    ["score", 2, 2, false],
    ["random", 2, 5, false],
    ["win", 0, 0, false],
    ["cancel", 0, 0, false],
  ];
  for (const [mode, min, max, timed] of rules) {
    for (let n = 0; n <= 6; n++) {
      for (const fallback of [true, false]) {
        const sample = stage(
          "test",
          mode,
          Array.from({ length: n }, () => ["won"]),
          fallback ? "won" : undefined,
        );
        const s =
          mode === "win" || mode === "cancel"
            ? scenario(stage("entry", "host", [["test"]], "won"), sample, win)
            : scenario(sample, win);
        if (n >= min && n <= max && fallback === timed)
          assert.doesNotThrow(() => validateScenario(s));
        else assert.throws(() => validateScenario(s));
      }
    }
  }
});

test("votes are immutable and distinct, ties stay open and a unique leader wins once", () => {
  const s = validateScenario(
    scenario(
      stage(
        "vote",
        "vote",
        [
          ["lost", -1],
          ["won", 7],
        ],
        "lost",
      ),
      win,
      cancel,
    ),
  );
  const start = initial(s);
  for (const actor of ["", "__proto__", "constructor", "prototype", "toString"])
    assert.equal(step(s, start, choose(1), actor), start);
  assert.equal(step(s, start, tap, "a"), start);
  assert.equal(step(s, start, choose(2), "a"), start);
  const one = step(s, start, choose(1), "a");
  assert.equal(step(s, one, choose(0), "a"), one);
  const tied = step(s, one, choose(0), "b");
  assert.deepEqual(tied, { ...start, votes: { a: 1, b: 0 }, count: 2 });
  assert.deepEqual(start, initial(s));
  assert.deepEqual(one.votes, { a: 1 });
  assert.equal(step(s, tied, timeout, "clock").outcome, "cancel");
  const landed = step(s, tied, choose(1), "c");
  assert.deepEqual(landed, {
    stageId: "won",
    count: 0,
    votes: {},
    score: 7,
    trace: ["vote", "won"],
    outcome: "active",
  });
  assert.deepEqual(landed, simulate(s, [choose(1), choose(0), choose(1)]));
  assert.equal(step(s, landed, stop, "host").outcome, "cancel");
  const done = step(s, landed, timeout, "clock");
  assert.equal(done.outcome, "win");
  for (const event of [tap, choose(0), stop, timeout])
    assert.equal(step(s, done, event, "host"), done);
});

test("plurality at quorum can differ from the final vote", () => {
  const s = validateScenario(
    scenario(
      {
        ...stage("v", "vote", [["won"], ["lost"], ["lost"]], "lost"),
        target: 4,
      },
      win,
      cancel,
    ),
  );
  assert.equal(simulate(s, [choose(0), choose(0), choose(1)]).stageId, "v");
  assert.equal(
    simulate(s, [choose(0), choose(0), choose(1), choose(2)]).stageId,
    "won",
  );
});

test("repeated taps, host decisions, elapsed time and score comparison follow the declared edges", () => {
  const s = validateScenario(
    scenario(
      stage("r", "rally", [["host", 3]], "lost"),
      stage(
        "host",
        "host",
        [
          ["pause", -1],
          ["pause", -2],
          ["pause", 2],
        ],
        "lost",
      ),
      stage("pause", "timer", [["compare"]]),
      stage("compare", "score", [
        ["won", 1],
        ["lost", -1],
      ]),
      win,
      cancel,
    ),
  );
  const one = step(s, initial(s), tap, "a");
  assert.equal(one.count, 1);
  assert.equal(step(s, one, tap, "a").stageId, "host");
  for (const events of [
    [tap, timeout],
    [tap, tap, timeout],
  ]) {
    const fail = simulate(s, events);
    assert.equal(fail.outcome, "cancel");
    assert.equal(step(s, fail, timeout, "clock"), fail);
  }
  const route = (index: number) =>
    simulate(s, [
      tap,
      tap,
      choose(index),
      choose(0),
      timeout,
      tap,
      timeout,
      timeout,
    ]);
  assert.equal(route(0).outcome, "win");
  assert.equal(route(0).score, 3);
  assert.equal(route(1).outcome, "cancel");
  assert.equal(route(1).score, 0);
  assert.equal(route(2).outcome, "win");
});

test("random transitions use a caller-provided unit draw only on timeout", () => {
  const s = validateScenario(
    scenario(stage("draw", "random", [["won", 3], ["lost"]]), win, cancel),
  );
  const start = initial(s);
  assert.equal(step(s, start, choose(1), "a"), start);
  assert.equal(simulate(s, [timeout]).score, 3);
  for (const n of [0, 0.49999, 0.5, 0.99999])
    assert.equal(
      step(s, start, timeout, "clock", n).stageId,
      n < 0.5 ? "won" : "lost",
    );
  for (const n of [-1, 1, NaN, Infinity])
    assert.throws(() => step(s, start, timeout, "clock", n), RangeError);
});

test("artist starters produce editable, publishable artwork for every color", async () => {
  const { stickerShow, stickerColors } = await import("../shared/sticker.ts");
  const { publishable } = await import("../shared/catalog.ts");
  for (const tone of Object.keys(
    stickerColors,
  ) as (keyof typeof stickerColors)[]) {
    for (const label of ["REPLAY", "{score}", "<hello>", "", "Мой эфир"]) {
      const show = validateScenario(stickerShow(label, tone));
      assert(show.stages[0].layers.every(publishable));
      assert(!show.stages[0].title.includes("{"));
      assert.equal(show.accent, stickerColors[tone]);
    }
  }
});
