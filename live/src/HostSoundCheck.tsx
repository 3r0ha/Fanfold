import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Volume2, Square } from "lucide-react";
import { enableAudio, playSound } from "./sound";
import { prepareSpeech, speakAnnouncement, stopPrompt } from "./speech";

import { api } from "./document";
import type { Channel, Ticket } from "../shared/channel.ts";
import { alertSettings } from "../shared/alerts.ts";
import { messageStage } from "./requestReview.ts";

// Render and submit the same sample against the same published revision.
// A settings change in another tab must never silently change this offer.
export function useAlertTrial(handle?: string) {
  const [channel, load] = useState<Channel>();
  const [failed, fail] = useState(false);
  const [sent, setSent] = useState(false);
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  const id = useRef<string>(undefined);
  useEffect(() => {
    if (!handle || sent || busy || failed) return;
    let active = true;
    let reading = false;
    async function read() {
      if (reading) return;
      reading = true;
      try {
        const c = await api<Channel | null>("account");
        if (!active) return;
        if (!c || c.handle !== handle) throw Error();
        load((prev) => (prev?.revision === c.revision ? prev : c));
      } catch {
        if (active) fail(true);
      } finally {
        reading = false;
      }
    }
    void read();
    window.addEventListener("focus", read);
    return () => {
      active = false;
      window.removeEventListener("focus", read);
    };
  }, [handle, sent, busy, failed]);

  const preview = useMemo(() => {
    if (!channel || channel.handle !== handle || failed) return;
    const { page, revision } = channel;
    const offer = page.offers.find((o) => o.kind === "message" && o.enabled);
    if (!offer) return;
    const amount = offer.amount
      ? Math.max(offer.amount, alertSettings(page).voiceMinimum ?? 0)
      : 0;
    const input = {
      kind: "message" as const,
      name: "Mira",
      message: "Thank you for the stream!",
      amount,
    };
    const stage = messageStage(page, input.name, input.message, amount, true);
    return stage && { stage, input, revision };
  }, [channel, handle, failed]);

  async function send() {
    if (!preview || !handle || sent || busy) return;
    wait(true);
    warn("");
    try {
      id.current ??= crypto.randomUUID();
      const ticket = await api<Ticket>("account/trial", {
        handle,
        id: id.current,
        revision: preview.revision,
        input: preview.input,
      });
      if (!ticket.trial || ticket.id !== id.current)
        throw Error("Check your inbox for the test message.");
      setSent(true);
    } catch (e) {
      warn(
        e instanceof Error
          ? e.message
          : "Open Inbox to check for the test message.",
      );
    } finally {
      wait(false);
    }
  }
  return {
    handle,
    stage: preview?.stage,
    loading: !channel && !failed,
    failed,
    refresh() {
      fail(false);
      load(undefined);
    },
    sent,
    busy,
    send,
    error,
  };
}

type Trial = ReturnType<typeof useAlertTrial>;

function AlertTrial({ trial, obs }: { trial: Trial; obs: boolean }) {
  if (trial.failed)
    return (
      <div className="ff-host-check-line">
        <p role="alert">Couldn’t load your alert. Check your account.</p>
        <button type="button" className="btn" onClick={trial.refresh}>
          Try again
        </button>
      </div>
    );
  if (trial.loading) return <p role="status">Loading your alert…</p>;
  if (!trial.stage)
    return (
      <p>
        <a href="#channel" target="_blank" rel="noopener">
          Enable messages on your donation page <ArrowUpRight size={14} />
        </a>{" "}
        to try a free alert.
      </p>
    );
  return (
    <div className="ff-host-check-line">
      {trial.sent ? (
        <>
          <p role="status">
            Test queued. Accept Mira’s message in Inbox, then return to this tab
            and press <strong>Start</strong>.
          </p>
          <a
            className="btn primary"
            target="_blank"
            rel="noopener"
            href="#inbox"
          >
            Open Inbox in a new tab <ArrowUpRight size={15} />
          </a>
        </>
      ) : (
        <>
          <p>
            Approve Mira’s test in Inbox, then press Start here. The alert can
            be visible on stream.
            {!trial.stage.announcement && " Voice is off for this test."}
          </p>
          <button
            type="button"
            className="btn primary"
            onClick={trial.send}
            disabled={trial.busy}
          >
            {trial.busy
              ? "Sending…"
              : obs
                ? "Queue free OBS test"
                : "Queue free test"}
          </button>
        </>
      )}
      {trial.error && <p role="alert">{trial.error}</p>}
    </div>
  );
}

export function HostSoundCheck({ obs, trial }: { obs: boolean; trial: Trial }) {
  const [status, show] = useState<
    "idle" | "playing" | "ended" | "stopped" | "error"
  >("idle");
  const stop = useRef<() => void>(undefined);
  useEffect(
    () => () => {
      stop.current?.();
    },
    [],
  );
  function play() {
    enableAudio();
    prepareSpeech();
    show("playing");
    const cue = playSound("chime");
    let active = true;
    const finish = (state: "ended" | "stopped" | "error") => {
      if (!active) return;
      active = false;
      stop.current = undefined;
      show(state);
    };
    const timer = setTimeout(() => {
      if (
        !speakAnnouncement(
          { text: "Mira, thank you for the stream!", volume: 0.8, rate: 1 },
          22,
          finish,
        )
      )
        finish("error");
    }, 720);
    stop.current = () => {
      active = false;
      stop.current = undefined;
      clearTimeout(timer);
      cue?.();
      stopPrompt();
    };
  }
  return (
    <details
      className="ff-obs-check ff-host-check"
      open
      onToggle={(e) => {
        if (!e.currentTarget.open && stop.current) {
          stop.current();
          show("stopped");
        }
      }}
    >
      <summary>
        {obs
          ? "Test OBS and Host audio"
          : trial.handle
            ? "Test a donation"
            : "Test sound from this tab"}
      </summary>
      {trial.handle && <AlertTrial trial={trial} obs={obs} />}
      <div className="ff-host-check-line ff-host-sample">
        <p>
          <strong>Tab audio only.</strong> If OBS captures this tab, viewers can
          hear the chime and voice.
        </p>
        <button
          type="button"
          className="btn"
          onClick={() => {
            if (stop.current) {
              stop.current();
              show("stopped");
            } else play();
          }}
        >
          {status === "playing" ? (
            <>
              <Square size={15} />
              Stop test
            </>
          ) : (
            <>
              <Volume2 size={16} />
              Play sample
            </>
          )}
        </button>
      </div>
      <p role="status">
        {status === "ended"
          ? "Tab sample finished. Check the mixer if you capture this tab in OBS."
          : status === "error"
            ? "Voice unavailable. Check your local voice settings and try again."
            : status === "stopped"
              ? "Sample stopped."
              : ""}
      </p>
    </details>
  );
}
