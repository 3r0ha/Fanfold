import type { Receipt } from "./contract.ts";

export const statementSources = ["crowd", "sponsor", "catalog"] as const;
export const statementNetworks = ["devnet", "pudge"] as const;
export type StatementNetwork = (typeof statementNetworks)[number];
export function networkName(network: StatementNetwork = "devnet") {
  return network === "pudge" ? "CKB testnet Pudge" : "local Fiber devnet";
}
export const statementStatuses = [
  "paid",
  "cancelled",
  "pending",
  "held",
  "error",
] as const satisfies readonly Receipt["status"][];
export type StatementSource = (typeof statementSources)[number];
export type StatementStatus = (typeof statementStatuses)[number];

export type StatementEntry = Pick<
  Receipt,
  "hash" | "amount" | "status" | "invoice" | "payment"
> & {
  /** Older reservations predate the public testnet pilot. */
  fiberNetwork?: "pudge";
  /** ISO timestamp of the reservation, not the settlement. */
  created: string;
  source: StatementSource;
  /** Catalog pack ID for a sale, room ID for a show or viewer request. */
  reference: string;
  /** Finished room with a report at #history/<reference>. */
  inHistory?: boolean;
  /** Recipient selected when this particular test payment was reserved. */
  dedicatedRecipient?: boolean;
  /** The sender uses a separate Fiber node. Only the receiver can be observed. */
  external?: true;
  title: string;
};

export type StatementTotal = { count: number; amount: number };
export type StatementSummary = {
  /** One network per summary. Missing means the original local devnet. */
  fiberNetwork?: "pudge";
  /** All matching reservations on this network, even outside the current page. */
  totals: Record<StatementStatus, StatementTotal>;
  /** Confirmed volume across both recipient routes on this network. */
  confirmed: Record<StatementSource, StatementTotal>;
};
export type Statement = StatementSummary & {
  handle: string;
  /** Whether new payments are routed to the channel's dedicated node. */
  dedicatedRecipient?: boolean;
  /** Present only when the selection includes reservations on both networks. */
  additionalNetwork?: StatementSummary;
  entries: StatementEntry[];
  nextCursor: string | null;
};

export function statementGroups(report: Statement): StatementSummary[] {
  return report.additionalNetwork
    ? [report, report.additionalNetwork]
    : [report];
}
