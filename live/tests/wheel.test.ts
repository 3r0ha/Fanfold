import test from "node:test";
import assert from "node:assert/strict";
import {
  initial,
  step,
  type Scenario,
  WheelSchema,
} from "../shared/scenario.ts";
import { wheelPose, defaultWheel, clipped } from "../shared/wheel.ts";

test("wheel lands on the same path as the engine for each sector and boundary", () => {
  for (let count = 2; count <= 5; count++) {
    const common = {
      title: "Next",
      prompt: "Next",
      layers: [],
      target: 1,
      seconds: 10,
      sound: "none" as const,
    };
    const choices = Array.from({ length: count }, (_, i) => ({
      label: "Task " + i,
      to: "task" + i,
    }));
    const s: Scenario = {
      name: "Wheel",
      description: "Pick a task",
      accent: "#242424",
      stages: [
        {
          ...common,
          mode: "random",
          id: "wheel",
          choices,
          wheel: defaultWheel,
        },
        ...choices.map((c) => ({
          ...common,
          id: c.to,
          mode: "win" as const,
          choices: [],
        })),
      ],
    };
    for (let i = 0; i < count; i++) {
      for (const draw of [
        i / count,
        (i + 0.5) / count,
        (i + 1) / count - Number.EPSILON,
      ]) {
        const next = step(s, initial(s), { type: "timeout" }, "server", draw);
        for (const reduced of [true, false]) {
          const pose = wheelPose(count, draw, 4, 10, 7.81, reduced);
          assert(pose.settled);
          assert.equal(pose.kick, 0);
          const facing =
            Math.round((360 - (pose.angle % 360)) / pose.sector) % count;
          assert.equal(next.stageId, choices[facing].to);
          assert.equal(pose.winner, facing);
          assert.deepEqual(pose, wheelPose(count, draw, 4, 10, 11, reduced));
        }
      }
    }
  }
});

test("pose uses the stage clock, stops rotating early and respects reduced motion", () => {
  let prev = 0;
  for (let i = 0; i <= 100; i++) {
    const t = i * 0.03;
    const pose = wheelPose(3, 0.8, 3, 3, t);
    assert(pose.angle >= prev);
    if (t < 3 * 0.78) assert.equal(wheelPose(3, 0.8, 3, 3, t, true).angle, 0);
    prev = pose.angle;
  }
  assert.equal(prev, 1200);
  assert.equal(clipped(WheelSchema.parse(defaultWheel)), false);
  assert.equal(clipped({ ...defaultWheel, y: 9 }), true);
});
