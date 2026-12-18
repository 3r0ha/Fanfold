import {
  ArrowRight,
  Flag,
  Handshake,
  Play,
  Users,
  AudioLines,
  ChevronDown,
  Pencil,
} from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { Funding, Room } from "../shared/contract.ts";
import type { Scenario } from "../shared/scenario.ts";
import { preflight, type PreflightFinding } from "../shared/preflight.ts";
import { requiredMs } from "../shared/playback.ts";
import { requestStage } from "../shared/music.ts";
import { api } from "./document";
import "./launch.css";

const modes = [
  ["free", Play, "Free"],
  ["sponsor", Handshake, "Sponsor"],
  ["crowd", Users, "Crowd"],
] as const;

type LaunchProps = {
  scenario: Scenario;
  onCreated: () => void;
  onEdit?: (
    id: string,
    target: "flow" | "design" | "media" | "masks" | "code",
  ) => void;
  onRehearse?: () => void;
};

function duration(seconds: number) {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return seconds % 60 ? `${minutes}m ${seconds % 60}s` : `${minutes}m`;
}

function editor(code: string) {
  switch (code) {
    case "banner":
      return "code";
    case "youtube":
    case "clip_timing":
    case "external_audio":
      return "media";
    case "random":
    case "cancel_media":
    case "current_count":
    case "score_gate":
      return "flow";
    case "empty_mask":
    case "mask_part":
    case "mask":
      return "masks";
    default:
      return "design";
  }
}

function reviewTitle(issues: PreflightFinding[]) {
  if (issues.some((f) => f.code === "cancel_media"))
    return "Move media off Cancel before starting";
  if (issues.some((f) => f.blocks.includes("free")))
    return "Remove the saved sponsor banner to launch";
  const reasons = new Set(
    issues.filter((f) => f.blocks.includes("paid")).map((f) => f.code),
  );
  if (reasons.size === 1 && reasons.has("coverage"))
    return "Extend the final artwork to enable funding";
  if (reasons.size) return "Edit the show to enable funding";
  return "Check before going live";
}

function Checks({
  findings,
  scenario,
  onEdit,
}: Pick<LaunchProps, "scenario" | "onEdit"> & {
  findings: PreflightFinding[];
}) {
  // Challenge prices apply to channel pages. Show only direct round checks.
  const required = findings.filter((f) => f.blocks.includes("free"));
  const funding = findings.filter(
    (f) => f.blocks.includes("paid") && !f.blocks.includes("free"),
  );
  const notes = findings.filter((f) => !f.blocks.length);
  const issues = [...required, ...funding, ...notes];
  if (!issues.length) return null;
  const groups = new Map<string, PreflightFinding[]>();
  for (const issue of issues) {
    const group = groups.get(issue.fix);
    if (group) group.push(issue);
    else groups.set(issue.fix, [issue]);
  }
  return (
    <details
      className="ff-launch-checks"
      open={required.length + funding.length > 0}
    >
      <summary>
        {reviewTitle(issues)}
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <ul>
        {[...groups].map(([fix, affected]) => (
          <li key={fix}>
            <p>{fix}</p>
            <div className="ff-launch-edits">
              {affected.map(({ stageId, code }) => {
                const stage = scenario.stages.find((s) => s.id === stageId);
                if (!stage) return null;
                return onEdit ? (
                  <button
                    key={stage.id}
                    type="button"
                    onClick={() => onEdit(stage.id, editor(code))}
                  >
                    <Pencil size={14} aria-hidden="true" />
                    Edit {stage.title}
                  </button>
                ) : (
                  <span key={stage.id}>{stage.title}</span>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function Launch({
  scenario,
  onCreated,
  onEdit,
  onRehearse,
}: LaunchProps) {
  const [requireObs, setRequireObs] = useState(false);
  const [mode, setMode] = useState<Funding["mode"]>("free");
  const [amount, setAmount] = useState("1");
  const [count, setCount] = useState("2");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [payments, setPayments] = useState<boolean | "loading" | "error">(
    "loading",
  );
  useEffect(() => {
    if (payments !== "loading") return;
    let active = true;
    void api<{ payments: boolean }>("config").then(
      (config) => {
        if (active)
          setPayments(
            typeof config?.payments === "boolean" ? config.payments : "error",
          );
      },
      () => {
        if (active) setPayments("error");
      },
    );
    return () => {
      active = false;
    };
  }, [payments]);
  const check = useMemo(() => preflight(scenario), [scenario]);
  const win = scenario.stages.filter((s) => s.mode === "win");
  const menu = requestStage(scenario);
  const soundtrack = scenario.stages.some((s) => s.music);
  const video = scenario.stages.some((s) => s.video);
  const mask = scenario.stages.some((s) => s.mask?.parts.length);
  const draw = scenario.stages.some((s) => s.mode === "random");
  const paidDisabled = payments !== true || !check.launch.paid;
  const paid = mode !== "free";
  const strict = mode === "sponsor" && requireObs;
  const crowd = mode === "crowd";
  const eligible = menu && paid ? [menu] : win;
  const goal = crowd && !menu ? Number(count) : paid ? 1 : 0;
  const total = goal * Number(amount);
  const valid = paid
    ? !paidDisabled &&
      Number.isInteger(goal) &&
      goal >= 1 &&
      goal <= check.launch.maxPledges &&
      Number.isInteger(+amount) &&
      +amount >= 1 &&
      +amount <= 100
    : check.launch.free;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !valid) return;
    setError("");
    setBusy(true);
    try {
      await api<Room>("rooms", {
        scenario,
        mode,
        amount: paid ? Number(amount) : 0,
        goal,
        ...(strict && { requireObs: true }),
      });
      onCreated();
      location.hash = "host";
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open this round.");
      setBusy(false);
    }
  }

  return (
    <form className="ff-launch" onSubmit={submit} aria-busy={busy}>
      <div>
        <h3>{scenario.name}</h3>
        <p>{scenario.description}</p>
        <div className="ff-launch-length">
          <span>
            {scenario.stages.length} scenes · {check.paths}{" "}
            {check.paths === "1" ? "path" : "paths"} · Up to{" "}
            {duration(check.longestSeconds)}
          </span>
          {onRehearse && (
            <button type="button" disabled={busy} onClick={onRehearse}>
              <Play size={14} aria-hidden="true" /> Test run
            </button>
          )}
        </div>
      </div>
      <fieldset disabled={busy}>
        <legend>Funding</legend>
        <div className="ff-launch-options">
          {modes.map(([id, Icon, title]) => (
            <label key={id}>
              <input
                type="radio"
                name="funding"
                value={id}
                checked={mode === id}
                disabled={id === "free" ? !check.launch.free : paidDisabled}
                onChange={() => {
                  setMode(id);
                  setRequireObs(false);
                  setError("");
                }}
              />
              <Icon size={17} />
              {menu && id === "crowd" ? "Viewer" : title}
            </label>
          ))}
        </div>
        <Checks findings={check.findings} scenario={scenario} onEdit={onEdit} />
        {check.launch.paid && payments !== true && (
          <p className="ff-launch-payments" role="status">
            {payments === false ? (
              "Payments are turned off for this studio. You can still run a free round."
            ) : payments === "loading" ? (
              "Checking payment availability…"
            ) : (
              <>
                Couldn’t check payment availability.{" "}
                <button type="button" onClick={() => setPayments("loading")}>
                  Try again
                </button>
              </>
            )}
          </p>
        )}
      </fieldset>
      {paid && (
        <div className="ff-launch-numbers">
          <label>
            {crowd
              ? menu
                ? "Request price in test CKB"
                : "Test CKB per pledge"
              : "Sponsor budget in test CKB"}
            <input
              type="number"
              inputMode="numeric"
              min="1"
              max="100"
              step="1"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              disabled={busy}
            />
          </label>
          {crowd && !menu && (
            <label>
              Pledges
              <input
                type="number"
                inputMode="numeric"
                min="1"
                max={check.launch.maxPledges}
                step="1"
                required
                value={count}
                onChange={(e) => setCount(e.target.value)}
                disabled={busy}
              />
            </label>
          )}
        </div>
      )}
      {mode === "sponsor" && (
        <label className="ff-launch-obs">
          <input
            type="checkbox"
            checked={requireObs}
            onChange={(e) => setRequireObs(e.target.checked)}
            disabled={busy}
          />
          <span>
            Require OBS live signal
            <small>
              The sponsor’s hold is released if the OBS browser source reports
              active streaming for less than 75% of the final scene. A host
              preview alone won’t count. This signal comes from the source and
              cannot confirm what viewers saw.
            </small>
          </span>
        </label>
      )}
      {menu?.music && (
        <div className="ff-launch-menu">
          <AudioLines size={19} aria-hidden="true" />
          <div>
            <strong>
              {paid
                ? crowd
                  ? "One viewer picks a track"
                  : "The sponsor picks a track"
                : "Music preview"}
            </strong>
            <p>
              {paid
                ? "The host reviews the request before playback. Only “" +
                  menu.title +
                  "” can settle this test payment."
                : "Free rounds use “" +
                  menu.music.tracks[0].title +
                  "”." +
                  (paidDisabled
                    ? ""
                    : " Choose Viewer or Sponsor for requests.")}
            </p>
            <ul>
              {menu.music.tracks.map((track) => (
                <li key={track.id}>{track.title}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
      <div className="ff-launch-condition">
        <Flag size={17} aria-hidden="true" />
        <div>
          <strong>
            {menu && paid
              ? "Required scene"
              : win.length > 1
                ? "Win on any of these scenes"
                : "Winning scene"}
          </strong>
          {eligible.map((stage) => (
            <div key={stage.id} className="ff-launch-scene">
              <span>
                {stage.title}
                {stage.music?.tracks.length === 1 &&
                  ` · ${stage.music.tracks[0].title}`}
              </span>
              <span>
                {paid && `${requiredMs(stage.seconds) / 1000}s of `}
                {stage.seconds}s{paid && " required"}
              </span>
            </div>
          ))}
          {soundtrack && (
            <p>
              Music plays in the host tab. Capture its audio separately in OBS.
            </p>
          )}
          {paid && !strict && (
            <p>
              Keep the Host preview or overlay visible for at least 75% of the
              winning scene. Otherwise the hold is released.
            </p>
          )}
          {paid && (draw || mask) && (
            <p>
              Each {mask && draw ? "mask and draw" : mask ? "mask" : "draw"} on
              the path you play also needs 75% of its own scene on screen.
              Leaving a scene early can release the hold.
            </p>
          )}
          {paid && draw && (
            <p>
              Show the draw in Host or the overlay. Backers fund the show. There
              are no bets or cash prizes.
            </p>
          )}
          {mask && (
            <p>
              Start Mask camera in Host. Capture it separately in OBS.
              {paid && " Only time with the mask on a visible face counts."}
            </p>
          )}
          {video && (
            <p>
              Enable YouTube in Video screen and capture it separately in OBS.
              {paid &&
                " YouTube playback stays free and doesn’t count toward payment."}
            </p>
          )}
          {paid && eligible.some((s) => s.music) && (
            <p>
              Music wins also need unmuted playback in the host tab for 75% of
              the scene.
            </p>
          )}
        </div>
      </div>
      {paid ? (
        <div>
          <strong aria-live="polite">
            {valid
              ? `${total} test CKB total`
              : "Use 1–100 test CKB" +
                (crowd && !menu ? " and 1–10 pledges" : "")}
          </strong>
          <p>
            Setup moves no funds.{" "}
            {crowd
              ? menu
                ? "One viewer confirms in Audience"
                : "Viewers confirm each pledge in Audience"
              : "The sponsor confirms in Sponsor"}{" "}
            within 3 minutes. All participants share one local Fiber devnet
            wallet.
          </p>
        </div>
      ) : (
        <p>No payments. Start the round from host controls within 3 minutes.</p>
      )}
      {error && (
        <div role="alert">
          {error} <a href="#host">Open host controls</a>
        </div>
      )}
      <button className="btn primary" type="submit" disabled={busy || !valid}>
        {busy ? "Creating round…" : "Create round"} <ArrowRight size={17} />
      </button>
    </form>
  );
}
