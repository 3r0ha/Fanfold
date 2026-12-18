import { useState } from "react";
import {
  ChartNoAxesColumn,
  Hand,
  Mic,
  Timer,
  Shuffle,
  Trophy,
  CircleSlash,
  Gauge,
} from "lucide-react";
import type { Scenario, Stage } from "../shared/scenario.ts";
import { exits, type Exit } from "./document";
import { makeStage } from "./Inspector";
import { insertionPoint, planBlock, startingPaths } from "./flowPaths";
import { BranchEditor } from "./BranchEditor";

const modes = [
  ["vote", ChartNoAxesColumn, "Vote", "Let viewers choose"],
  ["rally", Hand, "Tap rally", "Reach a joint target"],
  ["host", Mic, "Host call", "Decide in the moment"],
  ["timer", Timer, "Timer", "Wait, then advance"],
  ["score", Gauge, "Score gate", "Branch on points"],
  ["random", Shuffle, "Wheel or random", "Draw one of the paths"],
  ["win", Trophy, "Success", "End with a win"],
  ["cancel", CircleSlash, "Cancel", "Release all pledges"],
] as const;
export function AddBlock({
  doc,
  from,
  exit,
  apply,
}: {
  doc: Scenario;
  from: string;
  exit: Exit;
  apply: (s: Scenario, id: string) => void;
}) {
  const sources = doc.stages.filter((s) => exits(s).length);
  const start = insertionPoint(doc.stages, from, exit);
  const [origin, setOrigin] = useState(start.origin);
  const [path, setPath] = useState<Exit>(start.path);
  const [draft, setDraft] = useState<Stage>();
  const [error, warn] = useState("");
  const destination = origin
    ? exits(origin).find((edge) => edge.exit === path)?.to
    : doc.stages[0].id;
  const target = doc.stages.find((s) => s.id === destination);
  function add(mode: Stage["mode"]) {
    if (!destination) return warn("Pick a branch first.");
    const id = "b" + crypto.randomUUID().slice(0, 7);
    const block = startingPaths(
      doc,
      makeStage(mode, id, destination),
      destination,
    );
    warn("");
    if (block.choices.length && mode !== "timer") {
      setDraft(block);
      return;
    }
    const plan = planBlock(doc, origin, path, block, makeStage);
    if (plan.next) apply(plan.next, id);
    else warn(plan.error);
  }
  if (draft)
    return (
      <BranchEditor
        doc={doc}
        origin={origin}
        path={path}
        initial={draft}
        back={() => setDraft(undefined)}
        apply={apply}
      />
    );
  return (
    <div className="ff-edit-form">
      {origin && (
        <div className="ff-input-pair">
          <label>
            Insert after
            <select
              value={origin.id}
              onChange={(e) => {
                setOrigin(sources.find((s) => s.id === e.target.value)!);
                setPath(0);
                warn("");
              }}
            >
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                  {sources.some(
                    (other) => s.id !== other.id && s.title === other.title,
                  )
                    ? ` · ${s.id}`
                    : ""}
                </option>
              ))}
            </select>
          </label>
          <label>
            On this branch
            <select
              value={path}
              onChange={(e) => {
                setPath(
                  e.target.value === "timeout"
                    ? "timeout"
                    : Number(e.target.value),
                );
                warn("");
              }}
            >
              {exits(origin).map((e) => (
                <option key={e.exit} value={e.exit}>
                  {e.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <div className="ff-block-list">
        {modes.map(([mode, Icon, title, desc]) => (
          <button type="button" key={mode} onClick={() => add(mode)}>
            <Icon size={20} />
            <span>
              <b>{title}</b>
              <small>{desc}</small>
            </span>
          </button>
        ))}
      </div>
      {error ? (
        <p className="ff-block-error" role="alert">
          {error}
        </p>
      ) : (
        target && (
          <p>
            This path currently leads to <b>“{target.title}”</b>. Choose a
            decision to set up its paths, or a timer to pause before that block.
          </p>
        )
      )}
    </div>
  );
}
