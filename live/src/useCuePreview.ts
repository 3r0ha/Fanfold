import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { Announcement } from "../shared/alerts.ts";
import { enableAudio, playSound } from "./sound.ts";
import { prepareSpeech, speakAnnouncement, stopPrompt } from "./speech.ts";

// The keyboard and the full alert preview share a single audition in this tab.
// No live player or OBS playback uses this slot.
let cancelPreview: (() => void) | undefined;

export function useCuePreview(anchor: RefObject<HTMLElement | null>) {
  const [active, mark] = useState(false);
  const [notice, explain] = useState("");
  const own = useRef<() => void>(undefined);
  const stop = useCallback(() => own.current?.(), []);
  useEffect(() => {
    if (!active) return;
    function hide() {
      if (document.hidden) stop();
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") stop();
    }
    const observer =
      typeof ResizeObserver !== "undefined" && anchor.current
        ? new ResizeObserver(([entry]) => {
            if (!entry.contentRect.width) stop();
          })
        : undefined;
    if (anchor.current) observer?.observe(anchor.current);
    window.addEventListener("pagehide", stop);
    document.addEventListener("visibilitychange", hide);
    document.addEventListener("keydown", key);
    return () => {
      observer?.disconnect();
      window.removeEventListener("pagehide", stop);
      document.removeEventListener("visibilitychange", hide);
      document.removeEventListener("keydown", key);
    };
  }, [active, anchor, stop]);
  useEffect(() => stop, [stop]);

  function play(
    tone: Parameters<typeof playSound>[0],
    speech?: Announcement,
    seconds = 0,
  ) {
    cancelPreview?.();
    explain("");
    let cancel: (() => void) | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    function end(error?: string) {
      if (own.current !== end) return;
      own.current = undefined;
      cancelPreview = undefined;
      clearTimeout(timeout);
      mark(false);
      cancel?.();
      if (error) explain(error);
    }
    function read() {
      if (own.current !== end) return;
      clearTimeout(timeout);
      cancel = undefined;
      if (!speech) return end();
      const failed =
        "Voice playback failed. Check this device’s speech settings.";
      cancel = stopPrompt;
      if (
        !speakAnnouncement(speech, seconds, (result) =>
          end(result === "error" ? failed : undefined),
        )
      )
        end(failed);
    }
    own.current = cancelPreview = end;
    mark(true);
    if (speech) prepareSpeech();
    if (tone === "none") return read();
    enableAudio();
    const unavailable =
      "Couldn’t play the sound. Check this browser’s audio settings.";
    try {
      cancel = playSound(tone, undefined, read);
      if (!cancel) return speech ? read() : end(unavailable);
      timeout = setTimeout(() => end(unavailable), 4000);
    } catch {
      end(unavailable);
    }
  }

  return { active, notice, play, stop };
}
