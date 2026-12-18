import {
  ScenarioSchema,
  validateScenario,
  type Scenario,
  type Stage,
} from "../shared/scenario.ts";
import { examples } from "../shared/examples.ts";
import { z } from "zod";
export const localKey = "fanfold-workspace-1";
type History = {
  past: Scenario[];
  now: Scenario;
  future: Scenario[];
  at: number;
  merge?: string;
};
type Change =
  | { kind: "undo" | "redo" }
  | { kind: "change"; next: Scenario; at: number; merge?: string };
export function readDocument(key = localKey): History {
  let now = examples[0];
  try {
    const saved = ScenarioSchema.safeParse(
      JSON.parse(localStorage.getItem(key) ?? "null"),
    );
    if (saved.success) now = saved.data;
  } catch {}
  return { past: [], now, future: [], at: 0 };
}
export function history(h: History, c: Change): History {
  if (c.kind === "change") {
    const combine = c.merge && h.merge === c.merge && c.at - h.at < 700;
    return {
      past: combine ? h.past : [...h.past.slice(-59), h.now],
      now: c.next,
      future: [],
      at: c.at,
      merge: c.merge,
    };
  }
  if (c.kind === "undo" && h.past.length)
    return {
      past: h.past.slice(0, -1),
      now: h.past.at(-1)!,
      future: [h.now, ...h.future],
      at: 0,
    };
  if (c.kind === "redo" && h.future.length)
    return {
      past: [...h.past, h.now],
      now: h.future[0],
      future: h.future.slice(1),
      at: 0,
    };
  return h;
}
export function issue(s: Scenario) {
  try {
    validateScenario(s);
    return "";
  } catch (err) {
    if (err instanceof z.ZodError) {
      const { path, message } = err.issues[0];
      const block = s.stages[Number(path[1])];
      return (
        (block ? block.title + " · " : "") +
        path.slice(block ? 2 : 0).join(" ") +
        " — " +
        message
      );
    }
    return (err as Error).message;
  }
}
export type Exit = number | "timeout";
export function exits(s: Stage) {
  return [
    ...s.choices.map(({ label, to }, i) => ({ label, to, exit: i as Exit })),
    ...(s.timeout
      ? [{ label: "Time runs out", to: s.timeout, exit: "timeout" as Exit }]
      : []),
  ];
}
export function link(stage: Stage, exit: Exit, to: string) {
  return exit === "timeout"
    ? { ...stage, timeout: to }
    : {
        ...stage,
        choices: stage.choices.map((c, i) => (i === exit ? { ...c, to } : c)),
      };
}
export function insert(s: Scenario, from: string, exit: Exit, newStage: Stage) {
  return {
    ...s,
    stages: s.stages.flatMap((b) =>
      b.id !== from ? [b] : [link(b, exit, newStage.id), newStage],
    ),
  };
}
export function remove(s: Scenario, block: Stage): Scenario {
  const current = s.stages.find((stage) => stage.id === block.id);
  if (!current) throw Error("This block is no longer in the scenario.");
  const stages = s.stages.filter((stage) => stage.id !== current.id);
  if (stages.length < 2) throw Error("Keep at least two blocks.");

  const terminal = current.mode === "win" || current.mode === "cancel";
  const replacement = stages.find((stage) => stage.mode === current.mode);
  if (terminal && !replacement)
    throw Error(
      `Add another ${current.mode} block before deleting the last one.`,
    );

  const first = exits(current).find((edge) => edge.to !== current.id)?.to;
  if (
    current.mode === "cancel" &&
    stages.some((stage) => stage.id === first && stage.mode === "win")
  )
    throw Error("Deleting this block would turn a cancellation into a win.");

  // Terminal blocks can only be replaced by an equivalent outcome.
  const to = terminal
    ? replacement?.id
    : (first ?? stages.find((stage) => stage.mode === "cancel")?.id);
  return {
    ...s,
    stages: stages.map((stage) =>
      exits(stage)
        .filter((edge) => edge.to === current.id)
        .reduce((next, edge) => {
          if (!to)
            throw Error("Pick a destination before deleting this block.");
          return link(next, edge.exit, to);
        }, stage),
    ),
  };
}
export async function api<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch("/api/" + url, {
    ...(body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json();
  if (!res.ok)
    throw Object.assign(
      Error(data.message || data.error || "Try again in a moment."),
      { status: res.status },
    );
  return data;
}
