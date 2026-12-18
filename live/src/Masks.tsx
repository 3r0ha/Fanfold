import { memo, useMemo, useReducer, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  Copy,
  ImagePlus,
  Plus,
  Redo2,
  RotateCcw,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { MaskSchema, type Mask, type Stage } from "../shared/scenario.ts";
import { masks, newPart, neutralFace } from "../shared/masks.ts";
import { Face } from "./Face";
import { LayerImage } from "./LayerImage";
import { MaskArt } from "./MaskArt";
import "./masks.css";

type Props = {
  stage: Stage;
  onApply: (mask: Mask | undefined) => void;
  onAll: (mask: Mask | undefined) => void;
};
type Part = Mask["parts"][number];
type Kind = Part["kind"];
const names: Record<Kind, string> = {
  glasses: "Glasses",
  visor: "Visor",
  ears: "Ears",
  crown: "Crown",
  heart: "Heart",
  star: "Star",
  spark: "Spark",
  blush: "Blush",
  gem: "Gem",
  mustache: "Mustache",
  whiskers: "Whiskers",
  text: "Text",
  image: "My sticker",
};
const anchors: Record<Part["anchor"], string> = {
  eyes: "Both eyes",
  forehead: "Forehead",
  nose: "Nose",
  mouth: "Mouth",
  leftEye: "Left eye",
  rightEye: "Right eye",
  chin: "Chin",
};
const chooser = (Object.keys(names) as Kind[])
  .filter((kind) => kind !== "image")
  .map((kind) => ({ kind, mask: { parts: [newPart(kind)] } }));
const swatches = [
  "#FFF7E5",
  "#181327",
  "#FF5D87",
  "#FFBC49",
  "#DCFA65",
  "#48D7DB",
  "#8B67F5",
];
const maxParts = 12;

type Draft = { parts: Part[]; index: number };
type Edits = {
  now: Draft;
  before: Draft[];
  after: Draft[];
  time?: number;
  group?: string;
};
type Action =
  | { type: "pick"; index: number }
  | { type: "undo" | "redo" }
  | { type: "edit"; draft: Draft; time: number; group?: string };
function edit(h: Edits, op: Action): Edits {
  switch (op.type) {
    case "pick":
      return { ...h, group: undefined, now: { ...h.now, index: op.index } };
    case "undo":
      return h.before.length
        ? {
            now: h.before[h.before.length - 1],
            before: h.before.slice(0, -1),
            after: [h.now, ...h.after],
          }
        : h;
    case "redo":
      return h.after.length
        ? {
            now: h.after[0],
            before: [...h.before, h.now],
            after: h.after.slice(1),
          }
        : h;
    case "edit": {
      const merge =
        op.group &&
        op.group === h.group &&
        h.time !== undefined &&
        op.time - h.time < 650;
      return {
        now: op.draft,
        before: merge ? h.before : [...h.before.slice(-49), h.now],
        after: [],
        group: op.group,
        time: op.time,
      };
    }
  }
}

function Tool({
  children,
  label,
  disabled,
  click,
}: {
  children: ReactNode;
  label: string;
  disabled?: boolean;
  click: () => void;
}) {
  return (
    <button
      type="button"
      className="icon-btn"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={click}
    >
      {children}
    </button>
  );
}
function sameParts(parts: Part[], preset: Part[]) {
  // Persisted and freshly constructed parts can have different key orders.
  return (
    parts.length === preset.length &&
    parts.every((part, i) => {
      const other = preset[i];
      return (
        part === other ||
        (Object.keys(part).length === Object.keys(other).length &&
          (Object.keys(part) as (keyof Part)[]).every(
            (key) => part[key] === other[key],
          ))
      );
    })
  );
}
const Swatch = memo(function Swatch({ mask }: { mask: Mask }) {
  return (
    <span aria-hidden className="mk-pic">
      <svg viewBox="0 0 100 100" aria-hidden>
        <ellipse cx="50" cy="55" rx="29" ry="34" fill="#ddd7ff" />
        <path
          d="M37 49v3m26-3v3m-17 19q4 4 8 0"
          fill="none"
          stroke="#1b1924"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
      </svg>
      <MaskArt mask={mask} points={neutralFace} width={240} height={240} />
    </span>
  );
});
function Slider({
  label,
  value,
  min,
  max,
  unit = "%",
  set,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit?: string;
  set: (v: number) => void;
}) {
  return (
    <label className="mk-slider">
      <span>{label}</span>
      <input
        aria-label={label}
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => set(e.currentTarget.valueAsNumber)}
      />
      <span>
        {value}
        {unit}
      </span>
    </label>
  );
}
export function Masks({ stage, onApply, onAll }: Props) {
  const [history, dispatch] = useReducer(edit, {
    now: { parts: stage.mask?.parts ?? masks[0].mask.parts, index: 0 },
    before: [],
    after: [],
  });
  const [adding, showParts] = useState(false);
  const [confirmAll, confirm] = useState(false);
  const [upload, setUpload] = useState<"new" | "replace">();
  const { parts, index } = history.now;
  const current = parts[index];
  const mask = useMemo(() => ({ parts }), [parts]);
  const checked = MaskSchema.safeParse(mask);
  const problem = !checked.success ? checked.error.issues[0] : undefined;
  const toSave = parts.length && checked.success ? checked.data : undefined;
  const full = parts.length >= maxParts;
  const picker = adding || !current;
  function commit(items: Part[], selected: number, group?: string) {
    dispatch({
      type: "edit",
      draft: { parts: items, index: Math.max(0, selected) },
      group,
      time: Date.now(),
    });
    showParts(false);
    confirm(false);
  }
  function patch(data: Partial<Part>, group?: string, n = index) {
    commit(
      parts.map((part, i) => (i === n ? { ...part, ...data } : part)),
      n,
      group ? group + n : undefined,
    );
  }
  function pick(n: number) {
    dispatch({ type: "pick", index: n });
    showParts(false);
    confirm(false);
  }
  function travel(type: "undo" | "redo") {
    dispatch({ type });
    showParts(false);
    confirm(false);
  }
  function insert(piece: Part) {
    if (!full) commit([...parts, piece], parts.length);
  }
  function shift(step: number) {
    const next = [...parts];
    next.splice(index + step, 0, ...next.splice(index, 1));
    commit(next, index + step);
  }
  function asset(id: string) {
    if (upload === "replace") patch({ asset: id });
    else insert({ ...newPart("image"), asset: id });
    setUpload(undefined);
  }
  return (
    <div className="mk-editor">
      <div className="mk-panes">
        <div className="mk-preview">
          <Face
            mask={mask}
            selected={current && !adding ? index : undefined}
            onPick={pick}
            onMove={(n, x, y) => patch({ x, y }, "drag", n)}
          />
          <div className="mk-line">
            <b>Presets</b>
            <button
              type="button"
              className="mk-clear"
              disabled={!parts.length}
              onClick={() => commit([], 0)}
            >
              Start blank
            </button>
          </div>
          <div className="mk-presets">
            {masks.map(({ name, mask: look }) => (
              <button
                type="button"
                key={name}
                onClick={() => commit(look.parts, 0)}
                aria-pressed={sameParts(parts, look.parts)}
              >
                <Swatch mask={look} />
                {name}
              </button>
            ))}
          </div>
        </div>
        <section className="mk-right" aria-label="Mask parts">
          <div className="mk-toolbar">
            <b>
              Parts{" "}
              <span>
                {parts.length}/{maxParts}
              </span>
            </b>
            <Tool
              label="Undo mask change"
              click={() => travel("undo")}
              disabled={!history.before.length}
            >
              <Undo2 size={16} />
            </Tool>
            <Tool
              label="Redo mask change"
              click={() => travel("redo")}
              disabled={!history.after.length}
            >
              <Redo2 size={16} />
            </Tool>
            <button
              type="button"
              className="btn"
              onClick={() => showParts(!adding)}
              disabled={full || !current}
            >
              {adding ? (
                <>
                  <X size={15} /> Close
                </>
              ) : (
                <>
                  <Plus size={15} /> Add part
                </>
              )}
            </button>
          </div>
          {picker ? (
            <div className="mk-palette">
              <button
                className="btn"
                type="button"
                onClick={() => setUpload("new")}
              >
                <ImagePlus size={17} /> Add my own sticker
              </button>
              <div>
                {chooser.map((option) => (
                  <button
                    type="button"
                    key={option.kind}
                    onClick={() => insert(newPart(option.kind))}
                  >
                    <Swatch mask={option.mask} />
                    {names[option.kind]}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              <div className="mk-tools">
                <select
                  aria-label="Selected part"
                  value={index}
                  onChange={(e) => pick(+e.target.value)}
                >
                  {parts.map((p, n) => (
                    <option value={n} key={String(n + 1) + p.kind}>
                      {n + 1}. {names[p.kind]} {p.kind === "text" ? p.text : ""}
                    </option>
                  ))}
                </select>
                <Tool
                  label="Bring forward"
                  disabled={index >= parts.length - 1}
                  click={() => shift(1)}
                >
                  <ArrowUp size={16} />
                </Tool>
                <Tool
                  label="Send backward"
                  disabled={index === 0}
                  click={() => shift(-1)}
                >
                  <ArrowDown size={16} />
                </Tool>
                <Tool
                  label="Duplicate part"
                  disabled={full}
                  click={() =>
                    insert({
                      ...current,
                      x: Math.min(2, current.x + 0.08),
                      y: Math.min(2, current.y + 0.08),
                    })
                  }
                >
                  <Copy size={15} />
                </Tool>
                <Tool
                  label="Remove part"
                  click={() =>
                    commit(
                      parts.filter((_, i) => i !== index),
                      Math.min(index, parts.length - 2),
                    )
                  }
                >
                  <Trash2 size={16} />
                </Tool>
              </div>
              {current.kind === "text" && (
                <label className="mk-input">
                  Text
                  <input
                    type="text"
                    maxLength={30}
                    value={current.text ?? ""}
                    onChange={(e) => patch({ text: e.target.value }, "text")}
                  />
                </label>
              )}
              {current.kind === "image" ? (
                <button
                  className="btn"
                  type="button"
                  onClick={() => setUpload("replace")}
                >
                  <ImagePlus size={16} /> Replace sticker
                </button>
              ) : (
                <div className="mk-swatches">
                  <label>
                    <input
                      aria-label="Custom part color"
                      type="color"
                      value={current.color}
                      onChange={(e) =>
                        patch({ color: e.target.value }, "color")
                      }
                    />
                    {current.color.toUpperCase()}
                  </label>
                  {swatches.map((color) => (
                    <button
                      key={color}
                      type="button"
                      style={{ backgroundColor: color }}
                      aria-label={`Set color ${color}`}
                      aria-pressed={
                        color.toLowerCase() === current.color.toLowerCase()
                      }
                      onClick={() => patch({ color })}
                    />
                  ))}
                </div>
              )}
              <div className="mk-fields">
                <label className="mk-input">
                  Follow
                  <select
                    value={current.anchor}
                    onChange={(e) =>
                      patch({ anchor: e.target.value as Part["anchor"] })
                    }
                  >
                    {Object.entries(anchors).map(([v, label]) => (
                      <option key={v} value={v}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="mk-input">
                  Show
                  <select
                    value={current.trigger ?? "always"}
                    onChange={(e) =>
                      patch({ trigger: e.target.value as Part["trigger"] })
                    }
                  >
                    <option value="always">Always</option>
                    <option value="open">Mouth opens</option>
                    <option value="blink">Blink</option>
                  </select>
                </label>
              </div>
              <div className="mk-range">
                <Slider
                  label="Size"
                  min={5}
                  max={400}
                  value={Math.round(current.size * 100)}
                  set={(v) => patch({ size: v / 100 }, "size")}
                />
                <Slider
                  label="Rotation"
                  min={-360}
                  max={360}
                  unit="°"
                  value={Math.round(current.rotation)}
                  set={(v) => patch({ rotation: v }, "rotate")}
                />
                <Slider
                  label="Horizontal"
                  min={-200}
                  max={200}
                  value={Math.round(current.x * 100)}
                  set={(v) => patch({ x: v / 100 }, "x")}
                />
                <Slider
                  label="Vertical"
                  min={-200}
                  max={200}
                  value={Math.round(current.y * 100)}
                  set={(v) => patch({ y: v / 100 }, "y")}
                />
              </div>
              <div className="mk-line">
                <p>Drag a part on the preview to position it.</p>
                <Tool
                  label="Reset part position"
                  click={() => {
                    const { size, x, y, rotation, anchor } = newPart(
                      current.kind,
                    );
                    patch({ size, x, y, rotation, anchor });
                  }}
                >
                  <RotateCcw size={15} />
                </Tool>
              </div>
            </>
          )}
          {problem && (
            <div role="alert">
              <button
                type="button"
                className="mk-problem"
                onClick={() => pick(Number(problem.path[1]) || 0)}
              >
                Part {Number(problem.path[1]) + 1} · {problem.message}
              </button>
            </div>
          )}
        </section>
      </div>
      <footer className="mk-footer">
        {confirmAll ? (
          <>
            <strong>
              {parts.length
                ? "Replace masks on every stage except Cancel?"
                : "Remove masks from every stage?"}
            </strong>
            <button
              type="button"
              className="btn"
              onClick={() => confirm(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn primary"
              onClick={() => onAll(toSave)}
              disabled={!!problem}
            >
              Confirm all
            </button>
          </>
        ) : (
          <>
            <a
              title="Use Window Capture in OBS to show the live room's camera and masks"
              href={
                typeof location === "undefined"
                  ? "#camera"
                  : new URL("#camera", location.href).href
              }
              target="_blank"
              rel="noopener noreferrer"
            >
              Open camera view <ArrowUpRight size={14} />
            </a>
            <button
              type="button"
              className="btn"
              disabled={!!problem}
              onClick={() => confirm(true)}
            >
              {parts.length ? "Apply to all" : "Clear all"}
            </button>
            <button
              type="button"
              title={stage.title}
              className="btn primary"
              disabled={!!problem}
              onClick={() => onApply(toSave)}
            >
              <Check size={16} />
              {parts.length ? "Apply to stage" : "Clear stage mask"}
            </button>
          </>
        )}
      </footer>
      {upload && (
        <LayerImage
          replace={upload === "replace"}
          apply={asset}
          close={() => setUpload(undefined)}
        />
      )}
    </div>
  );
}
