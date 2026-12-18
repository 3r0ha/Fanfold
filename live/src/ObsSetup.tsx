import { useEffect, useState, useEffectEvent, useRef } from "react";
import { obsStatus } from "./obs";
import "./obs-setup.css";

type Output = "camera" | "screen";

export function useSourcePulse(
  enabled: boolean,
  handle: string | undefined,
  source: Output | "obs",
  ready?: () => boolean,
) {
  const available = useEffectEvent(() => ready?.() ?? true);
  const instance = useRef<string | null>(null);
  useEffect(() => {
    if (!enabled || (source === "obs" && !obsStatus())) return;
    let timer: number;
    const controller = new AbortController();
    async function update() {
      const state = source === "obs" ? obsStatus() : source;
      if (controller.signal.aborted || !state) return;
      if (available()) {
        try {
          // A brief outage and rearm must not double-count the same window.
          instance.current ??= crypto.randomUUID();
          const id = instance.current;
          await fetch("/api/sources", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ channel: handle, id, state }),
            credentials: "omit",
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(1100),
            ]),
          });
        } catch {
          // Failed diagnostics expire automatically. They never affect playback.
        }
      }
      if (!controller.signal.aborted) timer = window.setTimeout(update, 1000);
    }
    void update();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [enabled, handle, source]);
}

export function useObsSource(enabled: boolean, handle?: string) {
  useSourcePulse(enabled, handle, "obs");
}

type Counts = {
  streaming: number;
  active: number;
  standby: number;
  camera?: number;
  screen?: number;
};

// Share one same-origin poll between the OBS controls and media checklist.
// Only the host's session determines which channel is read. No readings are
// cached across subscriptions, including a change of signed-in account.
const listeners = new Set<(counts: Counts | null) => void>();
let stopPolling: (() => void) | undefined;

function pollSources() {
  const controller = new AbortController();
  let timer: number;
  async function poll() {
    let result: Counts | null = null;
    try {
      const response = await fetch("/api/sources", {
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(1700)]),
      });
      if (response.ok) result = await response.json();
    } catch {
      /* Show unavailable instead of using stale readings. */
    }
    if (controller.signal.aborted) return;
    for (const listener of listeners) listener(result);
    timer = window.setTimeout(poll, 1200);
  }
  void poll();
  return () => {
    controller.abort();
    window.clearTimeout(timer);
  };
}

export function useSourceCounts(
  enabled: boolean,
  onSignal?: (live: boolean) => void,
) {
  const [counts, read] = useState<Counts | null>();
  const notify = useEffectEvent((live: boolean) => onSignal?.(live));
  useEffect(() => {
    if (!enabled) {
      read(undefined);
      return;
    }
    function receive(result: Counts | null) {
      read(result);
      notify(!!result?.streaming);
    }
    listeners.add(receive);
    stopPolling ??= pollSources();
    return () => {
      listeners.delete(receive);
      if (listeners.size === 0) {
        stopPolling?.();
        stopPolling = undefined;
      }
    };
  }, [enabled]);
  return counts;
}

export function MediaReadiness({ camera, screen }: Record<Output, boolean>) {
  const counts = useSourceCounts(camera || screen);
  if (!camera && !screen) return null;
  const needsCamera = camera && !counts?.camera;
  const needsScreen = screen && !counts?.screen;
  return (
    <p className="ff-room-note" role="status">
      {counts === undefined ? (
        "Checking media windows…"
      ) : counts === null ? (
        "Media check unavailable. Check your capture windows in OBS."
      ) : !needsCamera && !needsScreen ? (
        camera && screen ? (
          "Both media windows are ready. Check the capture in OBS."
        ) : camera ? (
          "Mask camera ready. Check the capture in OBS."
        ) : (
          "Video screen ready. Check the capture in OBS."
        )
      ) : (
        <>
          {needsCamera && (
            <>
              Open <b>Mask camera</b> and start the camera.{" "}
            </>
          )}
          {needsScreen && (
            <>
              Choose <b>Enable YouTube</b> in <b>Video screen</b>. Host preview
              works separately.{" "}
            </>
          )}
          Keep {needsCamera && needsScreen ? "both windows" : "the window"}{" "}
          visible for OBS.
        </>
      )}
    </p>
  );
}

export function ObsSetup({
  required = false,
  onSignal,
}: {
  required?: boolean;
  onSignal?: (live: boolean) => void;
}) {
  const [expanded, expand] = useState(required);
  const check = expanded || required;
  const counts = useSourceCounts(check, onSignal);
  const missing = !counts?.streaming && !counts?.active;
  return (
    <details
      className="ff-obs-check"
      open={expanded}
      onToggle={(e) => expand(e.currentTarget.open)}
    >
      <summary>
        {required ? "OBS live signal required" : "Check OBS source"}
        {check && (
          <span aria-live="polite">
            {counts === undefined
              ? "Checking…"
              : !counts
                ? "Check unavailable"
                : counts.streaming
                  ? "Streaming"
                  : counts.active
                    ? "Active, no live signal"
                    : counts.standby
                      ? "Waiting for activation"
                      : "No source reporting"}
          </span>
        )}
      </summary>
      {missing && (
        <p>
          Copy <b>OBS link</b> into a 1920 × 1080 Browser Source. Turn off
          shutdown when hidden and refresh on activation. Before going live,
          hide and show the source once to check activation.
        </p>
      )}
      {!!counts?.active && !counts.streaming && (
        <p>
          OBS reports an active source. If already live, allow the source to
          read OBS status. Otherwise wait for your scheduled stream.
        </p>
      )}
      {required && (
        <p>
          The sponsor’s hold is released unless the active source reports
          streaming for at least 75% of the final scene. The Host preview alone
          cannot qualify.
        </p>
      )}
      <p>
        Reports come from the browser source. They don’t verify the final
        composition or audience size.
      </p>
    </details>
  );
}
