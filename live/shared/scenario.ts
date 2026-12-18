import { AlertFinish } from "./alertFinish.ts";
import { AnnouncementSchema } from "./alerts.ts";
import { AlertCueSchema } from "./alertCue.ts";
import { BannerSchema } from "./banner.ts";
import { isStream } from "./streams.ts";
import { z } from "zod";
import {
  EXPRESSION_LIMIT,
  VARIABLE_LIMIT,
  VALUE_LIMIT,
  evaluateRule,
  isVariableName,
} from "./rules.ts";
const expression = z.string().max(EXPRESSION_LIMIT).trim().min(1);
const variableKey = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,23}$/)
  .refine(isVariableName, "Use a non-reserved variable name");
function variableMap<T extends z.ZodType>(value: T) {
  // z.record discards __proto__ before key validation. Reject it explicitly
  // so invalid author input never disappears silently on an import.
  return z.preprocess(
    (input, ctx) => {
      if (input && typeof input === "object") {
        if (Object.hasOwn(input, "__proto__")) {
          ctx.addIssue({ code: "custom", message: "Reserved variable name." });
          return z.NEVER;
        }
        if (Object.keys(input).length > VARIABLE_LIMIT) {
          ctx.addIssue({
            code: "custom",
            message: `Use at most ${VARIABLE_LIMIT} variables.`,
          });
          return z.NEVER;
        }
      }
      return input;
    },
    z.record(variableKey, value),
  );
}
const line = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .regex(
      /^[^<>\p{Cc}\u202A-\u202E\u2066-\u2069]+$/u,
      "Use plain text without markup or control characters",
    );
const id = z.string().regex(/^[a-z][a-z0-9_-]{0,23}$/);
export const Color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const TrackSchema = z.strictObject({
  id: z.string().regex(/^(drift|orbit|hush|stream-[a-f0-9-]{36})$/),
  stream: z
    .string()
    .max(1500)
    .refine(isStream, "Use a public HTTPS audio stream")
    .optional(),
  title: line(48),
  seconds: z.number().min(1).max(180),
});
export type Track = z.infer<typeof TrackSchema>;
export const WheelSchema = z.strictObject({
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  size: z.number().min(12).max(80),
  colors: z.array(Color).min(2).max(8),
  ink: Color,
  turns: z.int().min(1).max(10),
});
export type WheelSettings = z.infer<typeof WheelSchema>;
export const LayerSchema = z.strictObject({
  kind: z.enum([
    "text",
    "disc",
    "box",
    "star",
    "meter",
    "timer",
    "score",
    "burst",
    "ring",
    "diamond",
    "triangle",
    "line",
    "heart",
  ]),
  font: z.enum(["archivo", "mono", "serif", "condensed", "round"]).optional(),
  weight: z.number().int().min(300).max(900).optional(),
  tracking: z.number().min(-0.1).max(0.3).optional(),
  outline: Color.optional(),
  stroke: z.number().min(0).max(14).optional(),
  finish: AlertFinish.optional(),
  // Horizontal alert plates use box coordinates and a fixed 4:1 aspect.
  plate: z
    .strictObject({
      radius: z.number().min(0).max(50),
      ticket: z.boolean(),
      stretch: z.number().min(1).max(1.75).optional(),
      tint: Color.optional(),
    })
    .optional(),
  // Upper bounds in frame coordinates, including font fallback and outline.
  fit: z
    .strictObject({
      width: z.number().positive().max(100),
      height: z.number().positive().max(100),
      align: z.literal("left").optional(),
      credit: z
        .strictObject({
          senderLength: z.int().min(1).max(32),
          tint: Color,
        })
        .optional(),
    })
    .optional(),
  hidden: z.boolean().optional(),
  locked: z.boolean().optional(),
  // Purchased components can be used in a show but cannot be republished.
  sourcePack: z.uuid().optional(),
  asset: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  size: z.number().min(1).max(100),
  color: Color,
  text: line(72).optional(),
  rotation: z.number().min(-360).max(360).optional(),
  opacity: z.number().min(0.05).max(1).optional(),
  motion: z
    .enum(["still", "float", "spin", "pop", "slide", "pulse"])
    .optional(),
  delay: z.number().min(0).max(30).optional(),
  duration: z.number().min(0.5).max(90).optional(),
});
export type Layer = z.infer<typeof LayerSchema>;
export const ChoiceSchema = z.strictObject({
  label: line(32),
  to: id,
  set: variableMap(expression).optional(),
  points: z.number().int().min(-100).max(100).optional(),
});
export const MaskSchema = z.strictObject({
  parts: z
    .array(
      z.strictObject({
        kind: z.enum([
          "glasses",
          "crown",
          "ears",
          "heart",
          "star",
          "blush",
          "mustache",
          "text",
          "image",
          "visor",
          "whiskers",
          "gem",
          "spark",
        ]),
        anchor: z.enum([
          "eyes",
          "forehead",
          "nose",
          "mouth",
          "leftEye",
          "rightEye",
          "chin",
        ]),
        color: Color,
        x: z.number().min(-2).max(2),
        y: z.number().min(-2).max(2),
        size: z.number().min(0.05).max(4),
        rotation: z.number().min(-360).max(360),
        asset: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
        text: line(30).optional(),
        trigger: z.enum(["always", "open", "blink"]).optional(),
      }),
    )
    .max(12),
});
export type Mask = z.infer<typeof MaskSchema>;
export const StageSchema = z.strictObject({
  id,
  title: line(52),
  prompt: line(140),
  mode: z.enum([
    "vote",
    "rally",
    "host",
    "timer",
    "score",
    "random",
    "win",
    "cancel",
  ]),
  seconds: z.number().int().min(2).max(180),
  target: z.number().int().min(1).max(10000),
  choices: z.array(ChoiceSchema).max(5),
  timeout: id.optional(),
  condition: expression.optional(),
  mask: MaskSchema.optional(),
  banner: BannerSchema.optional(),
  video: z
    .strictObject({
      youtube: z.string().regex(/^[a-zA-Z0-9_-]{11}$/),
      start: z.int().min(0).max(86400),
      end: z.int().min(1).max(86580).optional(),
      muted: z.boolean(),
    })
    .optional(),
  wheel: WheelSchema.optional(),
  music: z
    .strictObject({
      tracks: z.array(TrackSchema).min(1).max(8),
      volume: z.number().min(0.05).max(1),
      offset: z.number().min(0).max(179),
    })
    .optional(),
  speak: z.boolean().optional(),
  announcement: AnnouncementSchema.optional(),
  sound: z.enum(["none", "chime", "pluck", "drum", "win"]),
  cue: AlertCueSchema.optional(),
  layers: z.array(LayerSchema).max(24),
});
export type Stage = z.infer<typeof StageSchema>;
export const cancelMediaHint =
  "Cancel ends the round immediately. Put music, video or a face mask on a Countdown block before Cancel.";
export function hasCancelMedia(stage: Stage) {
  return (
    stage.mode === "cancel" && !!(stage.music || stage.video || stage.mask)
  );
}
export const ScenarioSchema = z.strictObject({
  name: line(48),
  description: line(160),
  accent: Color,
  variables: variableMap(
    z.number().min(-VALUE_LIMIT).max(VALUE_LIMIT),
  ).optional(),
  stages: z.array(StageSchema).min(2).max(24),
});
export type Scenario = z.infer<typeof ScenarioSchema>;
export const EventSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("choose"),
    index: z.number().int().min(0).max(4),
  }),
  z.strictObject({ type: z.literal("tap") }),
  z.strictObject({ type: z.literal("timeout") }),
  z.strictObject({ type: z.literal("stop") }),
]);
export type Event = z.infer<typeof EventSchema>;

export type Run = {
  stageId: string;
  vars?: Record<string, number>;
  score: number;
  count: number;
  previousCount?: number;
  votes: Record<string, number>;
  trace: string[];
  outcome: "active" | "win" | "cancel";
};

// The prefix keeps this read-only value distinct from existing user variables.
export function ruleScope(
  stage: Stage,
  vars: Run["vars"],
  score = 0,
  count = 0,
  previousCount = 0,
) {
  return {
    ...vars,
    score,
    count,
    $previousCount: previousCount,
    target: stage.target,
  };
}

function reserved(key: string) {
  return key === "prototype" || Object.hasOwn(Object.prototype, key);
}

export const limits: Record<
  Stage["mode"],
  [min: number, max: number, timeout: boolean]
> = {
  vote: [2, 5, true],
  rally: [1, 1, true],
  host: [1, 5, true],
  timer: [1, 1, false],
  score: [2, 2, false],
  random: [2, 5, false],
  win: [0, 0, false],
  cancel: [0, 0, false],
};

export function validateScenario(input: unknown): Scenario {
  const scenario = ScenarioSchema.parse(input);
  const stages = new Map<string, Stage>();
  let hasMenu = false;
  for (const stage of scenario.stages) {
    for (const track of stage.music?.tracks ?? []) {
      if (track.id.startsWith("stream-") !== !!track.stream)
        throw Error("Match the stream ID to a direct HTTPS link.");
      if (track.stream && stage.music?.offset)
        throw Error("Start a live stream at offset 0.");
    }
    if (stage.video?.end && stage.video.end <= stage.video.start)
      throw Error("Video end must be after its start.");
    if (reserved(stage.id)) throw Error(`Reserved stage ID: ${stage.id}.`);
    if (stages.has(stage.id)) throw Error(`Duplicate stage ID: ${stage.id}.`);
    stages.set(stage.id, stage);
    const [min, max, needsTimeout] = limits[stage.mode];
    if (stage.choices.length < min || stage.choices.length > max) {
      const expected = min === max ? min : `${min}–${max}`;
      throw Error(
        `${stage.id}: ${stage.mode} requires ${expected} ${max === 1 ? "choice" : "choices"}.`,
      );
    }
    if (needsTimeout !== (stage.timeout !== undefined))
      throw Error(
        `${stage.id}: ${stage.mode} ${needsTimeout ? "requires" : "cannot have"} a timeout destination.`,
      );
    if (stage.banner && stage.mode !== "win")
      throw Error("A sponsor banner belongs on the final scene.");
    if (stage.wheel && stage.mode !== "random")
      throw Error(`${stage.id}: Only random stages can have a wheel.`);
    if (stage.music) {
      const { tracks, offset } = stage.music;
      if (new Set(tracks.map((track) => track.id)).size !== tracks.length)
        throw Error(`${stage.id}: Include each track only once.`);
      if (tracks.some((track) => track.seconds <= offset))
        throw Error(
          `${stage.id}: The music offset must fall inside every track.`,
        );
      if (tracks.length > 1) {
        if (stage.mode !== "win" || hasMenu)
          throw Error(
            `${stage.id}: Only one win stage per scenario may offer multiple tracks.`,
          );
        hasMenu = true;
      }
    }
    const scope = ruleScope(stage, scenario.variables);
    function check(source: string, path: string) {
      try {
        evaluateRule(source, scope);
      } catch (error) {
        throw Error(
          `${stage.id} · ${path}: ${error instanceof Error ? error.message : "Invalid expression."}`,
        );
      }
    }
    if (stage.condition !== undefined) {
      if (stage.mode !== "score")
        throw Error(`${stage.id}: Only score stages can have a condition.`);
      check(stage.condition, "condition");
    }
    for (const [i, choice] of stage.choices.entries()) {
      for (const [name, source] of Object.entries(choice.set ?? {})) {
        if (!Object.hasOwn(scenario.variables ?? {}, name))
          throw Error(
            `${stage.id} · choice ${i + 1}: Declare variable "${name}" in the scenario first.`,
          );
        check(source, `choice ${i + 1} · ${name}`);
      }
    }
  }

  // Memoize the longest suffix so merging branches count only once per path.
  const longest = new Map<string, number>();
  const visiting = new Set<string>();
  function duration(id: string): number {
    const known = longest.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id))
      throw Error(`Cycle through stage ${id}. Choose a later destination.`);
    const stage = stages.get(id);
    if (!stage) throw Error(`Unknown destination stage: ${id}.`);
    visiting.add(id);
    const branches = stage.choices.map((choice) => duration(choice.to));
    if (stage.timeout) branches.push(duration(stage.timeout));
    const seconds = stage.seconds + Math.max(0, ...branches);
    visiting.delete(id);
    longest.set(id, seconds);
    return seconds;
  }
  const seconds = duration(scenario.stages[0].id);
  if (seconds > 700)
    throw Error(
      `The longest path takes ${seconds} seconds. Shorten it to 700 seconds or less.`,
    );
  const unreachable = scenario.stages.find((stage) => !longest.has(stage.id));
  if (unreachable) throw Error(`Unreachable stage: ${unreachable.id}.`);
  if (!scenario.stages.some((stage) => stage.mode === "win"))
    throw Error("Include at least one reachable win stage.");
  return scenario;
}

function enter(
  s: Scenario,
  id: string,
  score: number,
  trace: string[],
  vars?: Run["vars"],
  previousCount = 0,
): Run {
  const stage = s.stages.find((stage) => stage.id === id);
  if (!stage) throw Error(`Unknown stage: ${id}.`);
  return {
    stageId: id,
    score,
    ...(vars ? { vars: { ...vars } } : {}),
    ...(previousCount && stage.choices.length ? { previousCount } : {}),
    count: 0,
    votes: {},
    trace: [...trace, id],
    outcome: stage.mode === "cancel" ? "cancel" : "active",
  };
}

export function initial(s: Scenario): Run {
  return enter(s, s.stages[0].id, 0, [], s.variables);
}

// The caller owns authorization, deadlines and the random draw. No reads of
// the clock or process state here: identical inputs must replay identically.
export function step(
  s: Scenario,
  run: Run,
  event: Event,
  actor: string,
  random = 0,
): Run {
  if (run.outcome !== "active") return run;
  if (event.type === "stop") return { ...run, outcome: "cancel" };
  const stage = s.stages.find((stage) => stage.id === run.stageId);
  if (!stage) throw Error(`Unknown stage: ${run.stageId}.`);

  const scope = (count: number) =>
    ruleScope(stage, run.vars, run.score, count, run.previousCount);
  const choose = (index: number, count = run.count) => {
    const choice = stage.choices[index];
    // Every assignment observes the same pre-transition values. The order
    // of keys may change during PostgreSQL JSONB storage.
    let vars = run.vars;
    if (choice.set) {
      const before = scope(count);
      vars = { ...vars };
      for (const [name, source] of Object.entries(choice.set))
        vars[name] = evaluateRule(source, before);
    }
    return enter(
      s,
      choice.to,
      run.score + (choice.points ?? 0),
      run.trace,
      vars,
      count,
    );
  };

  if (event.type === "timeout") {
    switch (stage.mode) {
      case "win":
        return { ...run, outcome: "win" };
      case "cancel":
        return { ...run, outcome: "cancel" };
      case "timer":
        return choose(0);
      case "score": {
        const passed =
          stage.condition !== undefined
            ? evaluateRule(stage.condition, scope(run.count)) !== 0
            : run.score >= stage.target;
        return choose(passed ? 0 : 1);
      }
      case "random":
        if (!(random >= 0 && random < 1))
          throw RangeError("Random draw must be in [0, 1).");
        return choose(Math.floor(random * stage.choices.length));
      default:
        if (!stage.timeout) throw Error(`Missing timeout for ${stage.id}.`);
        return enter(
          s,
          stage.timeout,
          run.score,
          run.trace,
          run.vars,
          run.count,
        );
    }
  }

  if (event.type === "tap" && stage.mode === "rally") {
    const count = run.count + 1;
    return count >= stage.target ? choose(0, count) : { ...run, count };
  }

  if (
    event.type !== "choose" ||
    !Number.isInteger(event.index) ||
    !stage.choices[event.index]
  )
    return run;
  if (stage.mode === "host") return choose(event.index);
  if (
    stage.mode !== "vote" ||
    !actor ||
    reserved(actor) ||
    Object.hasOwn(run.votes, actor)
  )
    return run;

  const count = run.count + 1;
  const votes = { ...run.votes, [actor]: event.index };
  if (count >= stage.target) {
    const totals = stage.choices.map(() => 0);
    for (const index of Object.values(votes)) totals[index]++;
    const lead = Math.max(...totals);
    const winner = totals.indexOf(lead);
    if (winner === totals.lastIndexOf(lead)) return choose(winner, count);
  }
  return { ...run, count, votes };
}

export function simulate(s: Scenario, events: Event[]): Run {
  return events.reduce(
    (run, event, i) => step(s, run, event, `viewer-${i + 1}`),
    initial(s),
  );
}
