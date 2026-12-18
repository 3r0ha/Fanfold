import { routeChallenge } from "./challenge.ts";
import { effectIssue } from "./effectRules.ts";
import { requestStage } from "./music.ts";
import { requiredMs } from "./playback.ts";
import {
  cancelMediaHint,
  hasCancelMedia,
  type Scenario,
  type Stage,
  validateScenario,
} from "./scenario.ts";

export type PreflightFinding = {
  stageId?: string;
  layerIndexes?: number[];
  code: string;
  fix: string;
  blocks: ("free" | "paid" | "challenge" | "paidChallenge")[];
};

// Union the active graphic windows. This estimates eligible layer time,
// independent of browser visibility, image loading or actual delivery.
function coveredSeconds(stage: Stage) {
  const intervals = stage.layers
    .filter((layer) => !layer.hidden)
    .map(({ delay = 0, duration = stage.seconds }) => [
      delay,
      Math.min(delay + duration, stage.seconds),
    ])
    .sort(([a], [b]) => a - b);
  let covered = 0;
  let end = 0;
  for (const [start, stop] of intervals) {
    covered += Math.max(0, stop - Math.max(start, end));
    end = Math.max(end, stop);
  }
  return covered;
}

export function canShowWin(stage: Stage) {
  return coveredSeconds(stage) * 1000 >= requiredMs(stage.seconds);
}

// A DAG can encode more paths than a JS number can represent exactly. Count
// each choice (and timeout) separately, computing shared suffixes only once.
// Both exits of a score gate are structural paths, even for a constant rule.
function branches(scenario: Scenario) {
  type Paths = { wins: bigint; cancels: bigint; longestSeconds: number };
  const byId = new Map(scenario.stages.map((stage) => [stage.id, stage]));
  const memo = new Map<string, Paths>();
  function visit(id: string): Paths {
    const cached = memo.get(id);
    if (cached) return cached;
    const stage = byId.get(id);
    if (!stage) throw Error(`Unknown destination stage: ${id}.`);
    const children = stage.choices.map((choice) => visit(choice.to));
    if (stage.timeout) children.push(visit(stage.timeout));
    const totals = {
      wins: children.reduce(
        (sum, c) => sum + c.wins,
        stage.mode === "win" ? 1n : 0n,
      ),
      cancels: children.reduce(
        (sum, c) => sum + c.cancels,
        stage.mode === "cancel" ? 1n : 0n,
      ),
      longestSeconds:
        stage.seconds + Math.max(0, ...children.map((c) => c.longestSeconds)),
    };
    memo.set(id, totals);
    return totals;
  }
  const entry = scenario.stages[0].id;
  const counts = visit(entry);

  // Parents are memoized after their children. Visit in reverse so a merge
  // sees every incoming score. Keep custom expressions conservative.
  const scores = new Map([[entry, { min: 0, max: 0 }]]);
  for (const id of [...memo.keys()].reverse()) {
    const stage = byId.get(id);
    const range = scores.get(id);
    if (!stage || !range) continue;
    function link(to: string, min: number, max: number, points = 0) {
      if (min > max) return;
      const old = scores.get(to);
      scores.set(to, {
        min: Math.min(old?.min ?? Infinity, min + points),
        max: Math.max(old?.max ?? -Infinity, max + points),
      });
    }
    if (stage.timeout) link(stage.timeout, range.min, range.max);
    const gate = stage.mode === "score" && !stage.condition;
    for (const [i, choice] of stage.choices.entries())
      link(
        choice.to,
        gate && i === 0 ? Math.max(range.min, stage.target) : range.min,
        gate && i === 1 ? Math.min(range.max, stage.target - 1) : range.max,
        choice.points,
      );
  }
  return { ...counts, scores };
}

function checkAttachment(scenario: Scenario, amount: number, seconds: number) {
  try {
    routeChallenge(scenario, amount, seconds);
  } catch (error) {
    return error instanceof Error
      ? error.message
      : "Check the challenge settings.";
  }
}

// This is an offline planning check. A valid plan still needs a working
// player, available media, channel approval and a configured devnet.
export function preflight(input: Scenario, cardSeconds = 30) {
  const scenario = validateScenario(input);
  if (!Number.isInteger(cardSeconds) || cardSeconds < 5 || cardSeconds > 90)
    throw Error("Set the final card to 5–90 seconds.");
  const { wins, cancels, longestSeconds, scores } = branches(scenario);
  const menu = requestStage(scenario);
  const findings: PreflightFinding[] = [];
  const stages = scenario.stages.map((stage) => {
    const { id, mode, seconds, mask, music, video, banner, layers } = stage;
    const add = (
      code: string,
      fix: string,
      blocks: PreflightFinding["blocks"] = [],
    ) => findings.push({ stageId: id, code, fix, blocks });
    const billable = mode === "win" && (!menu || menu.id === id);
    const minimumMs = requiredMs(seconds);
    const minimum = minimumMs / 1000;
    const range = scores.get(id);
    if (hasCancelMedia(stage))
      add("cancel_media", cancelMediaHint, [
        "free",
        "paid",
        "challenge",
        "paidChallenge",
      ]);
    if (mode === "score" && /\bcount\b/.test(stage.condition ?? ""))
      add(
        "current_count",
        "Count is always zero in a score check. Choose Previous count to check votes or taps from the preceding stage.",
      );
    if (mode === "score" && !stage.condition && range) {
      if (range.max < stage.target)
        add(
          "score_gate",
          `The target is ${stage.target}, but earlier choices yield at most ${range.max} points. Add points or lower the target.`,
        );
      else if (range.min >= stage.target)
        add(
          "score_gate",
          `Every route earns at least ${range.min} points. Raise the target above ${range.min} to allow a miss.`,
        );
    }
    const layerSeconds = coveredSeconds(stage);
    const streams = music?.tracks.filter((track) => track.stream).length ?? 0;
    const assets = new Set(
      [
        banner?.asset,
        ...layers.map((l) => l.asset),
        ...(mask?.parts.map((p) => p.asset) ?? []),
      ].filter(Boolean),
    );
    if (banner)
      add(
        "banner",
        "Remove the embedded banner. Attach the artwork through a sponsor request or pledge.",
        ["free", "paid", "challenge", "paidChallenge"],
      );
    if (mode === "random")
      add(
        "random",
        `If this scene plays, show the draw for at least ${minimum}s (75%) or payment is cancelled. The finale also needs 75% visibility. The draw picks a scene with no bets or payouts for the result.`,
      );
    if (video) {
      add(
        "youtube",
        "Enable YouTube on the Video screen and check the clip. Playback stays free. Only Fanfold content counts toward payment.",
      );
      if (video.end !== undefined && video.end - video.start !== seconds) {
        const window = video.end - video.start;
        add(
          "clip_timing",
          window > seconds
            ? "The scene cuts the clip short. Trim the end to " +
                (video.start + seconds) +
                "s or extend the scene."
            : "The clip ends " +
                (seconds - window) +
                "s before the scene. Shorten the scene or extend the clip.",
        );
      }
    }
    if (mask) {
      const issue = effectIssue(stage);
      if (issue)
        add(mask.parts.length ? "mask_part" : "empty_mask", issue, [
          "paid",
          "paidChallenge",
        ]);
      else if (mode !== "cancel")
        add(
          "mask",
          ["host", "vote", "rally"].includes(mode)
            ? `Enable the mask camera. Leaving this scene before the mask has been visible for ${minimum}s (75%) cancels payment. Use a Countdown for the mask to prevent early exits.`
            : `Enable the mask camera. If this scene plays, show the mask for at least ${minimum}s (75%) or payment is cancelled. The finale also needs 75% visibility.`,
        );
    }
    if (menu?.id === id)
      add(
        "track_menu",
        "Keep one track to attach this show as a challenge. A direct song request takes one pledge and requires this exact ending.",
        ["challenge", "paidChallenge"],
      );
    if (streams)
      add(
        "external_audio",
        "Check each stream in the host tab. Use public links you can share with everyone in the round.",
      );
    if (assets.size)
      add(
        "asset",
        "Confirm the image files are available in the studio hosting this show.",
      );
    const late = layers.flatMap((layer, i) =>
      !layer.hidden && (layer.delay ?? 0) >= seconds ? [i] : [],
    );
    if (late.length) {
      // The timeline renders layers from front to back. Preserve source
      // indexes for MCP patches while describing visible rows to the host.
      const rows = late.map((i) => layers.length - i).reverse();
      findings.push({
        stageId: id,
        layerIndexes: late,
        code: "late_layers",
        blocks: [],
        fix:
          "Start timeline " +
          (rows.length === 1 ? "row " : "rows ") +
          rows.join(", ") +
          " before " +
          seconds +
          "s. Count from the top.",
      });
    }
    if (billable && !banner) {
      if (!canShowWin(stage))
        add(
          "coverage",
          video
            ? `Keep a separate Fanfold request card or graphic visible for at least ${minimum}s of this ${seconds}s ending. YouTube playback does not count toward payment.`
            : `Keep a graphic visible for at least ${minimum}s of this ${seconds}s ending. ` +
                (layerSeconds
                  ? "Extend a layer to cover the full scene."
                  : "Add a layer that starts immediately."),
          ["paid"],
        );
      else if (layerSeconds - minimum < 0.5)
        add(
          "short_margin",
          "Leave more time for loading and frame reports. Extend visible layers or lengthen the ending.",
        );
    }
    return {
      id,
      mode,
      seconds,
      choices: stage.choices.map((c) => c.to),
      ...(stage.timeout && { timeout: stage.timeout }),
      ...(["vote", "rally", "score"].includes(mode) && {
        target: stage.target,
      }),
      layerSeconds,
      ...(billable && {
        requiredVisibleMs: minimumMs,
        ...(music && { requiredAudioMs: minimumMs }),
      }),
      ...(mask && mode !== "cancel" && { requiredMaskMs: minimumMs }),
      ...(mode === "random" && { requiredWheelMs: minimumMs }),
      ...(music && { tracks: music.tracks.length, externalStreams: streams }),
      ...(video && { video }),
      ...(mask && { maskParts: mask.parts.length }),
      ...(banner && { banner: banner.placement }),
      ...(stage.speak && { speech: true }),
      ...(stage.cue ? { sound: "custom", cue: stage.cue } :
        stage.sound !== "none" && { sound: stage.sound }),
      ...(assets.size && { images: assets.size }),
    };
  });

  // Exercise the same attachment code that validates a creator page,
  // including the intro, final card and the 700 s wrapped path limit.
  const freeError = checkAttachment(scenario, 0, cardSeconds);
  const paidError = freeError ?? checkAttachment(scenario, 1, cardSeconds);
  if (freeError && !findings.some((f) => f.blocks.includes("challenge")))
    findings.push({
      code: "challenge_limit",
      fix: freeError,
      blocks: ["challenge", "paidChallenge"],
    });
  else if (
    paidError &&
    !findings.some((f) => f.blocks.includes("paidChallenge"))
  )
    findings.push({
      code: "challenge_limit",
      fix: paidError,
      blocks: ["paidChallenge"],
    });
  const paid = !findings.some((f) => f.blocks.includes("paid"));
  return {
    paths: (wins + cancels).toString(),
    winPaths: wins.toString(),
    cancelPaths: cancels.toString(),
    longestSeconds,
    stages,
    launch: {
      free: !findings.some((f) => f.blocks.includes("free")),
      paid,
      maxPledges: paid ? (menu ? 1 : 10) : 0,
      ...(menu && { requiredStageId: menu.id }),
    },
    challenge: {
      free: !freeError,
      paid: !paidError,
      cardSeconds,
      ...(!paidError && { requiredVisibleMs: requiredMs(cardSeconds) }),
    },
    findings,
  };
}
