import { AlertIllustration, AlertPlate } from "./AlertIllustration";
import { placements, type Banner } from "../shared/banner.ts";
import { Wheel } from "./Wheel";
import "@fontsource/barlow-condensed/500.css";
import "@fontsource/barlow-condensed/800.css";
import "@fontsource-variable/fredoka";
import "@fontsource-variable/atkinson-hyperlegible-mono";
import {
  memo,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import type { Layer, Stage } from "../shared/scenario.ts";
import { platePath } from "../shared/alertDesign.ts";
import "./art.css";

const W = 1600,
  H = 900;
const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(v, hi));
const percent = (v: number) => Math.round(clamp(v, 0, 100) * 10) / 10;
type Controls = {
  selected?: number;
  onSelect?: (index: number) => void;
  onMove?: (index: number, x: number, y: number) => void;
};
type ArtProps = Controls & {
  stage: Stage;
  score: number;
  count: number;
  remaining: number;
  elapsed: number;
  preview: boolean;
  draw?: number;
  vars?: Record<string, number>;
  track?: string;
  scrub?: boolean;
};
const families = {
  archivo: "'Archivo Variable', sans-serif",
  serif: "Georgia, serif",
  mono: "'Atkinson Hyperlegible Mono Variable', monospace",
  condensed: "'Barlow Condensed', sans-serif",
  round: "'Fredoka Variable', sans-serif",
};
type TextValues = Record<string, string>;
function clock(seconds: number) {
  const n = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
}
function label(layer: Layer, values: TextValues) {
  switch (layer.kind) {
    case "timer":
      return values.timer;
    case "score":
      return values.score;
    case "text":
      return (layer.text || values.title).replace(
        /\{([a-zA-Z][a-zA-Z0-9_]{0,23})\}/g,
        (token, name: string) =>
          Object.hasOwn(values, name) ? values[name] : token,
      );
    default:
      return "";
  }
}

function points(count: number, inner: number) {
  return Array.from({ length: count * 2 }, (_, i) => {
    const a = (Math.PI * i) / count,
      r = i % 2 ? inner : 50;
    return `${(r * Math.sin(a)).toFixed(2)},${(-r * Math.cos(a)).toFixed(2)}`;
  }).join(" ");
}
const star = points(5, 22),
  burst = points(14, 37);
function SymbolShape({ kind }: { kind: Layer["kind"] }) {
  switch (kind) {
    case "box":
      return <rect x="-50" y="-50" width="100" height="100" rx="5" />;
    case "star":
      return <polygon points={star} />;
    case "burst":
      return <polygon points={burst} />;
    case "ring":
      return (
        <circle r="46.25" fill="none" stroke="currentColor" strokeWidth="7.5" />
      );
    case "diamond":
      return <path d="M0 -50 50 0 0 50 -50 0Z" />;
    case "triangle":
      return <path d="M0 -44 50 44 -50 44Z" />;
    case "line":
      return <rect x="-50" y="-2.5" width="100" height="5" rx="2.5" />;
    case "heart":
      return (
        <path d="M0 46C-7 39 -50 11 -50 -17C-50 -46 -17 -57 0 -33C17 -57 50 -46 50 -17C50 11 7 39 0 46Z" />
      );
    default:
      return <circle r="50" />;
  }
}

function Meter({
  width,
  height,
  progress,
}: {
  width: number;
  height: number;
  progress: number;
}) {
  const inset = height * 0.14;
  const track = width - 2 * inset;
  return (
    <g transform={`translate(${-width / 2} ${-height / 2})`}>
      <rect
        width={width}
        height={height}
        rx={height / 2}
        fill="#101321"
        fillOpacity=".86"
        stroke="#fff"
        strokeWidth={height * 0.05}
      />
      <rect
        className="ff-art-fill"
        x={inset}
        y={inset}
        width={track * progress}
        height={height - 2 * inset}
        rx={(height - 2 * inset) / 2}
      />
    </g>
  );
}

// Measure once per string at 100 user units. The same metrics survive a viewport
// resize. Re-measure after font loading to account for a fallback first paint.
function useMetrics(value: string) {
  const ref = useRef<SVGTextElement>(null);
  const [box, set] = useState({ width: 100, height: 100, x: 0, y: 0 });
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !value) return;
    function measure() {
      if (!node?.isConnected) return;
      const b = node.getBBox();
      if (b.width > 0 && b.height > 0)
        set({
          width: b.width,
          height: b.height,
          x: b.x + b.width / 2,
          y: b.y + b.height / 2,
        });
    }
    measure();
    document.fonts?.addEventListener("loadingdone", measure);
    // Mobile inspector can mount off-screen. A hidden SVG has no text metrics.
    const sizes = new ResizeObserver(measure);
    sizes.observe(node);
    return () => {
      sizes.disconnect();
      document.fonts?.removeEventListener("loadingdone", measure);
    };
  }, [value]);
  return { ref, box };
}
function readableOutline(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) =>
    Number.parseInt(hex.slice(i, i + 2), 16),
  );
  return 0.299 * r + 0.587 * g + 0.114 * b > 130 ? "#111320" : "#fff";
}
type PieceProps = Controls & {
  layer: Layer;
  index: number;
  value: string;
  progress: number;
  initialAge: number;
  scrub?: boolean;
};
function cursor(e: PointerEvent<SVGGElement>) {
  const matrix = e.currentTarget.ownerSVGElement?.getScreenCTM();
  if (!matrix) return;
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(
    matrix.inverse(),
  );
  return { x: (p.x * 100) / W, y: (p.y * 100) / H };
}
const Piece = memo(
  function Piece({
    layer: l,
    index,
    value,
    progress,
    initialAge,
    scrub,
    selected,
    onSelect,
    onMove,
  }: PieceProps) {
    const [age] = useState(initialAge);
    const drag = useRef<{ id: number; dx: number; dy: number } | null>(null);
    const active = selected === index,
      edit = !l.locked && Boolean(onSelect || onMove);
    const { ref, box } = useMetrics(value);
    const size = (l.size * W) / 100,
      rotation = l.rotation ?? 0;
    const rad = (rotation * Math.PI) / 180;
    const c = Math.abs(Math.cos(rad)),
      s = Math.abs(Math.sin(rad));
    let x = (l.x * W) / 100,
      y = (l.y * H) / 100,
      scale = size / 100;
    let width = size,
      height =
        l.kind === "meter"
          ? Math.min(size, Math.max(32, size * 0.058))
          : l.kind === "line"
            ? size * 0.05
            : l.kind === "box" && l.plate && !l.asset
              ? (size * (l.plate.stretch ?? 1)) / 4
              : size;
    const motion = l.motion ?? "still";
    if (value) {
      const pad = 7 + (l.stroke ?? 4);
      const w = box.width + pad,
        h = box.height + pad;
      const spin = motion === "spin";
      const reach = motion === "pulse" || motion === "pop" ? 1.06 : 1;
      const rw = (spin ? Math.hypot(w, h) : w * c + h * s) * reach;
      const rh = (spin ? Math.hypot(w, h) : h * c + w * s) * reach;
      const margin = motion === "float" ? 28 : 9;
      scale = Math.min(scale, (W - 2 * margin) / rw, (H - 2 * margin) / rh);
      if (l.fit) {
        scale = Math.min(
          scale,
          (W * l.fit.width) / (100 * rw),
          (H * l.fit.height) / (100 * rh),
        );
      }
      if (l.text?.includes("{track}")) scale = Math.min(scale, (W * 0.39) / rw);
      width = w * scale;
      height = h * scale;
      const edgeX = (rw * scale) / 2 + margin,
        edgeY = (rh * scale) / 2 + margin;
      if (l.fit?.align === "left")
        x += (rw * scale - (W * l.fit.width) / 100) / 2;
      x = clamp(x, edgeX, W - edgeX);
      y = clamp(y, edgeY, H - edgeY);
    }
    function down(e: PointerEvent<SVGGElement>) {
      if (!edit || !e.isPrimary || e.button !== 0) return;
      e.stopPropagation();
      onSelect?.(index);
      e.currentTarget.focus({ preventScroll: true });
      const p = cursor(e);
      if (!p || !onMove) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = {
        id: e.pointerId,
        dx: (x * 100) / W - p.x,
        dy: (y * 100) / H - p.y,
      };
    }
    function move(e: PointerEvent<SVGGElement>) {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      const p = cursor(e);
      if (p) onMove?.(index, percent(p.x + d.dx), percent(p.y + d.dy));
    }
    function keys(e: KeyboardEvent<SVGGElement>) {
      if (!edit) return;
      const step = e.shiftKey ? 5 : 1;
      const dx =
        e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
      const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
      if (!(dx || dy || e.key === "Enter" || e.key === " ")) return;
      e.preventDefault();
      e.stopPropagation();
      onSelect?.(index);
      if (dx || dy) onMove?.(index, percent(l.x + dx), percent(l.y + dy));
    }
    const credit = l.fit?.credit;
    const split =
      credit &&
      value.slice(credit.senderLength, credit.senderLength + 3) === " · "
        ? credit.senderLength
        : undefined;
    const hitW = Math.max(width, 34) + 12,
      hitH = Math.max(height, 34) + 12;
    const bounds = { x: -hitW / 2, y: -hitH / 2, width: hitW, height: hitH };
    return (
      <g
        transform={`translate(${x} ${y}) rotate(${rotation})`}
        className="ff-art-piece"
        data-locked={l.locked}
        {...(edit
          ? {
              role: "button" as const,
              tabIndex: 0,
              "aria-label": `Layer ${index + 1}, ${l.kind} ${value}`,
              "aria-pressed": active,
              onKeyDown: keys,
              onPointerDown: down,
              onPointerMove: move,
              onLostPointerCapture: () => {
                drag.current = null;
              },
            }
          : {})}
      >
        <g
          className="ff-art-motion"
          data-motion={motion}
          fill={l.color}
          color={l.color}
          opacity={l.opacity ?? 1}
          style={{
            animationDelay: `${-(scrub ? initialAge : age)}s`,
            animationPlayState: scrub ? "paused" : undefined,
          }}
        >
          {value ? (
            <g transform={`scale(${scale}) translate(${-box.x} ${-box.y})`}>
              <text
                className="ff-art-label"
                data-text-layer={index}
                data-alert={l.finish}
                ref={ref}
                style={{
                  fontFamily: families[l.font ?? "archivo"],
                  fontWeight: l.weight ?? 900,
                  letterSpacing: (l.tracking ?? -0.035) + "em",
                }}
                stroke={l.outline ?? readableOutline(l.color)}
                strokeWidth={l.stroke ?? 4}
                strokeOpacity={0.78}
                paintOrder="stroke fill"
                strokeLinejoin="round"
              >
                {credit ? (
                  <>
                    <tspan
                      fontWeight={l.font === "serif" ? 700 : 800}
                      fill={l.finish === "caption" ? credit.tint : l.color}
                    >
                      {value.slice(0, split)}
                    </tspan>
                    {split !== undefined && (
                      <tspan
                        dx=".62em"
                        fontSize="0.76em"
                        fontWeight={l.font === "serif" ? 500 : 680}
                        fill={credit.tint}
                      >
                        {value.slice(split + 3)}
                      </tspan>
                    )}
                  </>
                ) : (
                  value
                )}
              </text>
            </g>
          ) : l.asset && l.kind === "box" ? (
            <image
              x={-width / 2}
              y={-height / 2}
              width={width}
              height={height}
              href={"/api/media/" + l.asset}
              preserveAspectRatio="xMidYMid meet"
            />
          ) : l.kind === "box" && l.plate?.tint && l.finish ? (
            <AlertPlate layer={{ ...l, plate: l.plate }} width={width} />
          ) : l.kind === "box" && l.plate ? (
            <path
              d={platePath(width, l.plate)}
              stroke={l.outline}
              strokeWidth={l.stroke ?? 0}
            />
          ) : l.kind === "meter" ? (
            <Meter width={width} height={height} progress={progress} />
          ) : (
            <g transform={`scale(${scale})`}>
              {l.finish &&
              l.finish !== "plain" &&
              (l.kind === "heart" ||
                l.kind === "star" ||
                l.kind === "diamond") ? (
                <AlertIllustration layer={l} />
              ) : (
                <SymbolShape kind={l.kind} />
              )}
            </g>
          )}
        </g>
        {edit && (
          <g>
            {(value || Math.min(width, height) < 36) && (
              <rect {...bounds} fill="transparent" />
            )}
            <g
              className="ff-art-outline"
              data-active={active}
              fill="none"
              stroke="#12151e"
              pointerEvents="none"
            >
              <rect
                {...bounds}
                vectorEffect="non-scaling-stroke"
                strokeWidth={3}
              />
              <rect
                {...bounds}
                vectorEffect="non-scaling-stroke"
                strokeWidth={1.5}
                stroke="white"
                strokeDasharray="5 3"
              />
            </g>
          </g>
        )}
      </g>
    );
  },
  (a, b) =>
    a.scrub === b.scrub &&
    (!b.scrub || a.initialAge === b.initialAge) &&
    a.layer === b.layer &&
    a.value === b.value &&
    a.index === b.index &&
    a.progress === b.progress &&
    a.selected === b.selected &&
    a.onSelect === b.onSelect &&
    a.onMove === b.onMove,
);

function BannerGraphic({ banner }: { banner: Banner }) {
  const box = placements[banner.placement];
  const [status, ready] = useState<"loading" | "ready" | "failed">("loading");
  return (
    <g className="ff-art-piece" pointerEvents="none">
      <image
        href={`/api/media/${banner.asset}`}
        x={(W * box.x) / 100}
        y={(H * box.y) / 100}
        width={(W * box.width) / 100}
        height={(H * box.height) / 100}
        preserveAspectRatio="xMidYMid meet"
        onLoad={() => ready("ready")}
        onError={() => ready("failed")}
        data-ad-loaded={status === "ready"}
        data-ad-error={status === "failed"}
        opacity={status === "ready" ? 1 : 0}
      />
      {status === "ready" && (
        <g
          transform={`translate(${(W * box.x) / 100} ${(H * box.y) / 100 - 41})`}
        >
          <rect width="72" height="37" rx="6" fill="#14111b" opacity=".92" />
          <text
            x="36"
            y="27"
            textAnchor="middle"
            fill="#fff"
            fontSize="25"
            fontFamily="sans-serif"
            fontWeight="700"
            letterSpacing="2"
          >
            AD
          </text>
        </g>
      )}
    </g>
  );
}

export function Art({
  stage,
  draw,
  vars,
  track,
  scrub,
  score,
  count,
  remaining,
  elapsed,
  preview,
  selected,
  onSelect,
  onMove,
}: ArtProps) {
  const edit = Boolean(onSelect || onMove);
  const values: TextValues = {
    ...Object.fromEntries(
      Object.entries(vars ?? {}).map(([name, value]) => [
        name,
        String(+value.toFixed(3)),
      ]),
    ),
    track: track ?? stage.music?.tracks[0]?.title ?? "Track",
    score: String(score),
    count: String(count),
    target: String(stage.target),
    timer: clock(remaining),
    title: stage.title,
  };
  return (
    <>
      {" "}
      <svg
        className="ff-art"
        data-edit={edit}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="xMidYMid meet"
        aria-hidden={!edit}
      >
        <title>{stage.title}</title>
        {stage.layers.map((layer, index) => {
          if (layer.hidden) return null;
          const age = elapsed - (layer.delay ?? 0);
          if (!preview && (age < 0 || age >= (layer.duration ?? Infinity)))
            return null;
          return (
            <Piece
              // biome-ignore lint/suspicious/noArrayIndexKey: editor slots have no ID and must keep capture when their positions change.
              key={`${stage.id}:${index}:${layer.kind}:${layer.motion}:${preview}`}
              layer={layer}
              scrub={scrub}
              index={index}
              value={label(layer, values)}
              progress={
                layer.kind === "meter" ? clamp(count / stage.target, 0, 1) : 0
              }
              initialAge={preview ? 0 : age}
              selected={selected}
              onSelect={onSelect}
              onMove={onMove}
            />
          );
        })}
        {stage.banner && (
          <BannerGraphic key={stage.banner.asset} banner={stage.banner} />
        )}
      </svg>
      {stage.wheel && (
        <Wheel stage={stage} draw={draw} elapsed={elapsed} preview={preview} />
      )}
    </>
  );
}

export { enableAudio, playSound } from "./sound.ts";
