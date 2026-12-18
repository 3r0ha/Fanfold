import { ArrowLeft, ArrowRight, Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import {
  clipBallot,
  clipRange,
  clipVote,
  defaultClipSeconds,
  defaultQuorum,
  type ClipInput,
} from "../shared/clipVote.ts";
import type { Scenario } from "../shared/scenario.ts";
import { clipTime } from "../shared/video.ts";
import { Art } from "./Art";

type Row = ClipInput & { id: number };
function Range({ link, seconds }: { link: string; seconds: number }) {
  if (!link.trim()) return null;
  try {
    const { start, end } = clipRange(link, seconds);
    return (
      <small>
        {clipTime(start)} – {clipTime(end)}
      </small>
    );
  } catch {
    return <small className="cv-check">Check timing or link</small>;
  }
}

export function ClipVote({
  onLoad,
  back,
}: {
  onLoad: (next: Scenario) => void;
  back: () => void;
}) {
  const serial = useRef(2);
  const [rows, setRows] = useState<Row[]>([
    { id: 1, link: "" },
    { id: 2, link: "" },
  ]);
  const [quorum, setQuorum] = useState(String(defaultQuorum));
  const [seconds, setSeconds] = useState(String(defaultClipSeconds));
  const [muted, setMuted] = useState(true);
  const [error, setError] = useState("");
  const opening = clipBallot(rows, Number(quorum) || 1);
  function patch(row: Row, change: Partial<ClipInput>) {
    setRows(rows.map((r) => (r === row ? { ...row, ...change } : r)));
  }
  return (
    <form
      className="ff-library cv"
      onChange={() => setError("")}
      onSubmit={(e) => {
        e.preventDefault();
        try {
          onLoad(clipVote(rows, Number(quorum), Number(seconds), muted));
        } catch (err) {
          setError(
            err instanceof Error
              ? err.message
              : "Check the clips and try again.",
          );
        }
      }}
    >
      <button className="cv-back" type="button" onClick={back}>
        <ArrowLeft size={16} />
        Back to scenarios
      </button>
      <div className="cv-layout">
        <section>
          <h3>Clip vote</h3>
          <p>
            Let viewers choose what plays next. Paste two to four YouTube links
            or video IDs.
          </p>
          <div className="ff-stage" data-scenario={opening.id} aria-hidden>
            <Art
              stage={opening}
              count={0}
              score={0}
              remaining={opening.seconds}
              elapsed={0}
              preview
            />
          </div>
          <p className="cv-note">
            YouTube playback is free. Use clips you have permission to show.
            Before going live, enable YouTube in the host’s Video screen.
          </p>
        </section>
        <section>
          {rows.map((row, i) => (
            <div className="cv-row" key={row.id}>
              <div className="cv-num">{i + 1}</div>
              <div className="cv-pair">
                <label>
                  YouTube link or ID
                  <input
                    aria-label={`YouTube link or ID ${i + 1}`}
                    value={row.link}
                    required
                    autoCapitalize="none"
                    spellCheck={false}
                    autoComplete="off"
                    maxLength={2048}
                    placeholder="https://youtu.be/…"
                    onChange={(e) => patch(row, { link: e.target.value })}
                  />
                </label>
                <label>
                  Title (optional)
                  <input
                    aria-label={`Title ${i + 1}`}
                    maxLength={24}
                    placeholder={`Clip ${i + 1}`}
                    value={row.title ?? ""}
                    onChange={(e) => patch(row, { title: e.target.value })}
                  />
                </label>
                <Range link={row.link} seconds={Number(seconds)} />
              </div>
              {rows.length > 2 && (
                <button
                  className="icon-btn"
                  type="button"
                  aria-label={`Remove clip ${i + 1}`}
                  onClick={() => {
                    setRows(rows.filter((r) => r !== row));
                    setError("");
                  }}
                >
                  <X size={16} />
                </button>
              )}
            </div>
          ))}
          {rows.length < 4 && (
            <button
              className="cv-add"
              type="button"
              onClick={() => {
                setRows([...rows, { link: "", id: ++serial.current }]);
                setError("");
              }}
            >
              <Plus size={16} />
              Add clip
            </button>
          )}
          <div className="cv-settings">
            <label>
              Votes needed
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={10000}
                required
                value={quorum}
                onChange={(e) => setQuorum(e.target.value)}
              />
            </label>
            <label>
              Default seconds
              <input
                type="number"
                inputMode="numeric"
                min={2}
                max={180}
                required
                value={seconds}
                onChange={(e) => setSeconds(e.target.value)}
              />
            </label>
          </div>
          <small>
            Timecodes in links take priority. If the vote stays tied or short of
            the target for 30 seconds, no clip plays.
          </small>
          <label className="cv-mute">
            <input
              type="checkbox"
              checked={muted}
              onChange={(e) => setMuted(e.target.checked)}
            />
            Start videos muted
          </label>
          {error && <p role="alert">{error}</p>}
          <button type="submit" className="btn primary">
            Create scenario
            <ArrowRight size={16} />
          </button>
        </section>
      </div>
    </form>
  );
}
