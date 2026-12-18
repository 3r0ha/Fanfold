import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Dices, Focus, Square } from "lucide-react";
import type { Stage, WheelSettings } from "../shared/scenario.ts";
import { clipped, defaultWheel, wheelPose } from "../shared/wheel.ts";
import "./wheel.css";
export { defaultWheel };

const motionQuery = "(prefers-reduced-motion: reduce)";
function subscribe(listener: () => void) {
  const prefs = window.matchMedia(motionQuery);
  prefs.addEventListener("change", listener);
  return () => prefs.removeEventListener("change", listener);
}
function reduced() {
  return window.matchMedia(motionQuery).matches;
}

function luminance(hex: string) {
  const rgb = [1, 3, 5].map(
    (i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255,
  );
  return rgb.reduce(
    (sum, c, i) =>
      sum +
      [0.2126, 0.7152, 0.0722][i] *
        (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4),
    0,
  );
}
function contrast(color: string, ink: string) {
  const bg = luminance(color),
    cut = luminance(ink);
  if ((Math.max(bg, cut) + 0.05) / (Math.min(bg, cut) + 0.05) >= 4.5)
    return ink;
  return bg > 0.179 ? "#0B0811" : "#FFFFFF";
}

function lines(label: string) {
  const words = label.trim().split(/\s+/);
  if (words.length < 2 || Array.from(label).length <= 9) return [label];
  const split = words
    .slice(1)
    .map((_, i) => [
      words.slice(0, i + 1).join(" "),
      words.slice(i + 1).join(" "),
    ]);
  return split.sort(
    ([a, b], [c, d]) =>
      Math.abs(a.length - b.length) - Math.abs(c.length - d.length),
  )[0];
}
function Label({ label, count }: { label: string; count: number }) {
  const rows = lines(label);
  const width = count === 5 ? 306 : count === 4 ? 375 : 427;
  const lengths = rows.map((row) =>
    Array.from(row).reduce(
      (sum, ch) =>
        sum +
        (/[\sijlI'.,]/u.test(ch)
          ? 0.31
          : /[mwMW@]|[^\p{Script=Latin}\p{Nd}]/u.test(ch)
            ? 0.96
            : 0.65),
      0,
    ),
  );
  const size = Math.min(
    rows.length > 1 ? 62 : 70,
    width / Math.max(...lengths),
  );
  return (
    <text
      textAnchor="middle"
      fontSize={size}
      fontWeight={850}
      letterSpacing="-.035em"
    >
      {rows.map((row, i) => (
        <tspan
          key={i ? "last" : "first"}
          x={0}
          y={-270 + size * (0.32 + i - (rows.length - 1) / 2)}
          textLength={Math.min(width, lengths[i] * size)}
          lengthAdjust="spacingAndGlyphs"
        >
          {row}
        </tspan>
      ))}
    </text>
  );
}
const Face = memo(function Face({
  wheel,
  choices,
  landed,
}: {
  wheel: WheelSettings;
  choices: Stage["choices"];
  landed?: number;
}) {
  const count = choices.length,
    sector = 360 / count;
  const rad = Math.PI / count;
  const x = 430 * Math.sin(rad),
    y = -430 * Math.cos(rad);
  const path = "M0 0 L" + -x + " " + y + " A430 430 0 0 1 " + x + " " + y + "Z";
  return (
    <>
      {choices.map(({ label }, i) => {
        const fill = wheel.colors[i % wheel.colors.length];
        const chosen = landed === i;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: The sector angle identifies this fixed slot even if its label changes.
          <g key={sector * i} transform={`rotate(${i * sector})`}>
            <path
              d={path}
              fill={fill}
              stroke={wheel.ink}
              strokeWidth={10}
              strokeLinejoin="round"
            />
            <g fill={contrast(fill, wheel.ink)}>
              <Label label={label} count={count} />
              <path d="M-19 -396L0 -375L19 -396M-8 -156L0 -165L8 -156L0 -147Z" />
            </g>
            {landed !== undefined && !chosen && (
              <path d={path} fill="#130935" opacity={0.32} />
            )}
            {chosen && (
              <path d={path} fill="none" stroke="#fff" strokeWidth={7} />
            )}
            <g transform={`rotate(${sector / 2})`}>
              <circle cy={-425} r={20} fill={wheel.ink} />
              <circle cy={-425} r={11} fill="#fffdf3" />
            </g>
          </g>
        );
      })}
    </>
  );
});

type WheelProps = {
  stage: Stage;
  draw?: number;
  elapsed: number;
  preview: boolean;
};
export function Wheel(props: WheelProps) {
  const { stage } = props;
  if (stage.mode !== "random" || !stage.wheel || stage.choices.length < 2)
    return null;
  return <Spinner {...props} wheel={stage.wheel} />;
}
function Spinner({
  stage,
  draw = 0,
  elapsed,
  preview,
  wheel,
}: WheelProps & { wheel: WheelSettings }) {
  const reduce = useSyncExternalStore(subscribe, reduced, () => true);
  const { angle, winner, settled, kick } = wheelPose(
    stage.choices.length,
    draw,
    wheel.turns,
    stage.seconds,
    elapsed,
    reduce,
  );
  const bright = contrast(wheel.ink, "#FFFDF5");
  const accent = settled ? wheel.colors[winner % wheel.colors.length] : bright;
  return (
    <svg
      className="fw-wheel"
      viewBox="0 0 1600 900"
      role="img"
      aria-label={
        settled
          ? "Selected path · " + stage.choices[winner].label
          : preview
            ? "Wheel preview"
            : "Choosing the next path"
      }
    >
      <g
        transform={`translate(${wheel.x * 16} ${wheel.y * 9}) scale(${wheel.size * 0.016})`}
      >
        <circle
          cy={13}
          r={464}
          fill={wheel.ink}
          stroke={bright}
          strokeWidth={9}
        />
        <circle r={464} fill={wheel.ink} stroke={bright} strokeWidth={9} />
        <circle
          r={448}
          fill="none"
          stroke={bright}
          strokeWidth={6}
          strokeDasharray="1 22.46"
          strokeLinecap="round"
        />
        <g
          style={{
            transform: `rotate(${angle}deg)`,
            transition:
              !preview && !settled && elapsed > 0 && !reduce
                ? "transform 80ms linear"
                : "none",
          }}
        >
          <Face
            wheel={wheel}
            choices={stage.choices}
            landed={settled ? winner : undefined}
          />
        </g>
        <circle r={107} fill={wheel.ink} stroke={bright} strokeWidth={6} />
        <circle
          r={90}
          fill="none"
          stroke={bright}
          strokeOpacity={0.6}
          strokeWidth={3}
        />
        <path
          d="M0 -70Q10 -10 70 0Q10 10 0 70Q-10 10 -70 0Q-10 -10 0 -70Z"
          fill={accent}
          stroke={bright}
          strokeWidth={3}
        />
        <g transform={`rotate(${kick} 0 -488)`}>
          <path
            d="M-51 -474A53 53 0 1 1 51 -474L0 -389Z"
            fill={wheel.ink}
            stroke={bright}
            strokeWidth={9}
            strokeLinejoin="round"
          />
          <circle
            r={20}
            cy={-489}
            fill={accent}
            stroke={bright}
            strokeWidth={4}
          />
        </g>
      </g>
    </svg>
  );
}

const palettes = [
  { name: "Orchid", colors: defaultWheel.colors, ink: defaultWheel.ink },
  {
    name: "Fjord",
    colors: ["#E2FCFF", "#119CDD", "#C5CCFF", "#015684", "#60E6D7"],
    ink: "#09243C",
  },
  {
    name: "Dusk",
    colors: ["#FEAE67", "#8B3051", "#FFE8B4", "#F25361", "#F8A9DB"],
    ink: "#371734",
  },
  {
    name: "Film",
    colors: ["#FFFDF4", "#564E52", "#D9D4C0", "#2F2D2A", "#ADC6C8"],
    ink: "#151313",
  },
];
function WheelSample({ stage }: { stage: Stage }) {
  const [spin, setSpin] = useState<{ draw: number; start: number }>();
  const [elapsed, time] = useState(0);
  const seconds = 3;
  const sample = useMemo(
    () => ({
      ...stage,
      seconds,
      wheel: { ...defaultWheel, ...stage.wheel, x: 50, y: 51, size: 50 },
    }),
    [stage],
  );
  const done = elapsed >= seconds * 0.78;
  const active = !!spin && !done;
  useEffect(() => {
    if (!spin) return;
    const start = spin.start;
    let raf = 0;
    function frame(now: number) {
      const elapsed = Math.max(0, (now - start) / 1000);
      time(elapsed);
      if (elapsed < seconds * 0.78) raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [spin]);
  return (
    <div className="fw-sample">
      <div>
        <Wheel
          stage={sample}
          draw={spin?.draw}
          elapsed={elapsed}
          preview={true}
        />
      </div>
      <div>
        <button
          type="button"
          className="btn"
          onClick={() => {
            time(0);
            setSpin(
              active
                ? undefined
                : { start: performance.now(), draw: Math.random() },
            );
          }}
        >
          {active ? <Square size={14} /> : <Dices size={16} />}
          {active ? "Stop" : "Test spin"}
        </button>
        <p role="status">
          {spin && done
            ? stage.choices[Math.floor(spin.draw * stage.choices.length)]?.label
            : "Sample only"}
        </p>
      </div>
    </div>
  );
}

export function WheelEditor({
  stage,
  onChange,
}: {
  stage: Stage;
  onChange: (s: Stage) => void;
}) {
  const last = useRef<{ id: string; value: WheelSettings } | undefined>(
    undefined,
  );
  const wheel = stage.wheel;
  if (stage.mode !== "random") return null;
  const patch = (delta: Partial<WheelSettings>) =>
    onChange({ ...stage, wheel: { ...defaultWheel, ...wheel, ...delta } });
  return (
    <section className="fw-editor" aria-label="Wheel settings">
      <label className="fw-enable">
        <input
          type="checkbox"
          checked={!!wheel}
          onChange={() => {
            if (wheel) {
              last.current = { id: stage.id, value: wheel };
              onChange({ ...stage, wheel: undefined });
            } else
              patch(
                last.current?.id === stage.id
                  ? last.current.value
                  : defaultWheel,
              );
          }}
        />
        Show a spinning wheel
      </label>
      {wheel && (
        <>
          <p>Each path gets an equal slice. Edit labels in Paths.</p>
          <WheelSample stage={stage} />
          <div className="fw-palettes">
            {palettes.map(({ name, colors, ink }) => (
              <button
                type="button"
                key={name}
                title={name}
                aria-label={name + " palette"}
                aria-pressed={
                  ink === wheel.ink && wheel.colors.join() === colors.join()
                }
                onClick={() => patch({ colors, ink })}
              >
                {colors.map((c) => (
                  <i key={c} style={{ background: c }} />
                ))}
              </button>
            ))}
          </div>
          <div className="fw-swatches">
            {stage.choices.map(({ label }, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: Swatches edit fixed palette slots. Paths may have duplicate labels.
              <label title={label} key={"slice-" + (i + 1)}>
                <input
                  type="color"
                  aria-label={"Slice " + (i + 1) + " color"}
                  value={wheel.colors[i % wheel.colors.length]}
                  onChange={(event) => {
                    const colors = Array.from(
                      {
                        length: Math.max(
                          stage.choices.length,
                          wheel.colors.length,
                        ),
                      },
                      (_, index) =>
                        index === i
                          ? event.target.value
                          : wheel.colors[index % wheel.colors.length],
                    );
                    patch({ colors });
                  }}
                />
                {i + 1}
              </label>
            ))}
            <label>
              <input
                type="color"
                aria-label="Wheel frame color"
                value={wheel.ink}
                onChange={(event) => patch({ ink: event.target.value })}
              />
              Rim
            </label>
          </div>
          {(
            [
              ["size", "Diameter", 12, 80],
              ["x", "Horizontal", 0, 100],
              ["y", "Vertical", 0, 100],
              ["turns", "Turns", 1, 10],
            ] as const
          ).map(([field, name, min, max]) => (
            <label key={field} className="fw-range">
              {name}
              <input
                type="range"
                min={min}
                max={max}
                value={wheel[field]}
                onChange={(event) =>
                  patch({ [field]: event.target.valueAsNumber })
                }
              />
              <span>
                {wheel[field]}
                {field !== "turns" && "%"}
              </span>
            </label>
          ))}
          {clipped(wheel) && (
            <div className="fi-line">
              <p>Part of the wheel is off stage.</p>
              <button
                className="fi-action"
                type="button"
                onClick={() =>
                  patch({ x: 50, y: 51, size: Math.min(wheel.size, 49) })
                }
              >
                <Focus size={14} />
                Fit
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
