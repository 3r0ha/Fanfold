import { lazy, Suspense, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, ChevronLeft, ChevronRight, Play } from "lucide-react";
import { masks } from "../shared/masks.ts";
import type { Campaign } from "../shared/partners.ts";
import type { Scenario } from "../shared/scenario.ts";
import { preflight } from "../shared/preflight.ts";
import {
  buildSponsoredShow,
  pollChoices,
  showAccent,
  showFormats,
  sponsoredShowSchema,
  type SponsoredShowInput,
} from "../shared/sponsoredShows.ts";
import { Art } from "./Art";
import { Dialog } from "./Dialogs";
import { MaskArt } from "./MaskArt";
import { portrait } from "./sampleFace";
import "./sponsored-shows.css";

const Rehearsal = lazy(() =>
  import("./Rehearsal").then((m) => ({ default: m.Rehearsal })),
);
type Props = {
  campaign?: Pick<Campaign, "brand" | "message" | "banner"> & { id?: string };
  onOpen: (scenario: Scenario) => void;
};
type Format = SponsoredShowInput["format"];
const formats: Format[] = ["challenge", "poll", "break"];

function prepare(input: SponsoredShowInput) {
  const valid = sponsoredShowSchema.safeParse(input);
  if (!valid.success) {
    const field = valid.error.issues[0]?.path[0];
    const message = {
      brand: "Enter a brand name in plain text.",
      prompt: "Write a short prompt in plain text.",
      choices: "Enter both answers in plain text.",
      seconds: "Set a length between 5 and 90 seconds.",
      target: "Set a whole number between 1 and 500.",
      pause: "Set the countdown between 2 and 30 seconds.",
      message: "Use plain text for the ending.",
    };
    return {
      error:
        message[field as keyof typeof message] ?? "Check your show details.",
    };
  }
  try {
    const scenario = buildSponsoredShow(valid.data);
    const report = preflight(scenario);
    if (!report.launch.free)
      return { error: "This show can’t run for free. Check your media." };
    return { scenario, seconds: report.longestSeconds };
  } catch (error) {
    return {
      error:
        error instanceof Error ? error.message : "Check the selected format.",
    };
  }
}

function Form({ campaign, onOpen }: Props) {
  const [brand, setBrand] = useState(campaign?.brand ?? "Tapefoil");
  const [message, setMessage] = useState(
    campaign?.banner ? "" : (campaign?.message ?? "Thanks for joining us!"),
  );
  const [format, choose] = useState<Format>("challenge");
  const [edits, change] = useState<
    Partial<Record<Format, Partial<SponsoredShowInput>>>
  >({});
  const [pause, setPause] = useState(4);
  const [mask, setMask] = useState("");
  const [accent, setAccent] = useState(showAccent);
  const [art, setArt] = useState<"all" | "final">("all");
  const [index, select] = useState(0);
  const [test, rehearse] = useState<Scenario>();
  const {
    prompt,
    seconds,
    target,
    choices = pollChoices,
  } = { ...showFormats[format], ...edits[format] };
  const poll = format === "poll";
  const challenge = format === "challenge";
  const banner = campaign?.banner;
  const {
    scenario,
    error,
    seconds: duration,
  } = prepare({
    brand,
    format,
    prompt,
    seconds,
    pause,
    accent,
    art,
    ...(banner ? { banner } : { message }),
    ...(mask && { mask }),
    ...(poll && { choices }),
    ...(format !== "break" && { target }),
  });
  const stage = scenario?.stages[index] ?? scenario?.stages[0];
  const finish = scenario?.stages.findIndex((s) => s.mode === "win") ?? 0;
  function patch(data: Partial<SponsoredShowInput>) {
    change({ ...edits, [format]: { ...edits[format], ...data } });
  }
  function skip(by: number) {
    if (!scenario) return;
    const length = scenario.stages.length;
    select((index + length + by) % length);
  }

  return (
    <section className="pshow">
      <h1>Build a branded show</h1>
      <p>
        {campaign
          ? "Use a copy of your brief."
          : "Try a sample brand or enter your own."}{" "}
        In Studio, choose <b>Set up round → Free</b> so viewers can join without
        paying. This show doesn’t book, verify or pay for a banner spot.
      </p>
      <fieldset className="pshow-formats" aria-label="Show format">
        {formats.map((id) => (
          <button
            type="button"
            key={id}
            aria-pressed={id === format}
            onClick={() => {
              choose(id);
              select(0);
            }}
          >
            {showFormats[id].title}
          </button>
        ))}
      </fieldset>
      <div className="pshow-grid">
        <div className="pshow-preview">
          <div
            className="pshow-frame"
            role="img"
            aria-label={
              stage
                ? "Sample stream with " + stage.title + " · " + stage.prompt
                : "Preview unavailable"
            }
          >
            {stage && (
              <>
                <img src="/portrait.png" alt="" width={1672} height={941} />
                {stage.mask && (
                  <MaskArt
                    mask={stage.mask}
                    points={portrait}
                    width={1672}
                    height={941}
                  />
                )}
                <Art
                  key={stage.id}
                  stage={stage}
                  count={0}
                  score={0}
                  elapsed={0}
                  remaining={stage.seconds}
                  preview={false}
                  scrub
                />
              </>
            )}
            {!stage && <span>Finish your edits to see the preview</span>}
          </div>
          {stage && scenario && (
            <div className="pshow-scrub">
              <button
                type="button"
                aria-label="Previous scene"
                onClick={() => skip(-1)}
              >
                <ChevronLeft size={18} />
              </button>
              <select
                aria-label="Preview scene"
                value={index}
                onChange={(e) => select(Number(e.target.value))}
              >
                {scenario.stages.map((s, i) => (
                  <option key={s.id} value={i}>
                    {i + 1}. {s.title} · {s.seconds}s
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-label="Next scene"
                onClick={() => skip(1)}
              >
                <ChevronRight size={18} />
              </button>
            </div>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="pshow-actions">
            <button
              type="button"
              className="pm-quiet"
              disabled={!scenario}
              onClick={() => rehearse(scenario)}
            >
              <Play size={15} aria-hidden /> Test run
            </button>
            <button
              type="button"
              className="pm-primary"
              disabled={!scenario}
              onClick={() => scenario && onOpen(scenario)}
            >
              Open in Studio <ArrowUpRight size={16} aria-hidden />
            </button>
          </div>
          {scenario && (
            <p>
              Preview only · {scenario.stages.length} scenes · up to {duration}
              s. Opening an editable copy won’t start the stream.
            </p>
          )}
        </div>
        <div className="pshow-controls">
          <p>{showFormats[format].help}</p>
          <div className="pshow-row">
            <label>
              Brand
              <input
                maxLength={32}
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
              />
            </label>
            <label className="pshow-color">
              Accent
              <input
                type="color"
                value={accent}
                onChange={(e) => setAccent(e.target.value)}
              />
            </label>
          </div>
          <label>
            {challenge
              ? "Challenge for the host"
              : poll
                ? "Question for viewers"
                : "Opening line"}
            <input
              maxLength={60}
              value={prompt}
              onFocus={() => select(challenge ? 2 : 0)}
              onChange={(e) => patch({ prompt: e.target.value })}
            />
          </label>
          {poll && (
            <div className="pshow-row">
              {[0, 1].map((i) => (
                <label key={i}>
                  Answer {i + 1}
                  <input
                    maxLength={32}
                    value={choices[i]}
                    onFocus={() => select(i * 2 + 1)}
                    onChange={(e) =>
                      patch({
                        choices: choices.map((name, j) =>
                          i === j ? e.target.value : name,
                        ),
                      })
                    }
                  />
                </label>
              ))}
            </div>
          )}
          <div className="pshow-row">
            {format !== "break" && (
              <label>
                {poll ? "Votes needed" : "Taps needed"}
                <input
                  type="number"
                  min={1}
                  max={500}
                  step={1}
                  inputMode="numeric"
                  value={target || ""}
                  onChange={(e) => patch({ target: Number(e.target.value) })}
                />
              </label>
            )}
            <label>
              {challenge ? "Per stage" : poll ? "Poll" : "Break"} (s)
              <input
                type="number"
                min={5}
                max={90}
                inputMode="numeric"
                value={seconds || ""}
                onChange={(e) => patch({ seconds: Number(e.target.value) })}
              />
            </label>
            <label>
              {format === "break" ? "Intro" : "Pause"} (s)
              <input
                type="number"
                min={2}
                max={30}
                inputMode="numeric"
                value={pause || ""}
                onChange={(e) => setPause(Number(e.target.value))}
              />
            </label>
          </div>
          <p>
            {poll
              ? "A tie stays open until someone leads. If time runs out first, the poll closes without a winner."
              : challenge
                ? "Taps unlock a countdown, then the host has the same time limit to finish or pass."
                : "The countdown starts automatically after the intro."}
          </p>
          {banner ? (
            <label>
              Brief artwork
              <select
                value={art}
                onChange={(e) => {
                  const end = e.target.value === "final";
                  setArt(end ? "final" : "all");
                  select(end ? finish : 0);
                }}
              >
                <option value="all">Every scene</option>
                <option value="final">Winning scenes only</option>
              </select>
              <small>
                The image fits inside the show graphic. Booked placement and
                private notes stay in the brief.
              </small>
            </label>
          ) : (
            <label>
              Closing line
              <textarea
                rows={2}
                maxLength={120}
                value={message}
                placeholder="Use the result as the closing line"
                onFocus={() => select(finish)}
                onChange={(e) =>
                  setMessage(e.target.value.replace(/[\n\r]/g, " "))
                }
              />
            </label>
          )}
          <label>
            Mask for the finale
            <select
              value={mask}
              onChange={(e) => {
                setMask(e.target.value);
                select(finish);
              }}
            >
              <option value="">No mask</option>
              {masks.map((m) => (
                <option key={m.name}>{m.name}</option>
              ))}
            </select>
            {mask && (
              <small>
                The preview uses a sample face. Enable the camera screen in Host
                to show the mask on stream.
              </small>
            )}
          </label>
        </div>
      </div>
      {test &&
        createPortal(
          <Dialog
            title={"Test run · " + test.name}
            width={780}
            close={() => rehearse(undefined)}
          >
            <Suspense fallback={<div className="ff-edit-form">Opening…</div>}>
              <Rehearsal
                scenario={test}
                onEdit={() => {
                  rehearse(undefined);
                  onOpen(test);
                }}
              />
            </Suspense>
          </Dialog>,
          document.body,
        )}
    </section>
  );
}

export function SponsoredShows(props: Props) {
  return (
    <Form
      key={props.campaign?.id ?? props.campaign?.brand ?? "example"}
      {...props}
    />
  );
}
