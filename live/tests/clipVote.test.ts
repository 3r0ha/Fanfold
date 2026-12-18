import assert from "node:assert/strict";
import { test } from "node:test";
import { clipVote, clipRange, defaultClipSeconds } from "../shared/clipVote.ts";
import {
  initial,
  step,
  simulate,
  validateScenario,
} from "../shared/scenario.ts";

const clips = [
  {
    link: "https://youtu.be/Abcdef12345?t=1m5s&si=irrelevant",
    title: "  First take  ",
  },
  { link: "https://www.youtube.com/watch?v=Abcdef12345&start=180&end=218" },
  { link: "Clip1234567", title: "Лучшая шутка" },
  { link: "https://www.youtube.com/shorts/Different-1" },
];
const timeout = { type: "timeout" } as const;

test("clip vote preserves per-link ranges, strips tracking and starts muted", () => {
  const show = clipVote(clips);
  assert.deepEqual(validateScenario(JSON.parse(JSON.stringify(show))), show);
  assert(!JSON.stringify(show).includes("irrelevant"));
  assert.deepEqual(
    show.stages[0].choices.map((c) => c.label),
    ["First take", "Clip 2", "Лучшая шутка", "Clip 4"],
  );
  assert.deepEqual(show.stages[1].video, {
    youtube: "Abcdef12345",
    start: 65,
    end: 65 + defaultClipSeconds,
    muted: true,
  });
  assert.equal(show.stages[2].seconds, 38);
  assert.equal(show.stages[2].video?.end, 218);
  assert.equal(show.stages[3].video?.start, 0);
  assert.equal(show.stages[4].video?.youtube, "Different-1");
  assert(show.stages.every((s) => s.sound === "none"));
});

test("each winner plays only the selected timer, then a neutral outro", () => {
  for (let n = 2; n <= 4; n++) {
    const show = clipVote(clips.slice(0, n), 1, 12, false);
    for (let index = 0; index < n; index++) {
      const chosen = step(
        show,
        initial(show),
        { type: "choose", index },
        "voter",
      );
      const stage = show.stages[index + 1];
      assert.equal(chosen.stageId, stage.id);
      assert.equal(stage.mode, "timer");
      assert.equal(stage.seconds, index === 1 ? 38 : 12);
      assert.equal(stage.video?.muted, false);
      assert(stage.layers.some((l) => l.kind === "timer"));
      assert(
        stage.layers.some((l) => l.kind === "text" && l.text === stage.title),
      );
      const done = step(show, chosen, timeout, "clock");
      assert.equal(done.stageId, "outro");
      assert.equal(step(show, done, timeout, "clock").outcome, "win");
      assert.deepEqual(done.trace, ["clip_vote", stage.id, "outro"]);
    }
  }
});

test("votes require a unique lead and distinct viewers before timeout", () => {
  const show = clipVote(clips, 2);
  const a = { type: "choose", index: 0 } as const;
  const b = { type: "choose", index: 1 } as const;
  const one = step(show, initial(show), a, "same");
  assert.equal(step(show, one, a, "same").count, 1);
  assert.equal(simulate(show, [a, b]).stageId, "clip_vote");
  assert.equal(simulate(show, [a, b, b]).stageId, "clip_2");
  for (const path of [[timeout], [a, timeout], [a, b, timeout]]) {
    const ended = simulate(show, path);
    assert.equal(ended.outcome, "cancel");
    assert.deepEqual(ended.trace, ["clip_vote", "no_pick"]);
  }
});

test("invalid ballots and indistinguishable cues fail before entering Studio", () => {
  assert.throws(() => clipVote([]), /two to four/);
  assert.throws(() => clipVote([...clips, clips[0]]), /two to four/);
  assert.throws(
    () => clipVote([clips[0], { link: "https://example.org" }]),
    /Clip 2/,
  );
  assert.throws(
    () =>
      clipVote([
        clips[0],
        { link: "https://www.youtube.com/watch?v=Abcdef12345&t=65" },
      ]),
    /exact clip/,
  );
  for (const title of ["first take", "{timer}", "<title>", "x".repeat(25)]) {
    assert.throws(() => clipVote([clips[0], { ...clips[1], title }]), /Clip 2/);
  }
  for (const invalid of [NaN, 0, -1, 2.1, 10001])
    assert.throws(() => clipVote(clips, invalid), /vote target/);
  for (const invalid of [NaN, 1, 1.5, 181])
    assert.throws(() => clipVote(clips, 1, invalid), /default length/);
  for (const end of [1, 181])
    assert.throws(
      () => clipRange(`https://youtu.be/Abcdef12345?end=${end}`, 20),
      /2 and 180/,
    );
  assert.equal(clipRange("https://youtu.be/Abcdef12345?t=24h", 180).end, 86580);
});
