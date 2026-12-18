import {
  type ComponentType,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ChevronDown,
  ImagePlus,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import {
  type AlertDesign,
  alertBounds,
  alertDesignPresets,
  resolveAlertDesign,
  studioAlert,
} from "../shared/alertDesign.ts";
import { alertSettings, alertVariant } from "../shared/alerts.ts";
import type { Page, RequestInput } from "../shared/channel.ts";
import type { Stage } from "../shared/scenario.ts";
import { Art } from "./Art";
import { LayerImage } from "./LayerImage";
import { messageStage } from "./requestReview";
import "./alert-designer.css";

type Common = {
  page: Page;
  item: Page["offers"][number];
  edit: (patch: Partial<Page>, group?: string) => void;
};
type Controls = Common & {
  fonts: Record<Page["font"], [string, string]>;
  ColorInput: ComponentType<{
    name: string;
    value: string;
    apply: (hex: string) => void;
  }>;
  sound: ReactNode;
  artwork: ReactNode;
};
type Point = { x: number; y: number };

function update(page: Page, patch: AlertDesign): Partial<Page> {
  const alerts = alertSettings(page);
  return {
    alerts: {
      ...alerts,
      design: { ...(alerts.design ?? studioAlert), ...patch },
    },
  };
}

function sampleStage(
  page: Page,
  name: string,
  message: string,
  amount: number,
) {
  // A creator may audition alerts on either side of a threshold before
  // changing their minimum or enabling messages. Never mutate the live offer.
  const offers = page.offers.map((offer) =>
    offer.kind === "message" ? { ...offer, enabled: true, amount } : offer,
  );
  return messageStage({ ...page, offers }, name, message, amount, false);
}

function Graphic({ stage, at }: { stage: Stage; at: number }) {
  return (
    <Art
      stage={stage}
      count={0}
      score={0}
      elapsed={at}
      remaining={Math.max(0, stage.seconds - at)}
      preview={false}
      scrub
    />
  );
}

export function AlertSample({
  page,
  input,
}: {
  page: Page;
  input: RequestInput;
}) {
  const stage = sampleStage(page, input.name, input.message, input.amount);
  return stage ? (
    <div
      className="ad-sample"
      role="img"
      aria-label={input.name + " · " + input.message}
    >
      <Graphic stage={stage} at={0.75} />
    </div>
  ) : (
    <p>Finish your page details to preview the message.</p>
  );
}

function Range({
  label,
  min,
  max,
  value,
  apply,
  unit = "",
  step = 1,
}: {
  label: string;
  min: number;
  max: number;
  value: number;
  apply: (n: number) => void;
  unit?: string;
  step?: number;
}) {
  return (
    <label className="pd-label">
      <span>
        {label}
        <small>
          {value}
          {unit}
        </small>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        aria-valuetext={value + unit}
        onChange={(e) => apply(Number(e.currentTarget.value))}
      />
    </label>
  );
}

function Group({
  title,
  summary,
  children,
  open,
}: {
  title: string;
  summary: string;
  children: ReactNode;
  open?: boolean;
}) {
  return (
    <details className="ad-group" open={open}>
      <summary>
        <b>{title}</b>
        <span>{summary}</span>
        <ChevronDown size={16} aria-hidden />
      </summary>
      <div className="ad-body">{children}</div>
    </details>
  );
}

const shapes = {
  panel: "Panel",
  ticket: "Ticket",
  pill: "Pill",
  clear: "No background",
};
const icons = {
  heart: "Heart",
  star: "Star",
  diamond: "Diamond",
  none: "None",
  image: "My image",
};
const positions = [
  ["Top left", "Top", "Top right"],
  ["Left", "Center", "Right"],
  ["Bottom left", "Bottom", "Bottom right"],
];

export function AlertControls({
  page,
  item,
  edit,
  ColorInput,
  fonts,
  sound,
  artwork,
}: Controls) {
  const settings = alertSettings(page);
  const design = resolveAlertDesign(page);
  const [upload, showUpload] = useState(false);
  const bounds = alertBounds(design);
  const transparent = design.shape === "clear" || !design.opacity;
  function set(patch: AlertDesign, group?: string) {
    edit(update(page, patch), group && "alert-" + group);
  }
  function apply(design?: AlertDesign) {
    edit({ alerts: { ...settings, design } });
  }
  function color(
    key: "background" | "outline" | "accent" | "ink",
    label: string,
  ) {
    return (
      <ColorInput
        name={label}
        value={design[key]}
        apply={(value) => set({ [key]: value }, key)}
      />
    );
  }
  return (
    <div className="ad-controls">
      <div className="ad-title">
        <h3>Message alert</h3>
        <button
          type="button"
          className="pd-link"
          disabled={!settings.design}
          onClick={() => apply()}
        >
          <RotateCcw size={14} /> Original
        </button>
      </div>
      {!item.enabled && (
        <p className="pd-warning">
          Messages are hidden. Enable them in Requests when ready.
        </p>
      )}
      <fieldset className="ad-presets" aria-label="Alert styles">
        {alertDesignPresets.map(({ name, design: style }) => {
          const selected =
            (!settings.design && style === studioAlert) ||
            (Object.entries(style).every(
              ([key, value]) => design[key as keyof AlertDesign] === value,
            ) &&
              Object.keys(settings.design ?? {}).every((key) =>
                Object.hasOwn(style, key),
              ));
          return (
            <button
              type="button"
              key={name}
              aria-pressed={selected}
              onClick={() => apply(style)}
            >
              <span
                style={{
                  fontFamily: fonts[style.font ?? page.font][1],
                  fontWeight: style.weight,
                  color: style.ink,
                  backgroundColor: style.background ?? style.outline,
                }}
              >
                Aa
                <i style={{ backgroundColor: style.accent }} />
              </span>
              {name}
            </button>
          );
        })}
      </fieldset>
      <Range
        label="Alert width"
        min={32}
        max={96}
        value={design.width}
        unit="%"
        apply={(width) => set({ width }, "width")}
      />
      <Group title="Card" summary={shapes[design.shape]} open>
        <fieldset className="ad-shapes" aria-label="Card shape">
          {Object.entries(shapes).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={design.shape === key}
              onClick={() => set({ shape: key as AlertDesign["shape"] })}
            >
              {label}
            </button>
          ))}
        </fieldset>
        <div className="pd-pair">
          {color("ink", "Message")}
          {color("accent", "Accent")}
        </div>
        {design.shape !== "clear" && (
          <div className="pd-pair">
            {color("background", "Background")}
            <Range
              label="Opacity"
              min={0}
              max={100}
              unit="%"
              value={Math.round(design.opacity * 100)}
              apply={(value) => set({ opacity: value / 100 }, "opacity")}
            />
          </div>
        )}
        {!transparent && design.shape !== "pill" && (
          <Range
            label="Corners"
            min={0}
            max={50}
            value={design.radius}
            unit="%"
            apply={(radius) => set({ radius }, "radius")}
          />
        )}
        <div className="pd-pair">
          <Range
            label={transparent ? "Text stroke" : "Border"}
            min={0}
            max={10}
            value={design.border}
            apply={(border) => set({ border }, "border")}
          />
          {!!design.border &&
            color("outline", transparent ? "Stroke color" : "Border color")}
        </div>
        <p>
          {transparent
            ? "Try a text stroke to keep words visible over moving footage."
            : "Fanfold adjusts contrast on solid cards to help viewers read the message."}
        </p>
      </Group>
      <Group title="Lettering" summary={fonts[design.font][0]}>
        <label className="pd-label">
          Typeface
          <select
            value={design.font}
            style={{ fontFamily: fonts[design.font][1] }}
            onChange={(e) => set({ font: e.target.value as Page["font"] })}
          >
            {Object.entries(fonts).map(([id, [label, family]]) => (
              <option key={id} value={id} style={{ fontFamily: family }}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <Range
          label="Type size"
          min={60}
          max={150}
          value={design.fontSize}
          unit="%"
          apply={(fontSize) => set({ fontSize }, "fontSize")}
        />
        <Range
          label="Weight"
          min={300}
          max={900}
          step={10}
          value={design.weight}
          apply={(weight) => set({ weight }, "weight")}
        />
        <p>Long messages shrink to fit the frame. Check one in the preview.</p>
      </Group>
      <Group title="Image & motion" summary={icons[design.icon]}>
        <label className="pd-label">
          Emblem
          <select
            value={design.icon}
            onChange={(event) => {
              const icon = event.target.value as AlertDesign["icon"];
              if (icon === "image" && !design.asset) showUpload(true);
              else set({ icon });
            }}
          >
            {Object.entries(icons).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="ad-upload">
          <button
            type="button"
            className="btn"
            onClick={() => showUpload(true)}
          >
            {design.asset ? (
              <img src={"/api/media/" + design.asset} alt="" />
            ) : (
              <ImagePlus size={17} />
            )}
            {design.asset ? "Replace image" : "Upload image"}
          </button>
          {design.asset && (
            <button
              type="button"
              className="icon-btn"
              aria-label="Remove alert image"
              onClick={() =>
                set({
                  asset: undefined,
                  icon: design.icon === "image" ? "none" : design.icon,
                })
              }
            >
              <X size={17} />
            </button>
          )}
        </div>
        {design.icon !== "none" && (
          <Range
            label="Emblem size"
            min={40}
            max={100}
            unit="%"
            value={design.iconSize}
            apply={(iconSize) => set({ iconSize }, "iconSize")}
          />
        )}
        {design.icon !== "none" && (
          <label className="pd-label">
            Emblem motion
            <select
              value={design.motion}
              onChange={(e) =>
                set({ motion: e.target.value as AlertDesign["motion"] })
              }
            >
              <option value="still">Still</option>
              <option value="float">Float</option>
              <option value="pulse">Pulse</option>
              <option value="pop">Pop in</option>
              <option value="spin">Spin</option>
            </select>
          </label>
        )}
        {artwork}
      </Group>
      <Group
        title="Position"
        summary={
          Math.round(bounds.x) + "% across · " + Math.round(bounds.y) + "% down"
        }
      >
        <fieldset className="ad-position" aria-label="Place alert">
          {positions.flatMap((row, i) =>
            row.map((position, j) => {
              const point = { x: j * 50, y: i * 50 };
              const corner = alertBounds({ ...point, width: design.width });
              return (
                <button
                  type="button"
                  key={position}
                  title={position}
                  aria-label={position}
                  aria-pressed={bounds.x === corner.x && bounds.y === corner.y}
                  onClick={() => set(point)}
                >
                  <i />
                </button>
              );
            }),
          )}
        </fieldset>
        <p>
          Drag the alert in the preview or adjust the center here. The whole
          card stays inside the frame.
        </p>
        <Range
          label="Horizontal position"
          min={Math.floor(design.width / 2) + 1}
          max={99 - Math.floor(design.width / 2)}
          value={Math.round(bounds.x)}
          unit="%"
          apply={(x) => set({ x }, "x")}
        />
        <Range
          label="Vertical position"
          min={Math.floor(bounds.height / 2) + 1}
          max={99 - Math.floor(bounds.height / 2)}
          value={Math.round(bounds.y)}
          unit="%"
          apply={(y) => set({ y }, "y")}
        />
      </Group>
      <Group
        title="Voice & sound"
        summary={settings.voice === "off" ? "Voice off" : "Voice on"}
      >
        {sound}
      </Group>
      {upload && (
        <LayerImage
          replace={!!design.asset}
          close={() => showUpload(false)}
          apply={(asset) => {
            set({ asset, icon: "image" });
            showUpload(false);
          }}
        />
      )}
    </div>
  );
}

type Canvas = Common & { busy: boolean; focus: boolean; toggle: () => void };
const sample = {
  name: "Mira",
  message: "Thanks for the stream! One more round?",
};
const scenes = {
  camera: "Webcam",
  dark: "Dark",
  light: "Light",
  grid: "Transparent",
};
const arrows: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};
const clamp = (n: number) => Math.round(Math.max(0, Math.min(100, n)));

export function AlertCanvas({ page, item, edit, focus, toggle, busy }: Canvas) {
  const [name, rename] = useState(sample.name);
  const [message, write] = useState(sample.message);
  const [amount, offer] = useState(item.amount);
  const [scene, choose] = useState<keyof typeof scenes>("camera");
  const [at, seek] = useState(0.75);
  const [playing, play] = useState(false);
  const [moving, move] = useState<Point>();
  const drag = useRef<{ id: number; pointer: Point; center: Point }>(undefined);
  const design = resolveAlertDesign(page);
  const shown = useMemo(
    () => (moving ? { ...page, ...update(page, moving) } : page),
    [page, moving],
  );
  const bounds = alertBounds(resolveAlertDesign(shown));
  const price = item.amount === 0 ? 0 : Math.max(item.amount, amount);
  const settings = alertSettings(page);
  const variant = alertVariant(page, { kind: "message", amount: price });
  const stage = useMemo(
    () =>
      sampleStage(
        shown,
        name.trim() || sample.name,
        message.trim() || sample.message,
        price,
      ),
    [shown, name, message, price],
  );
  const last = item.seconds - 0.01;
  const time = Math.min(at, last);
  const started = useRef(0);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const start = performance.now() - started.current * 1000;
    function tick(now: number) {
      const t = Math.max(0, (now - start) / 1000);
      seek(Math.min(last, t));
      if (t >= last) play(false);
      else frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, last]);

  function position(e: PointerEvent<HTMLButtonElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.x) * 100) / rect.width,
      y: ((e.clientY - rect.y) * 100) / rect.height,
    };
  }
  function locate(e: PointerEvent<HTMLButtonElement>) {
    const origin = drag.current;
    if (!origin || origin.id !== e.pointerId) return;
    const next = position(e);
    const x = next.x - origin.pointer.x;
    const y = next.y - origin.pointer.y;
    if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) return;
    return { x: clamp(origin.center.x + x), y: clamp(origin.center.y + y) };
  }
  function finish() {
    drag.current = undefined;
    move(undefined);
  }
  function commit({ x, y }: Point) {
    if (!busy)
      edit(update(page, { x: clamp(x), y: clamp(y) }), "alert-position");
  }
  return (
    <section
      className="pd-preview ad-canvas"
      aria-label="Message alert preview"
    >
      <div className="pd-top">
        <span>Stream preview</span>
        <button
          type="button"
          aria-label={focus ? "Show alert settings" : "Expand preview"}
          onClick={toggle}
        >
          {focus ? <X size={16} /> : <Maximize2 size={16} />}
        </button>
      </div>
      <div className="ad-view">
        <div className="ad-player">
          <div className="ad-toolbar">
            <label>
              <span>Preview over</span>
              <select
                aria-label="Preview background"
                value={scene}
                onChange={(e) => choose(e.target.value as keyof typeof scenes)}
              >
                {Object.entries(scenes).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <span>Drag to position</span>
          </div>
          <div className="ad-frame" data-surface={scene}>
            {stage ? (
              <>
                <Graphic stage={stage} at={time} />
                <button
                  type="button"
                  className="ad-grab"
                  aria-label="Move the alert with arrow keys. Press Enter to center it."
                  disabled={busy}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      finish();
                      return;
                    }
                    const delta = arrows[e.key];
                    if (!delta) return;
                    e.preventDefault();
                    const step = e.shiftKey ? 5 : 1;
                    commit({
                      x: bounds.x + delta.x * step,
                      y: bounds.y + delta.y * step,
                    });
                  }}
                  onClick={(event) => {
                    if (!event.detail) commit({ x: 50, y: 50 });
                  }}
                  onPointerDown={(e) => {
                    if (drag.current || !e.isPrimary || e.button !== 0) return;
                    const pointer = position(e);
                    const center = alertBounds(design);
                    const inside =
                      Math.abs(pointer.x - center.x) <= center.width / 2 &&
                      Math.abs(pointer.y - center.y) <= center.height / 2;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    drag.current = {
                      id: e.pointerId,
                      pointer,
                      center: inside ? center : pointer,
                    };
                  }}
                  onPointerMove={(e) => {
                    if (e.pointerId === drag.current?.id) move(locate(e));
                  }}
                  onPointerUp={(e) => {
                    if (e.pointerId !== drag.current?.id) return;
                    const destination = locate(e);
                    const origin = drag.current;
                    if (destination) commit(destination);
                    else if (origin.center === origin.pointer)
                      commit(origin.pointer);
                    finish();
                  }}
                  onLostPointerCapture={finish}
                  onPointerCancel={finish}
                >
                  <span
                    style={{
                      left: bounds.x + "%",
                      top: bounds.y + "%",
                      width: bounds.width + "%",
                      height: bounds.height + "%",
                    }}
                  />
                </button>
              </>
            ) : (
              <p role="status">
                Check the sample name, message and page details.
              </p>
            )}
          </div>
          <div className="ad-playbar">
            <button
              type="button"
              disabled={!stage}
              aria-label={playing ? "Pause animation" : "Play animation"}
              onClick={() => {
                if (!playing) {
                  started.current = time >= last || time === 0.75 ? 0 : time;
                  seek(started.current);
                }
                play(!playing);
              }}
            >
              {playing ? (
                <Pause size={15} fill="currentColor" />
              ) : (
                <Play size={15} fill="currentColor" />
              )}
            </button>
            <input
              type="range"
              min={0}
              step={0.01}
              max={item.seconds}
              aria-label="Alert preview time"
              value={time}
              disabled={!stage}
              aria-valuetext={time.toFixed(1) + " seconds"}
              onChange={(e) => {
                play(false);
                seek(Number(e.currentTarget.value));
              }}
            />
            <span>
              {time.toFixed(1)} / {item.seconds}s
            </span>
          </div>
          <div className="ad-try">
            <label>
              Name
              <input
                value={name}
                onChange={(e) => rename(e.target.value)}
                maxLength={32}
                placeholder={sample.name}
              />
            </label>
            <label>
              Sample message
              <input
                value={message}
                onChange={(e) => write(e.target.value)}
                maxLength={120}
                placeholder={sample.message}
              />
            </label>
            {item.amount > 0 && (
              <label>
                Test CKB
                <select
                  value={price}
                  onChange={(e) => offer(Number(e.target.value))}
                >
                  {Array.from(
                    { length: 101 - item.amount },
                    (_, i) => i + item.amount,
                  ).map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <p>
            {variant && (
              <strong>Accent from the {variant.minimum} test CKB rule. </strong>
            )}
            {settings.variants?.length && !item.amount
              ? "Amount rules are inactive for free requests. "
              : ""}
            This is a silent preview. The sample text and backdrop stay on this
            device.
          </p>
        </div>
      </div>
    </section>
  );
}
