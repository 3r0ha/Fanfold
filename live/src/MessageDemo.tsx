import {
  useEffect,
  useEffectEvent,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  ArrowDown,
  ArrowRight,
  Check,
  Download,
  RotateCcw,
  Volume2,
  VolumeX,
} from "lucide-react";
import { alertDesignPresets } from "../shared/alertDesign.ts";
import { validateMessageRuns } from "../shared/messageRuns.ts";
import {
  duration,
  limit,
  minimum,
  rehearse,
  rehearsalPage,
  type RehearsalStep,
} from "../shared/rehearsal.ts";
import evidence from "../docs/message-runs.json";
import portrait from "../demo/portrait.webp";
import logo from "../demo/fanfold.webp";
import { Art } from "./Art";
import { messageStage } from "./requestReview.ts";
import { enableAudio, playSound } from "./sound.ts";
import "./message-demo.css";

const record = validateMessageRuns(evidence);
const reportUrl =
  "data:application/json;charset=utf-8," +
  encodeURIComponent(JSON.stringify(record, null, 2));
const phases: Record<RehearsalStep, string> = {
  compose: "Write a message",
  review: "Review as the streamer",
  confirm: "Confirm as the viewer",
  playing: "Tip on hold",
  declined: "Declined before payment",
  released: "Hold released",
  settled: "Tip settled",
};
const seconds = (ms: number) => Number((ms / 1000).toFixed(3)) + "s";
const percent = (ms: number) => (ms / limit) * 100 + "%";
const speed = 5;

function Reports() {
  return (
    <section className="md-reports" aria-labelledby="md-evidence">
      <div className="md-heading">
        <h2 id="md-evidence" tabIndex={-1}>
          Two runs in OBS
        </h2>
        <a href={reportUrl} download="fanfold-obs-receipts.json">
          <Download size={17} /> Download JSON
        </a>
      </div>
      <p>
        These are saved results from a private Fiber devnet. Both messages ran
        in OBS for a 30-second slot. The first fell 227 milliseconds short of
        the payment threshold.
      </p>
      <div className="md-rows">
        {record.runs.map((run) => (
          <details key={run.id}>
            <summary>
              <span>{seconds(run.observedMs)} visible</span>
              <span className="md-mini" aria-hidden="true">
                <i style={{ width: percent(run.observedMs) }} />
              </span>
              <strong>
                {run.status === "paid" ? "1 test CKB paid" : "Hold released"}
              </strong>
            </summary>
            <dl>
              <dt>Receiver invoice</dt>
              <dd>{run.invoice}</dd>
              <dt>Sender payment</dt>
              <dd>{run.payment}</dd>
              <dt>Payment hash</dt>
              <dd>
                <code>{run.hash}</code>
              </dd>
              <dt>Created</dt>
              <dd>{run.createdAt.replace("T", " ").replace("Z", " UTC")}</dd>
            </dl>
          </details>
        ))}
      </div>
      <p>
        We checked each payment hash against both local Fiber nodes. The OBS
        browser source reported visible time. Neither run was broadcast. The
        reports can’t tell us whether anyone saw or heard the message.
      </p>
    </section>
  );
}

export default function MessageDemo({ home }: { home?: string }) {
  const [step, act] = useReducer(rehearse, "compose");
  const [name, rename] = useState("Mira");
  const [message, edit] = useState("One more round for chat?");
  const [design, change] = useState("Studio");
  const [audible, toggle] = useState(false);
  const [cutoff, setCutoff] = useState(limit);
  const [clock, seek] = useState(0);
  const stage = useMemo(
    () =>
      messageStage(rehearsalPage(design), name, message, record.amount, false),
    [name, message, design],
  );
  const canSend = !!stage && !!message.trim();
  const editing = step === "compose";
  const playing = step === "playing";
  const done = step === "released" || step === "settled";
  const visible = playing || done ? Math.min(clock, cutoff) : cutoff;
  const frameView = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const lastStep = useRef(step);
  const stopSound = useRef<ReturnType<typeof playSound>>(undefined);
  useEffect(() => {
    if (lastStep.current === step) return;
    lastStep.current = step;
    title.current?.focus({ preventScroll: true });
  }, [step]);
  const finish = useEffectEvent(() => act({ visibleMs: cutoff }));
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const ms = Math.max(
        0,
        Math.min(limit, Math.floor((now - start) * speed)),
      );
      seek(ms);
      if (ms === limit) finish();
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      stopSound.current?.();
      stopSound.current = undefined;
    };
  }, [playing]);

  function start() {
    frameView.current?.scrollIntoView({ block: "nearest" });
    if (audible) {
      enableAudio();
      stopSound.current = playSound(rehearsalPage(design).alerts!.cue!);
    }
    seek(0);
    act("hold");
  }
  function restart(newCutoff = cutoff) {
    seek(0);
    setCutoff(newCutoff);
    act("reset");
  }
  function jump(id: string) {
    const node = document.getElementById(id);
    node?.focus({ preventScroll: true });
    node?.scrollIntoView({ block: "start" });
  }

  return (
    <main className="md-demo">
      <header>
        <a className="md-brand" href={home ?? "./"}>
          <img width={42} height={42} alt="" src={logo} />
          Fanfold
        </a>
        <nav>
          {home && <a href={home}>Home</a>}
          <button type="button" onClick={() => jump("md-evidence")}>
            OBS receipts <ArrowDown size={16} />
          </button>
        </nav>
      </header>
      <section className="md-lab" aria-label="Tip rehearsal">
        <div className="md-intro">
          <h1>
            A tip for time
            <br />
            <em>on screen.</em>
          </h1>
          <p>
            Play both sides of a donation. If the message disappears too soon,
            Fiber releases the hold and the viewer keeps the tip.
          </p>
        </div>
        <div className="md-player">
          <div className="md-frame" ref={frameView}>
            <img
              src={portrait}
              fetchPriority="high"
              alt="Sample streamer in a home studio"
            />
            <span className="md-id">
              {playing
                ? "Simulated playback · 5×"
                : "Rehearsal · no funds move"}
            </span>
            {stage && (!playing || clock < cutoff) && (
              <Art
                stage={stage}
                score={0}
                count={0}
                remaining={duration - clock / 1000}
                elapsed={playing ? clock / 1000 : 1}
                preview={false}
              />
            )}
            {playing && clock >= cutoff && (
              <span className="md-hidden">Message off screen</span>
            )}
          </div>
          <div className="md-tools">
            <label>
              Alert style
              <select
                disabled={!editing}
                value={design}
                onChange={(e) => change(e.target.value)}
              >
                {alertDesignPresets.map((p) => (
                  <option key={p.name}>{p.name}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={playing || done || step === "declined"}
              aria-pressed={audible}
              onClick={() => toggle(!audible)}
            >
              {audible ? <Volume2 size={17} /> : <VolumeX size={17} />} Chime{" "}
              {audible ? "on" : "off"}
            </button>
          </div>
          <div className="md-timing">
            <label htmlFor="md-cut">
              {playing || done ? "Simulated time on screen" : "Time on screen"}
              <b>{seconds(visible)} / 30s</b>
            </label>
            <div className="md-track">
              <div className="md-line">
                <i style={{ width: percent(visible) }} />
              </div>
              <input
                id="md-cut"
                type="range"
                min="0"
                max={limit}
                step={playing || done ? 1 : 100}
                value={playing ? visible : cutoff}
                disabled={playing || done || step === "declined"}
                aria-valuetext={seconds(visible) + " visible out of 30 seconds"}
                aria-describedby="md-threshold"
                onChange={(e) => setCutoff(Number(e.target.value))}
              />
            </div>
            <p id="md-threshold">
              The message needs <strong>22.5s</strong> of visible time.{" "}
              {playing || done || step === "declined"
                ? "That’s 75% of the slot."
                : "Drag to try a shorter run."}
            </p>
          </div>
        </div>
        <section className="md-controls" aria-labelledby="md-step">
          <h2 id="md-step" ref={title} tabIndex={-1}>
            {phases[step]}
          </h2>
          {editing ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (canSend) act("submit");
              }}
            >
              <label>
                Your name
                <input
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                  maxLength={32}
                  placeholder="Viewer name"
                  required
                />
              </label>
              <label>
                Message
                <textarea
                  rows={2}
                  value={message}
                  onChange={(e) => edit(e.target.value)}
                  maxLength={120}
                  placeholder="What should appear on screen?"
                  required
                />
              </label>
              {!canSend && (
                <p role="status">
                  {!name.trim() || !message.trim()
                    ? "Add a name and a message to continue."
                    : "Try shorter, plain text without angle brackets."}
                </p>
              )}
              <button className="md-go" disabled={!canSend} type="submit">
                Send for review <ArrowRight size={19} />
              </button>
            </form>
          ) : (
            <>
              {(step === "review" || step === "confirm") && (
                <blockquote>
                  <b>{name} · 1 test CKB</b>
                  {message}
                </blockquote>
              )}
              {step === "review" && (
                <>
                  <p>
                    Would you show this on your stream? The viewer only confirms
                    the hold after you approve.
                  </p>
                  <div className="md-actions">
                    <button
                      type="button"
                      className="md-go"
                      onClick={() => act("approve")}
                    >
                      Approve <Check size={18} />
                    </button>
                    <button type="button" onClick={() => act("decline")}>
                      Decline
                    </button>
                  </div>
                </>
              )}
              {step === "confirm" && (
                <>
                  <p>
                    The streamer accepted. Put 1 test CKB on hold for the
                    30-second slot. Watch it play at 5× speed.
                  </p>
                  <div className="md-actions">
                    <button type="button" className="md-go" onClick={start}>
                      Confirm hold <ArrowRight size={18} />
                    </button>
                    <button type="button" onClick={() => restart()}>
                      Back
                    </button>
                  </div>
                </>
              )}
              {playing && (
                <>
                  <p>
                    {clock < cutoff
                      ? "The message is on screen. Hide it early to see how that changes the payout."
                      : "The slot is still running. Hidden time doesn’t count."}
                  </p>
                  <button
                    type="button"
                    className="md-go"
                    disabled={clock >= cutoff}
                    onClick={() => {
                      setCutoff(clock);
                    }}
                  >
                    Hide for the rest of the slot
                  </button>
                </>
              )}
              {(done || step === "declined") && (
                <>
                  <p>
                    {done
                      ? seconds(cutoff) +
                        " visible. " +
                        (step === "released"
                          ? "The message fell short of 22.5 seconds. The viewer keeps the full tip."
                          : "The message met the threshold. In this example the streamer earns 1 test CKB.")
                      : "The viewer keeps their tip. No invoice or payment was needed."}
                  </p>
                  <button
                    type="button"
                    className="md-go"
                    onClick={() => restart(step === "settled" ? 15000 : limit)}
                  >
                    <RotateCcw size={17} />{" "}
                    {step === "settled" ? "Try a 15s cutoff" : "Try a full 30s"}
                  </button>
                </>
              )}
            </>
          )}
          <small>
            This simulation runs in your browser. Your message stays in this
            tab.
          </small>
        </section>
      </section>
      <Reports />
      <footer>
        <span>Fanfold · Fiber Network Product Hackathon</span>
        {home && <a href="#docs/settlement">How payments work →</a>}
        <button
          type="button"
          onClick={() => {
            restart();
            window.scrollTo(0, 0);
          }}
        >
          Start over ↑
        </button>
      </footer>
    </main>
  );
}
