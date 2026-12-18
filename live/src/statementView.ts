import type { Statement, StatementEntry } from "../shared/statement.ts";
import { countRecords, fetchStatement, sameTotals } from "./statementData.ts";

export function paymentExplanation({
  status,
  source,
  external,
}: StatementEntry) {
  if (external) {
    switch (status) {
      case "paid":
        return "The recipient confirmed this payment. Only the sender can check their external wallet.";
      case "held":
        return "The recipient reports a hold. Payment depends on the show meeting its playback requirements.";
      case "pending":
        return "Waiting for the recipient to confirm the invoice. Refresh the statement to check again.";
      case "cancelled":
        return "The recipient recorded no payment. The sender can check the original wallet for the final status.";
      case "error":
        return "Fanfold couldn’t verify the receiving invoice and will keep checking. If this persists, give the payment hash to the operator.";
    }
  }
  const sale = source === "catalog";
  switch (status) {
    case "paid":
      return sale
        ? "Both sides confirmed this component sale. It counts toward catalog sales."
        : "Both sides confirmed this payment. It counts toward the channel total.";
    case "held":
      return sale
        ? "The buyer’s test CKB are reserved. Fanfold checks the order automatically. No show is required."
        : "The test CKB are reserved. Payment depends on the show meeting its playback requirements.";
    case "pending":
      return "Fanfold is checking the payment. Refresh the statement for the latest result.";
    case "cancelled":
      return sale
        ? "This order ended without a payment. A later purchase will have its own receipt."
        : "This reservation ended without a payment.";
    case "error":
      return "Fanfold couldn’t verify the outcome and will keep checking. If this persists, give the payment hash to the operator.";
  }
}

// A receipt may predate the selected period or be outside the current page.
// Compare the pasted hash locally. Only the server’s own cursor goes online.
export async function findPayment(
  handle: string,
  value: string,
  signal: AbortSignal,
  onProgress: (read: number, total: number) => void,
): Promise<StatementEntry | null> {
  const hash = value.trim().toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(hash))
    throw Error("Paste the full payment hash from the receipt, including 0x.");
  const filters = { days: "all", status: "all", source: "all" } as const;
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
  let first: Statement | undefined;
  let cursor: string | null = null;
  const seen = new Set<string>();
  const changed = "The statement changed during the search. Please try again.";
  do {
    timeout.throwIfAborted();
    const page = await fetchStatement(handle, filters, timeout, cursor, 100);
    timeout.throwIfAborted();
    first ??= page;
    const count = countRecords(first);
    if (!sameTotals(first, page)) throw Error(changed);
    for (const item of page.entries) {
      if (seen.has(item.hash)) throw Error(changed);
      seen.add(item.hash);
    }
    cursor = page.nextCursor;
    if (
      seen.size > count ||
      (cursor === null && seen.size !== count) ||
      (cursor !== null &&
        (cursor !== page.entries.at(-1)?.hash || seen.size >= count))
    )
      throw Error(changed);
    const match = page.entries.find((item) => item.hash === hash);
    if (match) return match;
    onProgress(seen.size, count);
  } while (cursor);
  return null;
}
