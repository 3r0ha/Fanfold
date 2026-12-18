import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  Eye,
  EyeOff,
  Lock,
  LockOpen,
  ImagePlus,
  ScanFace,
  Palette,
  Type,
  Copy,
  Layers,
  Play,
  Plus,
  Square,
  SlidersHorizontal,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import {
  useEffect,
  useState,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from "react";
import {
  type Layer,
  type Stage,
  type Scenario,
  cancelMediaHint,
  hasCancelMedia,
  limits,
} from "../shared/scenario.ts";
import { enableAudio, playSound } from "./Art";
import { defaultCue } from "../shared/alertCue.ts";
import { CueEditor } from "./CueEditor";
import { prepareSpeech, speakPrompt, stopPrompt } from "./speech";
import { LayerImage } from "./LayerImage";
import { MusicEditor } from "./MusicEditor";
import { VideoEditor } from "./Video";
import { projectColors } from "./layerColors";
import { RuleEditor } from "./RuleEditor";
import { WheelEditor } from "./Wheel";
import "./inspector.css";

type Props = {
  scenario: Scenario;
  onScenario: (scenario: Scenario) => void;
  preferredTab?: "layers" | "logic";
  onMasks?: () => void;
  stage: Stage;
  stages: Stage[];
  onChange: (stage: Stage) => void;
  selectedLayer: number | null;
  onLayer: (index: number | null) => void;
  onDelete: () => void;
  onDuplicate: () => void;
};
type Mode = Stage["mode"];

export function CancelMedia({
  stage,
  onChange,
}: Pick<Props, "stage" | "onChange">) {
  return (
    <div className="fi-group">
      <p>{cancelMediaHint}</p>
      {hasCancelMedia(stage) && (
        <button
          type="button"
          className="btn"
          onClick={() =>
            onChange({ ...stage, music: undefined, video: undefined, mask: undefined })
          }
        >
          Remove media from Cancel
        </button>
      )}
    </div>
  );
}
type Choice = Stage["choices"][number];
const modes: Record<
  Mode,
  { name: string; prompt: string; labels: string[]; target?: string }
> = {
  vote: {
    name: "Audience vote",
    prompt: "Choose what happens next.",
    labels: ["Option A", "Option B"],
    target: "Min. voters",
  },
  rally: {
    name: "Tap rally",
    prompt: "Tap together to reach the goal.",
    labels: ["Goal reached"],
    target: "Taps needed",
  },
  host: {
    name: "Host decision",
    prompt: "The host chooses the next move.",
    labels: ["Continue", "Skip"],
  },
  timer: {
    name: "Countdown",
    prompt: "Get ready for the next stage.",
    labels: ["Continue"],
  },
  score: {
    name: "Score check",
    prompt: "Check the total points earned.",
    labels: ["Reached", "Below"],
    target: "Points needed",
  },
  random: {
    name: "Random path",
    prompt: "Let chance choose the next path.",
    labels: ["Path A", "Path B"],
  },
  win: { name: "Success", prompt: "You did it!", labels: [] },
  cancel: { name: "Cancel", prompt: "This round has ended.", labels: [] },
};
const kinds: Record<Layer["kind"], string> = {
  text: "Text",
  timer: "Clock",
  score: "Score",
  meter: "Progress bar",
  burst: "Burst",
  star: "Star",
  disc: "Disc",
  box: "Square",
  ring: "Ring",
  diamond: "Diamond",
  triangle: "Triangle",
  line: "Line",
  heart: "Heart",
};
const motions: Record<NonNullable<Layer["motion"]>, string> = {
  still: "Still",
  float: "Float",
  spin: "Spin",
  pop: "Pop in",
  slide: "Slide in",
  pulse: "Pulse",
};
const sounds: Record<Stage["sound"], string> = {
  none: "None",
  chime: "Chime",
  pluck: "Pluck",
  drum: "Drum",
  win: "Fanfare",
};
function makeLayer(kind: Layer["kind"]): Layer {
  const type = kind === "text" || kind === "score" || kind === "timer";
  return {
    kind,
    x: 50,
    y: 50,
    size: type ? 7 : kind === "meter" ? 36 : 20,
    color: type ? "#ffffff" : "#dcfa65",
    ...(kind === "text" ? { text: "{title}" } : {}),
  };
}

export function makeStage(mode: Mode, id: string, to: string): Stage {
  const type = modes[mode];
  const layers: Layer[] = [
    {
      ...makeLayer("box"),
      size: 38,
      rotation: -6,
      x: 30,
      color: "#2b2046",
      motion: "pop",
    },
    {
      ...makeLayer("star"),
      size: 9,
      rotation: 12,
      x: 48,
      y: 19,
      motion: "float",
    },
    { ...makeLayer("text"), x: 30, size: 4, rotation: -6 },
  ];
  if (mode === "rally")
    layers.push({ ...makeLayer("meter"), size: 26, x: 30, y: 68 });
  if (mode === "timer" || mode === "score")
    layers.push({ ...makeLayer(mode), x: 30, y: 68 });
  return {
    id,
    mode,
    title: type.name,
    prompt: type.prompt,
    layers,
    seconds: limits[mode][2] ? 30 : 6,
    target: mode === "vote" ? 3 : type.target ? 10 : 1,
    choices: type.labels.map((label) => ({ label, to })),
    ...(limits[mode][2] ? { timeout: to } : {}),
    sound: mode === "win" ? "win" : "none",
  };
}

function IconButton({
  label,
  children,
  onClick,
  disabled,
}: {
  label: string;
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="fi-icon"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  );
}
function Pick<T extends string>({
  label,
  value,
  options,
  onPick,
  hiddenLabel,
}: {
  label: string;
  value: T;
  options: Record<T, string>;
  onPick: (v: T) => void;
  hiddenLabel?: boolean;
}) {
  return (
    <label className="fi-field">
      {!hiddenLabel && <span>{label}</span>}
      <span className="fi-pick">
        <select
          aria-label={label}
          value={value}
          onChange={(event) => onPick(event.target.value as T)}
        >
          {Object.entries<string>(options).map(([v, name]) => (
            <option key={v} value={v}>
              {name}
            </option>
          ))}
        </select>
        <ChevronDown size={14} aria-hidden />
      </span>
    </label>
  );
}

// Retain a partial number while editing, including a minus sign or decimal point.
// Only commit values the scenario can execute.
function Amount({
  label,
  value,
  min,
  max,
  set,
  step = 1,
  unit,
  shortLabel,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  set: (v: number) => void;
  step?: number;
  unit?: string;
  shortLabel?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const number = Number(draft);
  const invalid =
    draft !== null &&
    (draft === "" ||
      number < min ||
      number > max ||
      (step === 1 && !Number.isInteger(number)));
  return (
    <label className="fi-field">
      <span>{shortLabel ?? label}</span>
      <span className="fi-num">
        <input
          type="number"
          aria-label={label}
          aria-invalid={invalid}
          min={min}
          max={max}
          step={step}
          value={draft ?? value}
          onChange={(event) => {
            const { valueAsNumber: n, value: raw } = event.currentTarget;
            setDraft(raw);
            if (n >= min && n <= max && (step !== 1 || Number.isInteger(n)))
              set(n);
          }}
          onBlur={() => {
            if (invalid && draft && Number.isFinite(number))
              set(
                Math.min(
                  max,
                  Math.max(min, step === 1 ? Math.round(number) : number),
                ),
              );
            setDraft(null);
          }}
        />
        {unit && <span>{unit}</span>}
      </span>
    </label>
  );
}

function Narration({
  stage,
  set,
}: {
  stage: Stage;
  set: (speak: boolean) => void;
}) {
  const [status, setStatus] = useState<
    "idle" | "playing" | "unavailable" | "error"
  >("idle");
  const playing = status === "playing";
  const previewing = useRef(false);
  const control = useRef<HTMLDivElement>(null);

  // The mobile flow tab hides the inspector without unmounting it.
  useEffect(() => {
    if (!playing || !control.current || typeof ResizeObserver === "undefined")
      return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry.contentRect.width && previewing.current) stopPrompt();
    });
    observer.observe(control.current);
    return () => observer.disconnect();
  }, [playing]);

  useEffect(() => {
    return () => {
      if (previewing.current) {
        previewing.current = false;
        stopPrompt();
      }
    };
  }, []);

  function preview() {
    if (playing) {
      stopPrompt();
      return;
    }
    previewing.current = true;
    setStatus("playing");
    const started = speakPrompt({ ...stage, speak: true }, (result) => {
      if (!previewing.current) return;
      previewing.current = false;
      setStatus(result === "error" ? "error" : "idle");
    });
    if (!started) {
      previewing.current = false;
      setStatus("unavailable");
    }
  }

  return (
    <div className="fi-narration" ref={control}>
      <div className="fi-line">
        <label>
          <input
            type="checkbox"
            checked={stage.speak === true}
            onChange={(e) => {
              if (previewing.current) stopPrompt();
              set(e.currentTarget.checked);
            }}
          />
          Read prompt aloud
        </label>
        <button
          className="fi-action"
          type="button"
          disabled={!stage.prompt.trim() || /[<>]/.test(stage.prompt)}
          aria-label={playing ? "Stop voice preview" : "Preview voice"}
          onClick={preview}
        >
          {playing ? <Square size={13} /> : <Play size={13} />}
          {playing ? "Stop" : "Preview"}
        </button>
      </div>
      <p
        role="status"
        className={
          status === "unavailable" || status === "error"
            ? "fi-alert"
            : undefined
        }
      >
        {status === "unavailable"
          ? "No local voice available. Check your device’s speech settings and try again."
          : status === "error"
            ? "Couldn’t play the local voice. Try again."
            : playing
              ? "Playing the prompt on this device."
              : stage.speak
                ? "Uses a local voice when sound is on."
                : null}
      </p>
    </div>
  );
}

function Logic({
  stage,
  stages,
  scenario,
  onScenario,
  onMasks,
  onChange,
  onDuplicate,
  onDelete,
}: Props) {
  useEffect(prepareSpeech, []);
  const { mode, choices } = stage;
  const [min, max, needsTimeout] = limits[mode];
  const patch = (change: Partial<Stage>) => onChange({ ...stage, ...change });
  const update = (index: number, change: Partial<Choice>) =>
    patch({
      choices: choices.map((item, i) =>
        index === i ? { ...item, ...change } : item,
      ),
    });
  // Exclude the current stage and every upstream stage, even after reordering.
  const excluded = new Set([stage.id]);
  for (let n = 0; n < stages.length; n++) {
    const before = excluded.size;
    for (const s of stages) {
      if (
        (s.timeout && excluded.has(s.timeout)) ||
        s.choices.some((c) => excluded.has(c.to))
      )
        excluded.add(s.id);
    }
    if (excluded.size === before) break;
  }
  const destinations = stages.filter(
    (s) => !excluded.has(s.id) && s !== stages[0],
  );
  const options = Object.fromEntries(
    destinations.map((s) => [
      s.id,
      stages.filter((other) => other.title === s.title).length > 1
        ? `${s.title} · ${s.id}`
        : s.title,
    ]),
  );
  const first =
    destinations.find((s) => s.mode === "win")?.id ?? destinations[0]?.id ?? "";
  const fallback = destinations.find((s) => s.mode === "cancel")?.id ?? first;
  function changeMode(next: Mode) {
    const base = makeStage(next, stage.id, first);
    const [lo, hi, timeout] = limits[next];
    const branches = choices.slice(0, hi);
    while (branches.length < lo) branches.push(base.choices[branches.length]);
    patch({
      mode: next,
      wheel: next === "random" ? stage.wheel : undefined,
      condition: next === "score" ? stage.condition : undefined,
      music:
        next !== "win" && stage.music && stage.music.tracks.length > 1
          ? { ...stage.music, tracks: stage.music.tracks.slice(0, 1) }
          : stage.music,
      choices: branches,
      timeout: timeout ? (stage.timeout ?? fallback) : undefined,
      target:
        modes[mode].target && modes[next].target ? stage.target : base.target,
      prompt: stage.prompt === modes[mode].prompt ? base.prompt : stage.prompt,
      title: stage.title === modes[mode].name ? base.title : stage.title,
    });
  }
  function destination(label: string, to: string, set: (id: string) => void) {
    return (
      <Pick
        hiddenLabel
        label={label}
        value={Object.hasOwn(options, to) ? to : ""}
        options={
          Object.hasOwn(options, to)
            ? options
            : { "": "Choose next stage", ...options }
        }
        onPick={set}
      />
    );
  }
  const referencesTarget = (value: string) => /\btarget\b/.test(value);
  const usesTarget =
    (stage.condition && referencesTarget(stage.condition)) ||
    choices.some((choice) =>
      Object.values(choice.set ?? {}).some(referencesTarget),
    ) ||
    stage.layers.some(
      (layer) => layer.kind === "meter" || layer.text?.includes("{target}"),
    );
  const label =
    mode === "score" && stage.condition ? undefined : modes[mode].target;
  const target = label ?? (usesTarget ? "Target" : undefined);
  return (
    <>
      <div className="fi-row">
        <Pick
          label="Stage type"
          options={
            Object.fromEntries(
              Object.entries(modes).map(([id, m]) => [id, m.name]),
            ) as Record<Mode, string>
          }
          value={mode}
          onPick={changeMode}
        />
        {mode !== "cancel" && (
          <div className="fi-time">
            <Amount
              label="Duration"
              value={stage.seconds}
              min={2}
              max={180}
              unit="sec"
              set={(seconds) => patch({ seconds })}
            />
          </div>
        )}
      </div>
      <label className="fi-field">
        <span>Title</span>
        <input
          required
          value={stage.title}
          maxLength={52}
          onChange={(e) => patch({ title: e.target.value })}
        />
      </label>
      <label className="fi-field">
        <span>Audience prompt</span>
        <textarea
          required
          value={stage.prompt}
          rows={2}
          maxLength={140}
          onChange={(e) => patch({ prompt: e.target.value })}
        />
      </label>
      <Narration
        key={stage.prompt}
        stage={stage}
        set={(speak) => patch({ speak })}
      />
      <div className="fi-row">
        {target && (
          <Amount
            label={target}
            min={1}
            max={10000}
            value={stage.target}
            set={(target) => patch({ target })}
          />
        )}
        <div className="fi-sound">
          <Pick<Stage["sound"] | "custom">
            label="Sound"
            options={{ ...sounds, custom: "Custom melody" }}
            value={stage.cue ? "custom" : stage.sound}
            onPick={(sound) =>
              patch(sound === "custom" ? { cue: defaultCue() } : { sound, cue: undefined })
            }
          />
          {!stage.cue && (
            <IconButton
              label="Preview sound"
              disabled={stage.sound === "none"}
              onClick={() => {
                enableAudio();
                playSound(stage.sound);
              }}
            >
              <Volume2 size={16} />
            </IconButton>
          )}
        </div>
      </div>
      {stage.cue && (
        <CueEditor key={stage.id} cue={stage.cue} change={(cue) => patch({ cue })} />
      )}
      {mode === "cancel" ? (
        <CancelMedia stage={stage} onChange={onChange} />
      ) : (
        <>
          <MusicEditor stage={stage} onChange={onChange} />
          <VideoEditor stage={stage} onChange={onChange} />
        </>
      )}
      {onMasks && mode !== "cancel" && (
        <button type="button" className="fi-masks" onClick={onMasks}>
          <ScanFace size={18} />
          <b>Face masks</b>
          <span>
            {stage.mask?.parts.length
              ? stage.mask.parts.length === 1
                ? "1 part"
                : stage.mask.parts.length + " parts"
              : "Design a mask"}
          </span>
          <ArrowRight size={15} />
        </button>
      )}
      {mode === "random" && <WheelEditor stage={stage} onChange={onChange} />}
      <div className="fi-group">
        {max > 0 && (
          <div className="fi-line">
            <strong>Paths</strong>
            {max > min && (
              <button
                className="fi-action"
                type="button"
                disabled={choices.length >= max || !first}
                onClick={() =>
                  patch({
                    choices: [
                      ...choices,
                      { label: `Option ${choices.length + 1}`, to: first },
                    ],
                  })
                }
              >
                <Plus size={14} />
                Add path
              </button>
            )}
          </div>
        )}
        {mode === "vote" && (
          <p>
            Each viewer gets one vote. Once the minimum is met, the leader wins.
            A tie keeps voting open.
          </p>
        )}
        {mode === "random" && (
          <p>
            Every path has the same chance. Paid rounds require the draw to
            stay visible in Host or the overlay for 75% of this scene.
          </p>
        )}
        {mode === "win" && (
          <p>
            End with a success. Funded rounds require a visible finish before
            payment.
          </p>
        )}
        {mode === "cancel" && (
          <p>End immediately and release any funds on hold.</p>
        )}
        {max > 0 && !first && (
          <p className="fi-alert">
            Add a destination outside this path to continue.
          </p>
        )}
        {choices.map((choice, i) => {
          const name =
            mode === "score"
              ? stage.condition
                ? i === 0
                  ? "If true"
                  : "If false"
                : (i === 0 ? "At least " : "Below ") + stage.target
              : `Path ${i + 1}`;
          return (
            <div key={name} className="fi-path">
              <div className="fi-row">
                <label className="fi-field">
                  <span>{name}</span>
                  <input
                    required
                    aria-label={`${name} label`}
                    maxLength={32}
                    value={choice.label}
                    onChange={(e) => update(i, { label: e.target.value })}
                  />
                </label>
                <div className="fi-points">
                  <Amount
                    label={`${name} points`}
                    shortLabel="Points"
                    min={-100}
                    max={100}
                    value={choice.points ?? 0}
                    set={(points) => update(i, { points })}
                  />
                </div>
                {choices.length > min && (
                  <IconButton
                    label={`Remove ${name}`}
                    onClick={() =>
                      patch({ choices: choices.filter((_, k) => k !== i) })
                    }
                  >
                    <X size={15} />
                  </IconButton>
                )}
              </div>
              <div className="fi-route">
                <ArrowRight size={15} />
                {destination(`${name} destination`, choice.to, (to) =>
                  update(i, { to }),
                )}
              </div>
            </div>
          );
        })}
        {needsTimeout && (
          <div className="fi-fallback">
            <span>Time runs out</span>
            {destination("Time runs out", stage.timeout ?? "", (timeout) =>
              patch({ timeout }),
            )}
          </div>
        )}
      </div>
      <RuleEditor
        scenario={scenario}
        stage={stage}
        onChange={onChange}
        onScenario={onScenario}
      />
      <div className="fi-line">
        <button
          type="button"
          className="fi-action"
          disabled={stages.length >= 24}
          onClick={onDuplicate}
        >
          <Copy size={15} />
          Duplicate stage
        </button>
        <button
          type="button"
          className="fi-action fi-remove"
          disabled={stages.length <= 2}
          onClick={onDelete}
        >
          <Trash2 size={15} />
          Delete stage
        </button>
      </div>
    </>
  );
}

function ColorInput({
  label = "Color",
  color,
  set,
}: {
  label?: string;
  color: string;
  set: (hex: string) => void;
}) {
  const [hex, setHex] = useState<string | null>(null);
  return (
    <div className="fi-field">
      <span>{label}</span>
      <div className="fi-color">
        <input
          type="color"
          aria-label={`Pick ${label.toLowerCase()}`}
          value={color}
          onChange={(event) => set(event.target.value)}
        />
        <input
          type="text"
          aria-label={`Hex ${label.toLowerCase()}`}
          maxLength={7}
          spellCheck={false}
          value={hex ?? color.toUpperCase()}
          onBlur={() => setHex(null)}
          onChange={(event) => {
            const value = event.target.value;
            setHex(value);
            if (/^#?[0-9a-f]{6}$/i.test(value)) set(`#${value.slice(-6)}`);
          }}
        />
      </div>
    </div>
  );
}

const fonts: Record<NonNullable<Layer["font"]>, string> = {
  archivo: "Archivo",
  round: "Fredoka",
  condensed: "Barlow Condensed",
  serif: "Serif",
  mono: "Mono",
};
function defaultOutline(color: string) {
  const light =
    parseInt(color.slice(1, 3), 16) * 0.299 +
    parseInt(color.slice(3, 5), 16) * 0.587 +
    parseInt(color.slice(5, 7), 16) * 0.114;
  return light > 130 ? "#111320" : "#ffffff";
}
function Typography({
  layer,
  update,
}: {
  layer: Layer;
  update: (value: Partial<Layer>) => void;
}) {
  return (
    <details className="fi-type">
      <summary>
        <Type size={15} /> Typography{" "}
        <span>
          {fonts[layer.font ?? "archivo"]} · {layer.weight ?? 900}
        </span>
        <ChevronDown size={14} />
      </summary>
      <div className="fi-type-body">
        <div className="fi-row">
          <Pick
            label="Typeface"
            value={layer.font ?? "archivo"}
            options={fonts}
            onPick={(font) => update({ font })}
          />
          <Amount
            label="Weight"
            value={layer.weight ?? 900}
            min={300}
            max={900}
            set={(weight) => update({ weight })}
          />
        </div>
        <div className="fi-row">
          <Amount
            label="Tracking"
            unit="em"
            min={-0.1}
            max={0.3}
            step={0.005}
            value={layer.tracking ?? -0.035}
            set={(tracking) => update({ tracking })}
          />
          <Amount
            label="Stroke"
            min={0}
            max={14}
            step={0.5}
            value={layer.stroke ?? 4}
            set={(stroke) => update({ stroke })}
          />
        </div>
        {(layer.stroke ?? 4) > 0 && (
          <div className="fi-row">
            <ColorInput
              label="Outline"
              color={layer.outline ?? defaultOutline(layer.color)}
              set={(outline) => update({ outline })}
            />
            <button
              type="button"
              className="fi-action"
              aria-pressed={!layer.outline}
              disabled={!layer.outline}
              onClick={() => update({ outline: undefined })}
            >
              {layer.outline ? "Auto contrast" : "Auto contrast on"}
            </button>
          </div>
        )}
      </div>
    </details>
  );
}
type Kind = Layer["kind"] | "image";
const types: Record<Kind, string> = { image: "Image", ...kinds };
function PaletteEditor({
  scenario,
  stage,
  onScenario,
}: Pick<Props, "scenario" | "stage" | "onScenario">) {
  const [allStages, setWhole] = useState(false);
  const [source, pick] = useState("");
  const [color, setColor] = useState("#6144de");
  const local = projectColors(scenario, stage.id).counts;
  const whole = allStages || !local.size;
  const counts = whole ? projectColors(scenario).counts : local;
  const list = Array.from(counts.keys());
  const from = counts.has(source) ? source : list[0];
  const count = counts.get(from) ?? 0;
  return (
    <details className="fi-type fi-palette">
      <summary>
        <Palette size={15} /> Project colors
        <span>
          {list.length} {list.length === 1 ? "color" : "colors"}
        </span>
        <ChevronDown size={14} />
      </summary>
      <div className="fi-type-body">
        <div className="fi-palette-tabs">
          <button
            type="button"
            disabled={!local.size}
            aria-pressed={!whole}
            onClick={() => setWhole(false)}
          >
            This stage
          </button>
          <button
            type="button"
            aria-pressed={whole}
            onClick={() => setWhole(true)}
          >
            All stages
          </button>
        </div>
        <div className="fi-swatches">
          {list.map((hex) => (
            <button
              type="button"
              key={hex}
              title={hex}
              aria-label={`Replace ${hex}`}
              aria-pressed={hex === from}
              onClick={() => pick(hex)}
            >
              <span style={{ backgroundColor: hex }} />
            </button>
          ))}
        </div>
        <div className="fi-row">
          <div className="fi-field">
            <span>From</span>
            <div className="fi-color">
              <i style={{ backgroundColor: from }} />
              {from}
            </div>
          </div>
          <ColorInput key={from} label="To" color={color} set={setColor} />
        </div>
        <p>
          Changes fills, outlines, masks, wheels{whole ? " and the accent" : ""}
          . Locked layers and images stay as they are.
        </p>
        <button
          type="button"
          className="btn primary"
          disabled={color.toUpperCase() === from}
          onClick={() => {
            const { next } = projectColors(
              scenario,
              whole ? undefined : stage.id,
              { from, to: color },
            );
            onScenario(next);
            pick(color.toUpperCase());
          }}
        >
          Replace {count} {count === 1 ? "match" : "matches"}{" "}
          {whole ? "across project" : "in stage"}
        </button>
      </div>
    </details>
  );
}
function LayerText({
  text,
  variables,
  set,
}: {
  text: string;
  variables: Scenario["variables"];
  set: (value: string) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [range, setRange] = useState<{
    start: number;
    end: number;
    text: string;
  }>();
  const { start, end } =
    range?.text === text ? range : { start: text.length, end: text.length };
  const before = text.slice(0, start);
  const after = text.slice(end);
  const space =
    start === end && start === text.length && before && !/\s$/.test(before)
      ? " "
      : "";
  return (
    <div>
      <label className="fi-field">
        <span>Text</span>
        <input
          ref={field}
          value={text}
          placeholder="{title}"
          maxLength={72}
          onSelect={(event) => {
            const el = event.currentTarget;
            setRange({
              start: el.selectionStart ?? text.length,
              end: el.selectionEnd ?? text.length,
              text: el.value,
            });
          }}
          onChange={(event) => set(event.target.value)}
        />
      </label>
      <div className="fi-tokens">
        {[
          "title",
          "count",
          "target",
          "timer",
          "score",
          "track",
          ...Object.keys(variables ?? {}),
        ].map((name) => {
          const token = `{${name}}`;
          const prefix = before + space + token;
          const next = prefix + after;
          return (
            <button
              type="button"
              key={name}
              disabled={next.length > 72}
              onClick={() => {
                set(next);
                setRange({
                  start: prefix.length,
                  end: prefix.length,
                  text: next,
                });
                requestAnimationFrame(() => {
                  const input = field.current;
                  if (input?.value === next) {
                    input.focus({ preventScroll: true });
                    input.setSelectionRange(prefix.length, prefix.length);
                  }
                });
              }}
            >
              {token}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function LayerPanel({
  stage,
  scenario,
  onScenario,
  onChange,
  onLayer,
  selectedLayer,
}: Props) {
  const [image, setImage] = useState<"insert" | "replace" | null>(null);
  const { layers } = stage;
  const index = selectedLayer ?? -1;
  const layer = layers[index];
  const palette = Array.from(
    new Set(
      [
        scenario.accent,
        ...layers.filter((l) => !l.asset).map((l) => l.color),
        ...(stage.wheel?.colors ?? []),
        ...layers.flatMap((l) => (l.outline ? [l.outline] : [])),
      ].map((c) => c.toUpperCase()),
    ),
  ).slice(0, 8);
  const full = layers.length >= 24;
  const updateAt = (at: number, patch: Partial<Layer>) =>
    onChange({
      ...stage,
      layers: layers.map((l, i) => (i === at ? { ...l, ...patch } : l)),
    });
  const update = (patch: Partial<Layer>) => updateAt(index, patch);
  function insert(item: Layer) {
    if (full) return;
    onChange({ ...stage, layers: [...layers, item] });
    onLayer(layers.length);
  }
  function move(to: number) {
    const next = [...layers];
    next.splice(index, 1);
    next.splice(to, 0, layer);
    onChange({ ...stage, layers: next });
    onLayer(to);
  }
  return (
    <>
      <div className="fi-line">
        <strong>
          Layers <span>{layers.length} / 24</span>
        </strong>
        <button
          className="fi-action"
          type="button"
          disabled={full}
          onClick={() => setImage("insert")}
        >
          <ImagePlus size={15} /> Image
        </button>
        <label className="fi-add">
          <Plus size={14} />
          {full ? "Layer limit" : "Add layer"}
          <select
            disabled={full}
            aria-label="Add layer"
            value=""
            onChange={(event) => {
              const kind = event.target.value as Kind;
              if (kind === "image") setImage("insert");
              else insert(makeLayer(kind));
            }}
          >
            <option value="" disabled>
              Choose a layer
            </option>
            {Object.entries(types).map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <PaletteEditor
        scenario={scenario}
        stage={stage}
        onScenario={onScenario}
      />
      {image && (
        <LayerImage
          replace={image === "replace"}
          close={() => setImage(null)}
          apply={(asset) => {
            if (image === "insert")
              insert({ ...makeLayer("box"), asset, size: 32 });
            else
              update({
                asset,
                kind: "box",
                text: undefined,
                size: layer.asset ? layer.size : 32,
              });
            setImage(null);
          }}
        />
      )}
      {layer && (
        <div key={index} className="fi-group fi-layer">
          <div className="fi-line fi-flags">
            <button
              type="button"
              className="fi-action"
              aria-pressed={!!layer.hidden}
              onClick={() => update({ hidden: !layer.hidden })}
            >
              {layer.hidden ? <EyeOff size={15} /> : <Eye size={15} />}
              {layer.hidden ? "Hidden" : "Visible"}
            </button>
            <button
              type="button"
              className="fi-action"
              aria-pressed={!!layer.locked}
              onClick={() => update({ locked: !layer.locked })}
            >
              {layer.locked ? <Lock size={15} /> : <LockOpen size={15} />}
              {layer.locked ? "Locked" : "Unlocked"}
            </button>
          </div>
          {layer.locked ? (
            <p>Unlock this layer to edit it.</p>
          ) : (
            <>
              <div className="fi-line">
                <Pick
                  hiddenLabel
                  label="Layer type"
                  value={layer.asset ? "image" : layer.kind}
                  options={types}
                  onPick={(kind) => {
                    if (kind === "image") {
                      setImage("replace");
                      return;
                    }
                    const fresh = makeLayer(kind);
                    update({
                      kind,
                      size: fresh.size,
                      text: fresh.text,
                      asset: undefined,
                    });
                  }}
                />
                <IconButton
                  label="Move forward"
                  disabled={index === layers.length - 1}
                  onClick={() => move(index + 1)}
                >
                  <ArrowUp size={15} />
                </IconButton>
                <IconButton
                  label="Move backward"
                  disabled={index === 0}
                  onClick={() => move(index - 1)}
                >
                  <ArrowDown size={15} />
                </IconButton>
                <IconButton
                  label="Duplicate layer"
                  disabled={full}
                  onClick={() =>
                    insert({
                      ...layer,
                      x: layer.x > 95 ? layer.x - 4 : layer.x + 4,
                      y: layer.y > 95 ? layer.y - 4 : layer.y + 4,
                    })
                  }
                >
                  <Copy size={15} />
                </IconButton>
                <IconButton
                  label="Delete layer"
                  onClick={() => {
                    onChange({
                      ...stage,
                      layers: layers.filter((_, i) => i !== index),
                    });
                    onLayer(null);
                  }}
                >
                  <Trash2 size={15} />
                </IconButton>
              </div>
              {layer.asset && (
                <div className="fi-image-asset">
                  <img src={"/api/media/" + layer.asset} alt="Layer asset" />
                  <span>Image · {layer.asset.slice(0, 8)}</span>
                  <button
                    type="button"
                    className="fi-action"
                    onClick={() => setImage("replace")}
                  >
                    Replace
                  </button>
                </div>
              )}
              {layer.kind === "text" && (
                <LayerText
                  text={layer.text ?? ""}
                  variables={scenario.variables}
                  set={(text) => update({ text: text || undefined })}
                />
              )}
              {["text", "score", "timer"].includes(layer.kind) && (
                <Typography layer={layer} update={update} />
              )}
              <div className="fi-row">
                {!layer.asset && (
                  <ColorInput
                    color={layer.color}
                    set={(color) => update({ color })}
                  />
                )}
                <Amount
                  label="Opacity"
                  min={5}
                  max={100}
                  unit="%"
                  value={Math.round((layer.opacity ?? 1) * 100)}
                  set={(v) => update({ opacity: v / 100 })}
                />
              </div>
              {!layer.asset && palette.length > 1 && (
                <div className="fi-swatches">
                  {palette.map((color) => (
                    <button
                      type="button"
                      key={color}
                      title={color}
                      aria-label={`Use stage color ${color}`}
                      aria-pressed={layer.color.toUpperCase() === color}
                      onClick={() => {
                        if (layer.color.toUpperCase() !== color)
                          update({ color });
                      }}
                    >
                      <span style={{ backgroundColor: color }} />
                    </button>
                  ))}
                </div>
              )}
              <div className="fi-row">
                <Amount
                  label="Size"
                  min={1}
                  max={100}
                  step={0.1}
                  unit="%"
                  value={layer.size}
                  set={(size) => update({ size })}
                />
                <Amount
                  label="Rotation"
                  min={-360}
                  max={360}
                  step={0.1}
                  unit="°"
                  value={layer.rotation ?? 0}
                  set={(rotation) => update({ rotation })}
                />
              </div>
              <div className="fi-row">
                <Amount
                  label="Position X"
                  min={0}
                  max={100}
                  step={0.1}
                  unit="%"
                  value={layer.x}
                  set={(x) => update({ x })}
                />
                <Amount
                  label="Position Y"
                  min={0}
                  max={100}
                  step={0.1}
                  unit="%"
                  value={layer.y}
                  set={(y) => update({ y })}
                />
              </div>
              <div className="fi-row">
                <Pick
                  label="Motion"
                  value={layer.motion ?? "still"}
                  options={motions}
                  onPick={(motion) => update({ motion })}
                />
                <Amount
                  label="Delay"
                  min={0}
                  max={30}
                  unit="sec"
                  step={0.1}
                  value={layer.delay ?? 0}
                  set={(delay) => update({ delay })}
                />
              </div>
              <div className="fi-row">
                <Pick
                  label="Visibility"
                  value={layer.duration === undefined ? "all" : "timed"}
                  options={{ all: "Until stage ends", timed: "Fixed duration" }}
                  onPick={(value) =>
                    update({
                      duration:
                        value === "all"
                          ? undefined
                          : Math.min(stage.seconds, 5),
                    })
                  }
                />
                {layer.duration !== undefined && (
                  <Amount
                    label="Visible for"
                    min={0.5}
                    max={90}
                    step={0.1}
                    unit="sec"
                    value={layer.duration}
                    set={(duration) => update({ duration })}
                  />
                )}
              </div>
              {(layer.delay ?? 0) >= stage.seconds && (
                <p className="fi-alert">
                  This layer starts after the stage ends. Reduce the delay.
                </p>
              )}
            </>
          )}
        </div>
      )}
      {!layer && (
        <p>
          {layers.length
            ? "Select a layer here or drag it in the preview."
            : "Add text, a shape or a live score to the preview."}
        </p>
      )}
      <div className="fi-stack">
        {layers
          .map((l, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: slots correspond to fixed z positions and do not have identities.
            <div className="fi-stack-row" key={`slot-${i}`}>
              <button
                type="button"
                aria-pressed={i === index}
                onClick={() => onLayer(i)}
              >
                <span>{i + 1}</span>
                {l.asset ? (
                  <img alt="" src={"/api/media/" + l.asset} />
                ) : (
                  <i style={{ background: l.color }} />
                )}
                <b>
                  {l.asset
                    ? "Image"
                    : l.kind === "text"
                      ? (l.text ?? "{title}")
                      : kinds[l.kind]}
                </b>
                {l.locked && <Lock size={12} />}
              </button>
              <IconButton
                label={`${l.hidden ? "Show" : "Hide"} layer ${i + 1}`}
                onClick={() => updateAt(i, { hidden: !l.hidden })}
              >
                {l.hidden ? <EyeOff size={15} /> : <Eye size={15} />}
              </IconButton>
            </div>
          ))
          .reverse()}
      </div>
    </>
  );
}

export function Inspector(props: Props) {
  const [layerStage, setLayerStage] = useState<string | null>(
    props.preferredTab === "layers" ? props.stage.id : null,
  );
  const showing = props.selectedLayer !== null || layerStage === props.stage.id;
  const root = useRef<HTMLElement>(null);
  // Reveal controls when a layer is picked from the bottom of a long stack.
  const selection =
    props.stage.id +
    "/" +
    (showing ? (props.selectedLayer ?? "layers") : "logic");
  useLayoutEffect(() => {
    const node = root.current;
    if (!node || node.dataset.selection === selection) return;
    node.dataset.selection = selection;
    for (
      let p = node.parentElement;
      p && p !== document.body;
      p = p.parentElement
    ) {
      if (["auto", "scroll"].includes(getComputedStyle(p).overflowY)) {
        p.scrollTop = 0;
        break;
      }
    }
  }, [selection]);
  return (
    <section className="ff-inspector" aria-label="Stage inspector" ref={root}>
      <div className="fi-tabs">
        <button
          type="button"
          aria-pressed={!showing}
          onClick={() => {
            props.onLayer(null);
            setLayerStage(null);
          }}
        >
          <SlidersHorizontal size={15} />
          Logic
        </button>
        <button
          type="button"
          aria-pressed={showing}
          onClick={() => setLayerStage(props.stage.id)}
        >
          <Layers size={15} />
          Layers <span>{props.stage.layers.length}</span>
        </button>
      </div>
      <div className="fi-body" key={props.stage.id}>
        {showing ? (
          <LayerPanel
            {...props}
            onLayer={(i) => {
              setLayerStage(props.stage.id);
              props.onLayer(i);
            }}
          />
        ) : (
          <Logic {...props} />
        )}
      </div>
    </section>
  );
}
