import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, ChevronRight, History } from "lucide-react";
import { names, type Ticket } from "../shared/channel.ts";
import { sourceLabel } from "./Listener";
import { finished, needsHold, receiptOrder, verified } from "./receiptLinks";
import {
  historyProgress,
  invoicePending,
  receiptClockOffset,
} from "./receiptProgress";
import "./my-requests.css";

type Props = {
  handle: string;
  active?: string;
  onOpen: (id: string) => void;
  disabled: boolean;
  payments: boolean;
};

const date = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function status(ticket: Ticket) {
  switch (ticket.status) {
    case "pending":
      return "In review";
    case "withdrawn":
      return "Withdrawn";
    case "rejected":
      return ticket.reason?.includes("expired") ? "Expired" : "Declined";
  }
  if (
    ticket.input.kind === "video" &&
    ticket.videoStopped &&
    (!ticket.input.amount || ticket.trial)
  )
    return "Clip stopped";
  const uncertain =
    ticket.input.kind === "video" || ticket.input.kind === "mask";
  switch (ticket.roomStatus) {
    case "funding":
      return ticket.fundingRequested ? "Placing hold" : "Checking";
    case "ready":
      return "Ready";
    case "playing":
      return uncertain ? "Show started" : "Playing";
    case "settling":
      return "Checking";
    case "cancelled":
      return "Cancelled";
    case "paid":
      return verified(ticket) ? "Paid" : "Unverified";
    case "complete":
      return uncertain ? "Scene ended" : "Finished";
    default:
      return "Accepted";
  }
}

function title({ input, seconds, trial }: Ticket) {
  const { kind, message, source, name } = input;
  if (kind === "sponsor") return name;
  if (kind === "video" && input.amount && !trial)
    return message.trim()
      ? `Video tip · ${message}`
      : source
        ? `Tip · ${sourceLabel(kind, source, seconds)}`
        : "Tip with video request";
  if (source) {
    const label = sourceLabel(kind, source, seconds);
    return kind === "video" ? label : `${names[kind]} · ${label}`;
  }
  return `${names[kind]} · ${message}`;
}

function Requests({
  active,
  rows,
  onOpen,
  disabled,
}: Omit<Props, "handle" | "payments"> & {
  rows: ReturnType<typeof historyProgress>["rows"] | null;
}) {
  if (!rows) return <p role="status">Loading your requests…</p>;
  if (!rows.length)
    return <p role="status">No requests for this channel in this browser.</p>;
  return (
    <>
      <p>Recent requests from this browser</p>
      <ol className="dn-mine-list">
        {rows.map(
          ({ ticket: row, canFund, checkInvoice, notice, countdown }) => (
            <li key={row.id}>
              <button
                type="button"
                aria-current={row.id === active ? "true" : undefined}
                disabled={disabled || row.id === active}
                onClick={() => onOpen(row.id)}
              >
                <span>
                  <b>{title(row)}</b>
                  <small>
                    <time dateTime={row.created}>
                      {date.format(new Date(row.created))}
                    </time>
                    {" · "}
                    {row.input.amount ? `${row.input.amount} test CKB` : "Free"}
                  </small>
                </span>
                <strong data-action={canFund || checkInvoice}>
                  {notice ?? status(row)}
                  {countdown && <span role="timer">{countdown}</span>}
                </strong>
                {row.id !== active && (
                  <ChevronRight size={15} aria-hidden="true" />
                )}
              </button>
            </li>
          ),
        )}
      </ol>
    </>
  );
}

export function MyRequests({
  handle,
  active,
  onOpen,
  disabled,
  payments,
}: Props) {
  const panel = useId();
  const [expanded, setExpanded] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const [rows, setRows] = useState<Ticket[] | null>(null);
  const [now, setNow] = useState(Date.now);
  const offset = useRef(0);
  const ticking = rows?.some(
    (row) =>
      (expanded || row.id !== active) &&
      (needsHold(row) ||
        invoicePending(row) ||
        (expanded && row.status === "pending")),
  );
  useEffect(() => {
    if (!ticking) return;
    const tick = () => setNow(Date.now() + offset.current);
    tick();
    const timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [ticking]);
  const [error, setError] = useState(false);
  const retry = useRef<() => void>(undefined);
  // A host can approve while this viewer is drafting another request.
  // Refresh only while visible, for open history or an unfinished other ticket.
  useEffect(() => {
    let alive = true;
    let fetching = false;
    let timer: number;
    async function read() {
      if (fetching || document.hidden) return;
      window.clearTimeout(timer);
      fetching = true;
      try {
        const response = await fetch(
          `/api/channel/${encodeURIComponent(handle)}/requests`,
          { signal: AbortSignal.timeout(10000), cache: "no-store" },
        );
        if (!response.ok) throw Error();
        const data: Ticket[] = await response.json();
        if (!alive) return;
        const localNow = Date.now();
        offset.current = receiptClockOffset(
          response.headers.get("date"),
          localNow,
        );
        setNow(localNow + offset.current);
        setRows(data.sort(receiptOrder));
        setError(false);
        if (expanded || data.some((row) => row.id !== active && !finished(row)))
          timer = window.setTimeout(
            read,
            data.some((row) => row.stageBusy) ? 2500 : expanded ? 4000 : 8000,
          );
      } catch {
        if (alive) {
          setError(true);
          timer = window.setTimeout(read, 15000);
        }
      } finally {
        fetching = false;
      }
    }
    const resume = () => {
      void read();
    };
    retry.current = resume;
    void read();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    return () => {
      alive = false;
      retry.current = undefined;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, [handle, active, expanded]);
  const progress = historyProgress(rows ?? [], active, now, payments);
  function open(id: string) {
    setExpanded(false);
    toggle.current?.focus({ preventScroll: true });
    onOpen(id);
  }
  return (
    <section className="dn-mine">
      <button
        ref={toggle}
        className="dn-mine-toggle"
        type="button"
        aria-controls={panel}
        aria-expanded={expanded}
        disabled={disabled && !expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <History size={16} aria-hidden="true" />
        My requests
        {!error && (
          <span data-action={progress.toConfirm + progress.invoices > 0}>
            <span aria-live="polite">
              {progress.invoices
                ? `${progress.toConfirm + progress.invoices} to check`
                : progress.toConfirm
                  ? `${progress.toConfirm} to confirm`
                  : progress.count
                    ? `${progress.count} active`
                    : ""}
            </span>
            {progress.next && <span role="timer"> · {progress.next}</span>}
          </span>
        )}
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <div id={panel} hidden={!expanded}>
        {expanded && error && (
          <p role="alert">
            Couldn’t refresh your requests.{" "}
            <button
              type="button"
              className="dn-mine-retry"
              onClick={() => retry.current?.()}
            >
              Try again
            </button>
          </p>
        )}
        {expanded && !error && (
          <Requests
            rows={rows && progress.rows}
            active={active}
            disabled={disabled}
            onOpen={open}
          />
        )}
      </div>
    </section>
  );
}
