import { showMarks as icons } from "./ShowMarks";
import { placements } from "../shared/banner.ts";
import { alertSettings, announcement, isTip } from "../shared/alerts.ts";
import {
  ArrowLeft,
  ArrowDownUp,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Copy,
  Play,
  Pause,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Square,
  X,
} from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { buildRequest } from "../shared/buildRequest.ts";
import {
  kinds,
  names,
  type Channel,
  type Kind,
  type Page,
  type Ticket,
} from "../shared/channel.ts";
import type { Room } from "../shared/contract.ts";
import { moderationIssue } from "../shared/moderation.ts";
import { Moderation, BlockSource, useModeration } from "./Moderation";
import { neutralFace } from "../shared/masks.ts";
import { trackUrl } from "../shared/music.ts";
import type { Stage, Track } from "../shared/scenario.ts";
import { Art } from "./Art";
import { api } from "./document";
import { MaskArt } from "./MaskArt";
import { releaseAudio } from "./music";
import { Video } from "./Video";
import {
  type Filter,
  type InboxTab,
  type QueueOrder,
  active,
  canReplay,
  waiting,
  progress,
  holdTime,
  needsStage,
  stageOccupied,
  status,
  price,
  requestLabel,
  summary,
  reviewTime,
  inboxItems,
  sharedFilters,
  queueFilters,
  queueOrders,
  historyFilters,
} from "./inboxItems";
import { needsBannerCheck, useBannerCheck } from "./inboxObs";
import { useAdLoad } from "./useAdLoad";
import { QueueExport } from "./QueueExport";
import { RequestVoice } from "./RequestVoice";
import { HostQueueLinks } from "./HostQueueLinks";
import "./inbox.css";

const timeFormat = new Intl.DateTimeFormat("en", {
  hour: "numeric",
  minute: "2-digit",
});
const dateFormat = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
const narrowScreen = "(max-width: 730px)";
function subscribeWidth(notify: () => void) {
  const media = window.matchMedia(narrowScreen);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}
function isNarrow() {
  return window.matchMedia(narrowScreen).matches;
}
function useClock(enabled: boolean) {
  const [now, update] = useState(Date.now);
  useEffect(() => {
    if (!enabled) return;
    const tick = () => {
      if (!document.hidden) update(Date.now());
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [enabled]);
  return now;
}

type Props = { channel: Channel; onSave: (channel: Channel) => void };
type Rules = ReturnType<typeof useModeration>;
function Share({ channel, onSave, rules }: Props & { rules: Rules }) {
  const { handle, page, revision } = channel;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function pause() {
    setSaving(true);
    setError("");
    try {
      onSave(
        await api<Channel>("account/page", {
          handle: channel.handle,
          revision,
          page: { ...page, paused: !page.paused },
        }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  const [result, report] = useState<"ok" | "manual">();
  const destination = `#p/${handle}`;
  useEffect(() => {
    if (result !== "ok") return;
    const timer = window.setTimeout(() => report(undefined), 2200);
    return () => clearTimeout(timer);
  }, [result]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(
        new URL(destination, location.href).href,
      );
      report("ok");
    } catch {
      report("manual");
    }
  }
  return (
    <div className="iq-links">
      <a href="#channel">Edit page</a>
      <Moderation rules={rules} />
      <button
        className="btn iq-pause"
        type="button"
        disabled={saving}
        onClick={pause}
        title={
          page.paused
            ? "Allow new requests"
            : "Stop new submissions and keep your queue"
        }
      >
        {page.paused ? <Play size={14} /> : <Pause size={14} />}{" "}
        {saving ? "Saving…" : page.paused ? "Reopen" : "Pause requests"}
      </button>
      {error && <p role="alert">{error}</p>}
      <a href={destination} className="btn" target="_blank" rel="noopener">
        View page <ArrowUpRight size={15} />
      </a>
      <button
        type="button"
        className="btn primary"
        onClick={copy}
        title="Copy your local request page link"
      >
        {result === "ok" ? <Check size={16} /> : <Copy size={16} />}{" "}
        <span aria-live="polite">
          {result === "ok" ? "Copied" : "Copy link"}
        </span>
      </button>
      {result === "manual" && (
        <input
          autoComplete="off"
          aria-label="Select and copy the local link"
          readOnly
          value={new URL(destination, location.href).href}
          onFocus={(e) => e.target.select()}
        />
      )}
    </div>
  );
}

function Audition({ track, seconds }: { track: Track; seconds: number }) {
  const element = useRef<HTMLAudioElement>(null);
  const [state, set] = useState<"idle" | "loading" | "playing" | "failed">(
    "idle",
  );
  const timer = useRef<number>(undefined);
  const stop = useCallback((failed = false) => {
    const audio = element.current;
    element.current = null;
    window.clearTimeout(timer.current);
    if (audio) {
      audio.onended = audio.onerror = audio.onplaying = null;
      releaseAudio(audio);
    }
    set(failed ? "failed" : "idle");
  }, []);
  useEffect(() => {
    function hide() {
      if (document.hidden) stop();
    }
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      stop();
    };
  }, [stop]);
  const duration = Math.min(15, seconds, track.seconds);
  function toggle() {
    if (element.current) return stop();
    const audio = new Audio();
    element.current = audio;
    const fail = () => {
      if (element.current === audio) stop(true);
    };
    audio.preload = "none";
    audio.volume = 0.3;
    audio.onended = () => stop();
    audio.onerror = fail;
    set("loading");
    timer.current = window.setTimeout(fail, 9000);
    try {
      audio.src = trackUrl(track);
      void audio.play().then(() => {
        if (element.current !== audio) return;
        window.clearTimeout(timer.current);
        set("playing");
        timer.current = window.setTimeout(() => stop(), duration * 1000);
      }, fail);
    } catch {
      fail();
    }
  }
  const started = state === "playing" || state === "loading";
  return (
    <div className="iq-audio">
      <div>
        <strong>
          {track.stream ? new URL(track.stream).hostname : track.title}
        </strong>
        <button type="button" className="btn" onClick={toggle}>
          {started ? <Square size={14} /> : <Play size={14} />}
          {state === "loading"
            ? "Cancel loading"
            : started
              ? "Stop preview"
              : state === "failed"
                ? "Retry preview"
                : `Listen · ${duration}s`}
        </button>
      </div>
      {track.stream && (
        <>
          <details>
            <summary>Review link</summary>
            <code>{track.stream}</code>
          </details>
          <p>
            Listening connects to this viewer’s audio source and reveals your IP
            address to it.
          </p>
        </>
      )}
      {state === "failed" && (
        <p role="alert">
          Couldn’t play the audio. Check the link before accepting.
        </p>
      )}
    </div>
  );
}

const Preview = memo(function Preview({
  stage,
  ticket,
  rules,
}: {
  stage: Stage;
  ticket: Ticket;
  rules: Rules;
}) {
  const track = stage.music?.tracks[0];
  return (
    <>
      {stage.video && (
        <div className="iq-film">
          <strong>YouTube · {stage.video.youtube}</strong>
          {ticket.input.kind === "video" &&
            !!ticket.input.amount &&
            !ticket.trial && (
              <p>
                The viewer is tipping you and asking to play this clip. The tip
                depends on showing the alert. You can skip the video.
              </p>
            )}
          <Video stage={stage} elapsed={0} />
          <p>
            Playing a clip connects to YouTube. Use only material you can show
            on stream.
          </p>
        </div>
      )}
      {track && <Audition track={track} seconds={ticket.seconds} />}
      {(stage.video || track?.stream) && (
        <BlockSource rules={rules} stage={stage} />
      )}
      {stage.mask && (
        <div className="iq-mask">
          <div aria-hidden="true">
            <svg viewBox="0 0 100 100" aria-hidden="true">
              <ellipse cx="50" cy="55" rx="29" ry="34" fill="#ddd7ff" />
              <path
                d="M37 49v3m26-3v3m-17 19q4 4 8 0"
                fill="none"
                stroke="#1b1924"
                strokeWidth="3.5"
                strokeLinecap="round"
              />
            </svg>
            <MaskArt
              mask={stage.mask}
              points={neutralFace}
              width={240}
              height={240}
            />
          </div>
          <div>
            <strong>{ticket.input.source}</strong>
            <p>
              Start the camera in{" "}
              <a href="#camera" target="_blank" rel="noopener">
                camera view <ArrowUpRight size={12} />
              </a>{" "}
              before the show.
            </p>
          </div>
        </div>
      )}
      <figure>
        <figcaption>Overlay preview</figcaption>
        <div className="ff-stage">
          <Art
            stage={stage}
            preview
            remaining={stage.seconds}
            score={0}
            count={0}
            elapsed={0}
            track={track?.title}
          />
        </div>
      </figure>
    </>
  );
});

function RequestReference({ id }: { id: string }) {
  const [open, show] = useState(false);
  const [state, report] = useState<"idle" | "copied" | "manual">("idle");
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (state !== "copied") return;
    const timer = window.setTimeout(() => report("idle"), 2200);
    return () => window.clearTimeout(timer);
  }, [state]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(id);
      report("copied");
    } catch {
      field.current?.focus();
      field.current?.select();
      report("manual");
    }
  }
  return (
    <details
      className="iq-reference"
      onToggle={(e) => {
        show(e.currentTarget.open);
        report("idle");
      }}
    >
      <summary>Request ID for MCP</summary>
      {open && (
        <>
          <input
            ref={field}
            aria-label="Request ID"
            value={id}
            autoComplete="off"
            readOnly
            onFocus={(e) => e.currentTarget.select()}
          />
          <div>
            <button type="button" className="btn" onClick={copy}>
              {state === "copied" ? <Check size={15} /> : <Copy size={15} />}
              <span aria-live="polite">
                {state === "copied" ? "Copied" : "Copy request ID"}
              </span>
            </button>
            {state === "manual" && (
              <p role="status">Copy the selected ID manually.</p>
            )}
          </div>
        </>
      )}
    </details>
  );
}

const signalNotes = {
  streaming: [
    "OBS reported streaming",
    "Check the banner’s position in your live scene.",
  ],
  active: [
    "OBS active · No stream signal",
    "The source is on. If you’re already live, allow it to read OBS status.",
  ],
  standby: ["OBS on standby", "Show the browser source in your live scene."],
  missing: [
    "No OBS source reporting",
    "Add the OBS link from Host as a Browser Source.",
  ],
  unavailable: [
    "OBS check unavailable",
    "Try again or check the source in Host.",
  ],
};

function BannerCheck({ seconds }: { seconds: number }) {
  const { panel, sample, recheck } = useBannerCheck();
  const [title, advice] = sample
    ? signalNotes[sample.signal]
    : ["Checking OBS…", "Looking for a live signal from the browser source."];
  return (
    <div className="iq-obs iq-banner-check" ref={panel}>
      <div role="status" aria-atomic="true">
        <strong data-signal={sample?.signal}>
          <Radio size={16} aria-hidden="true" />
          {title}
        </strong>
        {sample && <small>Checked {sample.time}</small>}
        <p>{advice}</p>
      </div>
      <p>
        You can accept before going live. For payment, the active OBS source
        must show the banner while streaming for at least {seconds * 0.75}s
        (75%). Host preview doesn’t count.
      </p>
      <div className="iq-obs-actions">
        <a href="#host" target="_blank" rel="noopener">
          OBS setup in Host <ArrowUpRight size={15} aria-hidden="true" />
        </a>
        <button type="button" disabled={!sample} onClick={recheck}>
          <RefreshCw size={14} aria-hidden="true" /> Recheck OBS
        </button>
      </div>
    </div>
  );
}

type Decision = "accept" | "reject" | "replay";
type ReviewProps = {
  rules: Rules;
  page: Page;
  ticket: Ticket;
  busy?: Decision;
  occupied: boolean;
  waitNow: number;
  queueSize: number;
  openQueue: () => void;
  decide: (ticket: Ticket, action: Decision) => void;
  close: () => void;
  position: number;
  count: number;
  move: (delta: number) => void;
  error: string;
};

function Review({
  rules,
  page,
  ticket: t,
  busy,
  occupied,
  waitNow,
  queueSize,
  openQueue,
  decide,
  close,
  position,
  count,
  move,
  error,
}: ReviewProps) {
  const [confirm, ask] = useState<Decision>();
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!confirm || busy) return;
    cancel.current?.focus({ preventScroll: true });
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector("dialog[open]"))
        ask(undefined);
    };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [busy, confirm]);
  const { kind, name, message } = t.input;
  const Icon = icons[kind];
  const pending = t.status === "pending";
  const replay = canReplay(t);
  const awaiting = waiting(t);
  const blocked = occupied && needsStage(t);
  const warnBusy = occupied && !needsStage(t);
  const hold = holdTime(t, waitNow);
  const now = useClock(pending);
  const review = reviewTime(t, now);
  const monitor = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (isNarrow()) title.current?.focus({ preventScroll: true });
  }, []);
  const [attempt, retry] = useState(0);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const issue =
    (pending || replay) && rules.policy
      ? moderationIssue(rules.policy, t.input)
      : undefined;
  const preview = useMemo(() => {
    if (!pending) return;
    try {
      const scenario = buildRequest(t, page);
      const stage =
        scenario.stages.find((s) => s.mode === "host") ??
        scenario.stages.find((s) => s.mode === "win");
      if (stage) return { stage };
    } catch (e) {
      return { error: (e as Error).message };
    }
    return { error: "This scene can’t be previewed." };
  }, [pending, t, page]);
  const canListen =
    isTip(kind) &&
    pending &&
    !!preview?.stage &&
    !busy &&
    !confirm &&
    !review.expired &&
    !issue;
  const line = canListen ? announcement(page, t.input, !!t.trial) : undefined;
  const alerts = alertSettings(page);
  function voiceNote() {
    if (alerts.voice === "off") return "Voice is off for this channel.";
    if (kind === "video" && !message.trim()) return "No message to read aloud.";
    if (t.input.amount < (alerts.voiceMinimum ?? 0))
      return "Below the voice minimum. The message will still appear on screen.";
    return "Voice skipped for links or repeated text. Check the message before showing it.";
  }
  const banner = preview?.stage?.banner;
  const adStatus = useAdLoad(
    monitor,
    banner && !busy ? `${banner.asset}:${attempt}:${issue ?? ""}` : undefined,
  );
  const waitingForImage = !!banner && adStatus !== "ready";
  function hint() {
    if (confirm === "reject") {
      if (t.trial) return "Decline this test request?";
      return kind === "sponsor"
        ? "Decline this ad? The sponsor won’t be charged."
        : "Decline this request? The viewer won’t be charged.";
    }
    if (review.expired)
      return "Review time is up. Checking the request status…";
    if (issue) return `${issue}. Decline the request or update your rules.`;
    if (preview?.error || adStatus === "error") return;
    if (adStatus === "loading") return "Loading the banner for review…";
    if (blocked)
      return "This free show needs the stage. Finish the current round first.";
    if (t.trial) return "Free test. Return to your Host tab to start it.";
    if (!t.input.amount)
      return kind === "message"
        ? "Free message. Host may play it automatically after you accept."
        : "Free request. Start the show from Host.";
    const who = kind === "sponsor" ? "sponsor" : "viewer";
    if (warnBusy)
      return confirm === "accept"
        ? `Start the 3-minute timer now? The ${who} can only confirm once the stage is free.`
        : "Stage busy. Accepting now leaves less time to confirm.";
    return kind === "message"
      ? "The viewer has 3 minutes to confirm. Host may then play this automatically."
      : `The ${who} has 3 minutes to confirm. You can keep reviewing.`;
  }
  const note = hint();
  const cannotAccept =
    !!busy ||
    rules.saving ||
    review.expired ||
    waitingForImage ||
    !!issue ||
    blocked ||
    !preview?.stage;
  return (
    <article className="iq-review" aria-label="Review request">
      <div className="iq-route">
        <button
          type="button"
          className="iq-back"
          onClick={close}
          disabled={!!busy}
        >
          <ArrowLeft size={17} /> List
        </button>
        {pending && (
          <span
            className="iq-expiry"
            data-urgent={review.soon}
            title={`Review by ${timeFormat.format(review.expires)}`}
          >
            <Clock3 size={15} />
            {review.left}
          </span>
        )}
        {awaiting && (
          <span
            className="iq-expiry"
            data-urgent={hold.soon}
            title="Time to confirm a hold"
          >
            <Clock3 size={15} />
            {hold.left}
          </span>
        )}
        <div className="iq-arrows">
          <button
            type="button"
            className="icon-btn"
            aria-label="Previous request"
            disabled={!!busy || !!confirm || !position}
            onClick={() => move(-1)}
          >
            <ChevronLeft size={18} />
          </button>
          <span aria-live="polite">
            {position + 1} of {count}
          </span>
          <button
            type="button"
            className="icon-btn"
            aria-label="Next request"
            disabled={!!busy || !!confirm || position + 1 >= count}
            onClick={() => move(1)}
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
      <div
        className="iq-body"
        ref={monitor}
        onTouchStart={(e) => {
          touch.current = null;
          if (
            busy ||
            confirm ||
            count < 2 ||
            e.touches.length !== 1 ||
            !(e.target instanceof Element) ||
            e.target.closest(
              "a, button, summary, input, select, iframe, video, audio",
            )
          )
            return;
          const { clientX: x, clientY: y } = e.touches[0];
          if (x > 28 && x < window.innerWidth - 28) touch.current = { x, y };
        }}
        onTouchCancel={() => {
          touch.current = null;
        }}
        onTouchEnd={(e) => {
          const start = touch.current;
          touch.current = null;
          if (
            !start ||
            busy ||
            confirm ||
            e.touches.length ||
            !e.changedTouches.length ||
            window.getSelection()?.type === "Range"
          )
            return;
          const dx = e.changedTouches[0].clientX - start.x;
          const dy = e.changedTouches[0].clientY - start.y;
          if (Math.abs(dx) >= 70 && Math.abs(dx) > Math.abs(dy) * 2)
            move(dx < 0 ? 1 : -1);
        }}
      >
        <div className="iq-kind">
          <Icon size={16} />
          {requestLabel(t)}
          <span>·</span>
          {t.seconds}s
          <time
            dateTime={t.created}
            title={dateFormat.format(new Date(t.created))}
          >
            {pending
              ? `${review.wait} · ${timeFormat.format(new Date(t.created))}`
              : dateFormat.format(new Date(t.created))}
          </time>
        </div>
        <div className="iq-heading">
          <h2 ref={title} tabIndex={-1}>
            <bdi>{name}</bdi>
          </h2>
          <b>{price(t)}</b>
        </div>
        {needsBannerCheck(t) && !review.expired ? (
          <BannerCheck seconds={t.seconds} />
        ) : (
          t.input.requireObs && (
            <p className="iq-obs">
              <strong>Live OBS required.</strong>{" "}
              {t.trial
                ? "Free rehearsal. No payment will be requested."
                : `The sponsor requires the active OBS browser source to show this ad for at least ${t.seconds * 0.75}s (75%) while streaming. The Host preview alone won’t count.`}
            </p>
          )
        )}
        {pending && kind === "challenge" && page.challenge && (
          <p>
            {page.challenge.name} · {page.challenge.stages.length} scenes ·{" "}
            {t.seconds}s final card
          </p>
        )}
        {message && (
          <blockquote dir="auto">
            {t.input.banner && <strong>Host note · </strong>}
            {message}
          </blockquote>
        )}
        {canListen && (
          <>
            {!t.trial && t.input.amount > 0 && !alerts.showAmount && (
              <p>The overlay hides the amount.</p>
            )}
            {line ? (
              <RequestVoice
                key={JSON.stringify([line, t.seconds])}
                line={line}
                seconds={t.seconds}
              />
            ) : (
              <p>{voiceNote()}</p>
            )}
          </>
        )}
        {t.input.banner && (
          <p>
            Banner · {placements[t.input.banner.placement].label} ·{" "}
            <a
              href={`/api/media/${t.input.banner.asset}`}
              target="_blank"
              rel="noopener"
            >
              Inspect original ↗
            </a>
          </p>
        )}
        {pending ? (
          <>
            {preview?.error && <p role="alert">{preview.error}</p>}
            {preview?.stage && !busy && (
              <Preview
                key={`${issue || "allowed"}-${attempt}`}
                stage={preview.stage}
                ticket={t}
                rules={rules}
              />
            )}
          </>
        ) : (
          <>
            {t.input.source && (
              <p>
                {requestLabel(t)} · {summary(t)}
              </p>
            )}
            <strong>{status(t)}</strong>
            {t.roomStatus === "settling" && (
              <p>
                The show has ended. Fiber is processing the payment in the
                background. This request no longer occupies the stage.
              </p>
            )}
            {awaiting && (
              <p>
                {occupied
                  ? "The stage is busy. This request can only be confirmed after the current show ends. The timer keeps running."
                  : "This approval leaves the stage open. The first confirmed request takes it. You can keep reviewing requests."}
              </p>
            )}
            {awaiting && queueSize > 0 && (
              <button
                type="button"
                className="btn iq-report"
                onClick={openQueue}
              >
                Review queue ({queueSize}) <ChevronRight size={16} />
              </button>
            )}
            {t.reason && <p>{t.reason}</p>}
            {t.report && t.roomId && (
              <a
                className="btn iq-report"
                href={`#history/${t.roomId}`}
                target="_blank"
                rel="noopener"
              >
                Open round report <ArrowUpRight size={15} />
              </a>
            )}
          </>
        )}
        {(pending || replay) && <RequestReference id={t.id} />}
      </div>
      {replay && (
        <footer>
          {error && <p role="alert">{error}</p>}
          <p>
            {occupied
              ? "Finish the current show before staging a replay."
              : issue
                ? `${issue}. Your moderation rules also apply to replays.`
                : confirm
                  ? "Replay the original alert with its saved voice settings? Start it in Host when ready. The viewer won’t be charged again."
                  : "Replay the approved message without charging the viewer again."}
          </p>
          <div>
            {confirm && (
              <button
                ref={cancel}
                type="button"
                className="btn"
                disabled={!!busy}
                onClick={() => ask(undefined)}
              >
                Cancel
              </button>
            )}
            <button
              type="button"
              className={confirm ? "btn primary" : "btn"}
              disabled={!!busy || occupied || !!issue || rules.saving}
              onClick={() => (confirm ? decide(t, "replay") : ask("replay"))}
            >
              <RotateCcw size={16} />
              {busy === "replay"
                ? "Preparing…"
                : confirm
                  ? "Open Host"
                  : "Replay free"}
            </button>
          </div>
        </footer>
      )}
      {pending && (
        <footer data-confirm={confirm}>
          {error && <p role="alert">{error}</p>}
          {adStatus === "error" && (
            <p role="alert">
              Banner didn’t load.{" "}
              <button
                type="button"
                className="iq-retry"
                onClick={() => retry((n) => n + 1)}
              >
                Retry preview
              </button>
            </p>
          )}
          {note && (
            <p
              role="status"
              className="iq-hint"
              data-busy={warnBusy && !issue && confirm !== "reject"}
            >
              {note}
            </p>
          )}
          <div key={confirm ?? "review"}>
            {confirm ? (
              <>
                {confirm === "accept" && (
                  <button
                    className="btn primary"
                    type="button"
                    disabled={cannotAccept}
                    onClick={() => decide(t, "accept")}
                  >
                    {busy
                      ? "Accepting…"
                      : warnBusy
                        ? "Start timer"
                        : "Accept request"}
                  </button>
                )}
                <button
                  ref={cancel}
                  type="button"
                  className="btn"
                  disabled={!!busy}
                  onClick={() => ask(undefined)}
                >
                  Keep in queue
                </button>
                {confirm === "reject" && (
                  <button
                    type="button"
                    className="btn iq-confirm"
                    disabled={!!busy || review.expired}
                    onClick={() => decide(t, "reject")}
                  >
                    {busy
                      ? "Declining…"
                      : position + 1 < count
                        ? "Decline & next"
                        : "Confirm decline"}
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="btn"
                  disabled={!!busy || review.expired}
                  onClick={() => ask("reject")}
                >
                  <X size={16} />
                  Decline
                </button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={cannotAccept}
                  onClick={() =>
                    warnBusy ? ask("accept") : decide(t, "accept")
                  }
                >
                  <Check size={17} />
                  {busy
                    ? "Accepting…"
                    : warnBusy
                      ? "Accept early…"
                      : "Accept request"}
                </button>
              </>
            )}
          </div>
        </footer>
      )}
    </article>
  );
}

function Live({ ticket, show }: { ticket?: Ticket; show?: Standalone }) {
  const deadline =
    ticket?.roomStatus === "funding" ? ticket.deadline : undefined;
  const now = useClock(deadline !== undefined);
  const current = ticket
    ? status(ticket)
    : show?.status === "funding"
      ? "Collecting pledges"
      : show && progress[show.status];
  return (
    <section className="iq-live" aria-label="Current show">
      <Radio size={21} />
      <div>
        <strong>
          {ticket ? (
            <>
              <bdi>{ticket.input.name}</bdi> · {requestLabel(ticket)}
              {ticket.input.requireObs && " · Live OBS"}
            </>
          ) : (
            <bdi>{show?.name}</bdi>
          )}
        </strong>
        <p>
          <span role="status">
            {current}
            {ticket && ` · ${price(ticket)}`}
          </span>
          {deadline !== undefined && ticket && (
            <span className="iq-countdown">
              {" "}
              · {holdTime(ticket, now).left}
            </span>
          )}
        </p>
      </div>
      <a className="btn" href="#host">
        Open Host <ChevronRight size={16} />
      </a>
    </section>
  );
}

type Standalone = { name: string; status: Room["status"] };
type CurrentRoom = Standalone & Pick<Room, "id" | "ticket">;
export function Inbox(props: Props) {
  return <Queue key={props.channel.handle} {...props} />;
}

function Queue({ channel, onSave }: Props) {
  const [tickets, load] = useState<Ticket[]>();
  const [selected, select] = useState<string>();
  const [pinned, pin] = useState<string>();
  const narrow = useSyncExternalStore(subscribeWidth, isNarrow, () => false);
  const [stage, setStage] = useState<CurrentRoom>();
  const [tab, setTab] = useState<InboxTab>("queue");
  const archive = tab === "history";
  const awaiting = tab === "waiting";
  const waitNow = useClock(awaiting);
  const [kind, setKind] = useState<Kind | "all">("all");
  const [filter, setFilter] = useState<Filter>("all");
  const [order, setOrder] = useState<QueueOrder>("oldest");
  const [filtersOpen, toggleFilters] = useState(false);
  const [search, setSearch] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const rows = useRef<HTMLUListElement>(null);
  const nextDecision = useRef(0);
  const [now, refreshTime] = useState(Date.now);
  const [busy, lock] = useState<Decision>();
  const [failure, message] = useState("");
  const [receipt, report] = useState<Ticket>();
  useEffect(() => {
    if (!receipt) return;
    const timer = window.setTimeout(() => report(undefined), 4200);
    return () => clearTimeout(timer);
  }, [receipt]);
  const [offline, setOffline] = useState("");
  const [revision, retry] = useState(0);
  const { page, handle } = channel;
  const rules = useModeration(handle);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Restart polling immediately on manual retry.
  useEffect(() => {
    if (busy) return;
    let current = true,
      fetching = false,
      timer: number | undefined;
    async function poll() {
      if (!current || fetching || document.hidden) return;
      fetching = true;
      window.clearTimeout(timer);
      try {
        const [next, room] = await Promise.all([
          api<Ticket[]>("inbox"),
          api<Room | null>(`room?channel=${encodeURIComponent(handle)}`),
        ]);
        if (!current) return;
        if (next.some((t) => t.handle !== handle))
          throw Error("Your account changed. Reload this page.");
        load((old) =>
          JSON.stringify(next) === JSON.stringify(old) ? old : next,
        );
        setStage(
          room && room.owner === handle
            ? {
                id: room.id,
                name: room.scenario.name,
                status: room.status,
                ticket: room.ticket,
              }
            : undefined,
        );
        refreshTime(Date.now());
        setOffline("");
      } catch (e) {
        if (!current) return;
        load(undefined);
        setStage(undefined);
        setOffline((e as Error).message);
      } finally {
        fetching = false;
        if (current) timer = window.setTimeout(poll, 2600);
      }
    }
    void poll();
    document.addEventListener("visibilitychange", poll);
    return () => {
      current = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [busy, handle, revision]);
  const list = tickets ?? [];
  const live = list.find((t) => active(t, stage?.id));
  // Studio rounds have no entry in the ticket inbox.
  const show = stage && stageOccupied(stage) ? stage : undefined;
  const occupied = !!(live || show);
  const pending = list.filter((t) => t.status === "pending");
  const approvals = list.filter(waiting);
  const due = pending.filter((t) => {
    const time = reviewTime(t, now);
    return time.soon && !time.expired;
  }).length;
  const visible = inboxItems(list, {
    tab,
    currentRoomId: stage?.id,
    kind,
    filter,
    order,
    search,
    policy: rules.policy,
    now,
  });
  // Keep the open card still while another viewer joins ahead of it. If
  // another moderator handles it, never swap in an unreviewed card.
  const first = visible[0]?.ticket.id;
  useEffect(() => {
    if (!tickets) return;
    if (!first) {
      select(undefined);
      pin(undefined);
    } else if (!selected && !narrow && !pinned) pin(first);
  }, [tickets, first, selected, narrow, pinned]);
  const current = selected ?? pinned;
  const position = current
    ? visible.findIndex((row) => row.ticket.id === current)
    : 0;
  const choice = narrow && !selected ? undefined : visible[position]?.ticket;
  const noRequests = visible.length === 0;
  const filterCount = Number(kind !== "all") + Number(filter !== "all");
  const filtered = !!search.trim() || !!filterCount;
  function choose(id?: string) {
    select(id);
    pin(undefined);
    message("");
  }
  function closeReview() {
    const button = rows.current?.children[position]?.querySelector("button");
    choose();
    window.requestAnimationFrame(() => button?.focus());
  }
  function changeList(next: InboxTab) {
    setTab(next);
    if (next === "waiting" || awaiting || !Object.hasOwn(sharedFilters, filter))
      setFilter("all");
    choose();
  }
  function reset() {
    setSearch("");
    setKind("all");
    setFilter("all");
    choose();
  }
  function move(delta: number) {
    const row = visible[position + delta];
    if (!row || busy) return;
    choose(row.ticket.id);
    rows.current?.children[position + delta]?.scrollIntoView({
      block: "nearest",
    });
  }
  async function decide(ticket: Ticket, action: Decision) {
    // A second tap on the same spot must not approve the next card.
    if (busy || performance.now() < nextDecision.current) return;
    lock(action);
    message("");
    try {
      if (action === "replay") {
        const { roomId } = await api<{ roomId: string }>("inbox/replay", {
          id: ticket.id,
        });
        if (!roomId)
          throw Error(
            "The replay couldn’t be confirmed. Check Host before trying again.",
          );
        if (window.location.hash === "#inbox") window.location.hash = "#host";
        return;
      }
      const next = await api<Ticket>(`inbox/${ticket.id}/${action}`, {});
      if (
        next.id !== ticket.id ||
        next.handle !== handle ||
        next.status !== (action === "accept" ? "accepted" : "rejected")
      )
        throw Error(
          "The decision could not be verified. Check the queue before trying again.",
        );
      nextDecision.current = performance.now() + 400;
      report(next);
      load((old) => old?.map((t) => (t.id === next.id ? next : t)));
      if (action === "accept" && waiting(next) && pending.length === 1) {
        reset();
        setTab("waiting");
        choose(next.id);
      } else {
        choose(
          action === "reject" ? visible[position + 1]?.ticket.id : undefined,
        );
      }
    } catch (e) {
      message((e as Error).message);
    } finally {
      lock(undefined);
      retry((n) => n + 1);
    }
  }
  return (
    <main className="iq-page">
      <header>
        <div>
          <h1>Inbox</h1>
          <a target="_blank" rel="noopener" href={`#p/${handle}`}>
            @{handle} <ArrowUpRight size={14} />
          </a>
          <HostQueueLinks handle={handle} live={!!occupied} showInbox={false} />
          <QueueExport
            channel={channel}
            tickets={pending}
            disabled={!tickets || !!busy}
          />
        </div>
        <Share channel={channel} onSave={onSave} rules={rules} />
      </header>
      {page.paused && (
        <p className="iq-halted" role="status">
          <Pause size={14} /> New requests paused. You can still review the
          queue.
        </p>
      )}
      {occupied && <Live ticket={live} show={show} />}
      {offline ? (
        <div className="iq-failure">
          <p role="alert">{offline}</p>
          <button
            type="button"
            className="btn"
            onClick={() => retry((n) => n + 1)}
          >
            <RefreshCw size={15} />
            Retry
          </button>
          <a href="#account">Account</a>
        </div>
      ) : !tickets ? (
        <p role="status">Opening requests…</p>
      ) : (
        <div
          className="iq-desk"
          data-detail={!!selected && !!choice}
          data-empty={noRequests}
        >
          <section className="iq-list" aria-label="Requests">
            <div className="iq-filters">
              <button
                type="button"
                disabled={!!busy}
                aria-pressed={tab === "queue"}
                onClick={() => changeList("queue")}
              >
                Queue <span aria-live="polite">{pending.length}</span>
              </button>
              <button
                type="button"
                disabled={!!busy}
                aria-pressed={awaiting}
                onClick={() => changeList("waiting")}
                title="Approved requests awaiting a hold"
                aria-label={`Waiting for a hold (${approvals.length})`}
              >
                Waiting <span aria-live="polite">{approvals.length}</span>
              </button>
              <button
                type="button"
                disabled={!!busy}
                aria-pressed={archive}
                onClick={() => changeList("history")}
              >
                History
              </button>
              <button
                type="button"
                className="iq-toggle"
                aria-controls="iq-refine"
                aria-label={
                  filterCount ? `Filters, ${filterCount} active` : "Filters"
                }
                aria-expanded={filtersOpen}
                title="Filter by type, status or price"
                disabled={!!busy}
                onClick={() => toggleFilters(!filtersOpen)}
              >
                <SlidersHorizontal size={15} aria-hidden="true" />
                {filterCount ? <span>{filterCount}</span> : "Filters"}
              </button>
            </div>
            <div className="iq-find" data-queue={tab === "queue"}>
              <div>
                <Search size={16} aria-hidden="true" />
                <input
                  ref={inputRef}
                  type="search"
                  value={search}
                  maxLength={120}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={!!busy}
                  aria-label="Search names, messages and media"
                  placeholder="Search requests"
                  onChange={(e) => {
                    setSearch(e.target.value);
                    choose();
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === "Enter" && visible.length > 0) {
                      choose(visible[0].ticket.id);
                      inputRef.current?.blur();
                    }
                  }}
                />
                {search && (
                  <button
                    className="icon-btn"
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setSearch("");
                      choose();
                      inputRef.current?.focus();
                    }}
                    disabled={!!busy}
                  >
                    <X size={15} />
                  </button>
                )}
              </div>
              {tab === "queue" && (
                <label className="iq-order">
                  <ArrowDownUp size={15} aria-hidden="true" />
                  <select
                    aria-label="Sort queue"
                    disabled={!!busy}
                    value={order}
                    onChange={(e) => {
                      setOrder(e.target.value as QueueOrder);
                      choose();
                      if (rows.current) rows.current.scrollTop = 0;
                    }}
                  >
                    {Object.entries(queueOrders).map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <div id="iq-refine" className="iq-refine" hidden={!filtersOpen}>
              <select
                aria-label="Filter by request type"
                disabled={!!busy}
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as Kind | "all");
                  choose();
                }}
              >
                <option value="all">All types</option>
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {names[k]}
                  </option>
                ))}
              </select>
              {!awaiting && (
                <select
                  aria-label="Filter by status or price"
                  disabled={!!busy}
                  value={filter}
                  onChange={(e) => {
                    setFilter(e.target.value as Filter);
                    choose();
                  }}
                >
                  {Object.entries({
                    ...sharedFilters,
                    ...(archive ? historyFilters : queueFilters),
                  }).map(([id, label]) => (
                    <option
                      key={id}
                      value={id}
                      disabled={id === "blocked" && !rules.policy}
                    >
                      {label}
                    </option>
                  ))}
                </select>
              )}
              {filtered && (
                <button
                  type="button"
                  className="icon-btn"
                  disabled={!!busy}
                  aria-label="Clear all filters and search"
                  title="Clear filters and search"
                  onClick={reset}
                >
                  <X size={15} />
                </button>
              )}
            </div>
            {tab === "queue" && due > 0 && (
              <button
                className="iq-urgent"
                type="button"
                disabled={!!busy}
                onClick={() => {
                  reset();
                  setOrder("oldest");
                  if (filter !== "soon" || search.trim() || kind !== "all")
                    setFilter("soon");
                  if (rows.current) rows.current.scrollTop = 0;
                }}
              >
                <Clock3 size={15} aria-hidden="true" />
                {due} due in 5 min
                <strong>
                  {filter === "soon" && !search.trim() && kind === "all"
                    ? "Show all"
                    : "Show due"}
                </strong>
              </button>
            )}
            <div role="status" aria-atomic="true" className="iq-recent">
              {receipt && (
                <>
                  <Check size={15} aria-hidden="true" />
                  <bdi>{receipt.input.name}</bdi>
                  <span>
                    {receipt.status === "rejected"
                      ? "Declined"
                      : waiting(receipt)
                        ? "Moved to Waiting"
                        : "Accepted"}
                  </span>
                </>
              )}
            </div>
            {awaiting && !noRequests && (
              <p className="iq-wait">
                {occupied
                  ? "Stage busy. Holds can be confirmed once it’s free."
                  : "Waiting for a hold. Other requests can still go ahead."}
              </p>
            )}
            {noRequests ? (
              <div className="iq-empty">
                <svg
                  role="img"
                  aria-label="Empty ticket tray"
                  viewBox="0 0 120 84"
                  width={104}
                  height={74}
                >
                  <path fill="#d5cdfe" d="M14 30h92l10 34H4z" />
                  <g transform="rotate(-12 60 43)">
                    <path
                      fill="#6246d9"
                      d="M18 10h84v14a7 7 0 0 0 0 14v16H18V38a7 7 0 0 0 0-14z"
                    />
                    <path stroke="#fff" d="M77 10v44" strokeDasharray="3 3" />
                    <path
                      stroke="#dcfa65"
                      strokeWidth="4"
                      d="M35 26h31m-31 9h20"
                    />
                  </g>
                  <path fill="#29223b" d="M4 51h38l5 8h26l5-8h38v25H4z" />
                </svg>
                <h2>
                  {filtered
                    ? "No matches"
                    : awaiting
                      ? "No pending confirmations"
                      : archive
                        ? "No past requests"
                        : occupied
                          ? "No other requests"
                          : "Your queue is clear"}
                </h2>
                {filtered ? (
                  <button type="button" className="btn" onClick={reset}>
                    Clear filters
                  </button>
                ) : awaiting ? (
                  <>
                    <p>
                      Approved paid requests appear here until the viewer
                      confirms or the three minutes run out.
                    </p>
                    <button
                      className="btn"
                      type="button"
                      onClick={() => changeList("queue")}
                    >
                      Back to queue
                    </button>
                  </>
                ) : archive ? (
                  <p>
                    Past requests and payments still settling will appear here.
                  </p>
                ) : approvals.length ? (
                  <>
                    <p>Approved requests are waiting for confirmation.</p>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => changeList("waiting")}
                    >
                      View waiting requests
                    </button>
                  </>
                ) : page.paused ? (
                  <p>Reopen requests when you’re ready to take more.</p>
                ) : (
                  <>
                    <p>
                      Open your local page in a second tab to send a request.
                      Review it here before starting the show.
                    </p>
                    <a
                      className="btn"
                      href={`#p/${handle}`}
                      target="_blank"
                      rel="noopener"
                    >
                      Try the viewer page <ArrowUpRight size={15} />
                    </a>
                  </>
                )}
              </div>
            ) : (
              <ul ref={rows}>
                {visible.map(({ ticket: t, subject, issue }, index) => {
                  const Icon = icons[t.input.kind];
                  const timing = reviewTime(t, now);
                  const countdown = awaiting ? holdTime(t, waitNow) : timing;
                  return (
                    <li key={t.id}>
                      <button
                        type="button"
                        aria-pressed={t.id === choice?.id}
                        onClick={() => choose(t.id)}
                        onKeyDown={(e) => {
                          if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)
                            return;
                          const delta =
                            e.key === "ArrowDown"
                              ? 1
                              : e.key === "ArrowUp"
                                ? -1
                                : 0;
                          if (!delta || !visible[index + delta]) return;
                          e.preventDefault();
                          rows.current?.children[index + delta]
                            ?.querySelector("button")
                            ?.focus();
                          if (!narrow) choose(visible[index + delta].ticket.id);
                        }}
                        disabled={!!busy}
                      >
                        <Icon size={19} />
                        <span>
                          <b>
                            <bdi>{t.input.name}</bdi>
                          </b>
                          <small>
                            {requestLabel(t)} · {t.seconds}s
                          </small>
                        </span>
                        <span className="iq-price">
                          <b>{price(t)}</b>
                          <small
                            data-urgent={!archive && countdown.soon}
                            title={dateFormat.format(new Date(t.created))}
                          >
                            {archive
                              ? status(t)
                              : awaiting || countdown.soon
                                ? countdown.left
                                : timing.wait}
                          </small>
                        </span>
                        <span className="iq-subject" dir="auto">
                          {issue && <strong>{issue} · </strong>}
                          {t.input.requireObs && (
                            <bdi className="iq-needs-obs">Live OBS · </bdi>
                          )}
                          {subject}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          {choice ? (
            <Review
              key={choice.id + (selected ? "detail" : "auto")}
              page={page}
              position={position}
              count={visible.length}
              move={move}
              rules={rules}
              ticket={choice}
              busy={busy}
              occupied={occupied}
              waitNow={waitNow}
              queueSize={pending.length}
              openQueue={() => {
                reset();
                changeList("queue");
              }}
              decide={decide}
              close={closeReview}
              error={failure}
            />
          ) : (
            !narrow &&
            !noRequests && (
              <div className="iq-empty">
                <p>This request has moved out of the list.</p>
                <button type="button" className="btn" onClick={() => choose()}>
                  Show first request
                </button>
              </div>
            )
          )}
        </div>
      )}
    </main>
  );
}
