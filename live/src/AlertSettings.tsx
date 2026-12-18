import { AlertSample } from "./AlertDesigner";
import { ChevronDown, Play, Plus, Square, Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { alertSettings, alertVariant, announcement } from "../shared/alerts.ts";
import type { Page, RequestInput } from "../shared/channel.ts";
import { defaultCue } from "../shared/alertCue.ts";
import { CueEditor } from "./CueEditor";
import { useCuePreview } from "./useCuePreview";

type Settings = ReturnType<typeof alertSettings>;
type Props = {
  page: Page;
  item: Page["offers"][number];
  edit: (patch: Partial<Page>, group?: string) => void;
  setSeconds: (seconds: number) => void;
};
const sounds: Record<Settings["sound"], string> = {
  none: "None",
  chime: "Chime",
  pluck: "Pluck",
  drum: "Drum",
  win: "Fanfare",
};

type Variant = NonNullable<Settings["variants"]>[number];
type Patch = (changes: Partial<Settings>, group?: string) => void;

function Threshold({
  value,
  label,
  used = [],
  minimum = 0,
  apply,
}: {
  value: number;
  label: string;
  used?: number[];
  minimum?: number;
  apply: (n: number) => void;
}) {
  const [typing, write] = useState<string>();
  const help = useId();
  const initial = useRef(value);
  const n = Number(typing);
  const error =
    typing === undefined || typing === ""
      ? ""
      : !Number.isInteger(n) || n < minimum || n > 100
        ? `Choose ${minimum}–100.`
        : used.includes(n)
          ? "Already used."
          : "";
  return (
    <div className="pd-amount-field">
      <input
        type="number"
        inputMode="numeric"
        min={minimum}
        max={100}
        step={1}
        aria-label={label}
        aria-invalid={!!error}
        aria-describedby={error ? help : undefined}
        value={typing ?? value}
        onChange={(event) => {
          const raw = event.target.value,
            newValue = Number(raw);
          write(raw);
          if (
            raw &&
            newValue !== value &&
            Number.isInteger(newValue) &&
            newValue >= minimum &&
            newValue <= 100 &&
            !used.includes(newValue)
          )
            apply(newValue);
        }}
        onFocus={(event) => {
          initial.current = value;
          event.currentTarget.select();
        }}
        onBlur={() => {
          // Reject the whole edit, not just the last digit of a duplicate.
          if (
            (error || typing === "") &&
            initial.current !== value &&
            !used.includes(initial.current)
          )
            apply(initial.current);
          write(undefined);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
      />
      {error && (
        <small role="status" id={help}>
          {error}
        </small>
      )}
    </div>
  );
}

function Rules({
  fields,
  patch,
  preview,
  minimum,
}: {
  fields: Settings;
  patch: Patch;
  preview: (n: number) => void;
  minimum: number;
}) {
  const { voice, voiceMinimum = 0, skipSpam = true, variants = [] } = fields;
  const limits = variants.map((rule) => rule.minimum);
  function change(index: number, values: Partial<Variant>, key?: string) {
    const next = variants.map((rule, i) =>
      i === index ? { ...rule, ...values } : rule,
    );
    patch({ variants: next }, key && `variant-${index}-${key}`);
    preview(next[index].minimum);
  }
  function add() {
    const suggestions = [5, 10, 25, 50, 100].filter((n) => !limits.includes(n));
    const next =
      suggestions.find((n) => n > Math.max(minimum, ...limits)) ??
      suggestions.find((n) => n >= minimum) ??
      suggestions[0];
    const accent = ["#ffb35e", "#8ad9ff", "#f6a4cd", "#98eed3"][
      variants.length
    ];
    patch({ variants: [...variants, { minimum: next, accent, sound: "win" }] });
    preview(next);
  }
  return (
    <details className="pd-alert-rules">
      <summary>
        Voice &amp; amount rules<small>{variants.length} / 4</small>
        <ChevronDown size={16} />
      </summary>
      <div className="pd-rule-panel">
        {voice !== "off" && (
          <>
            <div className="pd-rule-min">
              <span>
                Read aloud from<small>0 includes free messages</small>
              </span>
              <Threshold
                value={voiceMinimum}
                label="Minimum for voice in test CKB"
                apply={(n) => patch({ voiceMinimum: n }, "voice-minimum")}
              />
              <span>test CKB</span>
            </div>
            <div className="pd-line">
              <b>Skip links and repeats</b>
              <button
                type="button"
                className="pd-switch"
                role="switch"
                aria-label="Skip links and repeats"
                aria-checked={skipSpam}
                onClick={() => patch({ skipSpam: !skipSpam })}
              >
                <i />
              </button>
            </div>
            {skipSpam && (
              <p>
                Keep messages with links or repeated text on screen, but skip
                the voice.
              </p>
            )}
          </>
        )}
        <strong>Alert variants</strong>
        <p>
          Give larger donations their own sound and color. The highest matching
          threshold applies.
        </p>
        {variants.length > 0 && (
          <div className="pd-variant-list">
            <div className="pd-variant" aria-hidden="true">
              <span>From CKB</span>
              <span>Sound</span>
              <span>Color</span>
            </div>
            {variants.map((rule, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: Price and style are editable. A row is identified by its slot.
              <div className="pd-variant" key={i}>
                <Threshold
                  value={rule.minimum}
                  minimum={1}
                  used={limits.filter((_, idx) => idx !== i)}
                  label={`Variant ${i + 1} minimum in test CKB`}
                  apply={(n) => change(i, { minimum: n }, "minimum")}
                />
                <select
                  aria-label={`Variant ${i + 1} sound`}
                  value={rule.sound}
                  onChange={(event) =>
                    change(i, { sound: event.target.value as Variant["sound"] })
                  }
                >
                  {Object.entries(sounds).map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
                <input
                  type="color"
                  aria-label={`Variant ${i + 1} color`}
                  value={rule.accent}
                  onChange={(event) =>
                    change(i, { accent: event.target.value }, "accent")
                  }
                />
                <button
                  type="button"
                  className="icon-btn"
                  title="Remove variant"
                  aria-label={`Remove variant ${i + 1}`}
                  onClick={() =>
                    patch({ variants: variants.filter((_, idx) => idx !== i) })
                  }
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
          </div>
        )}
        {variants.length < 4 && (
          <button type="button" className="btn" onClick={add}>
            <Plus size={15} />
            Add variant
          </button>
        )}
        {minimum === 0 && !!(voiceMinimum || variants.length) && (
          <p>
            Messages are free. To accept paid donations, set the price above
            zero.
          </p>
        )}
      </div>
    </details>
  );
}

function Listen({
  page,
  input,
  seconds,
}: {
  page: Page;
  input: RequestInput;
  seconds: number;
}) {
  const settings = alertSettings(page);
  const tone =
    alertVariant(page, input)?.sound ?? settings.cue ?? settings.sound;
  const speech = announcement(page, input);
  const silent = !speech && tone === "none";
  const button = useRef<HTMLButtonElement>(null);
  const { active, notice, play, stop } = useCuePreview(button);

  return (
    <>
      <button
        type="button"
        className="btn pd-listen"
        ref={button}
        disabled={silent}
        onClick={() => (active ? stop() : play(tone, speech, seconds))}
      >
        {active ? (
          <Square size={14} fill="currentColor" />
        ) : (
          <Play size={14} fill="currentColor" />
        )}
        {active
          ? "Stop sample"
          : silent
            ? "Silent alert"
            : speech
              ? "Listen to sample"
              : "Play sound"}
      </button>
      {notice && (
        <p className="pd-warning" role="status">
          {notice}
        </p>
      )}
    </>
  );
}

export function AlertSettings({ page, item, edit, setSeconds }: Props) {
  const [russian, setRussian] = useState(false);
  const fields = alertSettings(page);
  const { sound, voice, volume, rate, showAmount } = fields;
  const [testAmount, preview] = useState<number>();
  const { seconds } = item;
  const amount = testAmount ?? item.amount;
  const sample: RequestInput = {
    kind: "message",
    name: russian ? "Мика" : "Mika",
    message: russian
      ? "Вот это был раунд! Сыграем ещё?"
      : "That last round was wild! One more?",
    amount,
  };
  const displayAmount = showAmount && amount > 0;
  const match = alertVariant(page, sample);
  const sampleSound = match?.sound ?? (fields.cue ? "custom" : sound);
  const threshold = fields.voiceMinimum ?? 0;
  const testing =
    threshold > 0 || !!fields.variants?.length || testAmount !== undefined;
  // A 120-character donation is about 22 words. This is a planning hint,
  // not a duration guarantee from the platform's voice engine.
  const words = voice === "full" ? (displayAmount ? 29 : 24) : 22;
  const suggested = Math.ceil(words / (2.35 * rate) + 1);
  function patch(changes: Partial<Settings>, group?: string) {
    edit({ alerts: { ...fields, ...changes } }, group);
  }

  return (
    <section className="pd-attach pd-alerts" aria-label="Donation alert">
      <strong>Donation alert</strong>
      <div className="pd-line">
        <b>Show amount</b>
        <button
          type="button"
          className="pd-switch"
          role="switch"
          aria-label="Show amount"
          aria-checked={showAmount}
          onClick={() => patch({ showAmount: !showAmount })}
        >
          <i />
        </button>
      </div>
      <label className="pd-label">
        Read aloud
        <select
          value={voice}
          onChange={(event) =>
            patch({ voice: event.target.value as Settings["voice"] })
          }
        >
          <option value="full">
            {showAmount ? "Name, amount and message" : "Name and message"}
          </option>
          <option value="message">Message only</option>
          <option value="off">Off</option>
        </select>
      </label>
      {voice !== "off" && (
        <>
          <label className="pd-label">
            <span>
              Voice volume<small>{Math.round(volume * 100)}%</small>
            </span>
            <input
              aria-label="Voice volume"
              type="range"
              min={5}
              max={100}
              value={Math.round(volume * 100)}
              aria-valuetext={`${Math.round(volume * 100)}%`}
              onChange={(event) =>
                patch(
                  { volume: Number(event.target.value) / 100 },
                  "alert-volume",
                )
              }
            />
          </label>
          <label className="pd-label">
            <span>
              Reading speed<small>{rate.toFixed(2)}×</small>
            </span>
            <input
              aria-label="Reading speed"
              type="range"
              min={60}
              max={160}
              value={Math.round(rate * 100)}
              aria-valuetext={`${rate.toFixed(2)}×`}
              onChange={(event) =>
                patch({ rate: Number(event.target.value) / 100 }, "alert-speed")
              }
            />
          </label>
        </>
      )}
      <label className="pd-label">
        Arrival sound
        <select
          value={fields.cue ? "custom" : sound}
          onChange={(event) => {
            const next = event.target.value;
            patch(
              next === "custom"
                ? { cue: defaultCue() }
                : { sound: next as Settings["sound"], cue: undefined },
            );
          }}
        >
          {Object.entries(sounds).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
          <option value="custom">Custom melody</option>
        </select>
      </label>
      {fields.cue && (
        <CueEditor
          cue={fields.cue}
          change={(cue, group) => patch({ cue }, group)}
        />
      )}
      <Rules
        fields={fields}
        patch={patch}
        preview={preview}
        minimum={item.amount}
      />
      <div className="pd-alert-heading">
        <strong>Sample donation</strong>
        <fieldset aria-label="Sample language">
          <button
            type="button"
            aria-pressed={!russian}
            title="Sample in English"
            aria-label="Sample in English"
            onClick={() => setRussian(false)}
          >
            EN
          </button>
          <button
            type="button"
            aria-pressed={russian}
            title="Sample in Russian"
            aria-label="Sample in Russian"
            onClick={() => setRussian(true)}
          >
            RU
          </button>
        </fieldset>
      </div>
      <AlertSample page={page} input={sample} />
      {testing && (
        <div className="pd-test-controls">
          <label className="pd-label">
            <span>
              Test amount<small>{amount} test CKB</small>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              aria-label="Test amount"
              aria-valuetext={`${amount} test CKB`}
              value={amount}
              onChange={(event) => preview(Number(event.target.value))}
            />
          </label>
          <div className="pd-test-values">
            {[
              ...new Set([
                item.amount,
                threshold,
                ...(fields.variants ?? []).map((rule) => rule.minimum),
              ]),
            ]
              .sort((a, b) => a - b)
              .map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-label={`Preview ${n} test CKB`}
                  aria-pressed={n === amount}
                  onClick={() => preview(n)}
                >
                  {n}
                </button>
              ))}
          </div>
          <small role="status">
            {match ? `From ${match.minimum} CKB` : "Base alert"} ·{" "}
            {sampleSound === "custom"
              ? "Custom melody"
              : sampleSound === "none"
                ? "No sound"
                : sounds[sampleSound]}
            {voice !== "off" &&
              amount < threshold &&
              ` · Voice starts at ${threshold} CKB`}
          </small>
        </div>
      )}
      <Listen
        key={[
          threshold,
          sampleSound,
          JSON.stringify(fields.cue),
          voice,
          sound,
          volume,
          rate,
          showAmount,
          seconds,
          amount,
          russian,
        ].join("/")}
        page={page}
        input={sample}
        seconds={seconds}
      />
      {voice !== "off" && (
        <p>
          Reading ends with the alert at {seconds}s. Allow about {suggested}s
          for a long message.{" "}
          {seconds < suggested && (
            <button
              type="button"
              className="pd-link"
              onClick={() => setSeconds(suggested)}
            >
              Use {suggested}s
            </button>
          )}
        </p>
      )}
      <p>
        {fields.cue
          ? "Custom melodies play for messages. Amount rules take priority. Other requests keep their usual sounds."
          : "Amount visibility and the base sound also apply to other viewer requests."}
      </p>
    </section>
  );
}
