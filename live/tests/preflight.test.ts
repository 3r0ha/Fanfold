import assert from "node:assert/strict";
import { test } from "node:test";
import { examples } from "../shared/examples.ts";
import { masks, newPart } from "../shared/masks.ts";
import { defaultWheel } from "../shared/wheel.ts";
import { canShowWin, preflight } from "../shared/preflight.ts";
import { routeChallenge } from "../shared/challenge.ts";
import type { Scenario, Stage } from "../shared/scenario.ts";

function sequence(seconds: number[]): Scenario {
  return {
    name: "Show",
    description: "Timing",
    accent: "#abcd00",
    stages: seconds.map((secondsAtStage, index) => {
      const last = index === seconds.length - 1;
      return {
        id: `s${index}`,
        title: "Part",
        prompt: "Next",
        mode: last ? "win" : "timer",
        seconds: secondsAtStage,
        sound: "none",
        target: 1,
        choices: last ? [] : [{ label: "Next", to: `s${index + 1}` }],
        layers: [{ kind: "text", x: 50, y: 50, size: 10, color: "#ffffff" }],
      };
    }),
  };
}

test("every template follows the actual attachment rules and preflight leaves the graph untouched", () => {
  for (const scenario of examples) {
    const original = structuredClone(scenario);
    for (const seconds of [5, 30, 90]) {
      const plan = preflight(scenario, seconds);
      for (const [cost, allowed] of [
        [0, plan.challenge.free],
        [100, plan.challenge.paid],
      ] as const) {
        const attach = () => routeChallenge(scenario, cost, seconds);
        if (allowed) assert.doesNotThrow(attach);
        else assert.throws(attach);
      }
    }
    assert.deepEqual(scenario, original);
  }
});

test("purchased layers allow a standalone show but block free and paid page challenges", () => {
  const show = sequence([4, 8]);
  show.stages[0].layers[0].sourcePack = crypto.randomUUID();
  const plan = preflight(show);
  assert.equal(plan.launch.free, true);
  assert.equal(plan.launch.paid, true);
  assert.deepEqual(plan.challenge, {
    free: false,
    paid: false,
    cardSeconds: 30,
  });
  assert.ok(
    plan.findings.some(
      (f) =>
        f.blocks.includes("challenge") &&
        f.blocks.includes("paidChallenge") &&
        /s0.*purchased layers.*CC0/i.test(f.fix),
    ),
  );
  for (const price of [0, 1])
    assert.throws(() => routeChallenge(show, price, 30), /purchased layers/i);
});

test("paths include convergent choices and timeouts with exact counts beyond safe integers", () => {
  const scenario = sequence(Array(24).fill(2));
  for (const stage of scenario.stages.slice(0, -1)) {
    stage.mode = "host";
    stage.timeout = stage.choices[0].to;
    stage.choices = Array(5).fill(stage.choices[0]);
  }
  const plan = preflight(scenario);
  assert.equal(plan.paths, (6n ** 23n).toString());
  assert.equal(plan.longestSeconds, 48);
  assert.equal(plan.winPaths, plan.paths);
  assert.equal(plan.cancelPaths, "0");
  assert.doesNotThrow(() => JSON.stringify(plan));
  assert.equal(plan.challenge.free, false);
  assert.equal(plan.findings[0].code, "challenge_limit");
  scenario.stages[0].timeout = "s0";
  assert.throws(() => preflight(scenario), /Cycle/);
});

test("points include timeout routes and shared branches, and custom gates stay conservative", () => {
  const show = sequence([2, 4, 8]);
  const [start, gate] = show.stages;
  start.mode = "host";
  start.timeout = gate.id;
  start.choices[0].points = 3;
  gate.mode = "score";
  gate.choices.push({ label: "Miss", to: "end" });
  show.stages.push({ ...show.stages[2], id: "end", mode: "cancel" });
  gate.target = 3;
  assert.deepEqual(preflight(show).findings, []);
  gate.target = 4;
  const plan = preflight(show);
  assert.equal(plan.findings[0].code, "score_gate");
  assert.equal(plan.findings[0].stageId, gate.id);
  assert.match(plan.findings[0].fix, /at most 3/);
  gate.condition = "score == 3";
  assert.deepEqual(preflight(show).findings, []);
  gate.condition = "count >= 1";
  assert.equal(preflight(show).findings[0].code, "current_count");
  gate.condition = "$previousCount >= 1";
  assert.deepEqual(preflight(show).findings, []);
  delete gate.condition;
  start.mode = "timer";
  delete start.timeout;
  gate.target = 2;
  assert.match(preflight(show).findings[0].fix, /at least 3/);
});

test("Cancel media blocks launch and challenge attachment until moved to a countdown", () => {
  const show = sequence([3, 5]);
  const [start, win] = show.stages;
  start.mode = "host";
  start.timeout = "end";
  const end: Stage = { ...win, id: "end", mode: "cancel" };
  show.stages.push(end);
  for (const media of [
    { mask: masks[0].mask },
    { video: { youtube: "M7lc1UVf-VE", start: 0, muted: true } },
    { music: { tracks: [{ id: "drift", title: "Drift", seconds: 20 }], offset: 0, volume: 1 } },
  ]) {
    show.stages[2] = { ...end, ...media };
    const plan = preflight(show);
    assert.equal(plan.launch.free, false);
    assert.equal(plan.launch.paid, false);
    assert.equal(plan.challenge.free, false);
    assert.match(plan.findings[0].fix, /Countdown/);
    assert.throws(() => routeChallenge(show, 0, 5), /Countdown/);
  }
  show.stages[2] = end;
  start.timeout = "before";
  show.stages.push({
    ...win, id: "before", mode: "timer", mask: masks[0].mask,
    choices: [{ label: "Finish", to: end.id }],
  });
  assert.equal(preflight(show).launch.free, true);
});

test("challenge duration includes exactly one intro and one success card, irrespective of branch lengths", () => {
  const show = sequence([180, 180, 180, 127]);
  const plan = preflight(show, 30);
  assert.deepEqual(plan.challenge, {
    free: true,
    paid: true,
    cardSeconds: 30,
    requiredVisibleMs: 22500,
  });
  const longer = preflight(show, 31);
  assert.equal(longer.challenge.free, false);
  assert.equal(longer.challenge.paid, false);
  assert.match(longer.findings[0].fix, /701/);
  const win = show.stages[3];
  show.stages.push({ ...win, id: "end", mode: "cancel", seconds: 153 });
  show.stages[2].mode = "host";
  show.stages[2].timeout = "end";
  const branched = preflight(show, 30);
  assert.equal(branched.longestSeconds, 693);
  assert.equal(branched.challenge.paid, true);
  assert.equal(branched.winPaths, "1");
  assert.equal(branched.cancelPaths, "1");
});

test("active layer time is a union, clipped and independent of challenge settlement", () => {
  const show = sequence([2, 10]);
  const ending = show.stages[1];
  const base = ending.layers[0];
  ending.layers = [
    { ...base, duration: 5 },
    { ...base, delay: 1, duration: 6 },
    { ...base, hidden: true },
    { ...base, delay: 10 },
  ];
  assert.equal(canShowWin(ending), false);
  const plan = preflight(show);
  assert.equal(plan.launch.paid, false);
  assert.equal(plan.challenge.paid, true);
  assert.equal(plan.stages[1].layerSeconds, 7);
  assert.equal(plan.stages[1].requiredVisibleMs, 7500);
  assert.deepEqual(plan.findings[0].layerIndexes, [3]);
  assert.match(plan.findings[0].fix, /row 1 before 10s/);
  assert.deepEqual(
    plan.findings.map((f) => [f.stageId, f.code]),
    [
      ["s1", "late_layers"],
      ["s1", "coverage"],
    ],
  );
  ending.layers.push({ ...base, delay: 9.5, duration: 3 });
  assert.equal(canShowWin(ending), true);
  assert.equal(preflight(show).stages[1].layerSeconds, 7.5);
  assert(preflight(show).findings.some((f) => f.code === "short_margin"));
});

test("a requested track has exactly one qualifying ending, requires music and can only take one pledge", () => {
  const template = examples.find((s) => s.name === "Needle drop");
  assert(template);
  const show = structuredClone(template);
  const start = show.stages[0];
  start.mode = "host";
  start.timeout = "other";
  const extra: Stage = { ...show.stages[1], id: "other", layers: [] };
  delete extra.music;
  show.stages.push(extra);
  const plan = preflight(show);
  assert.deepEqual(plan.launch, {
    free: true,
    paid: true,
    maxPledges: 1,
    requiredStageId: "vinyl",
  });
  assert.equal(plan.challenge.free, false);
  assert.equal(plan.stages[1].requiredAudioMs, 10_500);
  assert.equal(plan.stages[2].requiredVisibleMs, undefined);
  assert.deepEqual(
    plan.findings.map((f) => f.code),
    ["track_menu"],
  );
});

test("paid rounds and challenges require a complete mask while free runs can rehearse", () => {
  const show = sequence([5, 8]);
  const first = show.stages[0];
  for (const [parts, code] of [
    [[], "empty_mask"],
    [[newPart("crown"), newPart("image")], "mask_part"],
  ] as const) {
    first.mask = { parts: [...parts] };
    const plan = preflight(show);
    assert.equal(plan.launch.free, true);
    assert.equal(plan.challenge.free, true);
    assert.equal(plan.launch.paid, false);
    assert.equal(plan.challenge.paid, false);
    assert.deepEqual(plan.findings.find((f) => f.code === code)?.blocks, [
      "paid",
      "paidChallenge",
    ]);
  }
  first.mask = { parts: [{ ...newPart("image"), asset: "a".repeat(64) }] };
  const ready = preflight(show);
  assert.equal(ready.launch.paid, true);
  assert.equal(ready.challenge.paid, true);
});

test("each visited draw and mask needs its own 75% in addition to the finale", () => {
  const show = sequence([7, 9]);
  const [draw, ending] = show.stages;
  draw.mode = "random";
  draw.choices.push({ label: "Alternate", to: ending.id });
  draw.mask = masks[0].mask;
  ending.mask = masks[1].mask;
  for (const wheel of [undefined, defaultWheel]) {
    if (wheel) draw.wheel = wheel;
    const plan = preflight(show, 11);
    assert.equal(plan.launch.paid, true);
    assert.equal(plan.challenge.paid, true);
    assert.equal(plan.stages[0].requiredWheelMs, 5250);
    assert.equal(plan.stages[0].requiredMaskMs, 5250);
    assert.equal(plan.stages[0].requiredVisibleMs, undefined);
    assert.equal(plan.stages[1].requiredMaskMs, 6750);
    assert.equal(plan.stages[1].requiredVisibleMs, 6750);
    assert.equal(plan.challenge.requiredVisibleMs, 8250);
    assert.match(
      plan.findings.find((f) => f.code === "random")!.fix,
      /5\.25s .*75%.*no bets or payouts/i,
    );
  }
});

test("interactive scenes warn that leaving before mask coverage cancels payment", () => {
  for (const mode of ["host", "vote", "rally"] as const) {
    const show = sequence([5, 8]);
    const [first, ending] = show.stages;
    first.mode = mode;
    first.timeout = ending.id;
    if (mode === "vote")
      first.choices.push({ label: "Alternate", to: ending.id });
    first.mask = masks[0].mask;
    const plan = preflight(show);
    assert.equal(plan.launch.paid, true);
    assert.equal(plan.challenge.paid, true);
    const note = plan.findings.find((f) => f.code === "mask")!;
    assert.equal(note.stageId, first.id);
    assert.deepEqual(note.blocks, []);
    assert.match(note.fix, /Leaving.*3\.75s .*75%.*cancels payment/);
  }
});

test("a short YouTube clip is optional and cannot replace a visible Fanfold ending", () => {
  const show = sequence([3, 8]);
  const ending = show.stages[1];
  ending.video = { youtube: "M7lc1UVf-VE", start: 5, end: 6, muted: true };
  ending.layers[0].duration = 6;
  const ready = preflight(show);
  assert.equal(ready.launch.paid, true);
  assert.equal(ready.challenge.paid, true);
  assert.equal(ready.stages[1].requiredVisibleMs, 6000);
  assert.equal("requiredVideoMs" in ready.stages[1], false);
  assert(
    ready.findings.some((f) => f.code === "clip_timing" && !f.blocks.length),
  );
  ending.layers = [];
  const bare = preflight(show);
  assert.equal(bare.launch.free, true);
  assert.equal(bare.launch.paid, false);
  assert.equal(bare.challenge.paid, true);
  assert.match(
    bare.findings.find((f) => f.code === "coverage")!.fix,
    /Fanfold.*6s.*YouTube playback does not count/,
  );
});

test("challenge, media preparation and sponsor artwork use independent checks", () => {
  const show = sequence([5, 8]);
  const first = show.stages[0];
  first.mask = masks[0].mask;
  const masked = preflight(show);
  assert.equal(masked.launch.paid, true);
  assert.equal(masked.challenge.paid, true);
  assert.equal(masked.challenge.free, true);
  first.video = { youtube: "M7lc1UVf-VE", start: 0, end: 25, muted: true };
  const stream = "https://radio.example/live.mp3";
  first.music = {
    tracks: [
      {
        id: `stream-${crypto.randomUUID()}`,
        title: "Radio",
        seconds: 180,
        stream,
      },
    ],
    offset: 0,
    volume: 0.5,
  };
  const cued = preflight(show);
  assert(!JSON.stringify(cued).includes(stream));
  assert.equal(cued.launch.paid, true);
  assert.equal(cued.challenge.paid, true);
  assert.equal(cued.stages[0].externalStreams, 1);
  assert(cued.findings.some((f) => f.code === "clip_timing"));
  const ending = show.stages[1];
  ending.banner = { asset: "b".repeat(64), placement: "full" };
  ending.layers = [];
  const banner = preflight(show);
  assert.equal(banner.launch.free, false);
  assert.equal(banner.challenge.free, false);
  assert(!banner.findings.some((f) => f.code === "coverage"));
  assert.equal(banner.stages[1].images, 1);
});
