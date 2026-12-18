import { useState, useRef, useEffect } from "react";
import { ArrowLeft, ArrowRight, Clock3, Plus, X } from "lucide-react";
import { limits, type Stage, type Scenario } from "../shared/scenario.ts";
import { defaultWheel } from "../shared/wheel.ts";
import { type Exit, link, exits } from "./document";
import { makeStage } from "./Inspector";
import { cancellation, scene, success, canRoute, planBlock } from "./flowPaths";
import "./branch-editor.css";

const targetLabels: Partial<Record<Stage["mode"], string>> = {
  vote: "Min. voters",
  rally: "Taps needed",
  score: "Points needed",
};

const hint: Partial<Record<Stage["mode"], string>> = {
  vote: "Once enough viewers vote, the leading option wins. A tie keeps voting open until the clock runs out.",
  rally:
    "All viewers tap toward one goal. Reaching it starts the next scene immediately.",
  score:
    "The first path runs at or above the target. Lower scores take the second path.",
  host: "You choose a path in Host before the clock runs out.",
  random:
    "Every option has the same chance. In a paid round, show the draw in Host or the overlay for at least 75% of this scene.",
};

export function BranchEditor({
  doc,
  origin,
  path,
  initial,
  back,
  apply,
}: {
  doc: Scenario;
  origin?: Stage;
  path: Exit;
  initial: Stage;
  back: () => void;
  apply: (next: Scenario, id: string) => void;
}) {
  const [block, set] = useState(initial);
  const title = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (window.matchMedia("(pointer:fine)").matches) {
      title.current?.focus();
      title.current?.select();
    } else {
      title.current?.closest("dialog")?.scrollTo(0, 0);
    }
  }, []);
  const { choices, mode } = block;
  const [min, max] = limits[mode];
  const targetLabel = targetLabels[mode];
  const via = origin && exits(origin).find((edge) => edge.exit === path);
  const previous = doc.stages.find((s) => s.id === via?.to) ?? doc.stages[0];
  const options = doc.stages.filter(
    (s) => !origin || canRoute(doc.stages, origin.id, s.id),
  );
  const plan = planBlock(doc, origin, path, block, makeStage);
  const count =
    (plan.next?.stages.length ?? doc.stages.length) - doc.stages.length;
  const usesScene = choices.some((c) => c.to === scene);
  const patch = (updates: Partial<Stage>) => set({ ...block, ...updates });
  function destination(exit: Exit, destination: string) {
    return (
      <select
        aria-label={
          exit === "timeout"
            ? "If time runs out"
            : `Destination for option ${exit + 1}`
        }
        value={destination}
        onChange={(e) => set(link(block, exit, e.target.value))}
      >
        <optgroup label="Create a block">
          {exit !== "timeout" && <option value={scene}>New scene</option>}
          {exit !== "timeout" && <option value={success}>Success</option>}
          <option value={cancellation}>Cancel</option>
        </optgroup>
        <optgroup label="Go to an existing block">
          {options.map((s) => (
            <option value={s.id} key={s.id}>
              {s.title}
              {doc.stages.some(
                (other) => other.id !== s.id && other.title === s.title,
              )
                ? ` · ${s.id}`
                : ""}
              {s.mode === "win"
                ? " (win)"
                : s.mode === "cancel"
                  ? " (cancel)"
                  : ""}
            </option>
          ))}
        </optgroup>
      </select>
    );
  }
  return (
    <form
      className="ff-edit-form ff-fork"
      onSubmit={(event) => {
        event.preventDefault();
        if (plan.next) apply(plan.next, block.id);
      }}
    >
      <div className="ff-fork-top">
        <button
          type="button"
          className="btn"
          onClick={back}
          aria-label="Back to block types"
        >
          <ArrowLeft size={16} /> Blocks
        </button>
        {origin && via && (
          <span>
            After <b>{origin.title}</b> on “{via.label}”
          </span>
        )}
      </div>
      <div className="ff-fork-fields">
        <label>
          {mode === "vote" ? "Voting question" : "On-screen title"}
          <input
            ref={title}
            required
            maxLength={52}
            value={block.title}
            onChange={(e) => patch({ title: e.target.value })}
          />
        </label>
        {targetLabel && (
          <label>
            {targetLabel}
            <input
              required
              type="number"
              min={1}
              max={10000}
              inputMode="numeric"
              value={block.target || ""}
              onChange={(e) => patch({ target: Number(e.target.value) })}
            />
          </label>
        )}
        <label>
          Seconds
          <input
            required
            type="number"
            min={2}
            max={180}
            inputMode="numeric"
            value={block.seconds || ""}
            onChange={(e) => patch({ seconds: Number(e.target.value) })}
          />
        </label>
      </div>
      <p>{hint[mode]}</p>
      <div className="ff-fork-routes">
        <div className="ff-fork-pair ff-fork-keys">
          <span>
            {mode === "score"
              ? "Score result"
              : mode === "rally"
                ? "On success"
                : "Option"}
          </span>
          <span>What happens next</span>
        </div>
        {choices.map(({ label, to }, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: These are fixed, controlled choice slots.
          <div className="ff-fork-pair" key={i}>
            <input
              aria-label={`Option ${i + 1}`}
              required
              maxLength={32}
              value={label}
              onChange={(e) =>
                patch({
                  choices: choices.map((choice, j) =>
                    i === j ? { ...choice, label: e.target.value } : choice,
                  ),
                })
              }
            />
            <ArrowRight size={16} aria-hidden />
            {destination(i, to)}
            {choices.length > min && (
              <button
                className="icon-btn"
                type="button"
                aria-label={`Remove option ${i + 1}`}
                onClick={() =>
                  patch({ choices: choices.filter((_, j) => i !== j) })
                }
              >
                <X size={15} />
              </button>
            )}
          </div>
        ))}
        {choices.length < max && (
          <button
            type="button"
            className="ff-fork-extra"
            onClick={() => {
              const label = Array.from(
                { length: max },
                (_, index) =>
                  "Option " + (1 + ((choices.length + index) % max)),
              ).find((name) => !choices.some((c) => c.label === name));
              patch({
                choices: [...choices, { label: label ?? "", to: scene }],
              });
            }}
          >
            <Plus size={16} /> Add option
          </button>
        )}
        {block.timeout && (
          <div className="ff-fork-pair ff-fork-late">
            <span>
              <Clock3 size={15} /> Time runs out
            </span>
            <ArrowRight size={16} aria-hidden />
            {destination("timeout", block.timeout)}
          </div>
        )}
      </div>
      {mode === "random" && (
        <label className="ff-fork-wheel">
          <input
            type="checkbox"
            checked={!!block.wheel}
            onChange={(e) =>
              patch({ wheel: e.target.checked ? defaultWheel : undefined })
            }
          />
          Show a spinning wheel
        </label>
      )}
      {usesScene && (
        <p>
          Each new scene shows its option for 6 seconds, then continues to{" "}
          <b>“{previous.title}”</b>.
        </p>
      )}
      {plan.error && <p role="alert">{plan.error}</p>}
      <div className="ff-fork-bottom">
        <span aria-live="polite">
          {count > 0 &&
            `${count} new block${count === 1 ? "" : "s"} · ${doc.stages.length + count} of 24`}
        </span>
        <button type="submit" className="btn accent" disabled={!plan.next}>
          <Plus size={16} /> Add to flow
        </button>
      </div>
    </form>
  );
}
