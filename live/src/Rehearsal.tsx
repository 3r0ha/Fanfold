import { speakPrompt, stopPrompt, prepareSpeech } from "./speech";
import { prepareMusic, stopMusic, useMusic } from "./music";
import { Video } from "./Video";
import { requestStage, trackFor } from "../shared/music.ts";
import { requiredMs } from "../shared/playback.ts";
import { evaluateRule } from "../shared/rules.ts";
import { wheelPose } from "../shared/wheel.ts";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  ChevronRight,
  Dices,
  FastForward,
  Music2,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Square,
  Undo2,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  cancelMediaHint,
  hasCancelMedia,
  initial,
  ruleScope,
  step,
  validateScenario,
  type Scenario,
  type Event,
  type Run,
  type Stage,
} from "../shared/scenario.ts";
import { Art, enableAudio, playSound } from "./Art.tsx";
import "./rehearsal.css";

type Props = { scenario: Scenario; onEdit: (id: string) => void };
type Frame = { run: Run; elapsed: number; draw: number };
type State = Frame & { history: Frame[]; playing: boolean; revision: number };
type Action =
  | { kind: "tick"; revision: number; delta: number; nextDraw: number }
  | { kind: "rewind"; stageId?: string }
  | { kind: "reset"; nextDraw: number }
  | { kind: "pause" }
  | {
      kind: "event";
      event: Event;
      force?: number;
      nextDraw: number;
      fill?: boolean;
    };
function start(s: Scenario, draw: number): State {
  return {
    run: initial(s),
    draw,
    elapsed: 0,
    history: [],
    playing: true,
    revision: 0,
  };
}
function scene(s: Scenario, id: string) {
  const stage = s.stages.find((x) => x.id === id);
  if (!stage) throw Error("Stage missing");
  return stage;
}
// A fill is one undoable gesture. Before quorum no event can change
// the scene, so materialize the missing audience in one pass. The
// decisive event always goes through the same engine as the live room.
function fastForward(run: Run, stage: Stage, event: Event) {
  const count = stage.target - 1;
  if (count <= run.count) return run;
  if (event.type === "tap") return { ...run, count };
  if (event.type !== "choose" || stage.mode !== "vote") return run;
  const votes = { ...run.votes };
  for (let i = run.count; i < count; i++) votes[`guest-${i}`] = event.index;
  return { ...run, votes, count };
}
function reduce(s: Scenario, state: State, a: Action): State {
  const { run, elapsed, history, playing, revision, draw } = state;
  const stage = scene(s, run.stageId);
  if (a.kind === "reset")
    return { ...start(s, a.nextDraw), revision: revision + 1 };
  if (a.kind === "pause") return { ...state, playing: !playing };
  if (a.kind === "rewind") {
    const index = a.stageId
      ? history.findIndex((f) => f.run.stageId === a.stageId)
      : history.length - 1;
    if (index < 0) return state;
    const back = history[index];
    return {
      ...back,
      elapsed: a.stageId
        ? 0
        : Math.min(back.elapsed, scene(s, back.run.stageId).seconds - 0.1),
      history: history.slice(0, index),
      playing: false,
      revision: revision + 1,
    };
  }
  if (a.kind === "tick") {
    if (!playing || a.revision !== revision) return state;
    const next = elapsed + a.delta;
    if (next < stage.seconds) return { ...state, elapsed: next };
    if (run.outcome !== "active")
      return { ...state, playing: false, elapsed: stage.seconds };
  }
  if (run.outcome !== "active") return state;
  const manual = a.kind === "event";
  const event: Event = manual ? a.event : { type: "timeout" };
  const before = manual && a.fill ? fastForward(run, stage, event) : run;
  // The wheel and the engine consume the same sample from this scene's
  // entrance. Only an explicit branch override can change its outcome.
  const sample = manual ? (a.force ?? draw) : draw;
  const next = step(s, before, event, `guest-${before.count}`, sample);
  if (next === before) return state;
  const moved = next.stageId !== run.stageId;
  const stack = [...history, { run, elapsed, draw }];
  // Retain every scene entrance even during a very long tap rally.
  if (stack.length > 64) {
    const extra = stack.findIndex(
      (f, i) => i > 0 && stack[i - 1].run.stageId === f.run.stageId,
    );
    if (extra >= 0) stack.splice(extra, 1);
  }
  return {
    run: next,
    draw: moved ? a.nextDraw : draw,
    elapsed: moved ? 0 : event.type === "timeout" ? stage.seconds : elapsed,
    playing:
      playing &&
      (next.outcome === "active" || scene(s, next.stageId).mode === "cancel"),
    history: stack,
    revision: moved ? revision + 1 : revision,
  };
}
function subtitle(stage: Stage, run: Run) {
  switch (stage.mode) {
    case "vote":
      return run.count >= stage.target
        ? "Tied vote · Add a tiebreaker"
        : `Votes  ${run.count} / ${stage.target}`;
    case "rally":
      return `Taps  ${run.count} / ${stage.target}`;
    case "host":
      return "Host decision";
    case "score":
      return stage.condition
        ? "Rule check"
        : `Score check · ${stage.target} needed`;
    case "timer":
      return "Countdown";
    case "random":
      return stage.wheel ? "Spin the wheel" : "Random draw";
    case "win":
      return "Winning scene";
    case "cancel":
      return "Cancelled";
  }
}
function controlsLabel(stage: Stage) {
  switch (stage.mode) {
    case "win":
      return "Finish scene";
    case "score":
      return stage.condition ? "Check rule" : "Check score";
    case "timer":
      return "Finish countdown";
    case "random":
      return stage.wheel ? "Finish spin" : "Draw at random";
    default:
      return "Time out";
  }
}

function rehearsalNote(stage: Stage, run: Run, menu?: Stage) {
  if (run.outcome === "cancel")
    return "Cancelling a funded round releases all holds without a payout.";
  const final = stage.mode === "win";
  if (final && menu && menu.id !== stage.id)
    return "This ending skips the requested track and releases the pledge.";
  const checks = [
    final && "visible final artwork",
    final && stage.music && "unmuted music",
    stage.mask?.parts.length && "a mask on a visible face in Mask camera",
    stage.mode === "random" && "a visible draw in Host or the overlay",
  ].filter(Boolean);
  const condition = checks.length
    ? `A paid round requires at least ${requiredMs(stage.seconds) / 1000}s of ${checks.join(" and ")} in this scene.`
    : "In a paid round, pledges stay on hold until the result.";
  return stage.video
    ? condition +
        " YouTube playback stays free and doesn’t count toward payment."
    : condition;
}

export function Rehearsal(props: Props) {
  let valid: Scenario;
  try {
    valid = validateScenario(props.scenario);
    const invalid = valid.stages.find(hasCancelMedia);
    if (invalid) throw Error(`${invalid.title} · ${cancelMediaHint}`);
  } catch (error) {
    return (
      <p className="fr-invalid" role="alert">
        {error instanceof Error
          ? error.message
          : "Check the scenario before testing."}
      </p>
    );
  }
  return <Player {...props} scenario={valid} />;
}

function MusicBed({
  stage,
  trackId,
  playing,
  elapsed,
  retry,
}: {
  stage: Stage;
  trackId?: string;
  playing: boolean;
  elapsed: number;
  retry: () => void;
}) {
  const error = useMusic(stage, trackId, playing, elapsed);
  return error ? (
    <p className="fr-music-error" role="alert">
      {error}{" "}
      <button type="button" className="fr-enable" onClick={retry}>
        Retry music
      </button>
    </p>
  ) : null;
}

function Variables({
  vars,
  previous,
}: {
  vars: Run["vars"];
  previous: Run["vars"];
}) {
  if (!vars || Object.keys(vars).length === 0) return null;
  return (
    <dl className="fr-vars" aria-label="Scenario variables">
      {Object.entries(vars).map(([name, value]) => {
        const before = previous?.[name];
        const changed = before !== undefined && before !== value;
        return (
          <div key={name} data-changed={changed}>
            <dt>{name}</dt>
            <dd>
              {changed && <span>{before} → </span>}
              {value}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function Player({ scenario: s, onEdit }: Props) {
  const [state, dispatch] = useReducer(
    (current: State, a: Action) => reduce(s, current, a),
    s,
    (source) => start(source, Math.random()),
  );
  const [sound, setSound] = useState(false);
  const menu = requestStage(s);
  const [trackId, setTrackId] = useState(menu?.music?.tracks[0].id);
  const [music, setMusic] = useState<{
    key: string;
    state: "ready" | "pending" | "error";
    message?: string;
  }>();
  const preparation = useRef(0);
  useEffect(
    () => () => {
      if (preparation.current) {
        ++preparation.current;
        stopMusic();
      }
    },
    [],
  );
  const { run, elapsed, history, playing, revision, draw } = state;
  const stage = scene(s, run.stageId);
  const cue = stage.music
    ? stage
    : (menu ?? s.stages.find((item) => item.music && !trackFor(item)?.stream));
  const track = trackFor(stage, trackId) ?? (menu && trackFor(menu, trackId));
  const incoming = cue && trackFor(cue, trackId);
  const stream = incoming?.stream;
  const musicKey = stream ?? "local";
  const musicReady = music?.key === musicKey && music.state === "ready";
  const preparing = music?.key === musicKey && music.state === "pending";
  const audioError =
    music?.key === musicKey && music.state === "error" && music.message;

  // Sound effects may be enabled independently. External audio needs a
  // separate click for the displayed source, including after a track change.
  function enableSound(approveStream: boolean) {
    const request = ++preparation.current;
    setSound(true);
    enableAudio();
    prepareSpeech();
    if (!cue || (stream && !approveStream)) return;
    setMusic({ key: musicKey, state: "pending" });
    void prepareMusic(cue, trackId).then(
      () => {
        if (request === preparation.current)
          setMusic({ key: musicKey, state: "ready" });
      },
      (error: unknown) => {
        if (request === preparation.current)
          setMusic({
            key: musicKey,
            state: "error",
            message:
              error instanceof Error
                ? error.message
                : "Music unavailable. Try enabling sound again.",
          });
      },
    );
  }
  function toggleSound() {
    if (!sound) return enableSound(false);
    ++preparation.current;
    stopMusic();
    setSound(false);
    setMusic(undefined);
  }
  const active = run.outcome === "active";
  const remaining = Math.max(0, stage.seconds - elapsed);
  const votes = useMemo(() => {
    const totals = stage.choices.map(() => 0);
    for (const i of Object.values(run.votes)) totals[i]++;
    return totals;
  }, [stage.choices, run.votes]);
  const needed = Math.max(1, stage.target - run.count);
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const nextDraw = Math.random();
    const id = window.setInterval(() => {
      const now = performance.now();
      dispatch({
        kind: "tick",
        revision,
        delta: (now - last) / 1000,
        nextDraw,
      });
      last = now;
    }, 80);
    return () => clearInterval(id);
  }, [playing, revision]);
  const lastCue = useRef(-1);
  useEffect(() => {
    if (!sound) lastCue.current = -1;
    else if (lastCue.current !== revision) {
      lastCue.current = revision;
      return playSound(stage.cue ?? stage.sound);
    }
  }, [sound, revision, stage.sound, stage.cue]);
  useEffect(() => {
    if (sound && playing && stage.speak) {
      speakPrompt(stage);
      return stopPrompt;
    }
  }, [sound, playing, stage]);
  function send(event: Event, fill = false, force?: number) {
    dispatch({ kind: "event", event, fill, force, nextDraw: Math.random() });
  }
  function restart() {
    dispatch({ kind: "reset", nextDraw: Math.random() });
  }
  const mode = stage.mode;
  const ending =
    run.outcome === "win"
      ? "Success"
      : run.outcome === "cancel"
        ? "Cancelled"
        : null;
  const canPlay = active || (mode === "cancel" && remaining > 0);
  const passed = stage.condition
    ? evaluateRule(
        stage.condition,
        ruleScope(stage, run.vars, run.score, run.count, run.previousCount),
      ) !== 0
    : run.score >= stage.target;
  const wheel =
    stage.wheel &&
    wheelPose(
      stage.choices.length,
      draw,
      stage.wheel.turns,
      stage.seconds,
      elapsed,
    );
  const previous = history.findLast((frame) => frame.run.stageId !== stage.id)
    ?.run.vars;
  const trackChoice = menu?.music?.tracks;
  return (
    <section className="fr" aria-label="Local rehearsal">
      <div className="fr-layout">
        <div className="fr-player">
          <div
            className="ff-stage"
            data-scenario={s.stages[0].id}
            data-paused={!playing}
            data-at-start={elapsed === 0}
          >
            <Art
              key={revision}
              stage={stage}
              count={run.count}
              score={run.score}
              remaining={remaining}
              elapsed={elapsed}
              draw={draw}
              vars={run.vars}
              track={track?.title}
              preview={false}
            />
          </div>
          <div className="fr-track">
            <div style={{ width: `${(100 * elapsed) / stage.seconds}%` }} />
          </div>
          <div className="fr-transport">
            <button
              type="button"
              className="icon-btn"
              title={playing ? "Pause" : "Play"}
              aria-label={playing ? "Pause" : "Play"}
              disabled={!canPlay}
              onClick={() => dispatch({ kind: "pause" })}
            >
              {playing ? <Pause /> : <Play />}
            </button>
            <span>{Math.ceil(remaining)}s left</span>
            <button
              type="button"
              className="icon-btn"
              title={sound ? "Mute" : "Enable stage sounds"}
              aria-label="Stage sounds"
              aria-pressed={sound}
              onClick={toggleSound}
            >
              {sound ? <Volume2 /> : <VolumeX />}
            </button>
            <button
              type="button"
              className="icon-btn"
              title="Undo last action"
              aria-label="Undo last action"
              disabled={!history.length}
              onClick={() => dispatch({ kind: "rewind" })}
            >
              <Undo2 />
            </button>
            <button
              type="button"
              className="icon-btn"
              title="Restart run"
              aria-label="Restart run"
              onClick={restart}
            >
              <RotateCcw />
            </button>
          </div>
          {trackChoice && (
            <label className="fr-music">
              <Music2 size={16} /> Request
              <select
                aria-label="Requested track"
                value={trackId}
                onChange={(e) => setTrackId(e.target.value)}
              >
                {trackChoice.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          {stage.music && stage !== menu && (
            <div className="fr-music">
              <Music2 size={16} />
              {track?.title}
            </div>
          )}
          {stream && (
            <p className="fr-source">
              Allowing music sends a request to{" "}
              <bdi>{new URL(stream).host}</bdi>.
            </p>
          )}
          {incoming && !musicReady && (
            <button
              type="button"
              className="fr-enable"
              disabled={preparing}
              onClick={() => enableSound(true)}
            >
              <Volume2 />{" "}
              {preparing
                ? "Preparing track…"
                : stream
                  ? "Allow stream and enable sound"
                  : sound
                    ? "Enable music"
                    : "Enable sound to hear music"}
            </button>
          )}
          {audioError && (
            <p className="fr-music-error" role="alert">
              {audioError}
            </p>
          )}
          <MusicBed
            key={revision}
            stage={stage}
            trackId={trackId}
            playing={playing && sound && musicReady}
            elapsed={elapsed}
            retry={() => enableSound(true)}
          />
          {stage.video && playing && (
            <div className="fr-video">
              <Video key={revision} stage={stage} elapsed={elapsed} />
            </div>
          )}
        </div>
        <div className="fr-panel">
          <div className="fr-meta">
            <span>{ending || subtitle(stage, run)}</span>
            <strong>Score {run.score}</strong>
          </div>
          <h3 aria-live="polite">{stage.title}</h3>
          <p>{stage.prompt}</p>
          <Variables vars={run.vars} previous={previous} />
          {active && (
            <>
              {(mode === "vote" || mode === "host" || mode === "random") && (
                <div className="fr-choices">
                  {stage.choices.map((choice, i) => {
                    const choose = () =>
                      mode === "random"
                        ? send(
                            { type: "timeout" },
                            false,
                            (i + 0.5) / stage.choices.length,
                          )
                        : send({ type: "choose", index: i });
                    return (
                      // biome-ignore lint/suspicious/noArrayIndexKey: Choices in a test run are immutable and identified by their ballot position.
                      <div key={`${stage.id}/${i}`}>
                        <button
                          type="button"
                          className="fr-choice"
                          onClick={choose}
                        >
                          <span>
                            {choice.label}
                            {choice.points
                              ? `  ${choice.points > 0 ? "+" : ""}${choice.points}`
                              : ""}
                          </span>
                          {mode === "vote" ? (
                            <b>{votes[i]}</b>
                          ) : (
                            <ChevronRight />
                          )}
                        </button>
                        {mode === "vote" && needed > 1 && (
                          <button
                            type="button"
                            className="fr-fill"
                            title={`Add ${needed} votes for ${choice.label}`}
                            aria-label={`Add ${needed} votes for ${choice.label}`}
                            onClick={() =>
                              send({ type: "choose", index: i }, true)
                            }
                          >
                            +{needed}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              {mode === "rally" && (
                <div className="fr-taps">
                  <button
                    type="button"
                    className="btn accent"
                    onClick={() => send({ type: "tap" })}
                  >
                    Tap
                  </button>
                  {needed > 1 && (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => send({ type: "tap" }, true)}
                    >
                      Add {needed} taps
                    </button>
                  )}
                </div>
              )}
              {mode === "score" && (
                <div className="fr-rule">
                  {stage.condition && <code>{stage.condition}</code>}
                  {stage.condition?.includes("$previousCount") && (
                    <span>Previous count · {run.previousCount ?? 0}</span>
                  )}
                  <span>
                    {passed ? "Pass" : "Fail"} →{" "}
                    {stage.choices[passed ? 0 : 1].label}
                  </span>
                </div>
              )}
              {mode === "random" && (
                <p className="fr-next" aria-live="polite">
                  {wheel?.settled && (
                    <strong>
                      Selected {stage.choices[wheel.winner].label}.{" "}
                    </strong>
                  )}
                  Pick a path to force the result.
                </p>
              )}
              <div className="fr-advance">
                <button type="button" onClick={() => send({ type: "timeout" })}>
                  {mode === "random" ? <Dices /> : <FastForward />}
                  {controlsLabel(stage)}
                </button>
                <button type="button" onClick={() => send({ type: "stop" })}>
                  <Square />
                  Stop
                </button>
              </div>
            </>
          )}
          {ending && (
            <button type="button" className="btn primary" onClick={restart}>
              <RotateCcw />
              Run again
            </button>
          )}
        </div>
      </div>
      <div className="fr-trace">
        <nav className="fr-path" aria-label="Visited scenes">
          {run.trace.map((id) => (
            <span key={id}>
              {id !== run.trace[0] && <ChevronRight />}
              <button
                type="button"
                disabled={id === stage.id}
                aria-current={id === stage.id ? "step" : undefined}
                onClick={() => dispatch({ kind: "rewind", stageId: id })}
              >
                {scene(s, id).title}
              </button>
            </span>
          ))}
        </nav>
        <button
          type="button"
          className="fr-edit"
          onClick={() => onEdit(stage.id)}
        >
          <Pencil />
          Edit scene
        </button>
      </div>
      <p className="fr-note">
        <b>Local test. No funds move.</b> {rehearsalNote(stage, run, menu)}
      </p>
    </section>
  );
}
