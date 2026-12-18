import { useEffect, useRef, useState, type PointerEvent } from "react";
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  Eye,
  EyeOff,
  LockKeyhole,
  LockKeyholeOpen,
  Pause,
  Play,
  RotateCcw,
  Magnet,
  ScanFace,
  ArrowUpRight,
  PanelsTopLeft,
  AudioLines,
  PictureInPicture2,
  SquareDashed,
  Film,
} from "lucide-react";
import type { Stage, Scenario, Layer } from "../shared/scenario.ts";
import { Art } from "./Art";
import {
  align,
  geometry,
  nudge,
  type DragGeometry,
  type Guides,
} from "./alignment.ts";
import "./design.css";
type Props = {
  scenario: Scenario;
  stage: Stage;
  layer: number | null;
  select: (id: string) => void;
  pick: (i: number | null) => void;
  update: (s: Stage, key?: string) => void;
  onMasks: () => void;
  onMedia: () => void;
};
const round = (x: number) => Math.round(x * 10) / 10;

function patchLayer(stage: Stage, i: number, values: Partial<Layer>): Stage {
  return {
    ...stage,
    layers: stage.layers.map((l, n) => (n === i ? { ...l, ...values } : l)),
  };
}

function at(t: number) {
  const ticks = Math.round(t * 10);
  return (
    Math.floor(ticks / 600) +
    ":" +
    String(Math.floor(ticks / 10) % 60).padStart(2, "0") +
    "." +
    (ticks % 10)
  );
}

function Segment({
  layer: l,
  seconds,
  apply,
  pick,
}: {
  layer: Layer;
  seconds: number;
  apply: (l: Layer) => void;
  pick: () => void;
}) {
  const start = l.delay ?? 0,
    end = Math.min(seconds, start + (l.duration ?? seconds));
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    x: number;
    width: number;
    action: "start" | "end" | "move";
    initial: Layer;
  } | null>(null);
  function down(
    e: PointerEvent<HTMLButtonElement>,
    action: "start" | "end" | "move",
  ) {
    if (!ref.current || l.locked || !e.isPrimary || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      x: e.clientX,
      width: ref.current.clientWidth,
      action,
      initial: l,
    };
    pick();
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || !e.isPrimary || l.locked) return;
    const delta = ((e.clientX - d.x) / d.width) * seconds;
    const base = d.initial.delay ?? 0;
    const duration = d.initial.duration ?? seconds - base;
    if (d.action === "end") {
      const next = round(
        Math.max(0.5, Math.min(90, seconds - base, duration + delta)),
      );
      apply({ ...l, duration: next >= seconds - base ? undefined : next });
    } else {
      const resize = d.action === "start" || !d.initial.duration;
      const limit = resize
        ? Math.min(base + duration, seconds) - 0.5
        : seconds - duration;
      const next = round(Math.max(0, Math.min(30, limit, base + delta)));
      apply({
        ...l,
        delay: next,
        duration:
          resize && d.initial.duration
            ? round(Math.max(0.5, Math.min(90, duration + base - next)))
            : d.initial.duration,
      });
    }
  }
  return (
    <div
      className="dx-track"
      ref={ref}
      onPointerMove={move}
      onLostPointerCapture={() => (drag.current = null)}
    >
      <div
        className="dx-segment"
        style={{
          left: Math.min(99, (start / seconds) * 100) + "%",
          width: Math.max(1, ((end - start) / seconds) * 100) + "%",
        }}
      >
        <button
          type="button"
          className="dx-trim"
          title="Drag to trim start"
          aria-label="Trim start"
          disabled={l.locked}
          onPointerDown={(e) => down(e, "start")}
        />
        <button
          type="button"
          className="dx-slip"
          title="Drag to shift timing"
          aria-label="Edit layer timing"
          onClick={pick}
          onPointerDown={(e) => down(e, "move")}
        >
          {round(start)} – {round(end)}s
        </button>
        <button
          type="button"
          className="dx-trim"
          title="Drag to trim end"
          aria-label="Trim end"
          disabled={l.locked}
          onPointerDown={(e) => down(e, "end")}
        />
      </div>
    </div>
  );
}

export function Design({
  scenario,
  stage,
  layer,
  select,
  pick,
  update,
  onMasks,
  onMedia,
}: Props) {
  const [seconds, seek] = useState(0);
  const [mode, setMode] = useState<"all" | "play" | "pause">("all");
  const [snap, magnet] = useState(true);
  const [grid, clear] = useState(false);
  const [preview, show] = useState<{
    source: Stage;
    draft: Stage;
    guides: Guides;
  }>();
  const active = preview?.source === stage ? preview : undefined;
  const draft = active?.draft ?? stage;
  const guides: Guides = active?.guides ?? {};
  const drag = useRef<{
    id: number;
    source: Stage;
    draft: Stage;
    frame: DragGeometry;
    radius: number;
    constrain: boolean;
  } | null>(null);
  const arrow = useRef<{ key: string; step: number } | null>(null);
  const scene = useRef<HTMLButtonElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const end = stage.seconds;
  const time = Math.min(seconds, end);
  const fraction = time / end;
  const play = mode === "play";
  const selected = layer === null || play ? undefined : draft.layers[layer];
  const reset = () => {
    setMode("all");
    seek(0);
  };
  const getName = (l: Layer) => (l.asset ? "Image" : l.text || l.kind);
  useEffect(() => {
    scene.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, []);
  useEffect(() => {
    if (layer !== null)
      timeline.current
        ?.querySelector("[data-chosen=true]")
        ?.scrollIntoView({ block: "nearest" });
  }, [layer]);
  const start = useRef(0);
  useEffect(() => {
    if (!play) return;
    let id = 0;
    function frame(now: number) {
      const t = Math.max(0, (now - start.current) / 1000);
      seek(Math.min(end, t));
      if (t >= end) setMode("pause");
      else id = requestAnimationFrame(frame);
    }
    id = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(id);
  }, [play, end]);
  function patch(i: number, values: Partial<Layer>, key?: string) {
    update(patchLayer(stage, i, values), key ? stage.id + key + i : undefined);
  }
  function beginDrag(e: PointerEvent<HTMLDivElement>) {
    if (play || e.button !== 0 || !e.isPrimary) return;
    const piece = (e.target as Element).closest<SVGGElement>(
      ".ff-art-piece[role=button]",
    );
    if (!piece) return;
    const frame = geometry(piece);
    if (!frame) return;
    arrow.current = null;
    drag.current = {
      id: e.pointerId,
      source: stage,
      draft: stage,
      frame,
      radius: 0,
      constrain: false,
    };
  }
  function trackDrag(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    arrow.current = null;
    d.radius = !snap || e.altKey ? 0 : e.pointerType === "touch" ? 8 : 5;
    d.constrain = e.shiftKey;
  }
  function cancelDrag() {
    drag.current = null;
    show(undefined);
  }
  function endDrag(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    cancelDrag();
    // A drag is one undo step even after a long pause. Cancelled gestures
    // and interrupted edits must not override a newer stage revision.
    if (e.type === "pointerup" && d.source === stage && d.draft !== stage)
      update(d.draft);
  }
  function move(i: number, x: number, y: number) {
    const item = stage.layers[i];
    if (!item || item.locked || item.hidden) return;
    const d = drag.current;
    const key = arrow.current;
    if (key) {
      arrow.current = null;
      const next = nudge(item, key.key, key.step);
      if (item.x !== next.x || item.y !== next.y) patch(i, next, "nudge");
      return;
    }
    if (!d || d.source !== stage) return;
    const { position, guides } = align(
      { x, y },
      d.frame,
      d.radius,
      d.constrain,
    );
    d.draft =
      item.x === position.x && item.y === position.y
        ? stage
        : patchLayer(stage, i, position);
    show({ source: stage, draft: d.draft, guides });
  }
  return (
    <section className="design-bay" aria-label="Stage designer">
      <div className="dx-scenes">
        {scenario.stages.map((s) => (
          <button
            ref={s.id === stage.id ? scene : null}
            key={s.id}
            type="button"
            className="dx-scene"
            aria-pressed={s.id === stage.id}
            onClick={() => select(s.id)}
          >
            <div className="ff-stage" data-scenario={scenario.stages[0].id}>
              <Art
                stage={s.id === stage.id ? draft : s}
                score={0}
                count={0}
                remaining={s.seconds}
                elapsed={0}
                preview
                track={s.music?.tracks[0]?.title}
                vars={scenario.variables}
              />
            </div>
            <span>
              <b>{s.title}</b>
              <small>
                {s.music ? (
                  <AudioLines size={12} />
                ) : s.video ? (
                  <Film size={12} />
                ) : s.mask ? (
                  <ScanFace size={12} />
                ) : null}
                {s.seconds} sec
              </small>
            </span>
          </button>
        ))}
      </div>
      <div className="dx-monitor">
        <div className="dx-tools">
          <button type="button" onClick={onMedia} title="Music & video">
            <Film />
            Media
          </button>
          <button type="button" onClick={onMasks}>
            <ScanFace />
            Face masks
          </button>
          <a aria-label="Components" href="#catalog">
            <PanelsTopLeft />
            <span>Components</span>
            <ArrowUpRight />
          </a>
          <button
            type="button"
            className="dx-snap"
            title="Snap to frame and layer centers. Alt bypasses snapping. Shift locks an axis. Esc cancels the drag."
            aria-label="Snap to frame and layer centers"
            aria-pressed={snap}
            onClick={() => magnet(!snap)}
          >
            <Magnet />
          </button>
          <button
            type="button"
            title="Toggle background"
            aria-label="Toggle background"
            aria-pressed={grid}
            onClick={() => clear(!grid)}
          >
            <SquareDashed />
          </button>
        </div>
        <div className="dx-holder">
          <div
            className="ff-stage"
            data-scenario={grid ? "clear" : scenario.stages[0].id}
            onPointerDownCapture={beginDrag}
            onPointerMoveCapture={trackDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
            onKeyDownCapture={(e) => {
              if (drag.current && e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                cancelDrag();
                return;
              }
              if (e.key.startsWith("Arrow"))
                arrow.current = {
                  key: e.key,
                  step: e.altKey ? 0.1 : e.shiftKey ? 5 : 1,
                };
            }}
          >
            <Art
              stage={draft}
              score={0}
              count={Math.floor(stage.target * fraction)}
              remaining={end - time}
              elapsed={time}
              preview={mode === "all"}
              scrub={mode !== "all"}
              draw={0.65}
              track={stage.music?.tracks[0]?.title}
              vars={scenario.variables}
              selected={play ? undefined : (layer ?? undefined)}
              onSelect={play ? undefined : pick}
              onMove={play ? undefined : move}
            />
            {guides.x && (
              <i className="dx-guide-x" style={{ left: guides.x.x + "%" }}>
                {guides.x.x !== 50 && <i style={{ top: guides.x.y + "%" }} />}
              </i>
            )}
            {guides.y && (
              <i className="dx-guide-y" style={{ top: guides.y.y + "%" }}>
                {guides.y.y !== 50 && <i style={{ left: guides.y.x + "%" }} />}
              </i>
            )}
          </div>
        </div>
        <div className="dx-transport">
          <button
            type="button"
            title="Show all layers"
            aria-label="Show all layers"
            onClick={reset}
          >
            <RotateCcw size={15} />
          </button>
          <button
            type="button"
            className="dx-play"
            title="Preview animation"
            aria-label={play ? "Pause animation" : "Preview animation"}
            onClick={() => {
              start.current =
                performance.now() - (time >= end ? 0 : time) * 1000;
              setMode(play ? "pause" : "play");
            }}
          >
            {play ? (
              <Pause size={15} fill="currentColor" />
            ) : (
              <Play size={15} fill="currentColor" />
            )}
          </button>
          <input
            type="range"
            min={0}
            max={end}
            step={0.05}
            value={time}
            aria-label="Stage time"
            onChange={(e) => {
              setMode("pause");
              seek(+e.target.value);
            }}
          />
          <span>
            {at(time)} / {at(end)}
          </span>
        </div>
      </div>
      <div className="dx-timeline" ref={timeline}>
        <div className="dx-head">
          <strong>Layers</strong>
          {selected &&
            layer !== null &&
            !selected.hidden &&
            !selected.locked && (
              <div className="dx-align">
                <button
                  type="button"
                  aria-label={`Center horizontally, X ${round(selected.x)}%`}
                  title="Center horizontally. Use arrow keys on the artwork to nudge. Hold Alt for 0.1% or Shift for 5%."
                  disabled={selected.x === 50}
                  onClick={() => patch(layer, { x: 50 })}
                >
                  <AlignCenterVertical size={15} />X {round(selected.x)}%
                </button>
                <button
                  type="button"
                  aria-label={`Center vertically, Y ${round(selected.y)}%`}
                  title="Center vertically. Use arrow keys on the artwork to nudge. Hold Alt for 0.1% or Shift for 5%."
                  disabled={selected.y === 50}
                  onClick={() => patch(layer, { y: 50 })}
                >
                  <AlignCenterHorizontal size={15} />Y {round(selected.y)}%
                </button>
              </div>
            )}
          <small>{mode === "all" ? "All layers" : "Scene time"}</small>
          <span>{stage.layers.length} / 24</span>
        </div>
        {stage.layers.length === 0 && (
          <p className="dx-empty">
            <PictureInPicture2 size={16} />
            Add a layer or pick a component to get started.
          </p>
        )}
        {stage.layers
          .map((l, i) => (
            <div
              className="dx-row"
              // biome-ignore lint/suspicious/noArrayIndexKey: Slots follow the layer stack. Edited layers have no persistent ID.
              key={"row-" + i}
              data-chosen={layer === i}
              data-hide={!!l.hidden}
            >
              <button
                type="button"
                title={l.hidden ? "Show" : "Hide"}
                aria-label={(l.hidden ? "Show " : "Hide ") + getName(l)}
                onClick={() => patch(i, { hidden: !l.hidden })}
              >
                {l.hidden ? <EyeOff /> : <Eye />}
              </button>
              <button
                type="button"
                title={l.locked ? "Unlock" : "Lock"}
                aria-label={(l.locked ? "Unlock " : "Lock ") + getName(l)}
                onClick={() => patch(i, { locked: !l.locked })}
              >
                {l.locked ? <LockKeyhole /> : <LockKeyholeOpen />}
              </button>
              <button
                type="button"
                className="dx-name"
                title={getName(l)}
                onClick={() => pick(i)}
              >
                <i style={{ background: l.color }} />
                {getName(l)}
              </button>
              <div className="dx-track-frame">
                <Segment
                  layer={l}
                  seconds={end}
                  apply={(next) => patch(i, next, "trim")}
                  pick={() => pick(i)}
                />
                {mode !== "all" && (
                  <i
                    className="dx-playhead"
                    style={{ left: fraction * 100 + "%" }}
                  />
                )}
              </div>
            </div>
          ))
          .reverse()}
      </div>
    </section>
  );
}
