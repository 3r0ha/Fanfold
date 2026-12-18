import {
  priceOf,
  type Campaign,
  type Deal,
  type PartnerBoard,
} from "./partners.ts";

export type DeskRole = "creator" | "sponsor";

// The count is for incoming messages. Replies by this account can be
// interleaved, so a plain slice(-unread) could hide part of the discussion.
export function messageWindow(
  deal: Pick<Deal, "messages" | "unreadMessages">,
  actor: string,
  keepFrom = Infinity,
) {
  const messages = deal.messages ?? [];
  let first = messages.length;
  let unread = deal.unreadMessages ?? 0;
  while (first && unread > 0) {
    first--;
    if (messages[first].by !== actor) unread--;
  }
  const start = Math.max(0, Math.min(keepFrom, first, messages.length - 2));
  return {
    earlier: messages.slice(0, start),
    recent: messages.slice(start),
    unreadFrom: first - start,
  };
}
export type DeskFilter =
  "all" | "needs" | "unread" | "active" | "closed" | "reports";

const stage = (
  label: string,
  priority: "now" | "reply" | "waiting" | "closed",
) => ({
  label,
  needsMe: priority === "now" || priority === "reply",
  urgent: priority === "now",
  closed: priority === "closed",
});

function outcome(deal: Deal) {
  const ticket = deal.ticket;
  const amount = priceOf(deal).amount;
  const matches =
    ticket?.status === "accepted" &&
    ticket.handle === deal.creator &&
    ticket.input.kind === "sponsor" &&
    ticket.input.amount === amount &&
    !ticket.trial;
  const paid =
    matches &&
    ticket.roomStatus === "paid" &&
    ticket.receipt?.status === "paid" &&
    ticket.receipt.amount === amount &&
    !!ticket.receipt.hash.trim();
  const held =
    matches &&
    (ticket.roomStatus === "ready" || ticket.roomStatus === "playing");
  return { amount, paid, held };
}

export function deskStatus(
  deal: Deal,
  actor: string | null,
  now: number,
  campaign?: Campaign,
  payments = true,
) {
  if (actor !== deal.creator && actor !== deal.sponsor)
    return stage("Unavailable", "closed");
  const status = dealStage(deal, actor, now, campaign, payments);
  return deal.unreadMessages ? { ...status, needsMe: true } : status;
}

function dealStage(
  deal: Deal,
  actor: string,
  now: number,
  campaign: Campaign | undefined,
  payments: boolean,
) {
  const creator = actor === deal.creator;
  const offer = priceOf(deal);
  const offline = !!offer.amount && !payments;
  if (
    (deal.status === "booked" || deal.status === "negotiating") &&
    campaign &&
    Date.parse(campaign.endsAt) <= now
  )
    return stage("Booking expired", "closed");
  switch (deal.status) {
    case "declined":
      return stage("Declined", "closed");
    case "cancelled":
      return stage("Cancelled", "closed");
    case "expired":
      return stage("Expired", "closed");
    case "withdrawn":
      return stage("Withdrawn", "closed");
    case "negotiating":
      if (campaign?.closed) return stage("Brief closed", "closed");
      if (campaign?.remaining === 0)
        return stage("All spots reserved", "waiting");
      if (offline) return stage("Payments offline", "waiting");
      if (deal.proposedTime && deal.proposedTime.by !== actor)
        return stage(
          offer.by === actor ? "Review time" : "Review offer and time",
          "reply",
        );
      if (offer.by === actor) return stage("Awaiting reply", "waiting");
      return stage(
        deal.offers.length > 1 ? "Review counteroffer" : "Review offer",
        "reply",
      );
    case "booked":
      if (deal.proposedTime)
        return deal.proposedTime.by === actor
          ? stage("Time proposed", "waiting")
          : stage("Review time", "reply");
      if (offline) return stage("Payments offline", "waiting");
      if (readyUntil(deal, now))
        return creator
          ? stage("Sponsor ready", "now")
          : stage("Ready to fund", "waiting");
      if (deal.scheduledAt && Date.parse(deal.scheduledAt) > now)
        return stage("Scheduled", "waiting");
      return creator
        ? stage("Prepare spot", "reply")
        : stage("Awaiting creator", "waiting");
  }
  const ticket = deal.ticket;
  if (!ticket) return stage("Checking booking", "waiting");
  if (
    ticket.status === "withdrawn" ||
    ticket.status === "rejected" ||
    ticket.roomStatus === "cancelled"
  )
    return stage("Cancelled", "closed");
  switch (ticket.roomStatus) {
    case "funding":
      if (ticket.deadline === undefined || ticket.deadline <= now)
        return stage("Checking funding", "waiting");
      if (offline) return stage("Payments offline", "waiting");
      if (creator) return stage("Awaiting sponsor", "waiting");
      if (ticket.fundingRequested)
        return ticket.externalPayer
          ? stage("Check invoice", "now")
          : stage("Checking hold", "waiting");
      if (ticket.stageBusy) return stage("Stage busy", "waiting");
      return stage(
        ticket.externalPayer ? "Get invoice" : "Confirm hold",
        "now",
      );
    case "ready":
      return creator
        ? stage("Run spot", "now")
        : stage("Ready to show", "waiting");
    case "playing":
      return stage("Spot playing", "waiting");
    case "settling":
      return stage("Checking payment", "waiting");
    case "paid":
      return stage(
        outcome(deal).paid ? "Paid" : "Payment unverified",
        "closed",
      );
    case "complete":
      return stage(offer.amount ? "Payment unverified" : "Finished", "closed");
    default:
      return stage("Checking booking", "waiting");
  }
}

export function readyUntil(deal: Deal, now: number) {
  const until = timestamp(deal.sponsorReadyUntil);
  return until &&
    until > now &&
    deal.status === "booked" &&
    !deal.proposedTime &&
    priceOf(deal).amount
    ? until
    : undefined;
}

function timestamp(iso?: string) {
  const value = iso && Date.parse(iso);
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

export type DeskRow = {
  deal: Deal;
  campaign: Campaign;
  role: DeskRole;
  scheduled?: number;
  proposed?: number;
  deadline?: number;
  readyUntil?: number;
  report: boolean;
} & ReturnType<typeof deskStatus>;

export function deskRows(
  board: PartnerBoard,
  now: number,
  deals: Deal[] = board.deals,
) {
  const campaigns = new Map(
    board.campaigns.map((campaign) => [campaign.id, campaign]),
  );
  const rows: DeskRow[] = [];
  for (const deal of deals) {
    const campaign = campaigns.get(deal.campaignId);
    if (
      !board.actor ||
      !campaign ||
      campaign.sponsor !== deal.sponsor ||
      (deal.creator !== board.actor && deal.sponsor !== board.actor)
    )
      continue;
    const payments =
      board.payments && campaign.fiberNetwork === board.fiberNetwork;
    const state = deskStatus(deal, board.actor, now, campaign, payments);
    const ticket = deal.ticket;
    const pending = deal.status === "booked" || deal.status === "negotiating";
    const funding =
      deal.status === "started" && ticket?.roomStatus === "funding";
    rows.push({
      deal,
      campaign,
      ...state,
      role: deal.creator === board.actor ? "creator" : "sponsor",
      deadline: state.closed
        ? undefined
        : pending
          ? timestamp(campaign.endsAt)
          : funding
            ? ticket.deadline
            : undefined,
      scheduled: timestamp(deal.scheduledAt),
      readyUntil: !state.closed && payments ? readyUntil(deal, now) : undefined,
      proposed:
        pending && !state.closed ? timestamp(deal.proposedTime?.at) : undefined,
      report:
        state.closed &&
        deal.status === "started" &&
        ticket?.handle === deal.creator &&
        !!ticket.report,
    });
  }
  return rows.sort(
    (a, b) =>
      Number(b.urgent) - Number(a.urgent) ||
      Number(b.needsMe) - Number(a.needsMe) ||
      Number(a.closed) - Number(b.closed) ||
      (a.deadline ?? Infinity) - (b.deadline ?? Infinity) ||
      Date.parse(b.deal.updatedAt) - Date.parse(a.deal.updatedAt) ||
      a.deal.id.localeCompare(b.deal.id),
  );
}

export function deskBalance(rows: DeskRow[]) {
  const receipts = new Set<string>();
  const totals = { agreed: 0, held: 0, paid: 0 };
  for (const { deal, closed } of rows) {
    const { ticket } = deal;
    const { amount, held, paid } = outcome(deal);
    if (deal.status === "booked" && !closed) totals.agreed += amount;
    if (
      deal.status !== "started" ||
      ticket?.status !== "accepted" ||
      ticket.roomStatus === "cancelled" ||
      ticket.trial
    )
      continue;
    totals.agreed += amount;
    if (held) totals.held += amount;
    if (paid && ticket.receipt && !receipts.has(ticket.receipt.hash)) {
      totals.paid += amount;
      receipts.add(ticket.receipt.hash);
    }
  }
  return totals;
}

export function matchesFilter(row: DeskRow, filter: DeskFilter) {
  switch (filter) {
    case "needs":
      return row.needsMe;
    case "unread":
      return !!row.deal.unreadMessages;
    case "active":
      return !row.closed;
    case "closed":
      return row.closed;
    case "reports":
      return row.report;
    case "all":
      return true;
  }
}

// A repeat order starts a separate invitation at the latest quoted price.
// Never fall back to publishing publicly if the creator left the directory.
export function repeatInvitation(
  board: PartnerBoard,
  deal: Deal,
  campaign: Campaign,
  now: number,
) {
  if (
    !board.actor ||
    deal.sponsor !== board.actor ||
    campaign.sponsor !== board.actor ||
    campaign.id !== deal.campaignId ||
    (campaign.target && campaign.target !== deal.creator) ||
    !deskStatus(deal, board.actor, now, campaign).closed
  )
    return;
  const target = board.creators.find(
    (c) => c.handle === deal.creator && c.listed,
  );
  if (!target) return;
  return {
    target,
    repeat: {
      ...campaign,
      target: target.handle,
      slots: 1,
      amount: priceOf(deal).amount,
    },
  };
}

// Only mutually confirmed times belong on the agenda. A pending change
// leaves the current time in place until the other side agrees.
export function agenda(rows: DeskRow[]) {
  return rows
    .filter(
      (row): row is DeskRow & { scheduled: number } =>
        !row.closed &&
        row.scheduled !== undefined &&
        (row.deal.status === "booked" || row.deal.status === "started"),
    )
    .sort((a, b) => a.scheduled - b.scheduled);
}
