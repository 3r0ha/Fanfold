import {
  ArrowUpRight,
  FileUp,
  Film,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { examples } from "../shared/examples.ts";
import { validateScenario, type Scenario } from "../shared/scenario.ts";
import { ClipVote } from "./ClipVote";
import { ShowCover } from "./ShowCover";
import { api, localKey } from "./document";
import { makeStage } from "./Inspector";
import "./library.css";

type Draft = {
  listing?: boolean;
  id: string;
  name: string;
  created: string;
  source: "mcp" | "studio";
};
type Props = { signedIn?: boolean; onLoad: (scenario: Scenario) => void };
const savedAt = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
});

function blank(): Scenario {
  const opening = makeStage("host", "start", "success");
  opening.timeout = "cancel";
  opening.choices = [
    { label: "Approve", to: "success" },
    { label: "Decline", to: "cancel" },
  ];
  return {
    name: "Untitled scenario",
    description: "The host decides whether to approve the request.",
    accent: "#6144de",
    stages: [
      opening,
      makeStage("win", "success", ""),
      makeStage("cancel", "cancel", ""),
    ],
  };
}

function problem(err: unknown) {
  if (err instanceof z.ZodError) {
    const first = err.issues[0];
    return `${first.path.join(".") || "Scenario"} — ${first.message}`;
  }
  if (err instanceof SyntaxError)
    return "Choose a valid Fanfold scenario JSON file.";
  return err instanceof Error ? err.message : "Could not open this scenario.";
}

async function fromFile(file: File) {
  if (file.size > 128 * 1024) throw Error("Choose a scenario under 128 KB.");
  return JSON.parse(await file.text());
}

function DraftList({ open }: { open: (draft: Draft) => void }) {
  const [rows, setRows] = useState<Draft[]>();
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [failure, setFailure] = useState("");
  useEffect(() => {
    let active = true;
    setFailure("");
    setRows(undefined);
    api<Draft[]>("drafts").then(
      (data) => {
        if (active) setRows(data);
      },
      () => {
        if (active)
          setFailure(
            attempt
              ? "Still offline. Check that the local Fanfold server is running."
              : "Could not reach the local draft library.",
          );
      },
    );
    return () => {
      active = false;
    };
  }, [attempt]);
  const drafts = rows?.filter((row) =>
    row.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <section className="fl-drafts" aria-label="Saved drafts">
      <div className="fl-search">
        <Search size={16} aria-hidden />
        <input
          type="search"
          aria-label="Search drafts"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search drafts"
        />
        <button
          type="button"
          className="icon-btn"
          aria-label="Refresh drafts"
          onClick={() => setAttempt((a) => a + 1)}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      {failure ? (
        <p role="alert">{failure}</p>
      ) : !drafts ? (
        <p role="status">Loading drafts…</p>
      ) : !drafts.length ? (
        <p role="status">
          {rows?.length
            ? "No draft matches this search."
            : "Save a draft in Studio or create one with MCP to see it here."}
        </p>
      ) : (
        drafts.map((d) => (
          <button
            type="button"
            className="fl-row"
            key={d.id}
            onClick={() => open(d)}
          >
            <span>
              <strong>{d.name}</strong>
              <small>
                {d.source === "mcp" ? "MCP" : "Studio"} ·{" "}
                {d.listing && "Listing · "}
                <time dateTime={d.created}>
                  {savedAt.format(new Date(d.created))}
                </time>
              </small>
            </span>
            <ArrowUpRight size={17} aria-hidden />
          </button>
        ))
      )}
    </section>
  );
}

export function Library({ onLoad, signedIn }: Props) {
  const [guest] = useState(() => {
    if (!signedIn) return;
    try {
      const data = localStorage.getItem(localKey);
      if (!data) return;
      const show = validateScenario(JSON.parse(data));
      if (
        JSON.stringify(show) !== JSON.stringify(validateScenario(examples[0]))
      )
        return show;
    } catch {
      /* No complete local guest scenario. */
    }
  });
  const [voting, setVoting] = useState(false);
  const [tab, setTab] = useState<"Templates" | "Drafts">("Templates");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function open(source: Promise<unknown>) {
    setError("");
    setBusy(true);
    try {
      const data = await source;
      if (mounted.current) onLoad(validateScenario(data));
    } catch (err) {
      if (mounted.current) setError(problem(err));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  if (voting) return <ClipVote onLoad={onLoad} back={() => setVoting(false)} />;
  return (
    <fieldset
      className="ff-library"
      disabled={busy}
      aria-label="Choose a scenario"
    >
      <div className="fl-tools">
        <div className="fl-tabs">
          {(["Templates", "Drafts"] as const).map((name) => (
            <button
              type="button"
              key={name}
              onClick={() => {
                setError("");
                setTab(name);
              }}
              aria-pressed={tab === name}
            >
              {name}
            </button>
          ))}
        </div>
        <input
          ref={input}
          hidden
          type="file"
          accept=".json,application/json"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void open(fromFile(file));
          }}
        />
        <button
          type="button"
          className="btn"
          onClick={() => input.current?.click()}
        >
          <FileUp size={16} /> Import JSON
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setError("");
            setVoting(true);
          }}
        >
          <Film size={16} /> Clip vote
        </button>
        <button
          type="button"
          className="btn primary"
          onClick={() => onLoad(blank())}
        >
          <Plus size={16} /> Start blank
        </button>
      </div>
      {guest && (
        <button className="fl-row" type="button" onClick={() => onLoad(guest)}>
          <span>
            <strong>Open guest project · {guest.name}</strong>
            <small>
              Copy from this browser into Studio. Undo returns to your current
              show.
            </small>
          </span>
          <ArrowUpRight size={17} aria-hidden />
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Opening scenario…</p>}
      {tab === "Templates" ? (
        <div className="fl-cards">
          {[...examples.slice(6), ...examples.slice(0, 6)].map((s) => {
            return (
              <button
                type="button"
                className="fl-card"
                key={s.name}
                onClick={() => onLoad(structuredClone(s))}
              >
                <ShowCover scenario={s} />
                <span>
                  <strong>{s.name}</strong>
                  <small>{s.stages.length} stages</small>
                </span>
                <span>{s.description}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <DraftList
          open={(d) => {
            if (d.listing) location.hash = `edit/${d.id}`;
            else void open(api(`draft/${encodeURIComponent(d.id)}`));
          }}
        />
      )}
    </fieldset>
  );
}
