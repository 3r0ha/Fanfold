import assert from "node:assert/strict";
import { test } from "node:test";
import { masks } from "../shared/masks.ts";
import { preflight } from "../shared/preflight.ts";
import {
  initial,
  step,
  simulate,
  validateScenario,
} from "../shared/scenario.ts";
import { buildSponsoredShow } from "../shared/sponsoredShows.ts";

const brand = "Tapefoil";
const timeout = { type: "timeout" } as const;
const a = { type: "choose", index: 0 } as const;
const b = { type: "choose", index: 1 } as const;
const tap = { type: "tap" } as const;
const banner = { asset: "d".repeat(64), placement: "upper" as const };

test("a branded challenge needs the taps, the countdown and explicit host completion", () => {
  const show = buildSponsoredShow({
    format: "challenge",
    brand,
    prompt: "Make a beat",
    target: 2,
    pause: 6,
    mask: masks[0].name,
  });
  const result = simulate(show, [tap, tap, timeout, a, timeout]);
  assert.equal(result.outcome, "win");
  assert.deepEqual(result.trace, ["unlock", "ready", "attempt", "success"]);
  assert.equal(show.stages[1].seconds, 6);
  assert.equal(show.stages[2].prompt, "Make a beat");
  assert.deepEqual(
    show.stages.filter((s) => s.mask).map((s) => s.id),
    ["success"],
  );
  for (const path of [
    [tap, timeout],
    [tap, tap, timeout, b],
    [tap, tap, timeout, timeout],
  ]) {
    assert.equal(simulate(show, path).outcome, "cancel");
  }
});

test("a poll counts each viewer once, does not pick for a tie, and renders distinct finals", () => {
  const choices = ["Summer", "Autumn"];
  const show = buildSponsoredShow({
    format: "poll",
    brand,
    choices,
    target: 2,
    message: "Watch the next release",
  });
  const one = step(show, initial(show), a, "same");
  assert.deepEqual(step(show, one, b, "same"), one);
  assert.equal(simulate(show, [a, b, timeout]).outcome, "cancel");
  for (const [i, vote] of [a, b].entries()) {
    const run = simulate(show, [a, b, vote, timeout, timeout]);
    assert.deepEqual(run.trace, ["poll", "reveal_" + i, "end_" + i]);
    assert.equal(run.outcome, "win");
    const final = show.stages.find((s) => s.id === run.stageId)!;
    assert.ok(final.layers.some((l) => l.text?.includes(choices[i])));
    assert.ok(final.layers.some((l) => l.text === "Watch the next release"));
  }
});

test("a timed break runs automatically and needs no host or viewer input", () => {
  const show = buildSponsoredShow({
    format: "break",
    brand,
    pause: 7,
    seconds: 40,
  });
  assert.equal(preflight(show).longestSeconds, 57);
  assert.equal(simulate(show, [timeout, timeout, timeout]).outcome, "win");
  assert.deepEqual(
    show.stages.map((s) => s.mode),
    ["timer", "timer", "win"],
  );
});

test("free Studio rounds use editable image layers, keep the host note out and pass preflight", () => {
  for (const format of ["poll", "challenge", "break"] as const) {
    for (const art of ["all", "final"] as const) {
      const show = buildSponsoredShow({
        format,
        brand,
        banner,
        art,
        message: "Host only",
        mask: masks[1].name,
      });
      assert.deepEqual(
        validateScenario(JSON.parse(JSON.stringify(show))),
        show,
      );
      assert.equal(preflight(show).launch.free, true);
      assert.doesNotMatch(JSON.stringify(show), /Host only/);
      for (const stage of show.stages) {
        assert.equal(stage.banner, undefined);
        assert.ok(
          stage.layers.some((l) => l.text?.startsWith("Ad · Tapefoil")),
        );
        assert.equal(
          stage.layers.some(
            (l) => l.kind === "box" && l.asset === banner.asset,
          ),
          art === "all" || stage.mode === "win",
        );
      }
    }
  }
});

test("copy fits layer limits and template tokens stay literal", () => {
  const message = "🎶".repeat(60);
  const show = buildSponsoredShow({
    format: "poll",
    brand: "a".repeat(32),
    choices: ["b".repeat(32), "c".repeat(32)],
    message,
    prompt: "Follow {timer}",
  });
  const texts = show.stages[0].layers.map((l) => l.text).filter(Boolean);
  assert.ok(texts.includes("Follow ｛timer｝"));
  const body = show.stages
    .find((s) => s.mode === "win")!
    .layers.filter((l) => l.kind === "text")
    .slice(1);
  assert.equal(body.map((l) => l.text).join(""), message);
  assert.ok(body.every((l) => l.text && /^🎶+$/u.test(l.text)));
});

test("invalid options fail instead of silently changing the show", () => {
  const input = { format: "poll", brand } as const;
  assert.throws(
    () => buildSponsoredShow({ ...input, choices: ["Tea", "TEA"] }),
    /different/,
  );
  assert.throws(
    () => buildSponsoredShow({ ...input, mask: "unknown" }),
    /mask/,
  );
  assert.throws(() => buildSponsoredShow({ ...input, target: 0 }));
  assert.throws(() => buildSponsoredShow({ ...input, prompt: "<script>" }));
  assert.throws(
    () =>
      buildSponsoredShow({ ...input, format: "break", choices: ["A", "B"] }),
    /poll/,
  );
});
