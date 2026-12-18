import { Play } from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { Action, Room } from "../shared/contract.ts";
import type { Mask, Stage } from "../shared/scenario.ts";
import { clipWindow } from "../shared/video.ts";
import { useSourcePulse } from "./ObsSetup";
import { Video } from "./Video";
import "./sources.css";

const Face = lazy(() => import("./Face").then((m) => ({ default: m.Face })));
const emptyMask: Mask = { parts: [] };
type Source = "screen" | "camera";
type ChannelProps = { handle?: string };
type Cue = {
  key: string;
  id: string;
  paid: boolean;
  stage: Stage;
  elapsed: number;
};

function activeCue(room: Room | null, source: Source, now: number) {
  if (room?.status !== "playing" || !(room.deadline > now)) return;
  const stage = room.scenario.stages.find((s) => s.id === room.run.stageId);
  if (!stage) return;
  let until = room.deadline;
  if (source === "screen") {
    if (!stage.video || room.videoStopped) return;
    const { last } = clipWindow(stage.video, stage.seconds);
    until -= (stage.seconds - (last - stage.video.start)) * 1000;
    if (until <= now) return;
  } else if (!stage.mask) return;
  return {
    key: [room.id, stage.id, room.deadline].join("/"),
    id: room.id,
    paid: room.mode !== "free",
    stage,
    until,
    elapsed: Math.max(0, stage.seconds - (room.deadline - now) / 1000),
  };
}

// Sources cannot advance a round. Expire the current cue locally even if a poll stalls.
function useCue(source: Source, handle: string | undefined, enabled = true) {
  const [cue, setCue] = useState<Cue>();
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    if (!enabled) {
      setCue(undefined);
      setConnected(false);
      return;
    }
    const url = handle
      ? `/api/room?channel=${encodeURIComponent(handle)}`
      : "/api/room";
    const controller = new AbortController();
    let pollTimer: number;
    let expiry: number;
    async function poll() {
      try {
        const response = await fetch(url, {
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(1500),
          ]),
        });
        if (!response.ok) throw Error();
        const room: Room | null = await response.json();
        if (controller.signal.aborted) return;
        const now = Date.now();
        const next = activeCue(room, source, now);
        setConnected(true);
        clearTimeout(expiry);
        if (next) {
          expiry = window.setTimeout(() => setCue(undefined), next.until - now);
        }
        // Keep the stage object stable. Replacing it on every poll resets
        // pending iframe observers and needlessly redraws the same mask.
        setCue((previous) => {
          if (!previous || previous.key !== next?.key) return next;
          return source === "camera"
            ? previous
            : { ...previous, elapsed: next.elapsed };
        });
      } catch {
        if (controller.signal.aborted) return;
        clearTimeout(expiry);
        setCue(undefined);
        setConnected(false);
      }
      pollTimer = window.setTimeout(poll, 250);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(pollTimer);
      clearTimeout(expiry);
    };
  }, [enabled, source, handle]);
  return { cue, connected };
}

function Camera({ handle }: ChannelProps) {
  const { cue, connected } = useCue("camera", handle);
  const lastOutputFrame = useRef<number | null>(null);
  const [actor] = useState(() => crypto.randomUUID());
  const pending = useRef(0);
  const id = cue?.paid ? cue.id : undefined;
  const stageId = cue?.stage.id;
  const report = useCallback(() => {
    if (
      !id ||
      !stageId ||
      pending.current >= 2 ||
      document.visibilityState !== "visible"
    )
      return;
    pending.current++;
    const action: Action = {
      id,
      stageId,
      actor,
      action: "effect",
      effect: "mask",
    };
    void fetch(
      handle
        ? "/api/action?channel=" + encodeURIComponent(handle)
        : "/api/action",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        body: JSON.stringify(action),
        signal: AbortSignal.timeout(650),
      },
    )
      .catch(() => {
        /* Never retry an old frame. */
      })
      .finally(() => pending.current--);
  }, [actor, handle, id, stageId]);
  useSourcePulse(
    connected,
    handle,
    "camera",
    () =>
      document.visibilityState === "visible" &&
      lastOutputFrame.current !== null &&
      performance.now() - lastOutputFrame.current < 1000,
  );
  return (
    <Suspense fallback={null}>
      <Face
        mask={cue?.stage.mask ?? emptyMask}
        output
        lastOutputFrame={lastOutputFrame}
        onMaskFrame={id ? report : undefined}
      />
    </Suspense>
  );
}

function Screen({ handle }: ChannelProps) {
  const [armed, arm] = useState(false);
  const { cue, connected } = useCue("screen", handle, armed);
  useSourcePulse(
    armed && connected,
    handle,
    "screen",
    () =>
      document.visibilityState === "visible" &&
      window.innerWidth >= 200 &&
      window.innerHeight >= 200,
  );
  useEffect(() => {
    if (!armed) return;
    const disarm = () => arm(false);
    function onEscape(event: KeyboardEvent) {
      if (event.key === "Escape") disarm();
    }
    window.addEventListener("keydown", onEscape);
    window.addEventListener("pagehide", disarm);
    return () => {
      window.removeEventListener("keydown", onEscape);
      window.removeEventListener("pagehide", disarm);
    };
  }, [armed]);
  if (armed)
    return cue ? (
      <Video key={cue.key} stage={cue.stage} elapsed={cue.elapsed} output />
    ) : null;
  return (
    <main className="ff-screen-setup">
      <section>
        <h1>Video screen</h1>
        <p>
          Capture this window in OBS and keep it visible. It stays empty between
          clips. Host sees when this window is ready.
        </p>
        <p>
          When a clip starts, this tab connects to YouTube and shares your IP
          address and site origin. Clips may play with sound.
        </p>
        <button type="button" className="btn primary" onClick={() => arm(true)}>
          <Play size={16} fill="currentColor" />
          Enable YouTube
        </button>
        <small>Press Esc or reload to disable playback.</small>
      </section>
    </main>
  );
}

export function Sources({ source, handle }: { source: Source } & ChannelProps) {
  useEffect(() => {
    const original = document.title;
    const name = source === "screen" ? "Video screen" : "Mask camera";
    document.title = `Fanfold · ${name}${handle ? ` · @${handle}` : ""}`;
    return () => {
      document.title = original;
    };
  }, [source, handle]);
  const Output = source === "camera" ? Camera : Screen;
  return <Output key={handle} handle={handle} />;
}
