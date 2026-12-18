import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronRight,
  Check,
  ChevronDown,
  Copy,
  Download,
  Layers2,
  Megaphone,
  RefreshCw,
  Search,
  X,
  UsersRound,
} from "lucide-react";
import {
  type Statement as Report,
  type StatementEntry,
  type StatementSource,
  type StatementStatus,
  type StatementSummary,
  type StatementNetwork,
  statementGroups,
  networkName,
  statementNetworks,
  statementSources,
  statementStatuses,
} from "../shared/statement.ts";
import {
  countRecords,
  fetchStatement,
  recipientNode,
  sameTotals,
  statementCsv,
  type Filters,
  type Period,
} from "./statementData.ts";
import { findPayment, paymentExplanation } from "./statementView.ts";
import "./statement.css";

const sources = {
  crowd: { label: "Viewers", Icon: UsersRound },
  sponsor: { label: "Sponsors", Icon: Megaphone },
  catalog: { label: "Catalog sales", Icon: Layers2 },
} satisfies Record<StatementSource, { label: string; Icon: typeof Layers2 }>;
const statuses = {
  paid: "Confirmed",
  cancelled: "Cancelled",
  pending: "Checking",
  held: "On hold",
  error: "Unresolved",
} satisfies Record<StatementStatus, string>;
const format = new Intl.NumberFormat("en").format;
const day = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const time = new Intl.DateTimeFormat([], {
  hour: "2-digit",
  minute: "2-digit",
});
const fallback = (err: unknown) =>
  err instanceof TypeError || !(err instanceof Error)
    ? "Can’t reach the server. Check your connection and try again."
    : err.name === "TimeoutError"
      ? "The request timed out. Try again."
      : err.message;

type PickFilter = (
  source: Filters["source"],
  status: Filters["status"],
  network?: StatementNetwork,
) => void;

function Breakdown({
  report,
  filters,
  select,
}: {
  report: StatementSummary;
  filters: Filters;
  select: PickFilter;
}) {
  const { paid } = report.totals;
  const { days, status, source } = filters;
  const network = report.fiberNetwork ?? "devnet";
  const active = !filters.network || filters.network === network;
  const label = networkName(network);
  return (
    <section
      className="fs-summary"
      aria-label={`All sources on ${label} for this period`}
    >
      <div>
        <h2>
          {network === "devnet" ? "Local Fiber devnet" : label} ·{" "}
          {days === "all" ? "All time" : `Last ${days} days`}
        </h2>
        {(["paid", "held", "pending", "error", "cancelled"] as const).map(
          (key) => {
            const { amount, count } = report.totals[key];
            if (!count && key !== "paid") return null;
            return (
              <button
                type="button"
                key={key}
                data-state={key}
                disabled={!count}
                aria-pressed={active && status === key && source === "all"}
                onClick={() => select("all", key, network)}
              >
                <span>{statuses[key]}</span>
                <span className="fs-count">({format(count)})</span>
                <b>{format(amount)} test CKB</b>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            );
          },
        )}
      </div>
      <div>
        <h2>Confirmed by source</h2>
        {statementSources.map((key) => {
          const { Icon, label } = sources[key];
          const { count, amount } = report.confirmed[key];
          return (
            <button
              type="button"
              key={key}
              disabled={!count}
              aria-pressed={active && source === key && status === "paid"}
              onClick={() => select(key, "paid", network)}
            >
              <span>
                <Icon aria-hidden="true" size={16} />
                {label}
              </span>
              <span className="fs-count">({format(count)})</span>
              <b>{format(amount)} test CKB</b>
              <ChevronRight size={16} aria-hidden="true" />
              <span className="fs-meter" aria-hidden="true">
                <i
                  style={{
                    width: paid.amount
                      ? `${(100 * amount) / paid.amount}%`
                      : "0%",
                  }}
                />
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function Entry({
  item,
  expanded = false,
}: {
  item: StatementEntry;
  expanded?: boolean;
}) {
  const [copied, setCopied] = useState("");
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(""), 3000);
    return () => clearTimeout(timer);
  }, [copied]);
  const { source, reference, title, created, status, amount, hash } = item;
  const { label, Icon } = sources[source];
  const date = new Date(created);
  async function copy() {
    try {
      await navigator.clipboard.writeText(hash);
      setCopied("Copied");
    } catch {
      setCopied("Select the hash to copy it.");
    }
  }
  return (
    <details className="fs-record" open={expanded}>
      <summary>
        <span className="fs-title">
          <strong>{title}</strong>
          <span>
            <Icon size={14} aria-hidden="true" />
            {label} · {item.fiberNetwork === "pudge" ? "Pudge" : "Devnet"}
            {item.external && " · External wallet"}
          </span>
        </span>
        <time dateTime={created}>
          {day.format(date)} <span>{time.format(date)}</span>
        </time>
        <span data-state={status}>{statuses[status]}</span>
        <b>{format(amount)} test CKB</b>
        <ChevronDown size={17} aria-hidden="true" />
      </summary>
      <div className="fs-detail">
        <p className="fs-explain">
          {paymentExplanation(item)}
          {status === "error" && (
            <a href="#docs/payments/reconcile-a-result">Check a receipt</a>
          )}
        </p>
        <p>
          {source === "catalog" ? "Component" : "Round"}{" "}
          <code>{reference}</code>
          {source === "catalog" ? (
            <a href={`#catalog/${reference}`}>
              View listing <ArrowUpRight size={14} />
            </a>
          ) : (
            item.inHistory && (
              <a href={`#history/${reference}`}>
                View round <ArrowUpRight size={14} />
              </a>
            )
          )}
        </p>
        <dl className="fs-proof">
          <div>
            <dt>Network at reservation</dt>
            <dd>{networkName(item.fiberNetwork)}</dd>
          </div>
          <div>
            <dt>Receiver’s invoice</dt>
            <dd>{item.invoice ?? "Unavailable"}</dd>
          </div>
          <div>
            <dt>
              {item.external ? "Confirmation source" : "Sender’s payment"}
            </dt>
            <dd>
              {item.external
                ? "Receiver only"
                : (item.payment ?? "Unavailable")}
            </dd>
          </div>
          <div>
            <dt>Recipient at reservation</dt>
            <dd>{recipientNode(item.dedicatedRecipient)}</dd>
          </div>
        </dl>
        <div className="fs-hash">
          <span>Payment hash</span>
          <code>{hash}</code>
          <button type="button" className="btn" onClick={copy}>
            {copied === "Copied" ? <Check size={15} /> : <Copy size={15} />}
            {copied === "Copied" ? "Copied" : "Copy hash"}
          </button>
          <span role="status">{copied === "Copied" ? "" : copied}</span>
        </div>
      </div>
    </details>
  );
}

function PaymentLookup({
  handle,
  close,
}: {
  handle: string;
  close: () => void;
}) {
  const [payment, setPayment] = useState<StatementEntry | null>();
  const [progress, show] = useState("");
  const [error, fail] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    input.current?.focus();
    return () => active.current?.abort();
  }, []);
  const clear = () => {
    setPayment(undefined);
    fail("");
  };
  async function search() {
    if (active.current) {
      active.current.abort();
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    clear();
    show("Checking all dates…");
    try {
      const match = await findPayment(
        handle,
        input.current?.value ?? "",
        controller.signal,
        (n, total) => show(`Checked ${format(n)} of ${format(total)}`),
      );
      if (!controller.signal.aborted) setPayment(match);
    } catch (e) {
      if (!controller.signal.aborted) fail(fallback(e));
    } finally {
      active.current = null;
      show("");
    }
  }
  return (
    <section className="fs-lookup" aria-label="Find a payment">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void search();
        }}
      >
        <label htmlFor="fs-reference">Payment hash from the receipt</label>
        <button
          type="button"
          className="icon-btn"
          onClick={close}
          aria-label="Close search"
        >
          <X size={18} />
        </button>
        <input
          id="fs-reference"
          ref={input}
          placeholder="0x…"
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          readOnly={!!progress}
          aria-describedby="fs-scope"
          onChange={clear}
        />
        <button type="submit" className="btn primary">
          {progress ? "Cancel" : "Find"}
        </button>
      </form>
      <p className="fs-scope" id="fs-scope">
        Searches all dates and sources for @{handle}. Filters below stay in
        place.
      </p>
      {error && <p role="alert">{error}</p>}
      <p role="status">
        {progress ||
          (payment === null
            ? "No matching payment. Check the channel and the full hash."
            : payment
              ? `Found one payment. ${statuses[payment.status]}, ${format(payment.amount)} test CKB.`
              : "")}
      </p>
      {payment && <Entry item={payment} expanded />}
    </section>
  );
}

function Export({ report, filters }: { report: Report; filters: Filters }) {
  const active = useRef<AbortController | null>(null);
  const [progress, show] = useState("");
  const [error, fail] = useState("");
  const [notice, notify] = useState("");
  useEffect(() => () => active.current?.abort(), []);
  async function download() {
    if (active.current) {
      active.current.abort();
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    show("Preparing…");
    fail("");
    notify("");
    try {
      const csv = await statementCsv(
        report,
        filters,
        controller.signal,
        (n, total) => show(`${format(n)} of ${format(total)}`),
      );
      controller.signal.throwIfAborted();
      const url = URL.createObjectURL(
        new Blob([csv], { type: "text/csv;charset=utf-8" }),
      );
      const link = document.createElement("a");
      link.href = url;
      const scope = report.additionalNetwork
        ? "both-networks"
        : (report.fiberNetwork ?? "devnet");
      link.download = `fanfold-${report.handle}-${scope}-${filters.source}-${filters.status}-${filters.days}-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      const count = countRecords(report);
      notify(
        `CSV prepared with ${format(count)} ${count === 1 ? "row" : "rows"}.`,
      );
    } catch (e) {
      if (controller.signal.aborted) notify("Export cancelled.");
      else fail(fallback(e));
    } finally {
      active.current = null;
      show("");
    }
  }
  return (
    <div className="fs-download">
      <button type="button" className="btn" onClick={download}>
        {!progress && <Download size={16} />}
        {progress ? "Cancel export" : "Download CSV"}
      </button>
      <span role="status">{progress || notice}</span>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}

type Selection = { handle: string; filters: Filters; initial?: Report };
function useReport({ handle, filters, initial }: Selection) {
  const [report, setReport] = useState(initial);
  const [error, fail] = useState("");
  const { days, source, status, network } = filters;
  useEffect(() => {
    if (initial) return;
    const controller = new AbortController();
    const { signal } = controller;
    fetchStatement(
      handle,
      { days, source, status, ...(network && { network }) },
      signal,
    ).then(
      (result) => {
        if (!signal.aborted) setReport(result);
      },
      (err) => {
        if (!signal.aborted) fail(fallback(err));
      },
    );
    return () => controller.abort();
  }, [handle, days, source, status, network, initial]);
  return { report, error };
}

function Records({
  handle,
  filters,
  initial,
  reset,
}: Selection & { reset: () => void }) {
  const { report, error } = useReport({ handle, filters, initial });
  const [more, append] = useState<Report[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, fail] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  if (error) return <p role="alert">{error}</p>;
  if (!report) return <p role="status">Loading payments…</p>;
  const count = countRecords(report);
  const cursor = (more.at(-1) ?? report).nextCursor;
  const rows = [report, ...more].flatMap((page) => page.entries);
  async function loadMore() {
    if (active.current || !cursor) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    fail("");
    try {
      const next = await fetchStatement(
        handle,
        filters,
        controller.signal,
        cursor,
      );
      const unique = new Set([...rows, ...next.entries].map((row) => row.hash));
      if (
        unique.size !== rows.length + next.entries.length ||
        !report ||
        !sameTotals(report, next) ||
        !next.entries.length ||
        unique.size > count ||
        (next.nextCursor !== null) !== unique.size < count
      )
        throw Error(
          "The statement changed. Refresh to see the latest payments.",
        );
      if (!controller.signal.aborted) append((list) => [...list, next]);
    } catch (err) {
      if (!controller.signal.aborted) fail(fallback(err));
    } finally {
      active.current = null;
      setBusy(false);
    }
  }
  if (!count)
    return (
      <div className="fs-reset">
        <p role="status">No payments match these filters.</p>
        <button type="button" className="btn" onClick={reset}>
          Show all for this period
        </button>
      </div>
    );
  return (
    <>
      <div className="fs-result">
        <p role="status">
          {format(count)} {count === 1 ? "record" : "records"}
          {statementGroups(report).map(({ totals, fiberNetwork }) => (
            <span key={fiberNetwork ?? "devnet"}>
              {fiberNetwork === "pudge" ? "Pudge" : "Devnet"} ·{" "}
              <b>
                {filters.status === "all" || filters.status === "paid"
                  ? `${format(totals.paid.amount)} test CKB confirmed`
                  : `${format(totals[filters.status].amount)} test CKB`}
              </b>
            </span>
          ))}
          {filters.status !== "all" && filters.status !== "paid" && (
            <span>Excluded from confirmed payments</span>
          )}
        </p>
        <Export report={report} filters={filters} />
      </div>
      {count > rows.length && (
        <p className="fs-note">
          CSV includes all {format(count)} matching records, including those
          below this page.
        </p>
      )}
      <div className="fs-columns" aria-hidden="true">
        <span>Show or component</span>
        <span>Reserved (local time)</span>
        <span>Status</span>
        <span>Amount</span>
      </div>
      {rows.map((entry) => (
        <Entry key={entry.hash} item={entry} />
      ))}
      {failure && <p role="alert">{failure}</p>}
      {cursor && (
        <footer>
          <span role="status">
            Showing {format(rows.length)} of {format(count)}
          </span>
          <button
            className="btn"
            disabled={busy}
            type="button"
            onClick={loadMore}
          >
            {busy ? "Loading…" : "Load more"}
          </button>
        </footer>
      )}
    </>
  );
}

function PeriodView({
  handle,
  filters,
  update,
}: Selection & { update: (next: Filters) => void }) {
  const { report, error } = useReport({
    handle,
    filters: { days: filters.days, source: "all", status: "all" },
  });
  if (error) return <p role="alert">{error}</p>;
  if (!report) return <p role="status">Loading statement…</p>;
  return (
    <>
      <p className="fs-note">
        <b>Test CKB only.</b> No cash payouts or withdrawals.{" "}
        <span>
          New reservations use the{" "}
          {recipientNode(report.dedicatedRecipient).toLowerCase()}.
        </span>{" "}
        <a href="#docs/payments">How payments work</a>
      </p>
      <PeriodContent report={report} filters={filters} update={update} />
    </>
  );
}

function PeriodContent({
  report,
  filters,
  update,
}: {
  report: Report;
  filters: Filters;
  update: (next: Filters) => void;
}) {
  const { days, source, status, network } = filters;
  const heading = useRef<HTMLHeadingElement>(null);
  const select: PickFilter = (nextSource, nextStatus, nextNetwork) => {
    update({
      days,
      source: nextSource,
      status: nextStatus,
      ...(report.additionalNetwork && nextNetwork && { network: nextNetwork }),
    });
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "nearest" });
  };
  const reset = () => select("all", "all");
  if (!countRecords(report))
    return (
      <div className="fs-empty">
        <h2>
          {days === "all"
            ? "No payment reservations yet"
            : `No reservations in the last ${days} days`}
        </h2>
        <p>
          Viewer payments, sponsored shows and component orders will appear
          here. Free requests are listed in your inbox.
        </p>
        {days !== "all" && (
          <button
            className="btn"
            type="button"
            onClick={() => update({ ...filters, days: "all" })}
          >
            Show all time
          </button>
        )}
        <a className="btn" href="#inbox">
          Open inbox
        </a>
        <a className="btn" href="#catalog">
          Go to catalog
        </a>
      </div>
    );
  return (
    <>
      {statementGroups(report).map((group) => (
        <Breakdown
          key={group.fiberNetwork ?? "devnet"}
          report={group}
          filters={filters}
          select={select}
        />
      ))}
      <div className="fs-filters">
        <h2 ref={heading} tabIndex={-1}>
          Payment history
        </h2>
        {(source !== "all" || status !== "all" || network) && (
          <button type="button" onClick={reset}>
            Clear filters
          </button>
        )}
        {(report.additionalNetwork || network) && (
          <select
            aria-label="Filter by network"
            value={network ?? "all"}
            onChange={(e) => {
              const next = e.currentTarget.value;
              update({
                days,
                source,
                status,
                ...(next !== "all" && { network: next as StatementNetwork }),
              });
            }}
          >
            <option value="all">All networks</option>
            {statementNetworks.map((key) => (
              <option key={key} value={key}>
                {networkName(key)}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label="Filter by source"
          value={source}
          onChange={(e) =>
            update({
              ...filters,
              source: e.currentTarget.value as Filters["source"],
            })
          }
        >
          <option value="all">All sources</option>
          {statementSources.map((key) => (
            <option key={key} value={key}>
              {sources[key].label}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by status"
          value={status}
          onChange={(e) =>
            update({
              ...filters,
              status: e.currentTarget.value as Filters["status"],
            })
          }
        >
          <option value="all">All statuses</option>
          {statementStatuses.map((key) => (
            <option key={key} value={key}>
              {statuses[key]}
            </option>
          ))}
        </select>
      </div>
      <Records
        key={source + status + (network ?? "all")}
        handle={report.handle}
        filters={filters}
        initial={
          source === "all" && status === "all" && !network ? report : undefined
        }
        reset={reset}
      />
    </>
  );
}

export function Statement({ handle }: { handle: string }) {
  const [filters, update] = useState<Filters>({
    days: "all",
    source: "all",
    status: "all",
  });
  const [revision, refresh] = useState(0);
  const [search, setSearch] = useState(false);
  const searchButton = useRef<HTMLButtonElement>(null);
  return (
    <main className="fs-statement">
      <header>
        <div>
          <h1>Payment statement</h1>
          <a href="#channel">
            @{handle}
            <ArrowUpRight size={15} />
          </a>
        </div>
        <div>
          <button
            type="button"
            className="btn"
            ref={searchButton}
            aria-expanded={search}
            onClick={() => setSearch((open) => !open)}
          >
            <Search size={16} aria-hidden="true" />
            <span>
              Find<span className="fs-search-label"> payment</span>
            </span>
          </button>
          <select
            aria-label="Reservation period"
            value={filters.days}
            onChange={(e) =>
              update({
                source: filters.source,
                status: filters.status,
                days: e.currentTarget.value as Period,
              })
            }
          >
            <option value="all">All time</option>
            {[7, 30, 90].map((n) => (
              <option key={n} value={n}>
                Last {n} days
              </option>
            ))}
          </select>
          <button
            className="btn"
            aria-label="Refresh statement"
            type="button"
            onClick={() => refresh((r) => r + 1)}
          >
            <RefreshCw size={16} aria-hidden="true" />
            <span className="fs-refresh-label">Refresh</span>
          </button>
        </div>
      </header>
      {search && (
        <PaymentLookup
          key={`${handle}/${revision}`}
          handle={handle}
          close={() => {
            setSearch(false);
            searchButton.current?.focus();
          }}
        />
      )}
      <PeriodView
        key={`${handle}/${filters.days}/${revision}`}
        handle={handle}
        filters={filters}
        update={update}
      />
    </main>
  );
}
