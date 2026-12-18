import {
  type Statement,
  type StatementEntry,
  type StatementNetwork,
  type StatementSummary,
  type StatementSource,
  type StatementStatus,
  statementSources,
  statementStatuses,
  statementGroups,
  networkName,
} from "../shared/statement.ts";

export type Period = "all" | "7" | "30" | "90";
export type Filters = {
  network?: StatementNetwork;
  source: StatementSource | "all";
  status: StatementStatus | "all";
  days: Period;
};

// Each payment keeps its original recipient even if the operator switches
// the channel later. Older statements used the shared node exclusively.
export function recipientNode(dedicated?: boolean) {
  return dedicated ? "Dedicated channel node" : "Shared node";
}

export function countRecords(report: Statement) {
  return statementGroups(report).reduce(
    (count, { totals }) =>
      count +
      statementStatuses.reduce(
        (subtotal, status) => subtotal + totals[status].count,
        0,
      ),
    0,
  );
}

function sameGroup(a: StatementSummary, b: StatementSummary) {
  return (
    a.fiberNetwork === b.fiberNetwork &&
    statementStatuses.every(
      (status) =>
        a.totals[status].count === b.totals[status].count &&
        a.totals[status].amount === b.totals[status].amount,
    ) &&
    statementSources.every(
      (source) =>
        a.confirmed[source].count === b.confirmed[source].count &&
        a.confirmed[source].amount === b.confirmed[source].amount,
    )
  );
}

export function sameTotals(a: Statement, b: Statement) {
  return (
    sameGroup(a, b) &&
    (a.additionalNetwork && b.additionalNetwork
      ? sameGroup(a.additionalNetwork, b.additionalNetwork)
      : a.additionalNetwork === b.additionalNetwork)
  );
}

export async function fetchStatement(
  handle: string,
  filters: Filters,
  signal: AbortSignal,
  cursor: string | null = null,
  limit = 25,
): Promise<Statement> {
  const params = new URLSearchParams({ ...filters, limit: String(limit) });
  if (cursor) params.set("cursor", cursor);
  const response = await fetch(`/api/statement?${params}`, {
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  });
  if (response.status === 401 || response.status === 403)
    throw Error("Sign in again to see this statement.");
  if (!response.ok)
    throw Error("Couldn’t load your statement. Try refreshing.");
  const data: Statement = await response.json();
  if (data.handle !== handle)
    throw Error("The signed-in channel changed. Reload Fanfold to continue.");
  if (
    filters.network &&
    (data.additionalNetwork ||
      (data.fiberNetwork ?? "devnet") !== filters.network ||
      data.entries.some(
        (row) => (row.fiberNetwork ?? "devnet") !== filters.network,
      ))
  )
    throw Error("The statement network changed. Refresh and try again.");
  return data;
}

function csvCell(value: string | number | null) {
  if (typeof value === "number") return String(value);
  let text = value ?? "";
  // Treat names as literal labels when a spreadsheet opens the file.
  if (/^\s*[=+@-]/u.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

function csvLine(handle: string, entry: StatementEntry) {
  return [
    networkName(entry.fiberNetwork),
    handle,
    entry.created,
    entry.source,
    entry.title,
    entry.reference,
    entry.status,
    entry.amount,
    entry.status === "paid" ? entry.amount : 0,
    entry.invoice,
    entry.payment,
    entry.hash,
    recipientNode(entry.dedicatedRecipient),
    entry.external ? "Receiver only" : "Sender and receiver",
  ]
    .map(csvCell)
    .join(",");
}

// The API cursor describes a position, not a frozen database snapshot. Start
// with a new first page and refuse an incomplete or inconsistent download.
export async function statementCsv(
  report: Statement,
  filters: Filters,
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void,
) {
  const { csv } = await collectStatementCsv(
    report,
    async (cursor) => {
      signal.throwIfAborted();
      const page = await fetchStatement(
        report.handle,
        filters,
        signal,
        cursor,
        100,
      );
      signal.throwIfAborted();
      return page;
    },
    onProgress,
  );
  return csv;
}

// The browser download collects every page. An assistant can return a bounded
// part, ending on a complete row, and resume after that public payment hash.
export async function collectStatementCsv(
  report: Statement,
  read: (cursor: string | null) => Promise<Statement>,
  onProgress?: (done: number, total: number) => void,
  start: string | null = null,
  maxJsonBytes?: number,
) {
  const rows = [
    "\uFEFFNetwork,Channel,Reserved (ISO 8601),Source,Title,Reference,Status,Reserved (test CKB),Confirmed (test CKB),Invoice,Payment,Payment hash,Recipient node,Confirmation source",
  ];
  const seen = new Set<string>();
  const changed = "Payments changed during export. Refresh and try again.";
  let cursor = start;
  let last: string | null = null;
  const encoder = new TextEncoder();
  let bytes = encoder.encode(JSON.stringify(rows[0] + "\r\n")).length;
  const part = (nextCursor: string | null) => ({
    csv: rows.join("\r\n") + "\r\n",
    rowCount: seen.size,
    nextCursor,
  });
  const { handle } = report;
  const total = countRecords(report);
  if (!total) throw Error("No records to export. Refresh the statement.");
  const remaining = new Map(
    statementGroups(report).map(({ fiberNetwork, totals }) => [
      fiberNetwork,
      structuredClone(totals),
    ]),
  );
  do {
    const page = await read(cursor);
    if (
      handle !== page.handle ||
      !sameTotals(report, page) ||
      !page.entries.length
    )
      throw Error(changed);
    for (const row of page.entries) {
      if (seen.has(row.hash) || row.hash === start) throw Error(changed);
      const group = remaining.get(row.fiberNetwork)?.[row.status];
      if (!group) throw Error(changed);
      group.count -= 1;
      group.amount -= row.amount;
      if (group.count < 0 || group.amount < 0) throw Error(changed);
      const line = csvLine(handle, row);
      if (maxJsonBytes !== undefined) {
        bytes += encoder.encode(JSON.stringify(line + "\r\n")).length - 2;
        if (bytes > maxJsonBytes) {
          if (!last) throw Error("This reservation is too large to share.");
          return part(last);
        }
      }
      seen.add(row.hash);
      last = row.hash;
      rows.push(line);
    }
    onProgress?.(seen.size, total);
    cursor = page.nextCursor;
    if (cursor && (cursor !== last || seen.size >= total)) throw Error(changed);
  } while (cursor);
  if (
    !start &&
    [...remaining.values()].some((totals) =>
      Object.values(totals).some(({ count, amount }) => count || amount),
    )
  )
    throw Error(changed);
  return part(null);
}
