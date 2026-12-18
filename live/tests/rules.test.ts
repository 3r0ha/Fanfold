import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateRule, isVariableName, VALUE_LIMIT } from "../shared/rules.ts";
import {
  initial,
  step,
  simulate,
  validateScenario,
  type Stage,
  type Scenario,
} from "../shared/scenario.ts";

function basic(id: string, mode: Stage["mode"]): Stage {
  return {
    id,
    title: id,
    prompt: id,
    mode,
    seconds: 10,
    target: 2,
    choices: [],
    sound: "none",
    layers: [],
  };
}
function example(): Scenario {
  return {
    name: "Campout",
    description: "Can the team stay warm?",
    accent: "#5744ac",
    variables: { fire: 1, wood: 4, turns: 0 },
    stages: [
      {
        ...basic("chop", "rally"),
        timeout: "cold",
        choices: [
          {
            label: "Feed the fire",
            to: "fuel",
            points: 3,
            set: { wood: "wood + count", turns: "score + 1" },
          },
        ],
      },
      {
        ...basic("fuel", "vote"),
        timeout: "cold",
        choices: [
          {
            label: "All in",
            to: "check",
            set: {
              wood: "wood - 2",
              fire: "fire + wood",
              turns: "turns + count",
            },
          },
          { label: "Wait", to: "check", set: { turns: "turns + count" } },
        ],
      },
      {
        ...basic("check", "score"),
        condition: "fire >= 7 && score >= target",
        choices: [
          { label: "Warm", to: "warm" },
          { label: "Cold", to: "cold" },
        ],
      },
      basic("warm", "win"),
      basic("cold", "cancel"),
    ],
  };
}
const tap = { type: "tap" } as const;
const vote = (index: number) => ({ type: "choose", index }) as const;
const timeout = { type: "timeout" } as const;

test("operators use arithmetic precedence, comparisons, explicit grouping and numeric booleans", () => {
  const calc = (source: string) =>
    evaluateRule(source, { score: 5, bonus: -1.25 });
  assert.equal(calc("2 * 3 + -bonus - 7/2"), 3.75);
  assert.equal(calc("10 - 3 - 4"), 3);
  assert.equal(calc("(score + 7) % 5"), 2);
  assert.equal(calc("!!score && !false || 0"), 1);
  assert.equal(calc("!score || bonus < 0 && score != 5"), 0);
  assert.equal(calc("1 == true && 3.5 >= +.5 && score > 1 && bonus <= -1"), 1);
  assert.equal(calc("(score == 5) * 2 + !score"), 2);
});
test("zero divisors, huge products and negative zero produce bounded finite values", () => {
  assert.equal(evaluateRule("7 / (score-1)", { score: 1 }), 0);
  assert.equal(evaluateRule("9 % 0", {}), 0);
  assert.equal(evaluateRule("-0", {}), 0);
  assert.equal(evaluateRule("999999999*20", {}), VALUE_LIMIT);
  assert.equal(evaluateRule("-999999999*20", {}), -VALUE_LIMIT);
});
test("invalid expressions fail on import, including dormant operands", () => {
  const s = example();
  for (const bad of [
    "",
    "   ",
    "1.",
    "5 ** 2",
    "7+",
    "score = 4",
    "!",
    "score + (fire",
    "score)",
    "1 2",
    "false && missing",
    "true || forest",
    "wood[0]",
    "score.fire",
    "fire()",
    "'string'",
    "a".repeat(161),
    "!".repeat(13) + "fire",
    "1+".repeat(32) + "1",
  ]) {
    s.stages[2].condition = bad;
    assert.throws(() => validateScenario(s), Error, bad);
  }
  s.stages[2].condition = "score";
  s.stages[0].condition = "score";
  assert.throws(() => validateScenario(s), /score stages/);
  delete s.stages[0].condition;
  s.stages[0].choices[0].set = { fire: "missing+1" };
  assert.throws(
    () => validateScenario(s),
    /chop · choice 1 · fire: Unknown variable/,
  );
  s.stages[0].choices[0].set = { coals: "3" };
  assert.throws(() => validateScenario(s), /Declare variable/);
});
test("only explicit finite, bounded variables are writable", () => {
  const s = example();
  for (const key of [
    "__proto__",
    "constructor",
    "prototype",
    "toString",
    "score",
    "count",
    "target",
    "timer",
    "title",
    "track",
    "true",
    "false",
    "tool.long",
    "3d",
    "Bo-nus",
    "b".repeat(25),
  ]) {
    assert.equal(isVariableName(key), false);
    assert.throws(() =>
      validateScenario({ ...s, variables: { ...s.variables, [key]: 1 } }),
    );
  }
  assert.throws(
    () =>
      validateScenario({
        ...s,
        variables: Object.fromEntries(
          Array.from({ length: 13 }, (_, i) => ["v" + i, i]),
        ),
      }),
    /12 variables/,
  );
  for (const value of [Infinity, NaN, -Infinity, VALUE_LIMIT + 1])
    assert.throws(() =>
      validateScenario({ ...s, variables: { ...s.variables, wood: value } }),
    );
  assert.equal(isVariableName("Lesson_2"), true);
});
test("updates use pre-choice score and decisive count, including a tie breaker", () => {
  const s = validateScenario(example());
  const start = initial(s);
  const second = step(s, step(s, start, tap, "a"), tap, "a");
  assert.deepEqual(second.vars, { wood: 6, fire: 1, turns: 1 });
  assert.deepEqual(start.vars, s.variables);
  assert.notEqual(start.vars, s.variables);
  const afterVote = simulate(s, [tap, tap, vote(0), vote(1), vote(0)]);
  assert.deepEqual(afterVote.vars, { fire: 7, wood: 4, turns: 4 });
  assert.deepEqual(step(s, afterVote, timeout, "server").stageId, "warm");
  assert.equal(
    simulate(s, [tap, tap, vote(0), vote(0), timeout, timeout]).outcome,
    "win",
  );
  assert.equal(
    simulate(s, [tap, tap, vote(1), vote(1), timeout, timeout]).outcome,
    "cancel",
  );
  const switched = example();
  switched.stages[1].choices[0].set = {
    fire: "fire + wood",
    wood: "wood - 2",
    turns: "turns + count",
  };
  assert.deepEqual(
    simulate(switched, [tap, tap, vote(0), vote(1), vote(0)]),
    afterVote,
  );
});
test("timed fallback preserves prior values and applies no further updates", () => {
  const s = validateScenario(example());
  const result = simulate(s, [tap, tap, vote(1), timeout]);
  assert.deepEqual(result.vars, { wood: 6, fire: 1, turns: 1 });
  assert.equal(result.outcome, "cancel");
});
test("previous count includes the decisive tap or vote and preserves legacy variables", () => {
  const s = example();
  s.variables = { ...s.variables, previousCount: 9 };
  s.stages[1].choices[0].set = { turns: "$previousCount" };
  s.stages[2].condition =
    "$previousCount >= 3 && count == 0 && previousCount == 9";
  validateScenario(s);
  const gate = simulate(s, [tap, tap, vote(0), vote(1), vote(0)]);
  assert.equal(gate.vars?.turns, 2);
  assert.equal(gate.previousCount, 3);
  assert.equal(gate.count, 0);
  assert.equal(step(s, gate, timeout, "clock").stageId, "warm");
  assert.equal(
    simulate(s, [tap, tap, vote(0), vote(0), timeout]).stageId,
    "cold",
  );
});
test("a score check can use the partial count on timeout or a completed rally", () => {
  const s = example();
  s.stages.splice(1, 1);
  const [rally, gate] = s.stages;
  rally.timeout = rally.choices[0].to = gate.id;
  rally.target = 3;
  gate.condition = "$previousCount >= 3";
  validateScenario(s);
  assert.equal(simulate(s, [tap, tap, timeout]).previousCount, 2);
  assert.equal(simulate(s, [tap, tap, timeout, timeout]).stageId, "cold");
  assert.equal(simulate(s, [tap, tap, tap, timeout]).stageId, "warm");
  gate.condition = "count >= 3";
  assert.equal(simulate(s, [tap, tap, tap, timeout]).stageId, "cold");
});
test("media restrictions are checked for every stage, including untaken branches", () => {
  const s = example();
  s.stages[1].wheel = {
    x: 24,
    y: 60,
    size: 40,
    colors: ["#000000", "#ffffff"],
    ink: "#fefefe",
    turns: 3,
  };
  assert.throws(() => validateScenario(s), /random stages/);
  delete s.stages[1].wheel;
  const a = { title: "A", id: "hush", seconds: 3 },
    b = { title: "B", id: "drift", seconds: 4 };
  s.stages[0].music = { tracks: [a, a], volume: 1, offset: 0 };
  assert.throws(() => validateScenario(s), /only once/);
  s.stages[0].music = { tracks: [a, b], volume: 1, offset: 0 };
  assert.throws(() => validateScenario(s), /one win stage/);
  s.stages[0].music = { tracks: [a], volume: 1, offset: 3 };
  assert.throws(() => validateScenario(s), /offset/);
  s.stages[0].music.offset = 2.9;
  s.stages[3].music = { tracks: [a, b], volume: 0.25, offset: 0 };
  assert.doesNotThrow(() => validateScenario(s));
  s.stages[4].mode = "win";
  s.stages[4].music = s.stages[3].music;
  assert.throws(() => validateScenario(s), /one win stage/);
});
