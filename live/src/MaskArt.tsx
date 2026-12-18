import {
  memo,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type Ref,
} from "react";
import type { MaskPart } from "../shared/masks.ts";
import type { Mask } from "../shared/scenario.ts";
import { maskImageReady } from "./maskFrames";

type Point = { x: number; y: number };
type Props = {
  svgRef?: Ref<SVGSVGElement>;
  mask: Mask;
  points: Point[];
  width: number;
  height: number;
  selected?: number;
  onPick?: (i: number) => void;
  onMove?: (i: number, x: number, y: number) => void;
};
type Pose = {
  anchor: Record<MaskPart["anchor"], Point>;
  roll: number;
  span: number;
  blink: boolean;
  open: boolean;
};
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const average = (a: Point, b: Point) => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
});

// Unmirrored coordinates. Anatomical left is on the viewer's right.
// Convert normalized points to source pixels before measuring rotation.
function pose({ points, width, height }: Props): Pose | null {
  if (points.length < 468 || !(width > 0 && height > 0)) return null;
  const point = (i: number) => ({
    x: points[i]?.x * width,
    y: points[i]?.y * height,
  });
  const mid = (a: number, b: number) => average(point(a), point(b));
  const gap = (a: number, b: number) => distance(point(a), point(b));
  const leftEye = mid(263, 362),
    rightEye = mid(33, 133);
  const span = gap(234, 454);
  if (!Number.isFinite(span) || span < 1 || distance(leftEye, rightEye) < 1)
    return null;
  const anchor = {
    leftEye,
    rightEye,
    eyes: average(leftEye, rightEye),
    nose: point(1),
    forehead: point(10),
    mouth: mid(61, 291),
    chin: point(152),
  };
  if (Object.values(anchor).some(({ x, y }) => !Number.isFinite(x + y)))
    return null;
  return {
    anchor,
    span,
    roll:
      (Math.atan2(leftEye.y - rightEye.y, leftEye.x - rightEye.x) * 180) /
      Math.PI,
    open: gap(13, 14) > 0.205 * gap(61, 291),
    blink:
      gap(159, 145) < 0.16 * gap(33, 133) ||
      gap(386, 374) < 0.16 * gap(263, 362),
  };
}
const ink = "#21132f";
const ivory = "#fffbea";
const mint = "#c3ffff";
const reflected = [1, -1];
const twinkle = "M0 -48Q4 -6 35 0Q4 5 0 48Q-5 5 -35 0Q-5 -6 0 -48Z";
const tall: Record<MaskPart["kind"], number> = {
  glasses: 46,
  crown: 64,
  ears: 42,
  heart: 96,
  star: 98,
  blush: 18,
  mustache: 39,
  text: 33,
  image: 100,
  visor: 42,
  whiskers: 25,
  gem: 114,
  spark: 96,
};
const Motif = memo(function Motif({ part: p }: { part: MaskPart }) {
  const c = p.color;
  switch (p.kind) {
    case "visor":
      return (
        <>
          <path
            fill={ink}
            d="M-50 -9L-43 -15Q0 -19 43 -15L50 -9 43 11Q40 15 30 16L13 18 2 11H-2L-13 18 -30 16Q-40 15 -43 11Z"
            fillOpacity=".76"
            stroke={ink}
            strokeWidth="2"
          />
          <path
            fill={c}
            d="M-49 -10L-42 -15Q0 -20 42 -15L49 -10 46 -1 39 -5 42 -10Q0 -14 -42 -10L-39 -5 -46 -1Z"
          />
          <path
            stroke={c}
            strokeWidth="1.8"
            fill="none"
            d="M-43 6L-37 12 -14 15 -4 8H4L14 15 37 12 43 6"
          />
          <path
            fill={c}
            fillOpacity=".52"
            d="M-42 -6Q0 -10 42 -6L40 0 -40 3Z"
          />
          <path
            fill={mint}
            fillOpacity=".5"
            d="M-38 -8L-26 -9 -34 9 -38 8 -40 0ZM-23 -9L-19 -9 -29 10 -32 10ZM17 -9L33 -8 19 11 14 12 8 7Z"
          />
          <path
            stroke={ivory}
            strokeWidth="1"
            fill="none"
            d="M-41 -12Q-21 -15 -3 -15M18 -3L10 6M-24 0L-29 9"
          />
          <path
            stroke={ink}
            strokeWidth="1.4"
            d="M40 -14L37 -10M36 -15L33 -11M32 -15L29 -11"
          />
        </>
      );
    case "glasses":
      return (
        <>
          <path
            d="M-47 -7L-50 -11 -49 -15 -37 -14M47 -7L50 -11 49 -15 37 -14M-9 -5Q0 -10 9 -5"
            fill="none"
            stroke={ink}
            strokeWidth="6"
          />
          <path
            d="M-10 -5Q0 -10 10 -5"
            fill="none"
            stroke={c}
            strokeWidth="3.5"
          />
          {reflected.map((side) => (
            <g key={side} transform={`scale(${side} 1)`}>
              <path
                d="M5 -8Q5 -15 21 -15L31 -15Q46 -15 44 -4L42 9Q41 18 27 18L20 18Q10 18 8 9Z"
                fill={ink}
                stroke={ink}
                strokeWidth="6"
                fillOpacity=".72"
              />
              <path
                d="M5 -9Q5 -16 21 -16H31Q46 -16 44 -5L42 8Q41 17 27 17H20Q10 17 8 8Z"
                fill="none"
                stroke={c}
                strokeWidth="4"
              />
              <path
                d="M10 -12Q14 -15 31 -14"
                fill="none"
                stroke={ivory}
                strokeWidth="1.2"
              />
              <circle cx="44" cy="-10" r="1.15" fill={ivory} />
              <path
                fill={mint}
                fillOpacity=".53"
                d="M17 -12H25L12 5 11 -4ZM29 -12H33L15 10 13 8Z"
              />
            </g>
          ))}
        </>
      );
    case "ears":
      return (
        <>
          {reflected.map((side) => (
            <g key={side} transform={`scale(${side} 1)`}>
              <path
                d="M10 4Q29 -20 45 -21Q52 -22 45 21Q32 6 10 4Z"
                fill={c}
                stroke={ink}
                strokeWidth="3"
              />
              <path d="M21 2Q35 -14 43 -16L40 11Q31 3 21 2" fill="#ff91b6" />
              <path d="M31 0L41 -11 39 3Z" fill="#d74e81" />
              <path d="M12 5L18 0 19 4 25 -2 23 5 31 2 25 10Z" fill={c} />
              <path d="M25 -9L32 -13" stroke={ivory} strokeWidth="1.5" />
            </g>
          ))}
        </>
      );
    case "crown":
      return (
        <>
          <path
            d="M-48 -17L-23 -3 0 -30 22 -3 48 -17 38 25Q0 32 -38 25Z"
            fill={c}
            stroke={ink}
            strokeWidth="4"
          />
          <path
            d="M-46 -14L-25 16 -36 14ZM-20 -2L0 -29 0 13ZM46 -14L41 6 20 15Z"
            fill={ivory}
            opacity=".72"
          />
          <path
            d="M0 -28L16 13 0 16ZM45 -13L37 22 17 23Z"
            fill={ink}
            opacity=".24"
          />
          <path
            d="M-40 14Q0 6 40 14L38 25Q0 18 -38 25Z"
            stroke={ink}
            strokeWidth="3"
            fill={c}
          />
          <path d="M-32 18Q-22 16 -10 16" stroke={ivory} strokeWidth="2.5" />
          <path
            d="M0 -12L8 0 0 10 -8 0Z"
            fill="#f6536c"
            stroke={ink}
            strokeWidth="2.8"
          />
          {[-46, 0, 46].map((x) => (
            <circle
              key={x}
              cx={x}
              cy={x === 0 ? -29 : -17}
              r="4.3"
              stroke={ink}
              strokeWidth="2.2"
              fill={c}
            />
          ))}
        </>
      );
    case "heart":
      return (
        <>
          <path
            d="M0 -23C13 -57 58 -39 45 -6Q37 17 0 45Q-37 17 -45 -6C-58 -39 -13 -57 0 -23Z"
            fill={c}
            stroke={ink}
            strokeWidth="5"
          />
          <path
            d="M-34 -12Q-35 -22 -23 -25"
            fill="none"
            stroke={ivory}
            strokeWidth="7"
          />
          <path d="M34 -3Q32 8 0 34Q31 1 36 -20Z" opacity=".27" fill={ink} />
        </>
      );
    case "star":
      return (
        <>
          <path
            d="M0 -46L15 -15 47 -10 24 13 29 44 0 29 -29 44 -24 13 -47 -10 -15 -15Z"
            stroke={ink}
            strokeWidth="5"
            fill={c}
          />
          <path
            d="M0 -39L0 1 -12 -13ZM-36 -8L0 1 -21 10ZM0 1L12 -11 38 -8ZM0 1L22 15 25 36Z"
            fill={ivory}
            opacity=".74"
          />
        </>
      );
    case "spark":
      return (
        <>
          <path d={twinkle} fill={c} stroke={ink} strokeWidth="4" />
          <path
            d={twinkle}
            transform="translate(34 -27) scale(.41)"
            fill={ivory}
          />
          <path d={twinkle} transform="translate(-36 24) scale(.32)" fill={c} />
        </>
      );
    case "blush":
      return (
        <g fill={c} stroke="none">
          {reflected.map((side) => (
            <g key={side} transform={`scale(${side} 1)`}>
              <ellipse cx="36" rx="14" ry="7.5" opacity=".45" />
              <path
                stroke={c}
                strokeWidth="2.4"
                d="M30 2L33 -3M35 3L38 -2M40 3L43 -2"
              />
            </g>
          ))}
        </g>
      );
    case "mustache":
      return (
        <>
          {reflected.map((side) => (
            <g key={side} transform={`scale(${side} 1)`}>
              <path
                d="M-2 2Q0 -18 21 -7C46 6 44 -17 42 -18C63 9 28 30 -2 2Z"
                fill={c}
                stroke={ink}
                strokeWidth="2.2"
              />
              <path
                d="M11 -5Q35 8 42 -1Q36 14 11 -5"
                fill={ivory}
                opacity=".48"
              />
            </g>
          ))}
        </>
      );
    case "whiskers":
      return (
        <>
          <path
            d="M-7 -4C-8 -8 8 -8 7 -4L2 1Q0 3 -2 1Z"
            fill="#ff91ad"
            stroke={c}
            strokeWidth="2"
          />
          <path d="M0 1V5" stroke={c} strokeWidth="2" />
          {reflected.map((side) => (
            <g
              key={side}
              transform={`scale(${side} 1)`}
              fill="none"
              stroke={c}
              strokeWidth="1.7"
            >
              <path d="M0 5Q5 11 10 4M19 0L49 -9M19 4L48 7M21 2L47 0" />
              <circle cx="13" cy="0" r=".55" />
              <circle cx="16" cy="3" r=".55" />
              <circle cx="16" cy="-2" r=".55" />
            </g>
          ))}
        </>
      );
    case "gem":
      return (
        <>
          <path
            d="M0 -55L43 0 0 55 -43 0Z"
            fill={c}
            stroke={ink}
            strokeWidth="6"
          />
          <path d="M0 -50L0 50 -38 0Z" fill={ivory} opacity=".48" />
          <path d="M0 -50L0 22 38 0Z" fill={ink} opacity=".32" />
          <path d="M0 -45L-32 0 0 -12Z" fill={ivory} />
        </>
      );
    case "image":
      return p.asset ? (
        <image
          key={p.asset}
          onLoad={(event) => maskImageReady(event.currentTarget, true)}
          onError={(event) => maskImageReady(event.currentTarget, false)}
          x="-50"
          y="-50"
          width="100"
          height="100"
          href={`/api/media/${p.asset}`}
          preserveAspectRatio="xMidYMid meet"
        />
      ) : null;
    case "text": {
      const title = p.text || "LIVE";
      return (
        <text
          textAnchor="middle"
          dominantBaseline="central"
          fill={c}
          stroke={ink}
          strokeWidth="4"
          paintOrder="stroke"
          fontFamily="var(--font, sans-serif)"
          fontWeight="900"
          fontSize={Math.min(31, 154 / Array.from(title).length)}
          textLength={Math.min(96, 19 * Array.from(title).length)}
          lengthAdjust="spacingAndGlyphs"
          y="-1"
        >
          {title}
        </text>
      );
    }
  }
});

function bounded(v: number) {
  return Math.max(-2, Math.min(2, Math.round(v * 1000) / 1000));
}
function localPoint(event: PointerEvent<SVGGElement>) {
  // The parent frame already accounts for camera roll and source aspect ratio.
  const transform = event.currentTarget.parentElement;
  if (!(transform instanceof SVGGraphicsElement)) return;
  const matrix = transform.getScreenCTM();
  if (!matrix) return;
  const pt = new DOMPoint(event.clientX, event.clientY).matrixTransform(
    matrix.inverse(),
  );
  if (Number.isFinite(pt.x + pt.y)) return pt;
}
export function MaskArt(props: Props) {
  const { mask, width, height, selected, onPick, onMove } = props;
  const drag = useRef<{
    id: number;
    index: number;
    x: number;
    y: number;
  } | null>(null);
  const face = pose(props);
  // Keep the reaction visible briefly after reopening the eyes.
  const [blinkHold, setBlinkHold] = useState(false);
  const blink = Boolean(face?.blink);
  useEffect(() => {
    if (blink) {
      setBlinkHold(true);
      return;
    }
    if (blinkHold) {
      const timer = setTimeout(() => setBlinkHold(false), 350);
      return () => clearTimeout(timer);
    }
  }, [blink, blinkHold]);
  if (!face) return null;
  return (
    <svg
      ref={props.svgRef}
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      height="100%"
      aria-hidden={!onPick}
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: "none",
        overflow: "hidden",
      }}
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <title>Face mask</title>
      {mask.parts.map((part, index) => {
        const anchor = face.anchor[part.anchor];
        const active = selected === index && Boolean(onPick);
        const show =
          !part.trigger ||
          part.trigger === "always" ||
          face[part.trigger] ||
          (part.trigger === "blink" && blinkHold);
        if (!show && !active) return null;
        const half = tall[part.kind] / 2;
        return (
          <g
            // biome-ignore lint/suspicious/noArrayIndexKey: Ordered layer slots keep pointer capture while masks move.
            key={index}
            transform={`translate(${anchor.x} ${anchor.y}) rotate(${face.roll}) scale(${face.span})`}
          >
            <g
              transform={`translate(${part.x} ${part.y}) rotate(${part.rotation}) scale(${part.size / 100})`}
              {...(onPick
                ? {
                    role: "button" as const,
                    tabIndex: 0,
                    "aria-label": `Mask piece ${index + 1}, ${part.kind}`,
                    "aria-pressed": active,
                    style: {
                      cursor: "grab",
                      touchAction: "none",
                      pointerEvents: "visiblePainted" as const,
                    },
                    onPointerDown: (e: PointerEvent<SVGGElement>) => {
                      if (e.button !== 0 || !e.isPrimary) return;
                      const p = localPoint(e);
                      if (!p) return;
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      drag.current = {
                        id: e.pointerId,
                        index,
                        x: p.x - part.x,
                        y: p.y - part.y,
                      };
                      onPick(index);
                    },
                    onPointerMove: (e: PointerEvent<SVGGElement>) => {
                      const d = drag.current;
                      if (
                        !d ||
                        d.id !== e.pointerId ||
                        d.index !== index ||
                        !onMove
                      )
                        return;
                      const p = localPoint(e);
                      if (p)
                        onMove(index, bounded(p.x - d.x), bounded(p.y - d.y));
                    },
                    onLostPointerCapture: () => {
                      drag.current = null;
                    },
                    onKeyDown: (e) => {
                      const unit = e.shiftKey ? 0.05 : 0.01;
                      const x =
                        e.key === "ArrowLeft"
                          ? -unit
                          : e.key === "ArrowRight"
                            ? unit
                            : 0;
                      const y =
                        e.key === "ArrowUp"
                          ? -unit
                          : e.key === "ArrowDown"
                            ? unit
                            : 0;
                      if (!x && !y && e.key !== "Enter" && e.key !== " ")
                        return;
                      e.preventDefault();
                      e.stopPropagation();
                      onPick(index);
                      if (x || y)
                        onMove?.(
                          index,
                          bounded(part.x + x),
                          bounded(part.y + y),
                        );
                    },
                  }
                : {})}
            >
              <g
                opacity={show ? 1 : 0.42}
                data-mask-piece={show ? part.kind : undefined}
              >
                <Motif part={part} />
              </g>
              {active && (
                <rect
                  x="-52"
                  y={-half - 2}
                  width="104"
                  height={half * 2 + 4}
                  fill="transparent"
                  stroke="#fff"
                  vectorEffect="non-scaling-stroke"
                  strokeWidth="1.5"
                  strokeDasharray="5 3"
                  pointerEvents="all"
                />
              )}
            </g>
          </g>
        );
      })}
    </svg>
  );
}
