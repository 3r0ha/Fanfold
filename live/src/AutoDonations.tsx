import {
  type RefObject,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { AudioOutput } from "../shared/contract.ts";
import { useSourceCounts } from "./ObsSetup";
import { watchDonation } from "./donationCountdown.ts";
import "./AutoDonations.css";

export type DonationSettings = {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
  audioOutput: AudioOutput;
  onAudioOutput: (output: AudioOutput) => void;
};

export function AutoDonations({
  enabled,
  onChange,
  audioOutput,
  onAudioOutput,
  waiting,
  busy,
}: DonationSettings & { waiting: boolean; busy?: boolean }) {
  const hint = useId();
  const outputHint = useId();
  const obs = audioOutput === "obs";
  const counts = useSourceCounts(obs);
  return (
    <div className="ff-auto-donations" data-waiting={waiting}>
      <div className="ff-donation-output">
        <label>
          Donation audio
          <select
            aria-describedby={obs ? outputHint : undefined}
            value={audioOutput}
            disabled={busy}
            onChange={(e) =>
              onAudioOutput(e.target.value === "obs" ? "obs" : "host")
            }
          >
            <option value="host">Host tab</option>
            <option value="obs">OBS Browser Source</option>
          </select>
        </label>
        {obs && (
          <small id={outputHint} role="status">
            {counts === undefined ? (
              "Checking OBS… "
            ) : counts?.streaming || counts?.active ? (
              "Source active. "
            ) : (
              <strong>
                {counts?.standby
                  ? "Hide and show the source once in OBS to activate it. "
                  : "No active OBS source. "}
                {enabled
                  ? "Auto-play is waiting. "
                  : "A manual start may be silent. "}
              </strong>
            )}
            Enable “Control audio via OBS” and check the mixer. Host stays
            silent for these alerts.
          </small>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-describedby={hint}
        onClick={() => onChange(!enabled)}
      >
        <span aria-hidden="true" />
        Auto-play approved messages
      </button>
      <small id={hint} role="status">
        {waiting
          ? "Starting in 3 seconds. Keep the card in view."
          : "Only in this Host tab, with the player visible. Paid messages wait for the viewer’s hold."}
      </small>
      {waiting && (
        <button type="button" className="btn" onClick={() => onChange(false)}>
          Turn off
        </button>
      )}
    </div>
  );
}

type AutoDonation = {
  enabled: boolean;
  monitor: RefObject<HTMLElement | null>;
  start: () => void;
  id: string;
};

export function useAutoDonation({ enabled, monitor, start, id }: AutoDonation) {
  const [pending, setPending] = useState<string>();
  const attempted = useRef<string | null>(null);
  const launch = useEffectEvent((expected: string) => {
    if (!enabled || expected !== id || attempted.current === id) return;
    // A failed Start requires a manual retry. Do not retry on each poll.
    attempted.current = id;
    start();
  });
  useLayoutEffect(() => {
    setPending(undefined);
    if (!enabled || attempted.current === id) return;
    const stage = monitor.current?.querySelector(".ff-room-stage");
    if (!stage || typeof IntersectionObserver === "undefined") return;
    return watchDonation(
      stage,
      (waiting) => setPending(waiting ? id : undefined),
      () => launch(id),
    );
  }, [enabled, monitor, id]);
  return enabled && pending === id;
}
