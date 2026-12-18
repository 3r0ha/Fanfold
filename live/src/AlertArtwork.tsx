import { useState } from "react";
import { packTiming, publishable } from "../shared/catalog.ts";
import type { Page } from "../shared/channel.ts";
import type { Stage, Layer } from "../shared/scenario.ts";
import { Art } from "./Art";
import { messageStage } from "./requestReview.ts";
import "./alert-artwork.css";

type Props = {
  page: Page;
  item: Page["offers"][number];
  edit: (patch: Partial<Page>) => void;
  setSeconds: (value: number) => void;
  stages?: Stage[];
  selectedStage?: string;
};

function Sample({
  page,
  item,
  layers,
}: Pick<Props, "page" | "item"> & { layers: Layer[] }) {
  const [offset, seek] = useState(0);
  const at = Math.min(offset, item.seconds - 0.1);
  const stage = messageStage(
    {
      ...page,
      messageArt: layers,
      offers: page.offers.map((o) =>
        o.kind === "message" ? { ...o, enabled: true } : o,
      ),
    },
    "Mira",
    "That was incredible!",
    item.amount,
    false,
  );
  if (!stage) return <p>Finish your page details to see the alert preview.</p>;
  return (
    <>
      <div
        className="pd-art-preview"
        style={{ backgroundColor: page.background }}
        role="img"
        aria-label="Sample alert with background and donor card"
      >
        <Art
          stage={stage}
          count={0}
          score={0}
          remaining={item.seconds - at}
          elapsed={at}
          preview={false}
          scrub
        />
      </div>
      {layers.some(
        (l) => l.duration || l.delay || (l.motion && l.motion !== "still"),
      ) && (
        <label className="pd-label">
          <span>
            Preview time{" "}
            <small>
              {at.toFixed(1)} / {item.seconds}s
            </small>
          </span>
          <input
            type="range"
            min={0}
            max={item.seconds - 0.1}
            step={0.1}
            value={at}
            onChange={(e) => seek(Number(e.target.value))}
          />
        </label>
      )}
    </>
  );
}

function Timing({
  layers,
  seconds,
  setSeconds,
}: {
  layers: Layer[];
  seconds: number;
  setSeconds: Props["setSeconds"];
}) {
  const { minimumSeconds } = packTiming(layers);
  if (minimumSeconds <= seconds) return null;
  if (minimumSeconds > 90)
    return (
      <p role="status">
        These layers need {minimumSeconds}s. Shorten their timing in Studio to
        90s or less.
      </p>
    );
  return (
    <>
      <p role="status">The {seconds}s card would cut off the design.</p>
      <button
        className="btn"
        type="button"
        onClick={() => setSeconds(minimumSeconds)}
      >
        Extend alert to {minimumSeconds}s
      </button>
    </>
  );
}

function ChooseLayers({
  page,
  item,
  stage,
  edit,
  setSeconds,
  done,
}: Props & { stage: Stage; done: () => void }) {
  const eligible = stage.layers.filter(publishable);
  const [selection, select] = useState<number[]>(() =>
    eligible.length > 8 ? [] : eligible.map((_, i) => i),
  );
  const layers = eligible.filter((_, i) => selection.includes(i));
  const fits = packTiming(layers).minimumSeconds <= item.seconds;
  const excluded = stage.layers.length - eligible.length;
  return (
    <>
      {excluded > 0 && (
        <p>
          {excluded} excluded. Images, hidden layers and other creators’ paid
          designs stay in Studio.
        </p>
      )}
      {eligible.length ? (
        <>
          <details
            className="pd-art-layers"
            open={eligible.length > 8 || undefined}
          >
            <summary>Choose layers · {selection.length} of 8 selected</summary>
            {eligible.map((l, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: selection is scoped to the current scene
              <label key={i}>
                <input
                  type="checkbox"
                  checked={selection.includes(i)}
                  disabled={selection.length >= 8 && !selection.includes(i)}
                  onChange={(e) =>
                    select(
                      e.target.checked
                        ? [...selection, i]
                        : selection.filter((n) => n !== i),
                    )
                  }
                />
                <i aria-hidden style={{ backgroundColor: l.color }} />
                {l.text || l.kind}
              </label>
            ))}
          </details>
          <Timing
            layers={layers}
            seconds={item.seconds}
            setSeconds={setSeconds}
          />
          {!!layers.length && fits && (
            <Sample page={page} item={item} layers={layers} />
          )}
          <p>
            Saving publishes a copy behind the message. Use your own artwork or
            CC0 designs. Check the preview for any text you want to keep
            private.
          </p>
          <button
            className="btn"
            type="button"
            disabled={!layers.length || !fits}
            onClick={() => {
              edit({ messageArt: structuredClone(layers) });
              done();
            }}
          >
            Use{" "}
            {layers.length !== eligible.length ? "selected" : "current scene"}{" "}
            layers
          </button>
        </>
      ) : (
        <p>
          No public layers in this scene. Try a different scene or add shapes in
          Studio.
        </p>
      )}
    </>
  );
}

export function AlertArtwork(props: Props) {
  const { page, item, edit, stages = [], selectedStage, setSeconds } = props;
  const [picking, setPicking] = useState(false);
  const [id, choose] = useState(selectedStage);
  const stage = stages.find((s) => s.id === id) ?? stages[0];
  const art = page.messageArt;
  return (
    <details className="pd-artwork">
      <summary>
        Message background ·{" "}
        {art
          ? `${art.length} ${art.length === 1 ? "layer" : "layers"}`
          : "From Studio"}
      </summary>
      <div className="pd-fields">
        {art && !picking ? (
          <>
            {packTiming(art).minimumSeconds <= item.seconds && (
              <Sample page={page} item={item} layers={art} />
            )}
            <Timing
              layers={art}
              seconds={item.seconds}
              setSeconds={setSeconds}
            />
            {stage && (
              <button
                className="btn"
                type="button"
                onClick={() => setPicking(true)}
              >
                Change background
              </button>
            )}
            <button
              className="btn"
              type="button"
              onClick={() => edit({ messageArt: undefined })}
            >
              Remove background
            </button>
          </>
        ) : (
          <>
            {stage && (
              <>
                <label className="pd-label">
                  Studio scene
                  <select
                    value={stage.id}
                    onChange={(e) => choose(e.target.value)}
                  >
                    {stages.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title}
                      </option>
                    ))}
                  </select>
                </label>
                <ChooseLayers
                  {...props}
                  key={stage.id}
                  stage={stage}
                  done={() => setPicking(false)}
                />
              </>
            )}
            {art && (
              <button
                type="button"
                className="btn"
                onClick={() => setPicking(false)}
              >
                Keep current background
              </button>
            )}
            <p>
              Design in <a href="#studio">Studio</a> or add a component from the{" "}
              <a href="#catalog">Catalog</a>, then return here.
            </p>
          </>
        )}
      </div>
    </details>
  );
}
