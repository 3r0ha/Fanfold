/** Author scenarios in trusted local TypeScript. Only validated data leaves the builder. */
import { z } from "zod";
import {
  EventSchema,
  initial,
  step,
  validateScenario,
  type Event,
  type Layer,
  type Run,
  type Scenario,
  type Stage,
} from "./shared/scenario.ts";

export type { Event, Layer, Run, Scenario, Stage };
export { tracks } from "./shared/music.ts";
export type Choice = Stage["choices"][number];

type Defaults = "seconds" | "target" | "sound" | "layers" | "choices";
type StageOptions = Omit<Stage, Defaults | "mode" | "id"> &
  Partial<Pick<Stage, Defaults>>;

export function stage(
  id: string,
  mode: Stage["mode"],
  options: StageOptions,
): Stage {
  return {
    id,
    mode,
    seconds: 10,
    target: 1,
    sound: "none",
    choices: [],
    layers: [],
    ...options,
  };
}

export function choice(
  label: string,
  to: string,
  updates: Pick<Choice, "set" | "points"> = {},
): Choice {
  return { label, to, ...updates };
}

export function text(
  content: string,
  options: Omit<Layer, "kind" | "text">,
): Layer {
  return { kind: "text", text: content, ...options };
}

/** Contextual typing at the call site plus the same runtime checks as Studio. */
export function defineShow(show: Scenario): Scenario {
  return validateScenario(show);
}

export type Cue = Event & { actor?: string; draw?: number };

/** One timeline entry per cue, preceded by the initial state. No clocks or I/O. */
export function dryRun(
  show: Scenario,
  cues: readonly Cue[],
): { run: Run; timeline: Run[] } {
  const scenario = validateScenario(show);
  let run = initial(scenario);
  const timeline = [run];
  for (const [
    i,
    { actor = `viewer-${i + 1}`, draw = 0, ...input },
  ] of cues.entries()) {
    const next = step(scenario, run, EventSchema.parse(input), actor, draw);
    if (run === next)
      throw Error(
        `Cue ${i + 1} (${input.type}) ignored at ${run.stageId}. Check the stage, actor and choice.`,
      );
    run = next;
    timeline.push(run);
  }
  return { run, timeline };
}

const origin = "http://127.0.0.1:4320";

/** Print the returned string. The sole write path requires the exact --save argument. */
export async function exportShow(
  show: Scenario,
  args: readonly string[] = [],
): Promise<string> {
  const scenario = validateScenario(show);
  if (!args.length) return JSON.stringify(scenario, null, 2);
  if (args.length !== 1 || args[0] !== "--save")
    throw Error("Use --save to create a draft or omit all arguments for JSON.");

  const body = JSON.stringify({ source: "studio", scenario });
  if (Buffer.byteLength(body) > 128 * 1024)
    throw Error("Draft exceeds the 128 KiB local request limit.");
  try {
    const response = await fetch(`${origin}/api/draft`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      body,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw Error(`HTTP ${response.status}`);
    }
    const { id } = z.object({ id: z.uuid() }).parse(await response.json());
    return `${origin}/#edit/${id}`;
  } catch (error) {
    // A timeout may happen after a commit. Never retry a write automatically.
    const reason = error instanceof Error ? error.message : "No response";
    throw Error(
      `Could not confirm the save (${reason}). Check Studio drafts before retrying.`,
      { cause: error },
    );
  }
}
