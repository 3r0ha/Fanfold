import { Play, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { readingSeconds, type Announcement } from "../shared/alerts.ts";
import { prepareSpeech, speakAnnouncement, stopPrompt } from "./speech";

type PreviewState =
  "idle" | "playing" | "error" | "unavailable" | "interrupted";

export function RequestVoice({
  line,
  seconds,
}: {
  line: Announcement;
  seconds: number;
}) {
  const [state, set] = useState<PreviewState>("idle");
  const button = useRef<HTMLButtonElement>(null);
  const ownsVoice = useRef(false);
  const stop = useCallback(() => {
    if (!ownsVoice.current) return;
    ownsVoice.current = false;
    stopPrompt();
    set("idle");
  }, []);

  useEffect(() => {
    prepareSpeech();
    return () => {
      if (ownsVoice.current) {
        ownsVoice.current = false;
        stopPrompt();
      }
    };
  }, []);

  const playing = state === "playing";
  const estimate = readingSeconds(line);
  useEffect(() => {
    if (!playing) return;
    function hide() {
      if (document.hidden) stop();
    }
    function key(event: KeyboardEvent) {
      if (event.key === "Escape") stop();
    }
    // A mobile width hides the automatic desktop selection using CSS.
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(([entry]) => {
            if (!entry.contentRect.width) stop();
          });
    if (button.current) observer?.observe(button.current);
    window.addEventListener("pagehide", stop);
    document.addEventListener("visibilitychange", hide);
    document.addEventListener("keydown", key);
    return () => {
      observer?.disconnect();
      window.removeEventListener("pagehide", stop);
      document.removeEventListener("visibilitychange", hide);
      document.removeEventListener("keydown", key);
    };
  }, [playing, stop]);

  function toggle() {
    if (ownsVoice.current) return stop();
    ownsVoice.current = true;
    set("playing");
    const started = speakAnnouncement(line, seconds, (result) => {
      if (!ownsVoice.current) return;
      ownsVoice.current = false;
      set(
        result === "ended"
          ? "idle"
          : result === "stopped"
            ? "interrupted"
            : "error",
      );
    });
    if (!started && ownsVoice.current) {
      ownsVoice.current = false;
      set("unavailable");
    }
  }

  return (
    <div className="iq-voice">
      <div>
        <button ref={button} className="btn" type="button" onClick={toggle}>
          {playing ? <Square size={14} /> : <Play size={14} />}
          {playing ? "Stop" : "Preview voice"}
        </button>
        <p>Plays in this tab only. Desktop audio capture may pick it up.</p>
      </div>
      {estimate > seconds && (
        <p className="iq-voice-limit">
          About {estimate}s of speech for a {seconds}s alert. The last words may
          be cut off.
        </p>
      )}
      <details>
        <summary>Spoken text · up to {seconds}s</summary>
        <p dir="auto">{line.text}</p>
      </details>
      <p role="status">
        {state === "unavailable" &&
          "No local voice available. Check your device’s speech settings and try again."}
        {state === "error" && "Couldn’t play the local voice. Try again."}
        {state === "interrupted" &&
          `Preview stopped. Voice playback is limited to ${seconds}s.`}
      </p>
    </div>
  );
}
