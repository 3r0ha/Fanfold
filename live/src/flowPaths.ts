import { limits, type Stage, type Scenario } from "../shared/scenario.ts";
import { defaultWheel } from "../shared/wheel.ts";
import { exits, insert, issue, link, type Exit } from "./document.ts";

// These temporary destinations cannot collide with a legal stage ID.
// They are always expanded before the editor commits its one undo step.
export const scene = "+scene";
export const success = "+win";
export const cancellation = "+cancel";
type Factory = (mode: Stage["mode"], id: string, to: string) => Stage;

export function canRoute(stages: Stage[], source: string, target: string) {
  if (target === stages[0]?.id || !stages.some((s) => s.id === target))
    return false;
  const seen = new Set<string>();
  function reaches(id: string): boolean {
    if (id === source) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    const stage = stages.find((s) => s.id === id);
    return !!stage && exits(stage).some((edge) => reaches(edge.to));
  }
  return !reaches(target);
}

// The toolbar can be opened from an ending. Insert before that ending
// rather than silently choosing a branch of the very first block.
export function insertionPoint(stages: Stage[], from: string, exit: Exit) {
  const preferred = stages.find((s) => s.id === from);
  if (preferred && exits(preferred).some((edge) => edge.exit === exit))
    return { origin: preferred, path: exit };
  for (const stage of stages) {
    const incoming = exits(stage).find((edge) => edge.to === from);
    if (incoming) return { origin: stage, path: incoming.exit };
  }
  const fallback = stages.find((stage) => exits(stage).length);
  return { origin: fallback, path: fallback ? exits(fallback)[0].exit : 0 };
}

export function onlyWayIn(stages: Stage[], target: string) {
  return (
    stages.flatMap(exits).filter((edge) => edge.to === target).length === 1
  );
}

// Dragging a handle replaces one destination. Check the resulting full
// scenario here and keep the original document intact on a failed drop.
export function reconnect(
  doc: Scenario,
  source: string,
  handle: string | null,
  target: string,
): { updated?: Stage; error?: string } {
  const stage = doc.stages.find((s) => s.id === source);
  if (!stage || !canRoute(doc.stages, source, target)) return {};
  const edge = exits(stage).find((e) => String(e.exit) === handle);
  if (!edge || edge.to === target) return {};
  if (onlyWayIn(doc.stages, edge.to)) {
    const current = doc.stages.find((s) => s.id === edge.to);
    if (current)
      return {
        error: `“${current.title}” would lose its only path. Use + on the line to add a decision and keep both paths.`,
      };
  }
  const updated = link(stage, edge.exit, target);
  const error = issue({
    ...doc,
    stages: doc.stages.map((s) => (s === stage ? updated : s)),
  });
  return error ? { error } : { updated };
}

// A fresh fork leaves the original destination on the map. A viewer vote
// or a spin shows a different result on each path before they rejoin.
export function startingPaths(
  doc: Scenario,
  base: Stage,
  target: string,
): Stage {
  const close = doc.stages.find((s) => s.mode === "cancel")?.id ?? cancellation;
  const guarded = base.mode === "host" || base.mode === "score";
  const scenes = base.mode === "random" || base.mode === "vote";
  const beforeCancel = target === close && (guarded || base.mode === "rally");
  return {
    ...base,
    ...(base.mode === "random" ? { wheel: defaultWheel } : {}),
    ...(limits[base.mode][2] ? { timeout: close } : {}),
    choices: base.choices.map((choice, i) => ({
      ...choice,
      to:
        scenes || (beforeCancel && i === 0)
          ? scene
          : guarded && i === 1
            ? close
            : target,
    })),
  };
}

type Plan = { next: Scenario; error?: never } | { error: string; next?: never };

export function planBlock(
  doc: Scenario,
  origin: Stage | undefined,
  path: Exit,
  block: Stage,
  make: Factory,
): Plan {
  const to =
    (origin
      ? exits(origin).find((e) => e.exit === path)?.to
      : doc.stages[0]?.id) ?? "";
  if (!to) return { error: "Pick a branch to insert this block." };
  const labels = block.choices.map((c) => c.label.trim());
  if (!block.title.trim()) return { error: "Give the block a title." };
  if (
    !Number.isInteger(block.seconds) ||
    block.seconds < 2 ||
    block.seconds > 180
  )
    return { error: "Choose a whole number of seconds from 2 to 180." };
  if (
    !Number.isInteger(block.target) ||
    block.target < 1 ||
    block.target > 10000
  )
    return { error: "Choose a whole number from 1 to 10,000 for the target." };
  if (labels.some((label) => !label)) return { error: "Name each option." };
  if (
    new Set(labels.map((label) => label.normalize("NFC").toLowerCase()))
      .size !== labels.length
  )
    return { error: "Give each option a different name." };
  const added: Stage[] = [];
  let cancelId = "";
  function resolve(destination: string, title: string) {
    if (
      destination !== scene &&
      destination !== success &&
      destination !== cancellation
    )
      return destination;
    if (destination === cancellation && cancelId) return cancelId;
    const mode =
      destination === scene
        ? "timer"
        : destination === success
          ? "win"
          : "cancel";
    const id = block.id + "_" + (added.length + 1);
    const after = make(mode, id, to);
    if (mode === "cancel") cancelId = id;
    else after.title = title;
    added.push(after);
    return id;
  }
  const stage: Stage = {
    ...block,
    title: block.title.trim(),
    choices: block.choices.map((c, i) => ({
      ...c,
      label: labels[i],
      to: resolve(c.to, labels[i]),
    })),
    ...(block.timeout ? { timeout: resolve(block.timeout, "Time’s up") } : {}),
  };
  const needed = added.length + 1;
  const remaining = 24 - doc.stages.length;
  if (needed > remaining)
    return {
      error: `This needs ${needed} blocks. Only ${remaining} fit. Route an option to an existing block instead.`,
    };
  if (
    origin &&
    onlyWayIn(doc.stages, to) &&
    ![stage, ...added].some((s) => exits(s).some((e) => e.to === to))
  ) {
    const title = doc.stages.find((s) => s.id === to)?.title ?? to;
    return {
      error: stage.choices.length
        ? `Keep a path to “${title}” or it will be unreachable. Choose that block or a new scene for one option.`
        : `This is the only path to “${title}”. Add a host call to keep that path and create a second ending.`,
    };
  }
  const next = origin
    ? insert(doc, origin.id, path, stage)
    : { ...doc, stages: [stage, ...doc.stages] };
  next.stages.splice(next.stages.indexOf(stage) + 1, 0, ...added);
  const problem = issue(next);
  if (problem) return { error: problem };
  return { next };
}
