import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Download,
  RefreshCw,
  Search,
} from "lucide-react";
import type { RoundReport } from "../server/history.ts";
import { requiredMs } from "../shared/playback.ts";
import {
  roundThreshold,
  witnessLabel,
  witnessNote,
} from "../shared/roundReport.ts";
import { api } from "./document.ts";
import { BannerEvidence } from "./Sponsor.tsx";
import "./history.css";
import "./history-detail.css";

const funding = { sponsor: "Sponsor", crowd: "Audience", free: "Free" };
const measurement =
  "Playback times come from the browser. The OBS source reports its own activity and streaming state. These signals can’t confirm audience reach or what viewers saw or heard.";
function playbackNote(round: RoundReport) {
  return round.requireWitness
    ? "The browser reports visibility and OBS reports streaming. " + witnessNote
    : measurement;
}
const seconds = (ms: number) => Number((ms / 1000).toFixed(3));

function exportReport(round: RoundReport) {
  const report = {
    network:
      round.fiberNetwork === "pudge"
        ? "CKB testnet Pudge"
        : "local Fiber devnet",
    exportedAt: new Date().toISOString(),
    measurement: playbackNote(round),
    threshold: roundThreshold(round),
    ...(round.receipts.some((receipt) => receipt.external) && {
      paymentEvidence:
        "External wallet payments use the receiving invoice only. Sender status is private to the wallet.",
    }),
    bannerPath: round.banner ? `/api/media/${round.banner.asset}` : undefined,
    ...round,
  };
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `fanfold-round-${round.id}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function PaymentHash({ hash }: { hash: string }) {
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    if (!feedback) return;
    const timeout = setTimeout(() => setFeedback(""), 3000);
    return () => clearTimeout(timeout);
  }, [feedback]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(hash);
      setFeedback("Copied");
    } catch {
      setFeedback("Select the hash to copy it.");
    }
  }
  return (
    <div className="fh-hash">
      <code>{hash}</code>
      <button
        className="icon-btn"
        type="button"
        onClick={copy}
        aria-label="Copy payment hash"
        title="Copy payment hash"
      >
        {feedback === "Copied" ? <Check size={16} /> : <Copy size={16} />}
      </button>
      <span role="status">{feedback}</span>
    </div>
  );
}

const outcomes = {
  paid: "Paid",
  cancelled: "Cancelled",
  complete: "Complete",
  partial: "Partly paid",
  unverified: "Unverified",
};
const requirementList = new Intl.ListFormat("en");
const localStart = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "medium",
});

// An effect can fail before the final scene starts. Keep these records
// independent of final-scene coverage and its different duration.
function EffectCoverage({ round }: { round: RoundReport }) {
  if (!round.effects?.length) return null;
  return (
    <div className="fh-coverage">
      <p>
        <b>Effects</b> · 75% required in each scene played
      </p>
      {round.effects.map(
        ({ stageId, kind, observedMs, requiredMs: minimum }) => {
          const label = kind === "mask" ? "Mask on face" : "Wheel in view";
          const total = (minimum * 1000) / requiredMs(1);
          return (
            <div key={stageId + kind}>
              <span>
                {label} · {stageId}
                <br />
                {seconds(minimum)}s minimum
              </span>
              <meter
                min={0}
                max={total}
                low={minimum}
                optimum={total}
                value={observedMs}
                aria-label={label + " in " + stageId}
                aria-valuetext={`${seconds(observedMs)}s of ${seconds(total)}s`}
              />
              <span>{seconds(observedMs)}s</span>
              {observedMs >= minimum ? (
                <Check size={16} aria-label="Met" />
              ) : (
                <small>Short</small>
              )}
            </div>
          );
        },
      )}
      {round.winMs == null && <p className="fh-note">{measurement}</p>}
    </div>
  );
}

function Coverage({ round }: { round: RoundReport }) {
  const {
    winMs,
    observedMs,
    audioMs,
    obsMs,
    streamMs,
    witnessMs,
    requireWitness,
    trackTitle,
    requireObs,
  } = round;
  const paidMode = round.mode !== "free";
  if (winMs == null)
    return requireWitness && paidMode ? (
      <p>
        The final scene never started. Live OBS and a banner match in the
        operator’s feed were required.
      </p>
    ) : requireObs && paidMode ? (
      <p>OBS streaming was required. The final scene never started.</p>
    ) : null;
  const minimum = requiredMs(winMs / 1000);
  const checks = ["visibility"];
  if (trackTitle || audioMs != null) checks.push("audio");
  if (requireObs) checks.push("OBS streaming");
  if (requireWitness) checks.push("the banner in the operator’s feed");
  const rows: [string, number | null, boolean][] = [
    ["Visible in browser", observedMs, paidMode],
  ];
  if (audioMs != null || trackTitle)
    rows.push([
      trackTitle ? `Music · ${trackTitle}` : "Music",
      audioMs,
      paidMode,
    ]);
  if (obsMs != null || requireObs) rows.push(["OBS active", obsMs, false]);
  if (streamMs != null || requireObs)
    rows.push(["OBS streaming", streamMs, paidMode && requireObs]);
  if (requireWitness) rows.push([witnessLabel, witnessMs, paidMode]);
  return (
    <div className="fh-coverage">
      <p>
        <b>Final scene</b> {seconds(winMs)}s
        {paidMode
          ? ` · ${seconds(minimum)}s minimum for ${requirementList.format(checks)} (75%)`
          : " · No payment required"}
      </p>
      {rows.map(([label, ms, required]) => (
        <div key={label}>
          <span>{label}</span>
          {ms == null ? (
            <span className="fh-missing">No reading</span>
          ) : (
            <>
              <meter
                min={0}
                max={winMs}
                low={required ? minimum : undefined}
                optimum={required ? winMs : undefined}
                value={ms}
                aria-label={label}
                aria-valuetext={`${seconds(ms)}s of ${seconds(winMs)}s`}
              />
              <span>{seconds(ms)}s</span>
              {required &&
                (ms >= minimum ? (
                  <Check size={16} aria-label="Met" />
                ) : (
                  <small>Short</small>
                ))}
            </>
          )}
        </div>
      ))}
      <p className="fh-note">
        {obsMs != null && "OBS active includes streaming time. "}
        {playbackNote(round)}
      </p>
    </div>
  );
}

function RecordRow({
  round: r,
  detail,
}: {
  round: RoundReport;
  detail: boolean;
}) {
  return (
    <details open={detail || undefined}>
      <summary>
        <span className="fh-title">
          <strong>{r.name}</strong>
          <span>
            {funding[r.mode]}
            {r.sponsor && ` · ${r.sponsor}`} · <code>{r.id.slice(0, 8)}</code>
          </span>
          {r.startedAt ? (
            <time dateTime={r.startedAt} title={r.startedAt}>
              {localStart.format(new Date(r.startedAt))}
            </time>
          ) : (
            <span>Never started</span>
          )}
        </span>
        <span className="fh-result" data-outcome={r.outcome}>
          <b>{outcomes[r.outcome]}</b>
          {r.mode !== "free" && r.paidCKB != null && (
            <span>
              {r.paidCKB} test CKB ·{" "}
              {r.fiberNetwork === "pudge" ? "Pudge" : "Devnet"}
            </span>
          )}
        </span>
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      <div className="fh-body">
        {r.reason && <p>{r.reason}</p>}
        {r.outcome === "unverified" && (
          <p role="alert">
            The receipts do not confirm a total.{" "}
            {r.receipts.some((receipt) => receipt.external)
              ? "Check the payment hash with the recipient. The sender can check the external wallet separately."
              : "Check the payment hashes on both Fiber nodes before trying again."}
          </p>
        )}
        {r.trace.length > 0 && (
          <p>
            <b>Stage path</b> {r.trace.join(" → ")}
          </p>
        )}
        {r.banner && (
          <BannerEvidence
            key={r.banner.asset}
            banner={r.banner}
            name={r.sponsor || r.name}
          />
        )}
        <EffectCoverage round={r} />
        <Coverage round={r} />
        {r.mode !== "free" && (
          <>
            <p>
              <b>Funding</b> {r.receipts.length} of {r.goal} pledges at{" "}
              {r.amount} test CKB each
            </p>
            {r.receipts.map((p) => (
              <div className="fh-receipt" key={p.hash}>
                <b>
                  {p.amount} test CKB ·{" "}
                  {p.status === "paid" && !p.confirmed
                    ? "unverified"
                    : p.status}
                </b>
                <p>
                  Invoice {p.invoice ?? "unavailable"} ·{" "}
                  {p.external
                    ? "External wallet · Receiver evidence only"
                    : `Payment ${p.payment ?? "unavailable"}`}
                </p>
                <PaymentHash hash={p.hash} />
              </div>
            ))}
          </>
        )}
        <p className="fh-note">
          Round ID <code>{r.id}</code>
        </p>
        <div className="fh-tools">
          <button className="btn" type="button" onClick={() => exportReport(r)}>
            <Download size={15} />
            Export JSON
          </button>
          {!detail && (
            <a
              className="btn"
              href={`#history/${r.id}`}
              target="_blank"
              rel="noopener"
            >
              Open report <ArrowUpRight size={15} />
            </a>
          )}
        </div>
      </div>
    </details>
  );
}

function Records({ rows, detail }: { rows: RoundReport[]; detail: boolean }) {
  const [query, search] = useState("");
  const [status, filter] = useState("");
  const term = query.trim().toLowerCase();
  const matches = rows.filter(
    (r) =>
      (!status || status === r.outcome) &&
      (!term ||
        [
          r.name,
          r.sponsor,
          r.id,
          r.trackTitle,
          ...r.receipts.map((p) => p.hash),
        ].some((value) => value?.toLowerCase().includes(term))),
  );
  return (
    <>
      {!detail && rows.length > 1 && (
        <div className="fh-filters">
          <label>
            <Search size={16} aria-hidden />
            <input
              type="search"
              placeholder="Show, sponsor, track or ID"
              aria-label="Search by show, sponsor, track, round ID or payment hash"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <select
            value={status}
            onChange={(e) => filter(e.target.value)}
            aria-label="Filter by round outcome"
          >
            <option value="">All outcomes</option>
            {Object.entries(outcomes).map(([outcome, label]) =>
              rows.some((r) => r.outcome === outcome) ? (
                <option key={outcome} value={outcome}>
                  {label}
                </option>
              ) : null,
            )}
          </select>
        </div>
      )}
      {!matches.length && (
        <div className="fh-tools">
          <p role="status">No matching rounds.</p>
          <button
            className="btn"
            type="button"
            onClick={() => {
              search("");
              filter("");
            }}
          >
            Clear filters
          </button>
        </div>
      )}
      {matches.map((round) => (
        <RecordRow key={round.id} round={round} detail={detail} />
      ))}
    </>
  );
}

type HistoryProps = { roundId?: string; signedIn?: boolean };

function Reports({ roundId, signedIn }: HistoryProps) {
  const [reports, setReports] = useState<RoundReport[] | null>(null);
  const [error, setError] = useState("");
  const loading = reports === null && !error;
  const backed = roundId ? reports?.[0]?.sponsoredChannel : null;
  useEffect(() => {
    if (!loading) return;
    let current = true;
    const load = roundId
      ? api<RoundReport>(`history/${encodeURIComponent(roundId)}`).then(
          (row) => [row],
        )
      : api<RoundReport[]>("history");
    load
      .then((data) => {
        if (current) setReports(data);
      })
      .catch((e) => {
        if (current)
          setError(
            roundId && e instanceof Error
              ? e.message
              : "Couldn’t load the round history. Refresh to try again.",
          );
      });
    return () => {
      current = false;
    };
  }, [loading, roundId]);
  return (
    <div className="ff-history">
      <header>
        <span>
          {!roundId && "Last 30 finished rounds · "}
          {signedIn || backed != null
            ? "Fiber test payments"
            : "Shared guest studio"}{" "}
          · Local time
        </span>
        <div className="fh-tools">
          {backed != null ? (
            <a href={backed ? `#sponsor/${backed}` : "#sponsor"}>
              <ArrowLeft size={15} />{" "}
              {backed ? `Back to @${backed}` : "Back to sponsor"}
            </a>
          ) : (
            signedIn && (
              <a
                href="#statement"
                target={roundId ? undefined : "_blank"}
                rel="noopener"
              >
                Payment statement <ArrowUpRight size={15} />
              </a>
            )
          )}
          <button
            className="icon-btn"
            type="button"
            title="Refresh history"
            aria-label="Refresh history"
            disabled={loading}
            onClick={() => {
              setReports(null);
              setError("");
            }}
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </header>
      {error ? (
        <>
          <p role="alert">{error}</p>
          {roundId && !signedIn && (
            <a
              className="btn"
              href="#account/login"
              target="_blank"
              rel="noopener"
            >
              Sign in to your studio <ArrowUpRight size={15} />
            </a>
          )}
        </>
      ) : reports === null ? (
        <p role="status">Loading rounds…</p>
      ) : reports.length === 0 ? (
        <p>
          Run a round in Studio to see its stage path and payment details here.
        </p>
      ) : (
        <Records rows={reports} detail={!!roundId} />
      )}
    </div>
  );
}

export function History({ roundId, signedIn }: HistoryProps) {
  return roundId ? (
    <main className="fh-detail">
      <h1>Round report</h1>
      <Reports key={roundId} roundId={roundId} signedIn={signedIn} />
    </main>
  ) : (
    <Reports signedIn={signedIn} />
  );
}
