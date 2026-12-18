import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  Film,
  Play,
  Square,
  Trash2,
} from "lucide-react";
import type { Stage } from "../shared/scenario.ts";
import {
  checkTimes,
  clipTime,
  clipWindow,
  parseVideo,
  timecode,
  videoSource,
} from "../shared/video.ts";
import "./video.css";

type PlayerProps = { stage: Stage; elapsed: number; output?: boolean };
type Cue = NonNullable<Stage["video"]>;

export function YouTubeLink({ id, start }: { id: string; start: number }) {
  return (
    <a
      className="ff-film-play"
      href={"https://www.youtube.com/watch?v=" + id + "&t=" + start}
      target="_blank"
      rel="noopener noreferrer"
    >
      Open on YouTube <ArrowUpRight size={14} />
    </a>
  );
}

function Player({ stage, elapsed, output, cue }: PlayerProps & { cue: Cue }) {
  const [armed, setArmed] = useState(!!output);
  const [src, setSrc] = useState<string>();
  const container = useRef<HTMLDivElement>(null);
  const elapsedRef = useRef(elapsed);
  elapsedRef.current = elapsed;
  const { first, last } = clipWindow(cue, stage.seconds, elapsed);
  useEffect(() => {
    const target = container.current;
    if (!target || src || !armed) return;
    let visible = false;
    const mount = () => {
      if (
        !visible ||
        document.visibilityState !== "visible" ||
        target.clientWidth < 200 ||
        target.clientHeight < 200
      )
        return;
      setSrc(videoSource(cue, stage.seconds, elapsedRef.current));
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        visible = entry.intersectionRatio > 0.5;
        mount();
      },
      { threshold: [0, 0.51, 1] },
    );
    const resize = new ResizeObserver(mount);
    observer.observe(target);
    resize.observe(target);
    document.addEventListener("visibilitychange", mount);
    return () => {
      document.removeEventListener("visibilitychange", mount);
      observer.disconnect();
      resize.disconnect();
    };
  }, [cue, stage.seconds, src, armed]);
  return (
    <section
      className={output ? "ff-film ff-film-output" : "ff-film"}
      aria-label="YouTube clip"
    >
      {!output && (
        <div className="ff-film-bar">
          <button
            type="button"
            className="ff-film-play"
            onClick={() => {
              setArmed(!armed);
              setSrc(undefined);
            }}
          >
            {armed ? <Square size={14} /> : <Play size={14} />}
            {armed ? "Stop preview" : "Play clip"}
          </button>
          <span>
            {clipTime(cue.start)} – {clipTime(last)}
          </span>
          <YouTubeLink id={cue.youtube} start={first} />
        </div>
      )}
      {armed && (
        <div className="ff-film-frame" ref={container}>
          {src ? (
            <iframe
              title={"YouTube · " + stage.title}
              src={src}
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          ) : (
            !output && <span>Bring the player into view to start.</span>
          )}
        </div>
      )}
      {!output && (
        <p className="ff-film-hint">
          {armed
            ? "If autoplay is blocked, press Play inside the player. Some videos can only play on YouTube."
            : "Playback is free. If you play this clip, YouTube receives your IP address and site origin."}
        </p>
      )}
    </section>
  );
}

export function Video(props: PlayerProps) {
  const { stage, output } = props;
  const cue = stage.video;
  if (!cue) return null;
  if (clipWindow(cue, stage.seconds, props.elapsed).finished) {
    return output ? null : (
      <div className="ff-film ff-film-bar">
        <p className="ff-film-hint">The preview has ended.</p>
        <YouTubeLink id={cue.youtube} start={cue.start} />
      </div>
    );
  }
  return (
    <Player
      {...props}
      cue={cue}
      key={JSON.stringify([
        stage.id,
        stage.seconds,
        cue.youtube,
        cue.start,
        cue.end,
        cue.muted,
        output,
      ])}
    />
  );
}

type EditorProps = { stage: Stage; onChange: (s: Stage) => void };
function Editor({ stage, onChange, open }: EditorProps & { open: boolean }) {
  const cue = stage.video;
  const [input, setInput] = useState(cue?.youtube ?? "");
  const [start, setStart] = useState(clipTime(cue?.start ?? 0));
  const [end, setEnd] = useState(cue?.end ? clipTime(cue.end) : "");
  const [muted, setMuted] = useState(cue?.muted ?? true);
  const [error, setError] = useState("");
  const [sync, setSync] = useState(false);
  function editLink(raw: string) {
    setInput(raw);
    setError("");
    try {
      const data = parseVideo(raw);
      setStart(clipTime(data.start));
      setEnd(data.end ? clipTime(data.end) : "");
      if (!data.end) setSync(false);
    } catch {
      /* Validate after pasting or submitting a full link. */
    }
  }
  function apply() {
    try {
      const { youtube } = parseVideo(input);
      const from = timecode(start || "0");
      const to = end.trim() ? timecode(end) : undefined;
      checkTimes(from, to);
      const duration = sync && to !== undefined ? to - from : stage.seconds;
      if (duration < 2 || duration > 180)
        throw Error(
          "To match the stage, choose a clip between 2 and 180 seconds.",
        );
      onChange({
        ...stage,
        seconds: duration,
        video: {
          youtube,
          start: from,
          ...(to === undefined ? {} : { end: to }),
          muted,
        },
      });
      setError("");
      setSync(false);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const modified =
    !cue ||
    input !== cue.youtube ||
    start !== clipTime(cue.start) ||
    end !== (cue.end ? clipTime(cue.end) : "") ||
    muted !== cue.muted ||
    sync;
  return (
    <div className="ff-video-fields">
      <label className="fi-field">
        <span>Video link or ID</span>
        <input
          type="text"
          autoCapitalize="none"
          spellCheck={false}
          value={input}
          placeholder="https://youtu.be/…"
          maxLength={2048}
          onChange={(e) => editLink(e.target.value)}
        />
      </label>
      <div className="fi-row">
        <label className="fi-field">
          <span>Start</span>
          <input
            value={start}
            onChange={(e) => {
              setError("");
              setStart(e.target.value);
            }}
            placeholder="0:00"
            maxLength={15}
          />
        </label>
        <label className="fi-field">
          <span>End</span>
          <input
            value={end}
            onChange={(e) => {
              setError("");
              setEnd(e.target.value);
              if (!e.target.value.trim()) setSync(false);
            }}
            placeholder="Stage end"
            maxLength={15}
          />
        </label>
      </div>
      {end.trim() && (
        <label className="ff-film-check">
          <input
            type="checkbox"
            checked={sync}
            onChange={(e) => setSync(e.target.checked)}
          />
          Match stage length to clip
        </label>
      )}
      <label className="ff-film-check">
        <input
          type="checkbox"
          checked={muted}
          onChange={(e) => setMuted(e.target.checked)}
        />
        Start muted
      </label>
      {error && (
        <p className="fi-alert" role="alert">
          {error}
        </p>
      )}
      <div className="fi-line">
        <button
          type="button"
          className="btn accent"
          disabled={!modified}
          onClick={apply}
        >
          {cue ? (modified ? "Update clip" : "Clip added") : "Add clip"}
        </button>
        {cue && (
          <button
            type="button"
            className="fi-action fi-remove"
            onClick={() => onChange({ ...stage, video: undefined })}
          >
            <Trash2 size={14} />
            Remove
          </button>
        )}
      </div>
      {open && cue && !modified && (
        <>
          {cue.end && cue.end > cue.start + stage.seconds && (
            <p className="ff-film-hint">
              This stage cuts the clip at {clipTime(cue.start + stage.seconds)}.
              {cue.end - cue.start <= 180
                ? "Match the stage length to keep the full clip."
                : "A stage can last up to 180 seconds."}
            </p>
          )}
          <Video stage={stage} elapsed={0} />
        </>
      )}
      <p>
        YouTube playback is free. Only show videos you have permission to use.
        Open{" "}
        <a href="#screen" target="_blank" rel="noopener">
          video output <ArrowUpRight size={12} />
        </a>{" "}
        for window capture. Playback ends when the stage switches.
      </p>
    </div>
  );
}

export function VideoEditor({
  initiallyOpen = false,
  ...props
}: EditorProps & { initiallyOpen?: boolean }) {
  const { stage } = props;
  const cue = stage.video;
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <details
      className="ff-video-edit"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <Film size={16} />
        YouTube clip
        <span>
          {cue
            ? clipTime(cue.start) +
              " · " +
              (clipWindow(cue, stage.seconds).last - cue.start) +
              "s"
            : "Add"}
        </span>
        <ChevronDown size={15} />
      </summary>
      <Editor
        {...props}
        open={open}
        key={stage.id + JSON.stringify(stage.video)}
      />
    </details>
  );
}
