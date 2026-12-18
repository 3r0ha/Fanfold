import type { Ticket } from "./channel.ts";

export function finished(ticket: Ticket) {
  return (
    ticket.status === "withdrawn" ||
    ticket.status === "rejected" ||
    ["paid", "complete", "cancelled"].includes(ticket.roomStatus ?? "")
  );
}

export function needsHold(ticket: Ticket) {
  return (
    ticket.status === "accepted" &&
    ticket.roomStatus === "funding" &&
    !ticket.fundingRequested &&
    ticket.input.amount > 0
  );
}

// The server projects this receipt only after reconciling the room and
// payment records. A paid room label alone cannot confirm the amount.
export function verified(ticket: Ticket) {
  const proof = ticket.receipt;
  return (
    ticket.roomStatus === "paid" &&
    proof?.status === "paid" &&
    typeof proof.hash === "string" &&
    proof.hash.trim().length > 0 &&
    proof.amount === ticket.input.amount
  );
}
