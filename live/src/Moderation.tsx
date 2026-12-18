import { Ban, Check, ShieldCheck } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { z } from "zod";
import { parsePolicy, type Policy } from "../shared/moderation.ts";
import type { Stage } from "../shared/scenario.ts";
import { Dialog } from "./Dialogs";
import { api } from "./document";

const endpoint = "account/moderation";
type ListName = Exclude<keyof Policy, "cooldown">;
const lists = [
  {
    field: "blockedWords",
    label: "Words & phrases",
    hint: "Matches any part of a name or message, ignoring case.",
    example: "A phrase you want to filter",
  },
  {
    field: "blockedVideos",
    label: "YouTube videos",
    hint: "Paste links or IDs. We save the video IDs.",
    example: "https://youtu.be/…",
  },
  {
    field: "blockedHosts",
    label: "Audio domains",
    hint: "Includes all subdomains. A link blocks its entire domain.",
    example: "radio.example.org",
  },
] as const;

function describe(e: unknown) {
  if (e instanceof z.ZodError) {
    const first = e.issues[0];
    const [field, line] = first.path;
    const label =
      lists.find((l) => l.field === field)?.label ??
      (field === "cooldown" ? "Wait time" : "Moderation");
    return [
      label,
      typeof line === "number" ? `entry ${line + 1}` : null,
      first.message,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  return e instanceof Error
    ? e.message
    : "Couldn’t update moderation. Please try again.";
}

export function useModeration(handle: string) {
  const [policy, setPolicy] = useState<Policy>();
  const [saving, setSaving] = useState(false);
  const version = useRef(0);
  const reload = useCallback(async () => {
    const id = ++version.current;
    const current = await api<Policy>(endpoint);
    if (id === version.current) setPolicy(current);
    return current;
  }, []);
  useEffect(() => {
    // The server also checks the rules on acceptance. Failure to load these
    // hints must not prevent the owner from declining requests.
    void reload().catch(() => {});
  }, [reload]);
  async function change(edit: (current: Policy) => Policy) {
    setSaving(true);
    ++version.current;
    try {
      const current = await api<Policy>(endpoint);
      const next = parsePolicy(edit(current));
      const result = await api<Policy>(endpoint, { handle, policy: next });
      setPolicy(result);
    } finally {
      setSaving(false);
    }
  }
  return { policy, saving, change, reload };
}
type Rules = ReturnType<typeof useModeration>;

function lines(data: FormData, key: ListName) {
  return String(data.get(key) ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function Moderation({ rules }: { rules: Rules }) {
  const [open, show] = useState(false);
  const [initial, load] = useState<Policy>();
  const [error, warn] = useState("");
  const [saved, report] = useState(false);
  const request = useRef(0);
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => report(false), 2200);
    return () => clearTimeout(timer);
  }, [saved]);
  async function start() {
    const id = ++request.current;
    load(undefined);
    warn("");
    show(true);
    report(false);
    try {
      const next = await rules.reload();
      if (request.current === id) load(next);
    } catch (e) {
      if (request.current === id) warn(describe(e));
    }
  }
  function close() {
    if (!rules.saving) {
      request.current++;
      show(false);
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!initial || rules.saving) return;
    warn("");
    const data = new FormData(e.currentTarget);
    try {
      const draft = parsePolicy({
        blockedWords: lines(data, "blockedWords"),
        blockedHosts: lines(data, "blockedHosts"),
        blockedVideos: lines(data, "blockedVideos"),
        cooldown: Number(data.get("cooldown")),
      });
      await rules.change((current) => {
        if (JSON.stringify(current) !== JSON.stringify(initial))
          throw Error(
            "Rules changed in another tab. Reopen Moderation to review them.",
          );
        return draft;
      });
      show(false);
      report(true);
    } catch (e) {
      warn(describe(e));
    }
  }
  return (
    <>
      <button
        type="button"
        className="btn iq-rules-btn"
        aria-label="Moderation"
        aria-haspopup="dialog"
        title="Moderation"
        disabled={rules.saving}
        onClick={start}
      >
        {saved ? <Check size={16} /> : <ShieldCheck size={16} />}{" "}
        <span aria-live="polite">{saved ? "Saved" : "Moderation"}</span>
      </button>
      {open && (
        <Dialog title="Moderation" width={500} close={close}>
          <form onSubmit={submit} className="iq-rules">
            {initial ? (
              <fieldset disabled={rules.saving}>
                <label className="iq-cool">
                  <strong>Wait between requests</strong>
                  <span>
                    <input
                      aria-label="Seconds between requests"
                      type="number"
                      min={0}
                      max={3600}
                      step={1}
                      required
                      name="cooldown"
                      defaultValue={initial.cooldown}
                    />{" "}
                    sec
                  </span>
                </label>
                <small>
                  Per viewer in this browser. Set to 0 to turn it off.
                </small>
                <p>
                  Block new requests with these filters. Enter one item per
                  line. Decline any matches already in your queue.
                </p>
                {lists.map(({ field, label, hint, example }) => (
                  <label key={field}>
                    <strong>{label}</strong>
                    <small>{hint}</small>
                    <textarea
                      name={field}
                      aria-label={label}
                      rows={2}
                      placeholder={example}
                      autoCapitalize="none"
                      spellCheck={false}
                      defaultValue={initial[field].join("\n")}
                    />
                  </label>
                ))}
              </fieldset>
            ) : (
              !error && <p role="status">Opening filters…</p>
            )}
            <div>
              {error && <p role="alert">{error}</p>}
              <button
                type="button"
                className="btn"
                disabled={rules.saving}
                onClick={close}
              >
                Cancel
              </button>
              {initial ? (
                <button
                  className="btn primary"
                  type="submit"
                  disabled={rules.saving}
                >
                  {rules.saving ? "Saving…" : "Save rules"}
                </button>
              ) : (
                error && (
                  <button type="button" className="btn" onClick={start}>
                    Retry
                  </button>
                )
              )}
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}

export function BlockSource({ rules, stage }: { rules: Rules; stage: Stage }) {
  const [error, warn] = useState("");
  const video = stage.video?.youtube;
  const stream = stage.music?.tracks[0]?.stream;
  const value =
    video ??
    (stream ? new URL(stream).hostname.toLowerCase().replace(/\.$/, "") : "");
  if (!value) return null;
  const key = video ? "blockedVideos" : "blockedHosts";
  const matches = (p: Policy) =>
    p[key].some(
      (item) => item === value || (!video && value.endsWith(`.${item}`)),
    );
  const blocked = rules.policy && matches(rules.policy);
  async function block() {
    warn("");
    try {
      await rules.change((current) =>
        matches(current)
          ? current
          : { ...current, [key]: [...current[key], value] },
      );
    } catch (e) {
      warn(describe(e));
    }
  }
  return (
    <div className="iq-block-source">
      {blocked ? (
        <span role="status">
          <Check size={15} />
          {video ? "Video blocked" : "Domain blocked"}
        </span>
      ) : (
        <button
          type="button"
          title={value}
          onClick={block}
          disabled={rules.saving}
        >
          <Ban size={14} />
          {video ? "Block this video" : "Block this audio domain"}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
