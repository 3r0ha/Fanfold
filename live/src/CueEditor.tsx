import { useRef, useState } from "react";
import { Delete, Minus, Play, Plus, RotateCcw, Square } from "lucide-react";
import { defaultCue, type AlertCue } from "../shared/alertCue.ts";
import { useCuePreview } from "./useCuePreview";
import "./cue-editor.css";

const notes = ["Rest", "C", "D", "E", "F", "G", "A", "B", "C6"];
const slots = [0, 1, 2, 3, 4, 5, 6, 7];
const instruments: Record<AlertCue["instrument"], string> = {
  bell: "Bells",
  keys: "Electric piano",
  synth: "Synth",
  marimba: "Marimba",
};

export function CueEditor({
  cue,
  change,
}: {
  cue: AlertCue;
  change: (cue: AlertCue, group?: string) => void;
}) {
  const [cursor, focus] = useState(0);
  const [whole, setWhole] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const { active, notice, play, stop } = useCuePreview(panel);
  const { steps, bpm, volume, instrument } = cue;
  const at = Math.min(cursor, steps.length, 7);
  const canRest = steps.some((pitch, i) => pitch && i !== at);
  function patch(values: Partial<AlertCue>, group?: string) {
    stop();
    change({ ...cue, ...values }, group);
  }
  function enter(pitch: number) {
    if (pitch === 0 && !canRest) return;
    const next = [...steps];
    next[at] = pitch;
    patch({ steps: next });
    focus((at + 1) % 8);
    if (pitch) {
      setWhole(false);
      play({ ...cue, steps: [pitch] });
    }
  }
  return (
    <div className="ff-cue" ref={panel}>
      <div className="ff-cue-head">
        <label>
          Instrument
          <select
            value={instrument}
            onChange={(e) =>
              patch({ instrument: e.target.value as AlertCue["instrument"] })
            }
          >
            {Object.entries(instruments).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="ff-cue-play"
          onClick={() => {
            if (active && whole) return stop();
            setWhole(true);
            play(cue);
          }}
        >
          {active && whole ? (
            <Square size={13} fill="currentColor" />
          ) : (
            <Play size={14} fill="currentColor" />
          )}
          {active && whole ? "Stop" : "Play"}
        </button>
      </div>
      <p>Pick a step, then tap a key. Each tap moves to the next step.</p>
      <fieldset className="ff-cue-steps" aria-label="Melody steps">
        {slots.map((i) => {
          const note = steps[i];
          return (
            <button
              type="button"
              key={i}
              aria-pressed={i === at}
              style={
                active && whole && note !== undefined
                  ? {
                      animationName: "ff-cue-beat",
                      animationDuration: `${30 / bpm}s`,
                      animationDelay: `${(30 * i) / bpm}s`,
                    }
                  : undefined
              }
              aria-label={`Step ${i + 1}, ${notes[note] ?? (i === steps.length ? "add note" : "empty")}`}
              disabled={i > steps.length}
              onClick={() => focus(i)}
            >
              {note === undefined ? (
                i === steps.length && <Plus size={14} />
              ) : note === 0 ? (
                <Minus size={13} />
              ) : (
                <>
                  <svg viewBox="0 0 18 27" aria-hidden="true">
                    <rect
                      x="1"
                      width="16"
                      y={23 - note * 2.7}
                      height="4"
                      rx="1.5"
                      fill="currentColor"
                    />
                  </svg>
                  {notes[note]}
                </>
              )}
            </button>
          );
        })}
      </fieldset>
      <fieldset className="ff-cue-notes" aria-label="Piano keys">
        {slots.map((i) => (
          <button
            type="button"
            key={i}
            aria-label={`Play and set ${notes[i + 1]} on step ${at + 1}`}
            onClick={() => enter(i + 1)}
          >
            {notes[i + 1]}
          </button>
        ))}
      </fieldset>
      <div className="ff-cue-tools">
        <button type="button" disabled={!canRest} onClick={() => enter(0)}>
          <Minus size={14} />
          Rest
        </button>
        <button
          type="button"
          disabled={!canRest || at === steps.length}
          onClick={() => {
            patch({ steps: steps.filter((_, i) => i !== at) });
            focus(Math.min(at, steps.length - 2));
          }}
        >
          <Delete size={15} aria-hidden />
          Delete
        </button>
        <button
          type="button"
          onClick={() => {
            stop();
            change(defaultCue());
            focus(0);
          }}
        >
          <RotateCcw size={13} />
          Reset
        </button>
      </div>
      <label className="ff-cue-range">
        Tempo
        <input
          aria-label="Melody tempo"
          type="range"
          min={100}
          max={240}
          value={bpm}
          aria-valuetext={`${bpm} BPM`}
          onChange={(e) => patch({ bpm: Number(e.target.value) }, "cue-speed")}
        />
        <span>{bpm} BPM</span>
      </label>
      <label className="ff-cue-range">
        Volume
        <input
          aria-label="Melody volume"
          type="range"
          min={5}
          max={100}
          value={Math.round(volume * 100)}
          aria-valuetext={`${Math.round(volume * 100)}%`}
          onChange={(e) =>
            patch({ volume: Number(e.target.value) / 100 }, "cue-volume")
          }
        />
        <span>{Math.round(volume * 100)}%</span>
      </label>
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
