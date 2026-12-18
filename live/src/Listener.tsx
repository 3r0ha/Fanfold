import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Play, Square } from "lucide-react";
import type { Kind } from "../shared/channel.ts";
import { tracks, trackUrl } from "../shared/music.ts";
import { isStream } from "../shared/streams.ts";
import { clipTime, clipWindow, parseVideo } from "../shared/video.ts";
import { releaseAudio } from "./music";
import "./listener.css";

// Keep the receipt readable without displaying a signed URL or its query.
export function sourceLabel(kind: Kind, source: string, seconds: number) {
  if (kind === "video") {
    try {
      const clip = { ...parseVideo(source), muted: true };
      const { first, last } = clipWindow(clip, seconds);
      return `YouTube · ${clip.youtube} · ${clipTime(first)}–${clipTime(last)} (${last - first}s)`;
    } catch {
      return "YouTube clip";
    }
  }
  if (kind === "music") {
    const title =
      tracks.find((t) => t.id === source)?.title ??
      (isStream(source) ? new URL(source).host : "Audio stream");
    return `${title} · ${seconds}s`;
  }
  return source;
}

function Sample({
  url,
  name,
  seconds,
  external,
}: {
  url: string;
  name: string;
  seconds: number;
  external: boolean;
}) {
  const [state, set] = useState<"idle" | "loading" | "playing" | "failed">(
    "idle",
  );
  const player = useRef<HTMLAudioElement>(null);
  const timer = useRef<number>(undefined);
  const stop = useCallback((failed = false) => {
    const audio = player.current;
    player.current = null;
    window.clearTimeout(timer.current);
    if (audio) {
      audio.onerror = audio.onended = null;
      releaseAudio(audio);
    }
    set(failed ? "failed" : "idle");
  }, []);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) stop();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      stop();
    };
  }, [stop]);
  function toggle() {
    if (player.current) return stop();
    const audio = new Audio();
    player.current = audio;
    const fail = () => {
      if (player.current === audio) stop(true);
    };
    set("loading");
    audio.preload = "none";
    audio.volume = 0.35;
    audio.onended = () => stop();
    audio.onerror = fail;
    timer.current = window.setTimeout(fail, 9000);
    audio.src = url;
    void audio.play().then(() => {
      if (player.current !== audio) return;
      window.clearTimeout(timer.current);
      set("playing");
      timer.current = window.setTimeout(() => stop(), seconds * 1000);
    }, fail);
  }
  const active = state === "playing" || state === "loading";
  return (
    <div className="dn-listen">
      <button type="button" onClick={toggle}>
        {active ? <Square size={14} /> : <Play size={14} />}
        {state === "loading"
          ? "Cancel loading"
          : active
            ? "Stop preview"
            : state === "failed"
              ? "Retry preview"
              : `Preview ${name} · ${seconds}s`}
      </button>
      {external && (
        <small>
          Listening shares your IP address with <bdi>{name}</bdi>.
        </small>
      )}
      {state === "failed" && (
        <small role="alert">
          Couldn’t play this audio. Try another source or a studio track.
        </small>
      )}
    </div>
  );
}

type Props = {
  source: string;
  seconds: number;
  pick: (source: string) => void;
  onVideo?: (url: string) => void;
};

export function Listener({ source, seconds, pick, onVideo }: Props) {
  const raw = source.trim();
  const track = tracks.find((t) => t.id === raw);
  const external = isStream(raw);
  let clip: ReturnType<typeof parseVideo> | undefined;
  try {
    if (raw && !track && !external) clip = parseVideo(raw);
  } catch {
    // Let the viewer finish typing a stream address.
  }
  const audio = track ? trackUrl(track) : external ? raw : undefined;
  const name = track?.title ?? (external ? new URL(raw).host : "");
  return (
    <div className="dn-source">
      <label>
        Direct audio stream
        <input
          inputMode="url"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          maxLength={2048}
          placeholder="https://radio.example.org/live.mp3"
          value={track ? "" : source}
          onChange={(e) => pick(e.target.value)}
        />
      </label>
      {clip ? (
        <div className="dn-listen">
          {onVideo ? (
            <button type="button" onClick={() => onVideo(raw)}>
              Use YouTube clip from {clipTime(clip.start)}{" "}
              <ArrowRight size={16} />
            </button>
          ) : (
            <small>This channel doesn’t accept YouTube clips.</small>
          )}
        </div>
      ) : (
        <small>
          Paste a public HTTPS audio stream. Spotify and SoundCloud pages won’t
          play here.
        </small>
      )}
      <fieldset aria-label="Studio tracks" className="dn-tracks">
        Or choose
        {tracks.map((t) => (
          <button
            type="button"
            key={t.id}
            aria-pressed={t.id === raw}
            onClick={() => pick(t.id)}
          >
            {t.title}
          </button>
        ))}
      </fieldset>
      {audio && (
        <Sample
          key={audio}
          url={audio}
          name={name}
          seconds={Math.min(8, seconds)}
          external={external}
        />
      )}
    </div>
  );
}
