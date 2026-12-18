import { mergeRoom, roomBanner } from "./roomFeed.ts";
import { HostSoundCheck, useAlertTrial } from "./HostSoundCheck";
import type { HostSetup } from "../shared/assistStudio.ts";
import {
  AutoDonations,
  useAutoDonation,
  type DonationSettings,
} from "./AutoDonations";
import { readingSeconds } from "../shared/alerts.ts";
import { frameCopy, watchFrames } from "./frames";
import { obsAudioChannel, watchObsAudio } from "./obsAudio";
import { SponsorReports } from "./SponsorReports";
import {
  ObsSetup,
  useObsSource,
  useSourceCounts,
  MediaReadiness,
} from "./ObsSetup";
import { useAdLoad } from "./useAdLoad";
import { speakPrompt, stopPrompt, prepareSpeech } from "./speech";
import {
  memo,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  ChevronLeft,
  Copy,
  Hand,
  Play,
  Square,
  Timer,
  Users,
  Volume2,
  VolumeX,
  AudioLines,
  Music2,
  Pause,
} from "lucide-react";
import {
  isDonation,
  type Action,
  type AudioOutput,
  type Receipt,
  type Role,
  type Room,
} from "../shared/contract.ts";
import { HostQueueLinks } from "./HostQueueLinks";
import { useHostSpot } from "./HostSpot";
import type { Banner } from "../shared/banner.ts";
import { BannerPicker } from "./BannerPicker";
import type { Stage, Track } from "../shared/scenario.ts";
import { requestStage, trackFor, trackUrl } from "../shared/music.ts";
import {
  musicPosition,
  prepareMusic,
  releaseAudio,
  stopMusic,
  useMusic,
} from "./music";
import { Art, enableAudio, playSound } from "./Art";
import { cueHasSound } from "../shared/alertCue.ts";
import { Video, YouTubeLink } from "./Video";
import { examples } from "../shared/examples.ts";
import { receiptRoute, roundReceipt } from "./receiptLinks";
import "./room.css";
import "./host-setup.css";

const key = "fanfold.viewer";
let temporaryViewer: string | undefined;
function viewer(fresh = false) {
  try {
    if (!fresh) {
      const saved = sessionStorage.getItem(key);
      if (saved) return saved;
    }
    const id = crypto.randomUUID();
    sessionStorage.setItem(key, id);
    return id;
  } catch {
    if (!temporaryViewer || fresh) temporaryViewer = crypto.randomUUID();
    return temporaryViewer;
  }
}

type Command = Pick<
  Action,
  | "action"
  | "event"
  | "sponsor"
  | "trackId"
  | "banner"
  | "audioOutput"
  | "playVideo"
> & {
  actor?: string;
};
type Send = (command: Command, onAccepted?: () => void) => void;
function channelLink(
  destination: "view" | "sponsor" | "overlay" | "camera" | "screen",
  owner?: string,
) {
  return owner
    ? `#${destination}/${encodeURIComponent(owner)}`
    : `#${destination}`;
}
async function request(
  handle: string | undefined,
  action?: Action,
  signal?: AbortSignal,
  audience = false,
): Promise<Room | null> {
  const endpoint = action ? "/api/action" : "/api/room";
  const url = handle
    ? `${endpoint}?channel=${encodeURIComponent(handle)}${audience ? "&audience=1" : ""}`
    : endpoint;
  const res = await fetch(url, {
    method: action ? "POST" : "GET",
    cache: "no-store",
    headers: action
      ? {
          "Content-Type": "application/json",
          ...((action.action === "frame" || action.action === "effect") && {
            Prefer: "return=minimal",
          }),
        }
      : undefined,
    body: action ? JSON.stringify(action) : undefined,
    signal: signal ?? AbortSignal.timeout(6000),
  });
  if (res.status === 204) return null;
  const data = await res.json();
  if (!res.ok)
    throw Error(data.message || data.error || "Could not update this show.");
  return data;
}

function useRoomFeed(
  handle?: string,
  expectedRoomId?: string,
  audience = false,
) {
  const [room, setRoom] = useState<Room | null>();
  const [failure, setFailure] = useState<{ scope: string; message: string }>();
  const scope = [room?.id, room?.status, room?.run.stageId].join("/");
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const revision = useRef(0);
  const queue = useRef(Promise.resolve());
  const pending = useRef(0);
  useEffect(() => {
    let timer: number;
    const controller = new AbortController();
    async function poll() {
      const version = revision.current;
      let delay = 350;
      try {
        const next = await request(
          handle,
          undefined,
          AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]),
          audience,
        );
        if (controller.signal.aborted) return;
        if (version === revision.current) {
          setRoom((prev) => mergeRoom(prev, next));
          setOffline(false);
          // A receipt points at exactly one round, unlike the permanent OBS
          // and audience URLs. Never follow it into a later guest's request.
          if (expectedRoomId && next?.id !== expectedRoomId) return;
        }
        if (next?.status === "playing") delay = 150;
      } catch {
        if (controller.signal.aborted) return;
        setOffline(true);
        delay = 1100;
      }
      timer = window.setTimeout(poll, delay);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [handle, expectedRoomId, audience]);

  function send(command: Command, onAccepted?: () => void) {
    if (
      !room ||
      (pending.current &&
        command.event?.type !== "tap" &&
        command.action !== "stop")
    )
      return;
    setBusy(true);
    setFailure(undefined);
    pending.current++;
    const action = {
      id: room.id,
      stageId: room.run.stageId,
      actor: viewer(),
      ...command,
    };
    // Preserve the order of rapid taps and pin each one to its original stage.
    queue.current = queue.current.then(async () => {
      try {
        const next = await request(handle, action, undefined, audience);
        if (next?.id === room.id) onAccepted?.();
        if (
          next &&
          action.action === "fund" &&
          next.mode === "sponsor" &&
          !next.ticket
        )
          next.ownSponsorship = true;
        revision.current++;
        setRoom((current) =>
          current?.id === room.id && next?.id === room.id
            ? mergeRoom(current, next)
            : current,
        );
      } catch (err) {
        setFailure({
          scope,
          message:
            err instanceof Error ? err.message : "Could not update this show.",
        });
      } finally {
        if (!--pending.current) setBusy(false);
      }
    });
  }
  return {
    room,
    handle,
    send,
    error: failure?.scope === scope ? failure.message : "",
    offline,
    busy,
  };
}

// Browser playback signal only. An OBS compositor or stream audience can't be
// observed from a browser source. Never report time spent in a background tab.
function useFrames(
  ref: RefObject<HTMLDivElement | null>,
  id: string,
  stageId: string,
  active: boolean,
  hostMusic: boolean,
  needsBanner: boolean,
  drawing: boolean,
  overlay: boolean,
  handle?: string,
) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !active) return;
    const actor = overlay ? crypto.randomUUID() : viewer();
    return watchFrames(el, needsBanner, overlay, (obs, signal) => {
      if (drawing)
        return request(
          handle,
          { action: "effect", effect: "wheel", id, stageId, actor },
          signal,
        );
      const position = hostMusic ? musicPosition() : undefined;
      return request(
        handle,
        {
          action: "frame",
          id,
          stageId,
          actor,
          obs,
          positionMs: position === undefined ? undefined : Math.round(position),
        },
        signal,
      );
    });
  }, [
    ref,
    id,
    stageId,
    active,
    hostMusic,
    needsBanner,
    drawing,
    overlay,
    handle,
  ]);
}

// Touch shortcut for binary votes only. The buttons below stay available for
// keyboard users. Swiping never initiates a hold or a host decision.
function SwipeVote({ stage, send }: { stage: Stage; send: Send }) {
  const start = useRef<{
    id: number;
    x: number;
    y: number;
    threshold: number;
  } | null>(null);
  const [drag, setDrag] = useState(0);
  function delta(e: PointerEvent<HTMLDivElement>) {
    if (start.current?.id !== e.pointerId) return 0;
    const x = e.clientX - start.current.x,
      y = e.clientY - start.current.y;
    return Math.abs(x) > 2 * Math.abs(y) ? x / start.current.threshold : 0;
  }
  const label = stage.choices[drag < 0 ? 0 : 1].label;
  return (
    <div
      className="ff-room-swipe"
      aria-hidden="true"
      onPointerDown={(e) => {
        if (!e.isPrimary || e.pointerType !== "touch") return;
        start.current = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          threshold: Math.min(96, e.currentTarget.clientWidth * 0.22),
        };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (start.current) setDrag(delta(e));
      }}
      onLostPointerCapture={() => {
        start.current = null;
        setDrag(0);
      }}
      onPointerUp={(e) => {
        const distance = delta(e);
        if (Math.abs(distance) >= 1)
          send({
            action: "event",
            event: { type: "choose", index: distance < 0 ? 0 : 1 },
          });
      }}
    >
      {Math.abs(drag) > 0.08 && (
        <span data-armed={Math.abs(drag) >= 1}>
          {Math.abs(drag) >= 1 ? "Release to vote" : "Keep swiping"} · {label}
        </span>
      )}
    </div>
  );
}

function Playback({
  room,
  stage,
  role,
  handle,
  left,
  swipe,
}: {
  room: Room;
  stage: Stage;
  role: Role;
  handle?: string;
  left: number;
  swipe?: Send;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const overlay = role === "overlay";
  const playing = room.status === "playing";
  const active = (playing || stage.mode === "cancel") && left > 0;
  const drawing = room.mode !== "free" && stage.mode === "random";
  // Only a started show has an approved credit. A rejected or expired
  // proposal must never be shown in a viewer's final frame either.
  const creditVisible =
    playing ||
    room.status === "paid" ||
    ((role === "host" || role === "sponsor") &&
      (room.status === "funding" || room.status === "ready"));
  useEffect(() => {
    if (role === "host" && (stage.mode === "win" || drawing) && active)
      ref.current?.scrollIntoView({ block: "nearest" });
  }, [active, role, stage.mode, drawing]);
  useFrames(
    ref,
    room.id,
    stage.id,
    (overlay || role === "host") && active && (stage.mode === "win" || drawing),
    role === "host" && !!stage.music,
    !!stage.banner,
    drawing,
    overlay,
    handle,
  );
  return (
    <div
      ref={ref}
      className={overlay ? "ff-overlay" : "ff-stage ff-room-stage"}
      data-scenario={room.scenario.stages[0].id}
      data-frame-copy={frameCopy(room, stage)}
      data-frame-wheel={drawing && stage.wheel ? "true" : undefined}
    >
      {(!overlay || active) && (
        <>
          <Art
            stage={stage}
            draw={room.draw}
            track={trackFor(stage, room.trackId)?.title}
            vars={room.run.vars}
            score={room.run.score}
            count={room.run.count}
            elapsed={active ? Math.max(0, stage.seconds - left) : 0}
            remaining={active ? left : stage.seconds}
            preview={!active}
          />
          {swipe && active && (
            <SwipeVote key={stage.id} stage={stage} send={swipe} />
          )}
          {creditVisible &&
            room.sponsor &&
            !room.ticket &&
            !roomBanner(room) &&
            !stage.banner && (
              <span className="ff-backer">
                With <bdi>{room.sponsor}</bdi>
              </span>
            )}
        </>
      )}
    </div>
  );
}

function Clock({ left }: { left: number }) {
  const t = Math.max(0, Math.ceil(left));
  return (
    <span className="ff-room-clock">
      <Timer size={16} />
      {Math.floor(t / 60)}:{String(t % 60).padStart(2, "0")}
    </span>
  );
}
function CopyLink({ href, label }: { href: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const [fallback, setFallback] = useState(false);
  const link = new URL(href, location.href).href;
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2200);
    return () => clearTimeout(timer);
  }, [copied]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setFallback(true);
    }
  }
  return (
    <>
      <button type="button" className="btn" onClick={copy}>
        {copied ? <Check size={16} /> : <Copy size={16} />}
        {copied ? "Copied" : label}
      </button>
      {fallback && (
        <input
          aria-label={label}
          value={link}
          readOnly
          onFocus={(e) => e.target.select()}
        />
      )}
    </>
  );
}

function Sources({
  handle,
  room,
  mediaOnly,
}: {
  handle?: string;
  room?: Room;
  mediaOnly?: boolean;
}) {
  return (
    <>
      {!mediaOnly && (
        <CopyLink href={channelLink("overlay", handle)} label="OBS link" />
      )}
      {(!room || room.scenario.stages.some((s) => s.video)) && (
        <a
          className="btn"
          href={channelLink("screen", handle)}
          target="_blank"
          rel="noopener noreferrer"
        >
          Video screen <ArrowUpRight size={16} aria-hidden="true" />
        </a>
      )}
      {(!room || room.scenario.stages.some((s) => s.mask)) && (
        <a
          className="btn"
          href={channelLink("camera", handle)}
          target="_blank"
          rel="noopener noreferrer"
        >
          Mask camera <ArrowUpRight size={16} aria-hidden="true" />
        </a>
      )}
    </>
  );
}

function LocalNote() {
  if (!["127.0.0.1", "localhost", "[::1]"].includes(location.hostname))
    return null;
  return (
    <p className="ff-room-note ff-room-local">
      These links work on this computer only.
    </p>
  );
}
function usesAudience(room: Room) {
  return room.scenario.stages.some(
    (s) => s.mode === "vote" || s.mode === "rally",
  );
}

function BackToRequest({ handle }: { handle: string }) {
  const [mark] = useState(() =>
    typeof window !== "undefined"
      ? roundReceipt(handle, window.location.hash)
      : undefined,
  );
  return (
    <a className="btn" href={receiptRoute(handle, mark)}>
      <ArrowLeft size={15} />{" "}
      {mark ? "Back to my request" : "Back to request page"}
    </a>
  );
}

type PanelProps = {
  role: Role;
  hostSpot?: React.ReactNode;
  room: Room;
  stage: Stage;
  busy: boolean;
  send: Send;
  actor: string;
  swap: () => void;
  sponsor: string;
  setSponsor: (name: string) => void;
  banner?: Banner;
  setBanner: (banner?: Banner) => void;
  setUploading: (busy: boolean) => void;
  holdBlocked: boolean;
  reviewBanner: () => void;
  selection?: string;
  setSelection: (id: string) => void;
  left: number;
  start: (playVideo: boolean) => void;
  preparing: boolean;
};
const hostLink = (
  <a href="#host" className="btn">
    Host controls <ArrowUpRight size={16} />
  </a>
);
function trigger(stage: Stage, free: boolean, requireObs: boolean) {
  switch (stage.mode) {
    case "vote":
      return `A clear lead after ${stage.target} or more votes decides. Ties keep voting open.`;
    case "rally":
      return `Reach ${stage.target} taps before time runs out.`;
    case "host":
      return "The host chooses an outcome.";
    case "timer":
      return "Continue when the timer ends.";
    case "score":
      return stage.condition
        ? `Check ${stage.condition} when time runs out.`
        : "Check the total score when time runs out.";
    case "random":
      return "Each branch has the same chance. The show continues on the selected path when time runs out.";
    case "win":
      if (free) return "Play the final scene to complete the show.";
      return `Settlement requires at least ${stage.seconds * 0.75} s of visible playback${stage.music ? " and advancing music" : ""}${requireObs ? " with an active OBS source reporting live streaming" : ""}.`;
    case "cancel":
      return free ? "End the show early." : "Release all holds.";
  }
}
const ShowRules = memo(function ShowRules({
  stages,
  requested,
  free = false,
  requireObs = false,
}: {
  requireObs?: boolean;
  stages: Stage[];
  requested?: string;
  free?: boolean;
}) {
  const names = new Map(stages.map((s, i) => [s.id, `${i + 1}. ${s.title}`]));
  return (
    <details className="ff-room-rules">
      <summary>
        {free ? "How this show works" : "Show rules and payout conditions"}
      </summary>
      <div>
        {!free && (
          <p>
            The host can reject the round before it starts or stop it early to
            release all holds. Playback is measured in a local browser. It
            cannot confirm what went out on stream.
          </p>
        )}
        {stages.map((stage) => (
          <section key={stage.id}>
            <strong>
              {names.get(stage.id)} · {stage.seconds}s
            </strong>
            <p>
              {requested && stage.mode === "win" && requested !== stage.id
                ? "This ending cancels the music request without payment."
                : trigger(stage, free, requireObs)}
            </p>
            {!free && stage.mode === "random" && (
              <p>
                Show the draw for at least {stage.seconds * 0.75}s. No prize
                depends on the result.
              </p>
            )}
            {!free && stage.mask && (
              <p>
                The camera must show a mask on a face for {stage.seconds * 0.75}
                s.
              </p>
            )}
            {!free && stage.video && (
              <p>
                YouTube access is free. Only the Fanfold show counts toward
                payment.
              </p>
            )}
            {stage.music && (
              <p>
                Music · {stage.music.tracks.map((t) => t.title).join(" / ")}
              </p>
            )}
            {stage.choices.map((choice, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: The protocol fixes each choice at this index in the launched show.
              <div key={index}>
                {stage.mode === "score"
                  ? stage.condition
                    ? index === 0
                      ? "True"
                      : "False"
                    : `${index === 0 ? "Score ≥" : "Score <"} ${stage.target}`
                  : choice.label}
                {choice.points
                  ? ` (${choice.points > 0 ? "+" : ""}${choice.points} points)`
                  : ""}{" "}
                → {names.get(choice.to)}
                {choice.set &&
                  Object.entries(choice.set).map(([name, value]) => (
                    <div key={name}>
                      <code>
                        {name} = {value}
                      </code>
                    </div>
                  ))}
              </div>
            ))}
            {stage.timeout && (
              <div>Time runs out → {names.get(stage.timeout)}</div>
            )}
          </section>
        ))}
      </div>
    </details>
  );
});
function streamName(track?: Track) {
  if (!track?.stream) return "";
  try {
    return new URL(track.stream).host;
  } catch {
    return "Invalid stream";
  }
}
// Preview uses a separate, bounded player. It can never count toward the host's coverage.
function TrackMenu({
  stage,
  selected,
  select,
  busy,
}: {
  stage: Stage;
  selected?: string;
  select: (id: string) => void;
  busy: boolean;
}) {
  const clip = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (busy) setPlaying("");
    return () => {
      const current = clip.current;
      clip.current = null;
      if (current) releaseAudio(current);
    };
  }, [busy]);
  function audition(track: Track) {
    const previous = clip.current;
    clip.current = null;
    if (previous) releaseAudio(previous);
    setError("");
    setPlaying("");
    if ((previous && track.id === playing) || !stage.music || track.stream)
      return;
    const start = stage.music.offset;
    let audio: HTMLAudioElement;
    try {
      audio = new Audio(trackUrl(track));
    } catch {
      setError("Cannot preview this track in this browser.");
      return;
    }
    clip.current = audio;
    const end = (failed: boolean) => {
      if (clip.current !== audio) return;
      clip.current = null;
      releaseAudio(audio);
      setPlaying("");
      if (failed) setError("Cannot preview this track in this browser.");
    };
    audio.volume = stage.music.volume;
    audio.currentTime = start;
    audio.ontimeupdate = () => {
      if (audio.currentTime - start >= Math.min(stage.seconds, 8)) end(false);
    };
    audio.onended = () => end(false);
    audio.onerror = () => end(true);
    setPlaying(track.id);
    void audio.play().catch(() => end(true));
  }
  if (!stage.music) return null;
  return (
    <fieldset disabled={busy} className="ff-track-menu">
      <legend>Choose a track · {stage.seconds}s on air</legend>
      {stage.music.tracks.map((track) => (
        <div key={track.id} className="ff-track-option">
          <label>
            <input
              type="radio"
              name="request"
              required
              checked={selected === track.id}
              onChange={() => select(track.id)}
            />
            <span>
              {track.title}
              {track.stream && (
                <small className="ff-track-service">
                  <bdi>{streamName(track)}</bdi>
                </small>
              )}
            </span>
            <small>
              {track.stream ? "Stream" : `${Number(track.seconds.toFixed(1))}s`}
            </small>
          </label>
          {!track.stream && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => audition(track)}
              aria-label={
                (playing === track.id ? "Stop preview of " : "Preview ") +
                track.title
              }
            >
              {playing === track.id ? (
                <Pause size={15} fill="currentColor" />
              ) : (
                <Play size={15} fill="currentColor" />
              )}
            </button>
          )}
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
      {stage.music.tracks.some((t) => t.stream) && (
        <p className="ff-room-note">
          External streams play only in the host tab after approval.
        </p>
      )}
    </fieldset>
  );
}

function requestedMusic(room: Room) {
  return (
    requestStage(room.scenario) ??
    room.scenario.stages.find((stage) => stage.mode === "win" && stage.music)
  );
}
function firstMusicCue(room: Room) {
  return (
    requestedMusic(room) ?? room.scenario.stages.find((stage) => stage.music)
  );
}
function TrackSummary({ room }: { room: Room }) {
  const final = requestedMusic(room);
  if (!final?.music) return null;
  const track = trackFor(final, room.trackId);
  if (!track) return null;
  return (
    <div className="ff-room-record">
      <Music2 size={20} aria-hidden="true" />
      <div>
        <small>{room.trackId ? "Requested track" : "Final scene music"}</small>
        <b>{track.title}</b>
        {track.stream && (
          <small>
            <bdi>{streamName(track)}</bdi>
          </small>
        )}
      </div>
      <span>{final.seconds}s</span>
    </div>
  );
}
function Funding({
  role,
  room,
  send,
  busy,
  actor,
  swap,
  sponsor,
  setSponsor,
  banner,
  setBanner,
  setUploading,
  holdBlocked,
  reviewBanner,
  selection,
  setSelection,
}: PanelProps) {
  const isBrand = room.mode === "sponsor";
  const own = room.receipts.find((r) =>
    isBrand ? !!room.ownSponsorship : r.key === `${room.id}:${actor}`,
  );
  const held = room.receipts.filter((r) => r.status === "held").length;
  const full = room.receipts.length >= room.goal;
  const canFund = role === (isBrand ? "sponsor" : "view");
  const menu = requestStage(room.scenario);
  const music = requestedMusic(room);
  return (
    <>
      <h2>
        {menu
          ? canFund
            ? "Request a track"
            : "Music requests"
          : isBrand
            ? "Sponsor this show"
            : "Back this show"}
      </h2>
      <p>{room.scenario.description}</p>
      {!isBrand && !menu && (
        <div className="ff-room-count">
          <Users size={16} />
          {held} of {room.goal} pledges held
        </div>
      )}
      {(!menu || room.trackId) && <TrackSummary room={room} />}
      <p className="ff-room-note">
        {menu
          ? "Only “" +
            menu.title +
            "” can settle this test payment. A different ending or rejection releases the hold. "
          : ""}
        {music ? (
          "Music wins require both visible playback and advancing audio for at least 75% of the final scene. Otherwise the hold is cancelled."
        ) : (
          <>
            Fiber holds {room.amount} test CKB {isBrand ? "" : "per pledge "}
            until a winning scene plays for at least 75% of its duration
            {room.requireObs
              ? " in an active OBS browser source while streaming"
              : " in the host preview or browser source"}
            . Otherwise the hold is cancelled.
          </>
        )}
      </p>
      <ShowRules
        stages={room.scenario.stages}
        requested={menu?.id}
        requireObs={room.requireObs}
      />
      {!canFund && !full && (
        <a
          className="btn accent"
          href={channelLink(isBrand ? "sponsor" : "view", room.owner)}
        >
          Open {isBrand ? "sponsor" : "audience"} view{" "}
          <ArrowUpRight size={16} />
        </a>
      )}
      {canFund && !full && !own && (
        <form
          className="ff-room-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (busy || holdBlocked) return;
            send({
              action: "fund",
              ...(menu ? { trackId: selection } : {}),
              ...(isBrand ? { sponsor: sponsor.trim(), banner } : {}),
            });
          }}
        >
          {menu && (
            <TrackMenu
              stage={menu}
              selected={selection}
              select={setSelection}
              busy={busy}
            />
          )}
          {isBrand && (
            <label>
              Sponsor name for host approval
              <input
                required
                disabled={busy}
                value={sponsor}
                maxLength={40}
                onChange={(e) => setSponsor(e.target.value)}
                placeholder="Brand name"
              />
            </label>
          )}
          {isBrand && (
            <BannerPicker
              value={banner}
              onChange={setBanner}
              onBusyChange={setUploading}
              disabled={busy}
            />
          )}
          {isBrand && banner && (
            <div>
              <button
                type="button"
                className="ff-room-banner-note"
                onClick={reviewBanner}
              >
                View banner preview <ArrowUpRight size={15} />
              </button>
              <p className="ff-room-note">
                The banner replaces the name caption. It only appears on a win.
                Playback counts while at least 95% of the banner is in view.
              </p>
            </div>
          )}
          <button
            className="btn accent"
            type="submit"
            disabled={
              busy ||
              holdBlocked ||
              (isBrand && !sponsor.trim()) ||
              (!!menu && !selection)
            }
          >
            Hold {room.amount} test CKB
          </button>
        </form>
      )}
      {own && canFund && (
        <p role="status">
          {own.status === "held"
            ? "Your pledge is held."
            : own.status === "pending"
              ? "Waiting for Fiber to confirm the hold."
              : "Check the pledge details below."}
        </p>
      )}
      {!room.owner && canFund && !full && own && (
        <button className="btn" type="button" disabled={busy} onClick={swap}>
          Simulate another viewer
        </button>
      )}
      {!own && full && <p>Waiting for Fiber to confirm all holds.</p>}
      {!room.owner && role !== "host" && hostLink}
    </>
  );
}
function Coverage({ room, stage }: { room: Room; stage: Stage }) {
  const required = stage.seconds * 0.75;
  const rows: [string, number][] = [];
  if (stage.mode === "win") {
    rows.push(["Visible", room.observedMs]);
    if (stage.music) rows.push(["Music", room.audioMs ?? 0]);
    if (room.requireObs) rows.push(["OBS live", room.streamMs ?? 0]);
  }
  for (const kind of ["mask", "wheel"] as const) {
    if (kind === "mask" ? !stage.mask : stage.mode !== "random") continue;
    const metric = room.effects?.find(
      (e) => e.stageId === stage.id && e.kind === kind,
    );
    rows.push([
      kind === "mask" ? "Mask on face" : "Draw visible",
      metric?.observedMs ?? 0,
    ]);
  }
  return (
    <div className="ff-room-coverage">
      {rows.map(([label, ms]) => (
        <div key={label}>
          <label>
            {label}{" "}
            <progress value={Math.min(required, ms / 1000)} max={required} />
          </label>
          <span>
            {(Math.floor(ms / 10) / 100).toFixed(2)} / {required} s
          </span>
          {ms >= 1000 * required && <Check size={16} aria-label="Met" />}
        </div>
      ))}
    </div>
  );
}
function Playing({
  role,
  room,
  stage,
  send,
  busy,
  actor,
  swap,
  left,
}: PanelProps) {
  const host = role === "host",
    voting = stage.mode === "vote";
  const demoHost = host && !room.owner;
  const audience = demoHost || role === "view";
  const chosen = demoHost ? undefined : room.run.votes[actor];
  const canChoose = voting ? audience && chosen === undefined : host;
  const requested =
    room.mode === "free" ? undefined : requestStage(room.scenario);
  const missed = requested && requested.id !== stage.id;
  const rolled =
    stage.mode === "random" &&
    room.draw !== undefined &&
    left <= stage.seconds * 0.22
      ? stage.choices[Math.floor(room.draw * stage.choices.length)]
      : undefined;
  const totals = stage.choices.map(() => 0);
  if (voting)
    for (const choice of Object.values(room.run.votes)) totals[choice]++;
  return (
    <>
      <h2 aria-live="polite">{stage.title}</h2>
      <p>{stage.prompt}</p>
      {rolled && (
        <div className="ff-room-review" role="status">
          <strong>{rolled.label}</strong>
          <p>Selected by {stage.wheel ? "the wheel" : "random draw"}</p>
        </div>
      )}
      {voting && (
        <p className="ff-room-count">
          <Users size={16} />
          {room.run.count >= stage.target
            ? "Tie · voting stays open"
            : `${room.run.count} of ${stage.target} votes`}
        </p>
      )}
      {role === "view" && voting && stage.choices.length === 2 && canChoose && (
        <p className="ff-room-swipe-note ff-room-note">
          Swipe the player left for {stage.choices[0].label} or right for{" "}
          {stage.choices[1].label}.
        </p>
      )}
      {demoHost && (voting || stage.mode === "rally") && (
        <p className="ff-room-note">
          {voting
            ? "Each click casts a vote as a new demo viewer."
            : "You can tap as a demo viewer."}
        </p>
      )}
      {(voting || stage.mode === "host") && (
        <div className="ff-room-choices">
          {stage.choices.map((choice, i) => (
            <button
              type="button"
              className="ff-room-choice"
              // biome-ignore lint/suspicious/noArrayIndexKey: The protocol identifies choices by immutable index for the entire stage.
              key={`${stage.id}-${i}`}
              data-choice={chosen === i}
              disabled={busy || !canChoose}
              onClick={() =>
                send({
                  action: "event",
                  event: { type: "choose", index: i },
                  ...(demoHost && voting ? { actor: crypto.randomUUID() } : {}),
                })
              }
            >
              {voting && (
                <span
                  className="ff-room-votes"
                  style={{
                    width: `${(100 * totals[i]) / Math.max(room.run.count, 1)}%`,
                  }}
                />
              )}
              <span>
                {chosen === i && <Check size={16} />} {choice.label}
              </span>
              <span>{voting ? totals[i] : <ChevronRight size={18} />}</span>
            </button>
          ))}
        </div>
      )}
      {stage.mode === "host" && !host && (
        <p className="ff-room-note">Waiting for the host to decide.</p>
      )}
      {!room.owner && voting && role === "view" && chosen !== undefined && (
        <button className="btn" type="button" onClick={swap}>
          Simulate another viewer
        </button>
      )}
      {stage.mode === "rally" && (
        <button
          className="ff-room-tap"
          type="button"
          disabled={!audience}
          onClick={() => send({ action: "event", event: { type: "tap" } })}
        >
          <Hand size={22} />
          {audience ? "Tap" : "Taps"}
          <span>
            {room.run.count} / {stage.target}
          </span>
        </button>
      )}
      {stage.mode === "win" && (
        <>
          <p className="ff-room-note">
            {host
              ? "Keep the player in view until the scene ends."
              : "The host is playing the final scene."}
          </p>
          {missed ? (
            <p>
              This ending skips the requested track. The hold will be cancelled.
            </p>
          ) : (
            room.mode !== "free" && <Coverage room={room} stage={stage} />
          )}
        </>
      )}
      {stage.mode !== "win" &&
        room.mode !== "free" &&
        (stage.mode === "random" || stage.mask) && (
          <Coverage room={room} stage={stage} />
        )}
      {!room.owner && role !== "host" && hostLink}
    </>
  );
}
function Controls(props: PanelProps) {
  const { room, role, stage, busy, start, preparing, hostSpot } = props;
  const host = role === "host";
  const review = room.mode !== "free";
  const requestedClip =
    room.alertKind === "video"
      ? room.scenario.stages.find((s) => s.video)?.video
      : undefined;
  const [approvedClip, setApprovedClip] = useState<string>();
  const playVideo = !!requestedClip && approvedClip === room.id;
  const donation = (room.donation || (requestedClip && review)) && room.ticket;
  const brand = room.mode === "sponsor";
  const ad = roomBanner(room);
  const menu = requestStage(room.scenario);
  const music = room.scenario.stages.some((s) => s.music);
  const firstCue = firstMusicCue(room);
  const track = firstCue && trackFor(firstCue, room.trackId);
  const [approved, setApproved] = useState<string>();
  if (
    role === "sponsor" &&
    brand &&
    !room.ticket &&
    !room.ownSponsorship &&
    room.receipts.length &&
    (room.status === "funding" || room.status === "ready")
  )
    return (
      <>
        <h2>Another sponsor reserved this show</h2>
        <p>
          No hold was placed for your artwork. Request a separate spot or choose
          a new show.
        </p>
      </>
    );
  switch (room.status) {
    case "funding":
      if (room.ticket)
        return (
          <>
            <h2>
              {room.receipts.length
                ? "Waiting for Fiber"
                : hostSpot
                  ? "Waiting for the sponsor"
                  : "Waiting for the viewer"}
            </h2>
            <p>
              {room.receipts.length
                ? "Confirming the hold."
                : hostSpot
                  ? "Your sponsor can confirm the hold from the deal page."
                  : "Only the original requester can confirm this hold from their request page."}
            </p>
            <TrackSummary room={room} />
            {hostSpot ?? (
              <a
                className="btn"
                href={host ? "#inbox" : `#p/${room.owner}`}
                target={host ? "_blank" : undefined}
                rel={host ? "noopener" : undefined}
              >
                {host ? "Back to requests" : `Visit @${room.owner}`}
                {host && <ArrowUpRight size={15} aria-hidden="true" />}
              </a>
            )}
          </>
        );
      return <Funding {...props} />;
    case "ready":
      return (
        <>
          <h2>
            {host && donation
              ? "Ready to show"
              : host && ad
                ? "Review sponsor banner"
                : host && review
                  ? menu
                    ? "Review music request"
                    : brand
                      ? "Review sponsor name"
                      : "Review pledges"
                  : !host && review
                    ? "Waiting for approval"
                    : "Ready to play"}
          </h2>
          <TrackSummary room={room} />
          {host && review ? (
            <div className="ff-room-review">
              <strong>
                {donation ? (
                  <bdi>{room.scenario.description}</bdi>
                ) : brand ? (
                  <bdi>{room.sponsor}</bdi>
                ) : (
                  `${room.goal} viewer ${room.goal === 1 ? "pledge" : "pledges"} of ${room.amount} test CKB`
                )}
              </strong>
              <p>
                {donation
                  ? `${room.amount} test CKB held. Reject to release the hold.`
                  : ad
                    ? "Check the banner on each winning scene. Start to approve it or reject to release the hold."
                    : brand
                      ? "Starting approves this name for the audience and OBS. Reject it to release the hold."
                      : "Starting accepts all pledges. Reject the round to release every hold."}
              </p>
            </div>
          ) : (
            <p>{room.scenario.description}</p>
          )}
          <ShowRules
            stages={room.scenario.stages}
            requested={review ? menu?.id : undefined}
            free={!review}
            requireObs={room.requireObs}
          />
          {host ? (
            <>
              {room.owner && usesAudience(room) && (
                <p className="ff-room-note">
                  Share the Audience link when available. Viewers vote and tap
                  from that page. For a solo rehearsal, use Test run in Studio.
                </p>
              )}
              {review && room.scenario.stages.some((s) => s.mask) && (
                <p className="ff-room-note">
                  Open Mask camera and keep your face visible. Each mask needs
                  75% of its scene on a face or the hold is released.
                </p>
              )}
              {review &&
                room.scenario.stages.some((s) => s.mode === "random") && (
                  <p className="ff-room-note">
                    Keep each draw visible for 75% of its scene. The result
                    picks a path, never a cash prize.
                  </p>
                )}
              {requestedClip && (
                <div className="ff-clip-choice">
                  <label className="ff-stream-approval">
                    <input
                      type="checkbox"
                      checked={playVideo}
                      disabled={busy || preparing}
                      onChange={(e) =>
                        setApprovedClip(e.target.checked ? room.id : undefined)
                      }
                    />
                    <span>Play requested clip on Video screen</span>
                  </label>
                  <p className="ff-room-note">
                    {playVideo
                      ? "The clip will start muted with the alert."
                      : "Only the alert will appear."}
                    {review && " Playback doesn’t affect the tip."}
                  </p>
                  <YouTubeLink
                    id={requestedClip.youtube}
                    start={requestedClip.start}
                  />
                </div>
              )}
              <MediaReadiness
                camera={room.scenario.stages.some((s) => !!s.mask)}
                screen={
                  requestedClip
                    ? playVideo
                    : room.scenario.stages.some((s) => !!s.video)
                }
              />
              <p className="ff-room-note">
                {music
                  ? "Starting enables music in this host tab. Keep the player visible and capture its audio separately for OBS."
                  : room.requireObs && review
                    ? "The Start button becomes available when the OBS source reports active streaming."
                    : "Keep this player visible or add the overlay as a 1920 × 1080 OBS browser source."}
                {review &&
                  (donation
                    ? " Keep the donation visible for 75% of the card time to settle the hold."
                    : requestedMusic(room)
                      ? " A music win needs both visible playback and advancing audio for at least 75% of its duration."
                      : room.requireObs
                        ? " Both visibility and the live signal must cover 75% of the winning scene."
                        : " Fiber settles after 75% of the winning scene plays.")}
                {ad &&
                  " Keep at least 95% of the banner in view during the winning scene."}
              </p>
              {track?.stream && (
                <label className="ff-stream-approval">
                  <input
                    type="checkbox"
                    checked={approved === track.stream}
                    onChange={(e) =>
                      setApproved(e.target.checked ? track.stream : undefined)
                    }
                    disabled={preparing || busy}
                  />
                  <span>
                    Allow this tab to play “{track.title}” directly from{" "}
                    <bdi>{streamName(track)}</bdi>. The provider will receive a
                    request from your browser.
                  </span>
                </label>
              )}
              {hostSpot}
              <button
                className="btn accent"
                type="button"
                disabled={
                  busy ||
                  preparing ||
                  props.holdBlocked ||
                  (!!track?.stream && approved !== track.stream)
                }
                onClick={() => start(playVideo)}
              >
                <Play size={16} fill="currentColor" />
                {preparing
                  ? "Preparing music…"
                  : requestedClip
                    ? playVideo
                      ? "Show alert with clip"
                      : "Show alert only"
                    : review
                      ? "Approve & start show"
                      : "Start show"}
              </button>
            </>
          ) : (
            <>
              <p>
                {review
                  ? "Fiber is holding the pledges. The host can start the show or release the holds."
                  : "Waiting for the host to start."}
              </p>
              {!room.owner && hostLink}
            </>
          )}
        </>
      );
    case "playing":
      return <Playing {...props} />;
    case "settling":
      return (
        <>
          <h2>Checking with Fiber</h2>
          <p>{room.reason || "Waiting for final payment receipts."}</p>
          {hostSpot}
        </>
      );
    default:
      return (
        <>
          <h2>
            {room.status === "paid"
              ? room.fiberNetwork === "pudge"
                ? "Settled on Pudge testnet"
                : "Settled on devnet"
              : room.status === "complete"
                ? room.mode === "free"
                  ? "Show complete"
                  : "Partially paid"
                : "Show cancelled"}
          </h2>
          <p>{room.reason || stage.prompt}</p>
          {room.trackId && <TrackSummary room={room} />}
          {stage.mode === "win" && room.mode !== "free" && (
            <>
              <Coverage room={room} stage={stage} />
              <p className="ff-room-note">
                Browser reports · 75% of {stage.seconds}s required.
              </p>
            </>
          )}
          {hostSpot}
          {((host && room.owner) ||
            (role === "sponsor" && room.ownSponsorship)) && (
            <a
              className="btn"
              href={`#history/${room.id}`}
              target={host ? "_blank" : undefined}
              rel={host ? "noopener" : undefined}
            >
              View round report <ArrowUpRight size={16} />
            </a>
          )}
          {host && (room.ticket || room.replay) ? (
            <a
              className="btn primary"
              href="#inbox"
              target="_blank"
              rel="noopener"
              title="Review requests in another tab to keep your Host settings"
            >
              Review next request <ArrowUpRight size={16} aria-hidden="true" />
            </a>
          ) : !host && room.owner ? (
            <a className="btn primary" href={`#p/${room.owner}`}>
              Visit @{room.owner}
            </a>
          ) : (
            <a className="btn primary" href="#studio">
              Back to studio
            </a>
          )}
          {role === "view" && catalogLink}
        </>
      );
  }
}
function Receipts({ receipts }: { receipts: Receipt[] }) {
  if (!receipts.length) return null;
  return (
    <details className="ff-room-receipts">
      <summary>Fiber receipts ({receipts.length})</summary>
      {receipts.map((r) => (
        <div key={r.key}>
          <strong>
            {r.amount} test CKB · {r.status}
          </strong>
          <p>
            Invoice {r.invoice ?? "pending"} / Payment {r.payment ?? "pending"}
          </p>
          <code>{r.hash}</code>
        </div>
      ))}
    </details>
  );
}
function BannerPreview({
  finals,
  index,
  select,
}: {
  finals: Stage[];
  index: number;
  select: (n: number) => void;
}) {
  const final = finals[index];
  return (
    <div className="ff-room-ending">
      <div aria-live="polite">
        <small>Banner preview · {final.seconds}s</small>
        <b>{final.title}</b>
      </div>
      {finals.length > 1 && (
        <>
          <button
            type="button"
            className="icon-btn"
            aria-label="Previous winning scene"
            onClick={() => select((index + finals.length - 1) % finals.length)}
          >
            <ChevronLeft size={18} />
          </button>
          <span>
            {index + 1} / {finals.length}
          </span>
          <button
            type="button"
            className="icon-btn"
            aria-label="Next winning scene"
            onClick={() => select((index + 1) % finals.length)}
          >
            <ChevronRight size={18} />
          </button>
        </>
      )}
    </div>
  );
}

function ObsAudioStatus({
  room,
  stage,
  mute,
}: {
  room: Room;
  stage: Stage;
  mute?: () => void;
}) {
  const voice = stage.speak && stage.announcement;
  const { obsAudio } = room;
  if (!voice && !cueHasSound(stage) && obsAudio !== "muted") return null;
  const label = {
    preparing: "Preparing OBS audio",
    started: voice ? "Reading in OBS" : "Playing cue in OBS",
    ended: voice ? "Reading finished in OBS" : "OBS cue finished",
    muted: "OBS mute requested",
    stopped: "OBS audio stopped",
    error: "OBS audio unavailable",
  };
  return (
    <div className="ff-donation-voice">
      <AudioLines aria-hidden="true" size={18} />
      <div role="status">
        <b>{obsAudio ? label[obsAudio] : "Waiting for an active OBS source"}</b>
        <small>
          {obsAudio === "muted"
            ? "Check the OBS mixer. Mute the source there if you still hear audio."
            : obsAudio === "error" || !obsAudio
              ? "Host is silent. Check the source and mixer, or select Host tab for the next message."
              : "Host is silent. Check the Browser Source level in the OBS mixer."}
        </small>
      </div>
      {mute &&
        (!obsAudio || obsAudio === "preparing" || obsAudio === "started") && (
          <button type="button" className="btn" onClick={mute}>
            <Square size={13} /> {voice ? "Stop voice" : "Mute alert"}
          </button>
        )}
    </div>
  );
}

function PostShowCheck({ handle, obs }: { handle: string; obs: boolean }) {
  const trial = useAlertTrial(handle);
  return (
    <section
      className="ff-host-setup ff-host-controls"
      aria-label="Test another alert"
    >
      <HostSoundCheck trial={trial} obs={obs} />
    </section>
  );
}

function ControlRoom({
  autoplay,
  room,
  stage,
  role,
  handle,
  busy,
  error,
  offline,
  send,
  expectedRoomId,
}: {
  autoplay?: DonationSettings;
  room: Room;
  stage: Stage;
  role: Role;
  handle?: string;
  busy: boolean;
  error: string;
  offline: boolean;
  send: Send;
  expectedRoomId?: string;
}) {
  const [actor, setActor] = useState(() => viewer());
  const [sponsor, setSponsor] = useState("");
  const [banner, setBanner] = useState<Banner>();
  const [uploading, setUploading] = useState(false);
  const [index, selectFinal] = useState(0);
  const [retry, tryAgain] = useState(0);
  const monitor = useRef<HTMLElement>(null);
  const [selection, setSelection] = useState<string>();
  const [musicEnabled, setMusicEnabled] = useState(false);
  const [approvedStream, approveStream] = useState<string>();
  const [preparing, setPreparing] = useState(false);
  const [audioFailure, setAudioFailure] = useState("");
  const preparation = useRef<{ scope: string } | null>(null);
  const alertRoom = !!(room.ticket || room.replay);
  const hostAlert = role === "host" && alertRoom;
  const obsSelected = isDonation(room) && autoplay?.audioOutput === "obs";
  const obsOutput = room.audioOutput === "obs";
  const donationStage = room.scenario.stages.find(
    (s) => s.speak && s.announcement,
  );
  const donationVoice = donationStage?.announcement;
  const estimate = donationVoice ? readingSeconds(donationVoice) : 0;
  const [sound, setSound] = useState(
    () => hostAlert && (room.status === "funding" || room.status === "ready"),
  );
  const [startedHere, setStartedHere] = useState(() => {
    if (role !== "host" || !obsOutput) return false;
    try {
      return sessionStorage.getItem("fanfold.assistedStart") === room.id;
    } catch {
      return false;
    }
  });
  const activeObs = useSourceCounts(
    !!(obsSelected && autoplay?.enabled && room.status === "ready"),
  );
  const [reading, setReading] = useState<
    "idle" | "playing" | "ended" | "stopped" | "error"
  >("idle");
  const spoken = useRef<Stage | undefined>(undefined);
  const [now, setNow] = useState(Date.now);
  const hostSpot = useHostSpot(room, role, handle, now);
  const [confirm, setConfirm] = useState<Room["status"]>();
  const stopButton = useRef<HTMLButtonElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const reviewing = room.status === "ready" && room.mode !== "free";
  const scope = `${stage.id}/${room.status}`;
  const host = role === "host",
    playing = room.status === "playing";
  const [obsLive, setObsLive] = useState(false);
  const strict = room.requireObs === true && room.mode === "sponsor";
  const placing =
    role === "sponsor" &&
    room.mode === "sponsor" &&
    room.status === "funding" &&
    !room.ticket &&
    !room.receipts.length;
  const personalDraft = placing;
  const ad = personalDraft ? banner : roomBanner(room);
  const finals =
    ad &&
    (host || role === "sponsor") &&
    (room.status === "ready" || room.status === "funding")
      ? room.scenario.stages.filter((s) => s.mode === "win")
      : [];
  const selected = index < finals.length ? index : 0;
  const preview = finals[selected];
  const shown =
    preview && ad
      ? { ...preview, banner: ad }
      : stage.banner &&
          (room.status === "cancelled" ||
            room.status === "ready" ||
            room.status === "funding")
        ? { ...stage, banner: undefined }
        : stage;
  const adStatus = useAdLoad(
    monitor,
    shown.banner && (preview || (host && playing))
      ? [shown.id, shown.banner.asset, shown.banner.placement, retry].join("/")
      : undefined,
  );
  const holdBlocked =
    (placing && uploading) || (!!preview && adStatus !== "ready");
  const timed = playing || room.status === "funding" || room.status === "ready";
  const remaining = Math.max(0, (room.deadline - now) / 1000);
  const left = playing ? Math.min(stage.seconds, remaining) : remaining;
  const elapsed = Math.max(0, stage.seconds - left);
  const selectedTrack = room.trackId ?? selection;
  const musicTrack = trackFor(stage, selectedTrack);
  const firstCue = firstMusicCue(room);
  const firstTrack = firstCue && trackFor(firstCue, room.trackId);
  const canPlay =
    musicEnabled &&
    (!musicTrack?.stream || musicTrack.stream === approvedStream);
  const musicError = useMusic(
    stage,
    room.trackId,
    host && playing && canPlay && left > 0,
    elapsed,
  );
  // Don't carry an unfinished music check over to another scene. A fully
  // prepared cue survives the transition from review to playback.
  useEffect(() => {
    setAudioFailure("");
    if (preparation.current && preparation.current.scope !== scope) {
      preparation.current = null;
      setPreparing(false);
      stopMusic();
    }
  }, [scope]);
  useEffect(
    () => () => {
      preparation.current = null;
      if (host) stopMusic();
    },
    [host],
  );
  async function arm(
    cue: Stage | undefined,
    starting: boolean,
    playVideo = false,
  ) {
    if (preparation.current || busy || confirm === room.status) return;
    if (starting && sound && !obsSelected) {
      enableAudio();
      prepareSpeech();
    }
    setAudioFailure("");
    if (cue) {
      const token = { scope };
      preparation.current = token;
      setMusicEnabled(false);
      approveStream(undefined);
      setPreparing(true);
      try {
        await prepareMusic(cue, room.trackId);
        if (preparation.current !== token) return;
        approveStream(trackFor(cue, room.trackId)?.stream);
        setMusicEnabled(true);
      } catch (err) {
        if (preparation.current === token)
          setAudioFailure(
            err instanceof Error ? err.message : "Music could not start.",
          );
        return;
      } finally {
        if (preparation.current === token) {
          preparation.current = null;
          setPreparing(false);
        }
      }
    }
    if (starting)
      send(
        {
          action: "start",
          ...(obsSelected && sound && { audioOutput: "obs" as const }),
          ...(playVideo && { playVideo }),
        },
        () => setStartedHere(true),
      );
  }
  useEffect(() => {
    if (!host || !playing) return;
    const caution = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", caution);
    return () => window.removeEventListener("beforeunload", caution);
  }, [host, playing]);
  const ticking = timed || (stage.mode === "cancel" && left > 0);
  useEffect(() => {
    if (!host || !playing) return;
    function stopShortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.key !== "Escape" ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        document.querySelector("dialog[open]") ||
        (event.target instanceof Element &&
          event.target.closest("input,textarea,select,[contenteditable]"))
      )
        return;
      event.preventDefault();
      if (confirm === "playing") {
        setConfirm(undefined);
        requestAnimationFrame(() => stopButton.current?.focus());
      } else {
        stopButton.current?.click();
        requestAnimationFrame(() => confirmButton.current?.focus());
      }
    }
    window.addEventListener("keydown", stopShortcut);
    return () => window.removeEventListener("keydown", stopShortcut);
  }, [host, playing, confirm]);
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(() => setNow(Date.now()), playing ? 80 : 500);
    return () => clearInterval(timer);
  }, [playing, ticking]);
  // The accepted Start fixes one output for this round. No failover to a
  // second Host or to local speech if an OBS source stops or loses audio.
  // A missed room poll must not tear down the one source that won the cue.
  // Mute, scene changes, OBS visibility and the local deadline still stop it.
  const obsChannel = obsAudioChannel(room, role, handle);
  useEffect(() => {
    if (obsChannel)
      return watchObsAudio(obsChannel, room.id, stage, room.deadline);
  }, [obsChannel, room.id, stage, room.deadline]);
  const localAudio =
    sound && !obsOutput && (!alertRoom || (host && startedHere));
  useEffect(() => {
    if (!localAudio || !(playing || (stage.mode === "cancel" && ticking)))
      return;
    if (
      stage.announcement &&
      (!host || !startedHere || spoken.current === stage)
    )
      return;
    const seconds = Math.min(
      stage.seconds,
      (room.deadline - Date.now()) / 1000,
    );
    if (seconds <= 0) return;
    const stopCue = playSound(stage.cue ?? stage.sound);
    if (!stage.speak) return stopCue;
    if (stage.announcement) {
      spoken.current = stage;
      setReading("playing");
    }
    let active = true;
    const started = speakPrompt({ ...stage, seconds }, (result) => {
      if (active && stage.announcement) setReading(result);
    });
    if (!started && stage.announcement) setReading("error");
    return () => {
      active = false;
      stopCue?.();
      if (started) stopPrompt();
      if (stage.announcement)
        setReading((value) => (value === "playing" ? "stopped" : value));
    };
  }, [stage, localAudio, host, startedHere, playing, ticking, room.deadline]);
  const waitingForStart = useAutoDonation({
    enabled: !!(
      autoplay?.enabled &&
      (!obsSelected || activeObs?.active || activeObs?.streaming) &&
      host &&
      room.ticket &&
      room.donation &&
      room.status === "ready" &&
      !offline &&
      !error &&
      !busy &&
      !preparing &&
      !firstCue &&
      !holdBlocked &&
      confirm !== room.status
    ),
    monitor,
    id: room.id,
    start: () => void arm(undefined, true),
  });
  if (role === "overlay")
    return (
      <Playback
        role={role}
        room={room}
        stage={stage}
        left={left}
        handle={handle}
      />
    );
  return (
    <main className="ff-room" data-host-playing={host && playing}>
      <div className="ff-room-top">
        <h1>{room.scenario.name}</h1>
        {role === "sponsor" && !placing && (
          <a className="btn" href={`#p/${handle ?? "demo"}/sponsor`}>
            {handle ? "Request a banner" : "Try my banner"}
          </a>
        )}
        {host && (
          <div className="ff-room-links">
            {room.owner && (
              <HostQueueLinks handle={room.owner} live={playing} />
            )}
            {(!alertRoom || (playing && usesAudience(room))) && (
              <CopyLink
                href={
                  channelLink("view", room.owner) +
                  (room.ticket ? "/" + room.id : "")
                }
                label="Audience link"
              />
            )}
            {!room.ticket &&
              room.mode === "sponsor" &&
              room.status === "funding" && (
                <CopyLink
                  href={
                    channelLink("sponsor", room.owner ?? "demo") + "/" + room.id
                  }
                  label="Sponsor link"
                />
              )}
            <Sources handle={room.owner} room={room} />
          </div>
        )}
        {role === "view" && expectedRoomId && handle && (
          <BackToRequest handle={handle} />
        )}
      </div>
      {host && !playing && <LocalNote />}
      {autoplay && !playing && (
        <AutoDonations {...autoplay} waiting={waitingForStart} busy={busy} />
      )}
      <div className="ff-room-body">
        <section
          className="ff-room-monitor"
          aria-label="Show preview"
          ref={monitor}
        >
          <Playback
            key={retry}
            handle={handle}
            room={
              room.status === "funding" || personalDraft
                ? {
                    ...room,
                    trackId: selectedTrack,
                    sponsor: personalDraft ? sponsor.trim() : room.sponsor,
                  }
                : room
            }
            role={role}
            stage={shown}
            left={left}
            swipe={
              role === "view" &&
              playing &&
              stage.mode === "vote" &&
              stage.choices.length === 2 &&
              !busy &&
              room.run.votes[actor] === undefined
                ? send
                : undefined
            }
          />
          <div className="ff-room-transport">
            {!obsOutput &&
              (!alertRoom ||
                (host &&
                  (room.status === "ready" || (playing && startedHere)))) && (
                <button
                  type="button"
                  className="icon-btn"
                  aria-pressed={sound}
                  aria-label={
                    donationVoice ? "Sound and voice" : "Sound effects"
                  }
                  title={
                    sound
                      ? "Mute effects and speech"
                      : "Enable effects and speech"
                  }
                  onClick={() => {
                    if (!sound && !obsSelected) {
                      enableAudio();
                      prepareSpeech();
                    } else if (reading === "playing") {
                      stopPrompt();
                    }
                    setSound(!sound);
                  }}
                >
                  {sound ? <Volume2 size={18} /> : <VolumeX size={18} />}
                </button>
              )}
            <span>
              {preview
                ? "Winning scene"
                : playing
                  ? stage.title
                  : timed
                    ? "Preview"
                    : "Final frame"}
            </span>
            {timed && <Clock left={left} />}
            {(!alertRoom || usesAudience(room)) && (
              <span>Score {room.run.score}</span>
            )}
          </div>
          {hostAlert && obsOutput && (playing || room.obsAudio === "error") && (
            <ObsAudioStatus
              room={room}
              stage={stage}
              mute={
                startedHere && !busy && playing
                  ? () => send({ action: "mute" })
                  : undefined
              }
            />
          )}
          {hostAlert &&
            !obsOutput &&
            donationVoice &&
            (room.status === "ready" ||
              playing ||
              (startedHere && reading !== "idle")) && (
              <div className="ff-donation-voice">
                <AudioLines aria-hidden="true" size={18} />
                <div role="status">
                  <b>
                    {!sound
                      ? "Voice muted"
                      : room.status === "ready"
                        ? obsSelected
                          ? "Read aloud in OBS"
                          : "Read aloud on start"
                        : !startedHere
                          ? "Silent in this tab"
                          : reading === "idle"
                            ? "Voice after countdown"
                            : reading === "playing"
                              ? "Reading donation"
                              : reading === "ended"
                                ? "Reading finished"
                                : reading === "error"
                                  ? "Voice unavailable"
                                  : "Reading stopped"}
                  </b>
                  <small>
                    {reading === "error"
                      ? "Check the voice preview before your next show."
                      : room.status === "ready" && sound
                        ? obsSelected
                          ? "The active OBS source plays the cue and voice. This tab stays silent."
                          : "Capture this tab’s audio in OBS. The overlay is silent."
                        : "Only the tab that started the show plays audio."}
                  </small>
                  {room.status === "ready" &&
                    sound &&
                    donationStage &&
                    estimate > donationStage.seconds && (
                      <small className="ff-reading-warning">
                        About {estimate}s to read. Audio will stop at{" "}
                        {donationStage.seconds}s.
                      </small>
                    )}
                  {room.ticket &&
                    (room.status === "paid" || room.status === "complete") &&
                    (reading === "error" || reading === "stopped") && (
                      <small>Open Inbox → History for a free replay.</small>
                    )}
                </div>
                {reading === "playing" && playing && (
                  <button className="btn" type="button" onClick={stopPrompt}>
                    <Square size={13} />
                    Stop voice
                  </button>
                )}
                {room.status === "ready" && (
                  <button
                    className="btn"
                    type="button"
                    onClick={() => setSound(!sound)}
                  >
                    {sound ? "Mute" : "Enable sound"}
                  </button>
                )}
              </div>
            )}
          {preview && (
            <BannerPreview
              finals={finals}
              index={selected}
              select={selectFinal}
            />
          )}
          {adStatus === "loading" && (
            <p className="ff-room-note" role="status">
              Loading banner…
            </p>
          )}
          {adStatus === "error" && (
            <div className="ff-room-ad-error">
              <p role="alert">
                {playing
                  ? "This player can’t display the banner. Its frames won’t count until it loads."
                  : placing
                    ? "The banner could not load. Retry, replace it or remove it before reserving funds."
                    : host
                      ? "The banner could not load. Retry before starting the show."
                      : "This preview could not load the banner. Retry to see it."}
              </p>
              <button
                type="button"
                className="btn"
                onClick={() => tryAgain((n) => n + 1)}
              >
                Retry banner
              </button>
            </div>
          )}
          {playing && left > 0 && musicTrack && (
            <div className="ff-room-music-control">
              <AudioLines size={19} aria-hidden="true" />
              <div>
                <small>{host ? "Host music" : "On the host player"}</small>
                <b>{musicTrack.title}</b>
                {musicTrack.stream && (
                  <small>
                    Direct from <bdi>{streamName(musicTrack)}</bdi>
                  </small>
                )}
                {host &&
                  (!canPlay || musicError) &&
                  firstTrack?.stream &&
                  firstTrack.stream === approvedStream &&
                  musicTrack.stream !== approvedStream && (
                    <small>
                      {`Playing this cue replaces approval for “${firstTrack.title}”.`}{" "}
                      Enable that stream again when its scene starts.
                    </small>
                  )}
              </div>
              {host && (
                <button
                  type="button"
                  className="btn"
                  disabled={preparing || busy || confirm === room.status}
                  onClick={() =>
                    canPlay && !musicError
                      ? setMusicEnabled(false)
                      : void arm(stage, false)
                  }
                >
                  {preparing
                    ? "Loading…"
                    : canPlay && !musicError
                      ? "Mute music"
                      : musicError
                        ? "Retry music"
                        : musicTrack.stream
                          ? "Play stream"
                          : "Enable music"}
                </button>
              )}
            </div>
          )}
          {playing && (
            <div className="ff-room-time">
              <div
                style={{
                  width: `${Math.min(100, (left * 100) / stage.seconds)}%`,
                }}
              />
            </div>
          )}
          {host && playing && stage.video && (
            <section className="ff-room-video" aria-label="YouTube playback">
              {room.videoStopped ? (
                <p>Clip stopped. The show continues.</p>
              ) : (
                <>
                  <Video key={stage.id} stage={stage} elapsed={elapsed} />
                  {elapsed <
                    Math.min(
                      stage.seconds,
                      (stage.video.end ?? Infinity) - stage.video.start,
                    ) && (
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => send({ action: "cut" })}
                    >
                      Stop clip on all screens
                    </button>
                  )}
                </>
              )}
            </section>
          )}
          <ol className="ff-room-path" aria-label="Played stages">
            {room.run.trace.map((id) => (
              <li key={id}>
                {room.scenario.stages.find((s) => s.id === id)?.title}
              </li>
            ))}
          </ol>
          {room.run.vars && (
            <dl className="ff-room-vars">
              {Object.entries(room.run.vars).map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
        <aside className="ff-room-panel">
          <div className="ff-room-actions" key={room.run.stageId}>
            {host && !playing && (
              <ObsSetup
                key={room.id}
                required={
                  strict &&
                  (room.status === "ready" || room.status === "funding")
                }
                onSignal={setObsLive}
              />
            )}
            {strict &&
              role === "sponsor" &&
              (room.status === "ready" || room.status === "funding") && (
                <p className="ff-room-note">
                  <b>OBS live signal required.</b> The hold is released unless
                  the active OBS source reports streaming for at least 75% of
                  the final scene. This is a browser report and cannot verify
                  audience reach.
                </p>
              )}
            <Controls
              hostSpot={hostSpot}
              sponsor={sponsor}
              setSponsor={setSponsor}
              banner={banner}
              setBanner={setBanner}
              setUploading={setUploading}
              holdBlocked={holdBlocked || (host && strict && !obsLive)}
              reviewBanner={() =>
                monitor.current?.scrollIntoView({ block: "start" })
              }
              selection={selection}
              setSelection={setSelection}
              left={left}
              start={(playVideo) => void arm(firstCue, true, playVideo)}
              preparing={preparing}
              room={room}
              stage={stage}
              role={role}
              busy={busy || confirm === room.status}
              send={send}
              actor={actor}
              swap={() => setActor(viewer(true))}
            />
            {host &&
              (playing || room.status === "ready") &&
              (audioFailure || musicError) && (
                <p role="alert">
                  {audioFailure || musicError}{" "}
                  {playing
                    ? "Retry with the music control below the player."
                    : "Check the source, then try starting again."}
                </p>
              )}
            {host &&
              playing &&
              stage.mode === "win" &&
              stage.music &&
              !canPlay &&
              !audioFailure &&
              !musicError &&
              !preparing &&
              room.mode !== "free" && (
                <p role="alert">
                  Music is off. Enable music in the tab that started the show or
                  the hold will be cancelled.
                </p>
              )}
            {(offline || error) && (
              <p role="alert">
                {offline ? "Lost contact with the show. Retrying…" : error}
              </p>
            )}
          </div>
          {host && timed && (
            <div className="ff-room-stop">
              {confirm === room.status ? (
                <>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setConfirm(undefined)}
                  >
                    {reviewing ? "Go back" : "Keep going"}
                  </button>
                  <button
                    ref={confirmButton}
                    type="button"
                    className="btn"
                    onClick={() => {
                      preparation.current = null;
                      stopMusic();
                      stopPrompt();
                      setMusicEnabled(false);
                      setPreparing(false);
                      send({ action: "stop" });
                    }}
                  >
                    {reviewing ? "Confirm rejection" : "Confirm stop"}
                  </button>
                </>
              ) : (
                <button
                  ref={stopButton}
                  type="button"
                  className="btn"
                  aria-keyshortcuts={playing ? "Escape" : undefined}
                  onClick={() => {
                    preparation.current = null;
                    if (preparing) stopMusic();
                    setPreparing(false);
                    setConfirm(room.status);
                  }}
                >
                  <Square size={13} />
                  {reviewing ? "Reject & release" : "Stop show"}
                  {playing && <kbd>Esc</kbd>}
                </button>
              )}
            </div>
          )}
          <div className="ff-room-info">
            {!host && room.hideAmount ? (
              "Viewer request"
            ) : room.mode === "free" ? (
              "Free show"
            ) : (
              <>
                <strong>{room.goal * room.amount} test CKB</strong>
                {room.mode === "sponsor" ? " sponsored" : " from viewers"}
                <p>
                  {room.fiberNetwork === "pudge"
                    ? "CKB testnet Pudge · External Fiber payer"
                    : room.ticket
                      ? "Local Fiber devnet · Test funds only"
                      : "Local Fiber devnet. All pledges use a shared test wallet."}
                </p>
              </>
            )}
            {!(role === "sponsor" && !room.ownSponsorship) && (
              <Receipts receipts={room.receipts} />
            )}
            {role === "sponsor" && <SponsorReports key={room.status} />}
          </div>
          {host &&
            handle &&
            room.owner === handle &&
            !offline &&
            (room.status === "complete" ||
              room.status === "paid" ||
              room.status === "cancelled") && (
              <PostShowCheck
                handle={handle}
                obs={autoplay?.audioOutput === "obs"}
              />
            )}
        </aside>
      </div>
    </main>
  );
}
const catalogLink = (
  <a href="#catalog" className="btn">
    Browse overlay packs <ArrowUpRight size={16} />
  </a>
);
function Lobby({
  role,
  handle,
  autoplay,
}: BroadcastProps & { autoplay?: DonationSettings }) {
  const host = role === "host";
  const trial = useAlertTrial(host ? handle : undefined);
  // A negative index means the creator’s alert. Leave the sample carousel
  // intact for guests and when the channel has disabled messages.
  const [index, setIndex] = useState(host && handle ? -1 : 0);
  const sample = examples[Math.max(index, 0)];
  const alert = index === -1 ? trial.stage : undefined;
  const stage = alert ?? sample.stages[0];
  const loadingAlert = host && handle && index === -1 && trial.loading;
  function step(direction: -1 | 1) {
    const first = trial.stage ? -1 : 0;
    const current = Math.max(index, first);
    const next = current + direction;
    setIndex(
      next < first
        ? examples.length - 1
        : next >= examples.length
          ? first
          : next,
    );
  }
  return (
    <main className={host ? "ff-room ff-host-setup" : "ff-room"}>
      {host && (
        <header className="ff-room-top">
          <h1>Set up a show</h1>
          <div className="ff-host-tools">
            {handle && <HostQueueLinks handle={handle} live={false} />}
            <a className="btn" href="#studio">
              Open studio
            </a>
          </div>
        </header>
      )}
      <div className="ff-room-body">
        <section className="ff-room-monitor" aria-label="Sample overlays">
          <div
            className="ff-stage ff-room-stage"
            data-scenario={loadingAlert ? undefined : stage.id}
          >
            {loadingAlert ? (
              <span className="ff-host-loading">Loading your alert…</span>
            ) : (
              <Art
                stage={stage}
                track={trackFor(stage)?.title}
                vars={alert ? undefined : sample.variables}
                count={0}
                score={0}
                remaining={stage.seconds}
                elapsed={0}
                preview={!alert}
                scrub={!!alert}
              />
            )}
          </div>
          <div className="ff-room-transport">
            <span aria-live={host ? "polite" : undefined}>
              {loadingAlert ? (
                "Alert preview"
              ) : alert ? (
                "Your alert · Free test"
              ) : (
                <>Sample · {sample.name}</>
              )}
            </span>
            {trial.stage && !alert && (
              <button
                type="button"
                className="ff-host-my-alert"
                onClick={() => setIndex(-1)}
              >
                My alert
              </button>
            )}
            <button
              className="icon-btn"
              type="button"
              aria-label="Previous sample"
              onClick={() => step(-1)}
            >
              <ChevronLeft size={18} />
            </button>
            <button
              className="icon-btn"
              type="button"
              aria-label="Next sample"
              onClick={() => step(1)}
            >
              <ChevronRight size={18} />
            </button>
          </div>
          {host && handle && (
            <div className="ff-host-preview-info">
              {alert && (
                <p>
                  <AudioLines size={17} aria-hidden="true" />
                  {alert.announcement ? (
                    <bdi>“{alert.announcement.text}”</bdi>
                  ) : (
                    "Voice is off for this test"
                  )}
                </p>
              )}
              <a href="#channel" target="_blank" rel="noopener">
                Edit donation page <ArrowUpRight size={15} aria-hidden="true" />
              </a>
            </div>
          )}
        </section>
        {host ? (
          <section className="ff-host-controls" aria-label="Show setup">
            {!handle && (
              <div className="ff-host-intro">
                <h2>Want to try donations?</h2>
                <p>
                  Create a channel to test a free message. You can also launch a
                  show in Studio as a guest.
                </p>
                <a className="btn primary" href="#channel">
                  Set up donations
                </a>
              </div>
            )}
            <div className="ff-host-source">
              <h2>Connect OBS</h2>
              <CopyLink
                href={channelLink("overlay", handle)}
                label="Copy OBS link"
              />
              <p>
                Paste the link into a <strong>Browser Source</strong> in OBS.
                Set the size to 1920 × 1080.
              </p>
              <LocalNote />
            </div>
            <ObsSetup />
            {autoplay && (
              <div className="ff-host-output">
                <AutoDonations {...autoplay} waiting={false} />
                {autoplay.audioOutput === "host" && (
                  <p>
                    Choose <strong>OBS Browser Source</strong> to send the alert
                    sound directly to OBS.
                  </p>
                )}
              </div>
            )}
            <HostSoundCheck
              trial={trial}
              obs={autoplay?.audioOutput === "obs"}
            />
            <details className="ff-obs-check ff-host-media">
              <summary>Video, masks and music</summary>
              <p>
                Enable playback or the camera in its own window. Capture each
                window in OBS, and capture music from this tab.
              </p>
              <div className="ff-host-tools">
                <Sources handle={handle} mediaOnly />
              </div>
            </details>
          </section>
        ) : (
          <div className="ff-room-actions">
            <h1>
              {role === "sponsor"
                ? "Preview your sponsorship"
                : "Waiting for a show"}
            </h1>
            <p>
              {role === "sponsor"
                ? "Preview a banner over a sample stream or request a spot on a creator’s page. To back a live show, wait for the host to open a sponsor round."
                : "The next show opens here automatically. While you wait, explore the overlays or create one for the host."}
            </p>
            {role === "sponsor" ? (
              <a
                className="btn primary"
                href={`#p/${handle ?? "demo"}/sponsor`}
              >
                {handle ? "Request a banner" : "Try a banner placement"}
              </a>
            ) : (
              <a className="btn primary" href="#studio">
                Open studio
              </a>
            )}
            {role === "sponsor" && <SponsorReports />}
            {role === "view" && catalogLink}
          </div>
        )}
      </div>
    </main>
  );
}

type BroadcastProps = {
  hostSetup?: HostSetup;
  role: Role;
  handle?: string;
  expectedRoomId?: string;
};
export function Broadcast(props: BroadcastProps) {
  // Remount the feed on channel changes so the previous show cannot flash
  // on screen or report frames while the next room is loading.
  return (
    <Channel
      key={`${props.role}/${props.handle ?? ""}/${props.expectedRoomId ?? ""}`}
      {...props}
    />
  );
}
function Channel({ role, handle, expectedRoomId, hostSetup }: BroadcastProps) {
  const pinned =
    (role === "view" && handle) || role === "sponsor"
      ? expectedRoomId
      : undefined;
  useObsSource(role === "overlay", handle);
  const feed = useRoomFeed(handle, pinned, role !== "host");
  const [auto, setAuto] = useState(hostSetup?.autoPlay ?? false);
  const [audioOutput, setAudioOutput] = useState<AudioOutput>(
    hostSetup?.audioOutput ?? "host",
  );
  const autoplay =
    role === "host" && handle
      ? {
          enabled: auto,
          audioOutput,
          onAudioOutput: (output: AudioOutput) => {
            if (auto && output === "host") {
              enableAudio();
              prepareSpeech();
            }
            setAudioOutput(output);
          },
          onChange: (on: boolean) => {
            if (on && audioOutput === "host") {
              enableAudio();
              prepareSpeech();
            }
            setAuto(on);
          },
        }
      : undefined;
  if (
    role === "sponsor" &&
    pinned &&
    feed.room !== undefined &&
    feed.room?.id !== pinned
  ) {
    return (
      <main className="ff-room ff-room-empty">
        <h1>This sponsor round has closed</h1>
        <p>Use the browser that reserved the spot to open your report.</p>
        <a className="btn primary" href={"#history/" + pinned}>
          View round report
        </a>
        <a className="btn" href={channelLink("sponsor", handle)}>
          Go to current show
        </a>
        <SponsorReports focus={pinned} />
      </main>
    );
  }
  if (handle && pinned && feed.room !== undefined && feed.room?.id !== pinned) {
    return (
      <main className="ff-room ff-room-empty">
        <h1>This round has ended</h1>
        <p>
          Open the request page in the browser you used to send your request to
          see your receipt.
        </p>
        <BackToRequest handle={handle} />
      </main>
    );
  }
  if (!feed.room) {
    if (role === "overlay") return <div className="ff-overlay" />;
    if (feed.room === null && !feed.offline)
      return <Lobby role={role} handle={handle} autoplay={autoplay} />;
    return (
      <main className="ff-room ff-room-empty">
        <h1>
          {feed.offline ? "Trying to reach the studio…" : "Opening the show…"}
        </h1>
        {pinned && role === "view" && handle ? (
          <BackToRequest handle={handle} />
        ) : (
          <a href="#studio" className="btn primary">
            Open studio
          </a>
        )}
      </main>
    );
  }
  const stage = feed.room.scenario.stages.find(
    (s) => s.id === feed.room?.run.stageId,
  );
  if (!stage) {
    if (role === "overlay") return <div className="ff-overlay" />;
    return (
      <main className="ff-room ff-room-empty">
        <h1>Scene unavailable</h1>
        <p role="alert">Waiting for the next update from the host.</p>
        {pinned && role === "view" && handle ? (
          <BackToRequest handle={handle} />
        ) : (
          <a href="#studio" className="btn primary">
            Open studio
          </a>
        )}
      </main>
    );
  }
  return (
    <ControlRoom
      autoplay={autoplay}
      {...feed}
      expectedRoomId={pinned}
      stage={stage}
      key={feed.room.id + role}
      room={feed.room}
      role={role}
    />
  );
}
