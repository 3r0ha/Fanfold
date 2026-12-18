import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Link2,
  Music2,
  Play,
  Plus,
  Square,
  Volume2,
  X,
} from "lucide-react";
import { tracks, trackUrl } from "../shared/music.ts";
import { TrackSchema, type Track, type Stage } from "../shared/scenario.ts";
import { isStream } from "../shared/streams.ts";
import { releaseAudio } from "./music";
import "./music.css";

function clock(seconds: number) {
  return (
    Math.floor(seconds / 60) +
    ":" +
    String(Math.floor(seconds % 60)).padStart(2, "0")
  );
}
function offsetLimit(list: Track[]) {
  if (list.some((track) => track.stream)) return 0;
  return Math.max(
    0,
    Math.min(179, ...list.map((t) => Math.ceil(t.seconds) - 1)),
  );
}
type Props = { stage: Stage; onChange: (s: Stage) => void };

export function MusicEditor({ stage, onChange }: Props) {
  const [open, expand] = useState(false);
  const [permit, setPermit] = useState(false);
  const [link, setLink] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [current, setCurrent] = useState("");
  const [position, setPosition] = useState(0);
  const audio = useRef<HTMLAudioElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const music = stage.music;
  const list = music?.tracks ?? [];
  const allowList = stage.mode === "win";
  const suggestions = tracks.filter(
    (track) => !list.some((t) => t.id === track.id),
  );
  const stream = link.trim();
  const valid = isStream(stream);
  const host = valid ? new URL(stream).host : "";
  const hasExternal = list.some((item) => item.stream);
  const close = useCallback(() => {
    if (audio.current) {
      const el = audio.current;
      audio.current = null;
      releaseAudio(el);
    }
    window.clearTimeout(timer.current);
  }, []);
  const stop = useCallback(() => {
    close();
    setCurrent("");
  }, [close]);
  useEffect(() => {
    const interrupt = () => {
      if (document.querySelector("dialog[open]")) stop();
    };
    const watch = new MutationObserver(interrupt);
    watch.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ["open"],
    });
    return () => {
      watch.disconnect();
      close();
    };
  }, [close, stop]);
  function audition(track: Track) {
    stop();
    setError("");
    if (current === track.id) return;
    const player = new Audio();
    audio.current = player;
    const failed = () => {
      if (audio.current !== player) return;
      stop();
      setError(
        "Preview unavailable. Use a direct audio link this browser can play.",
      );
    };
    player.preload = "none";
    player.src = trackUrl(track);
    player.volume = music?.volume ?? 0.6;
    if (!track.stream)
      player.currentTime = Math.min(music?.offset ?? 0, offsetLimit([track]));
    player.ontimeupdate = () => {
      if (audio.current === player) setPosition(player.currentTime);
    };
    player.onerror = failed;
    player.onended = () => {
      if (audio.current === player) stop();
    };
    setCurrent(track.id);
    setPosition(player.currentTime);
    timer.current = window.setTimeout(failed, 7000);
    void player.play().then(() => {
      if (audio.current !== player) return;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(stop, 15000);
    }, failed);
  }
  function changeList(next: Track[]) {
    stop();
    onChange({
      ...stage,
      music: next.length
        ? {
            tracks: next,
            volume: music?.volume ?? 0.6,
            offset: Math.min(music?.offset ?? 0, offsetLimit(next)),
          }
        : undefined,
    });
    expand(false);
    setError("");
  }
  function attach(track: Track) {
    if (
      list.some(
        (t) => t.id === track.id || (track.stream && t.stream === track.stream),
      )
    )
      return setError("This source is already in the list.");
    if (list.length >= 8) return setError("Remove a track to add another one.");
    changeList(allowList ? [...list, track] : [track]);
    setLink("");
    setName("");
    setPermit(false);
  }
  function addStream() {
    if (!permit || !valid) return;
    const data = TrackSchema.safeParse({
      id: "stream-" + crypto.randomUUID(),
      title: name.trim() || host.slice(0, 48),
      seconds: 180,
      stream,
    });
    if (!data.success)
      return setError("Use a plain title up to 48 characters.");
    attach(data.data);
  }
  function item(track: Track, index?: number) {
    const active = current === track.id;
    const domain =
      track.stream && isStream(track.stream) ? new URL(track.stream).host : "";
    const action = active
      ? "Stop preview"
      : domain
        ? "Play from " + domain
        : "Preview " + track.title;
    return (
      <div key={track.id} className="fm-track">
        <button
          type="button"
          className="fm-audition"
          data-playing={active}
          title={action}
          aria-label={action}
          onClick={() => audition(track)}
        >
          {active ? (
            <Square size={12} fill="currentColor" />
          ) : (
            <Play size={13} fill="currentColor" />
          )}
        </button>
        <span className="fm-title" title={track.title}>
          {track.title}
          {domain && <small>{domain}</small>}
        </span>
        {!domain && (
          <span className="fm-time">
            {active ? clock(position) : clock(track.seconds)}
          </span>
        )}
        {index === undefined ? (
          <button
            type="button"
            className="fi-action"
            onClick={() => attach(track)}
            aria-label={
              (music && !allowList ? "Replace with " : "Add ") + track.title
            }
          >
            {music && !allowList ? "Use" : <Plus size={16} />}
          </button>
        ) : (
          <>
            {index > 0 && (
              <button
                type="button"
                className="fi-icon"
                aria-label={"Move " + track.title + " up"}
                title="Move up"
                onClick={() => {
                  const next = [...list];
                  [next[index - 1], next[index]] = [track, next[index - 1]];
                  changeList(next);
                }}
              >
                <ArrowUp size={14} />
              </button>
            )}
            <button
              type="button"
              className="fi-icon"
              aria-label={"Remove " + track.title}
              title="Remove"
              onClick={() => changeList(list.filter((t) => t !== track))}
            >
              <X size={15} />
            </button>
          </>
        )}
        {active && !domain && (
          <progress
            className="fm-progress"
            aria-label="Preview position"
            value={position}
            max={track.seconds}
          />
        )}
      </div>
    );
  }
  return (
    <section className="fm-music" aria-label="Music">
      <div className="fi-line">
        <strong>
          <Music2 size={15} />
          Music
        </strong>
        {(list.length < 8 || open) && (
          <button
            type="button"
            className="fi-action"
            aria-expanded={open}
            onClick={() => {
              stop();
              expand(!open);
              setError("");
            }}
          >
            {open ? (
              "Close"
            ) : music && !allowList ? (
              "Change track"
            ) : (
              <>
                <Plus size={14} />
                Add track
              </>
            )}
          </button>
        )}
      </div>
      {music && (
        <>
          <div className="fm-list">{list.map(item)}</div>
          {allowList && (
            <p>
              {list.length > 1
                ? "The backer picks a track before pledging. Free rounds use the first track."
                : "Add another track to let a backer choose."}{" "}
              Paid rounds require playback.
            </p>
          )}
          <div className="fm-controls">
            <label>
              <span>
                <Volume2 size={14} />
                Volume <b>{Math.round(music.volume * 100)}%</b>
              </span>
              <input
                aria-label="Music volume"
                type="range"
                min="5"
                max="100"
                step="1"
                value={Math.round(music.volume * 100)}
                onChange={(event) => {
                  const volume = Number(event.target.value) / 100;
                  if (audio.current) audio.current.volume = volume;
                  onChange({ ...stage, music: { ...music, volume } });
                }}
              />
            </label>
            {!hasExternal && (
              <label>
                <span>
                  Start at <b>{clock(music.offset)}</b>
                </span>
                <input
                  aria-label="Start at in seconds"
                  type="range"
                  min="0"
                  max={offsetLimit(list)}
                  step="1"
                  value={music.offset}
                  disabled={!offsetLimit(list)}
                  onChange={(event) => {
                    const offset = Number(event.target.value);
                    if (audio.current) audio.current.currentTime = offset;
                    onChange({ ...stage, music: { ...music, offset } });
                  }}
                />
              </label>
            )}
          </div>
          <p>
            {hasExternal
              ? "Preview connects to the listed host for up to 15s. The show streams for up to " +
                stage.seconds +
                "s."
              : "Plays for " + stage.seconds + "s. Short tracks loop."}
          </p>
        </>
      )}
      {open && (
        <div className="fm-shelf">
          <label className="fi-field">
            <span>Audio stream</span>
            <input
              type="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={1500}
              placeholder="https://radio.example/live.mp3"
              value={link}
              aria-invalid={!!stream && !valid}
              onChange={(e) => {
                setLink(e.target.value);
                setPermit(false);
                setError("");
              }}
            />
          </label>
          <p>
            Use a public HTTPS link to MP3, AAC, Ogg or internet radio. Everyone
            in the round can see the URL.
          </p>
          {stream && !valid && (
            <p className="fi-alert" role="alert">
              Use a direct public audio address. Player and playlist pages won’t
              work.
            </p>
          )}
          {valid && (
            <>
              <label className="fi-field">
                <span>Track name</span>
                <input
                  maxLength={48}
                  placeholder={host.slice(0, 48)}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label className="fm-rights">
                <input
                  type="checkbox"
                  checked={permit}
                  onChange={(event) => setPermit(event.target.checked)}
                />
                I have permission to play this on stream.
              </label>
              <button
                type="button"
                className="btn"
                disabled={!permit}
                onClick={addStream}
              >
                <Link2 size={15} />
                {music && !allowList ? "Replace track" : "Add stream"}
              </button>
            </>
          )}
          {suggestions.length > 0 && (
            <>
              <b>Original loops</b>
              <div className="fm-list">{suggestions.map((t) => item(t))}</div>
            </>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="fi-alert">
          {error}
        </p>
      )}
    </section>
  );
}
