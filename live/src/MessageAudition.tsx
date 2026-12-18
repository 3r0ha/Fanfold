import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { readingSeconds, type Announcement } from "../shared/alerts.ts";
import { prepareSpeech, speakAnnouncement, stopPrompt } from "./speech";
import "./message-audition.css";

type State = "idle" | "active" | "interrupted" | "error";

// MessagePreview keys this control by the draft so editing or hiding a name
// cancels the previous line, including an in-flight WAV request.
export function MessageAudition({
  line,
  seconds,
}: {
  line: Announcement;
  seconds: number;
}) {
  const [state, set] = useState<State>("idle");
  const button = useRef<HTMLButtonElement>(null);
  const ownsVoice = useRef(false);
  const description = useId();
  const active = state === "active";
  const estimate = readingSeconds(line);

  const stop = useCallback(() => {
    if (!ownsVoice.current) return;
    ownsVoice.current = false;
    stopPrompt();
    set("idle");
  }, []);

  useLayoutEffect(() => {
    if (!active) return;
    const form =
      button.current?.form ??
      button.current
        ?.closest(".dn-sheet")
        ?.querySelector<HTMLFormElement>("form[data-donation-form]");
    function hide() {
      if (document.hidden) stop();
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") stop();
    }
    form?.addEventListener("submit", stop);
    window.addEventListener("pagehide", stop);
    document.addEventListener("visibilitychange", hide);
    document.addEventListener("keydown", key);
    return () => {
      form?.removeEventListener("submit", stop);
      window.removeEventListener("pagehide", stop);
      document.removeEventListener("visibilitychange", hide);
      document.removeEventListener("keydown", key);
      stop();
    };
  }, [active, stop]);

  function toggle() {
    if (ownsVoice.current) return stop();
    prepareSpeech();
    ownsVoice.current = true;
    set("active");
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
      set("error");
    }
  }

  return (
    <div className="dn-audition">
      <button
        ref={button}
        type="button"
        aria-describedby={description}
        onClick={toggle}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          {active ? (
            <rect x="3" y="3" width="14" height="14" rx="3" />
          ) : (
            <path d="M4 4.25a1.7 1.7 0 0 1 2.56-1.47l10 5.75a1.7 1.7 0 0 1 0 2.94l-10 5.75A1.7 1.7 0 0 1 4 15.75Z" />
          )}
        </svg>
        {active ? "Stop preview" : "Hear preview"}
      </button>
      <small id={description}>
        Plays on this device. Fanfold may receive the line to generate speech.
        {estimate > seconds && (
          <>
            {" "}
            About {estimate}s of speech. Playback stops at {seconds}s.
          </>
        )}
      </small>
      <span role="status">
        {state === "error" &&
          "Couldn’t play the voice. Check device audio and try again."}
        {state === "interrupted" &&
          `Preview stopped. The alert lasts up to ${seconds}s.`}
      </span>
    </div>
  );
}
