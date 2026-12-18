import { placements } from "../shared/banner.ts";
import {
  names,
  type Kind,
  type Ticket,
  type Channel,
  type RequestInput,
} from "../shared/channel.ts";
import type { Room } from "../shared/contract.ts";
import { moderationIssue, type Policy } from "../shared/moderation.ts";
import { tracks } from "../shared/music.ts";
import { clipTime, clipWindow, parseVideo } from "../shared/video.ts";

export const progress = {
  funding: "Waiting for viewer",
  ready: "Ready to start",
  playing: "On air",
  settling: "Settling",
  paid: "Paid",
  complete: "Complete",
  cancelled: "Cancelled",
};
export type InboxTab = "queue" | "waiting" | "history";
export const queueOrders = {
  oldest: "Oldest first",
  newest: "Newest first",
  amount: "Highest offer",
  duration: "Shortest card",
};
export type QueueOrder = keyof typeof queueOrders;

// An approval invites a hold. Until the viewer acts it leaves the stage open.
export function waiting(t: Ticket) {
  return (
    t.status === "accepted" && t.roomStatus === "funding" && !t.fundingRequested
  );
}
export function active(t: Ticket, currentRoomId?: string) {
  return (
    t.status === "accepted" &&
    ((t.roomStatus === "funding" && !!t.fundingRequested) ||
      t.roomStatus === "ready" ||
      t.roomStatus === "playing" ||
      // Fiber can keep settling after the server has released the stage.
      (t.roomStatus === "settling" && !!t.roomId && t.roomId === currentRoomId))
  );
}
export function stageOccupied(room: Pick<Room, "status" | "ticket"> | null) {
  if (!room || room.ticket) return false;
  return ["funding", "ready", "playing", "settling"].includes(room.status);
}
export function needsStage(t: Ticket) {
  return !!t.trial || t.input.amount === 0;
}
export function ticketTab(
  t: Ticket,
  currentRoomId?: string,
): InboxTab | undefined {
  if (t.status === "pending") return "queue";
  if (waiting(t)) return "waiting";
  if (!active(t, currentRoomId)) return "history";
}
export function status(t: Ticket) {
  if (waiting(t) && t.input.kind === "sponsor") return "Waiting for sponsor";
  if (t.roomStatus === "funding" && t.fundingRequested) return "Holding pledge";
  if (t.status === "accepted")
    return t.roomStatus ? progress[t.roomStatus] : "Accepted";
  // The server exposes expired tickets as rejected with an expiry reason.
  if (t.status === "rejected" && t.reason?.includes("expired"))
    return "Expired";
  return { rejected: "Declined", withdrawn: "Withdrawn", pending: "Pending" }[
    t.status
  ];
}
export function price(t: Ticket) {
  if (t.trial) return "Test · Free";
  return t.input.amount ? `${t.input.amount} test CKB` : "Free";
}

export function requestLabel(t: Ticket) {
  return t.input.kind === "video" && t.input.amount > 0 && !t.trial
    ? "Tip with video request"
    : names[t.input.kind];
}

export function summary(t: Ticket) {
  const { kind, message, source, banner } = t.input;
  if (banner) return `Banner · ${placements[banner.placement].label}`;
  if (kind === "music" && source) {
    const builtIn = tracks.find((item) => item.id === source);
    if (builtIn) return builtIn.title;
    try {
      return new URL(source).hostname;
    } catch {
      return "Audio stream";
    }
  }
  if (kind === "video" && source) {
    try {
      const cue = { ...parseVideo(source), muted: true };
      const { first, last } = clipWindow(cue, t.seconds);
      return `${clipTime(first)}–${clipTime(last)} · ${cue.youtube}`;
    } catch {
      return "YouTube clip";
    }
  }
  if (kind === "mask" && source) return source;
  return message || names[kind];
}

// Mirrors the pending interval in server/queue.ts. The server still owns
// expiry and checks it inside the same transaction as the decision.
const ttl = 30 * 60 * 1000;
export function reviewTime(t: Ticket, now: number) {
  const created = Date.parse(t.created);
  const elapsed = Math.max(0, now - created);
  const minutes = Math.floor(elapsed / 60000);
  const seconds = Math.max(0, Math.ceil((ttl - elapsed) / 1000));
  return {
    expires: created + ttl,
    wait: minutes ? `${minutes}m wait` : "Just in",
    left: seconds ? `${clipTime(seconds)} left` : "Time up",
    soon: seconds <= 300,
    expired: !seconds,
  };
}

export function holdTime(t: Ticket, now: number) {
  if (t.deadline === undefined) return { left: "Waiting", soon: false };
  const seconds = Math.max(0, Math.ceil((t.deadline - now) / 1000));
  return {
    left: seconds ? `${clipTime(seconds)} left` : "Checking…",
    soon: seconds <= 30,
  };
}

export const sharedFilters = {
  all: "All requests",
  priced: "Priced",
  free: "Free",
  tests: "Tests",
};
export const queueFilters = {
  soon: "Due in 5 min",
  blocked: "Blocked",
};
export const historyFilters = {
  settling: "Settling",
  paid: "Paid",
  complete: "Complete",
  cancelled: "Cancelled",
  declined: "Declined",
  expired: "Expired",
  withdrawn: "Withdrawn",
};
export type Filter =
  | keyof typeof sharedFilters
  | keyof typeof queueFilters
  | keyof typeof historyFilters;

function fold(value: string) {
  return value
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .trim()
    .toLowerCase();
}

export function inboxItems(
  tickets: Ticket[],
  options: {
    tab: InboxTab;
    kind: Kind | "all";
    filter: Filter;
    search: string;
    currentRoomId?: string;
    order?: QueueOrder;
    policy?: Policy;
    now: number;
  },
) {
  const { tab, kind, filter, search, policy, now } = options;
  const terms = fold(search).split(/\s+/u).filter(Boolean);
  return tickets
    .filter(
      (t) =>
        ticketTab(t, options.currentRoomId) === tab &&
        (kind === "all" || kind === t.input.kind),
    )
    .sort((a, b) => {
      if (tab === "waiting") {
        const byDeadline = (a.deadline ?? Infinity) - (b.deadline ?? Infinity);
        if (byDeadline) return byDeadline;
      }
      const delta = Date.parse(a.created) - Date.parse(b.created);
      if (tab === "queue") {
        switch (options.order) {
          case "newest":
            return -delta;
          case "amount":
            // Trial amounts exercise the alert design. No payment is offered.
            return (
              (b.trial ? 0 : b.input.amount) - (a.trial ? 0 : a.input.amount) ||
              delta
            );
          case "duration":
            return a.seconds - b.seconds || delta;
        }
      }
      return tab === "history" ? -delta : delta;
    })
    .map((ticket) => ({
      ticket,
      subject: summary(ticket),
      issue:
        tab === "queue" && policy
          ? moderationIssue(policy, ticket.input)
          : undefined,
    }))
    .filter(({ ticket, subject, issue }) => {
      const { name, source, kind, amount, message } = ticket.input;
      if (terms.length) {
        const haystack = fold(
          [
            name,
            source,
            subject,
            names[kind],
            requestLabel(ticket),
            message,
            ticket.input.requireObs ? "Live OBS" : "",
            status(ticket),
            issue,
          ].join(" "),
        );
        if (!terms.every((term) => haystack.includes(term))) return false;
      }
      switch (filter) {
        case "all":
          return true;
        case "soon":
          return tab === "queue" && reviewTime(ticket, now).soon;
        case "blocked":
          return !!issue;
        case "tests":
          return !!ticket.trial;
        case "free":
          return !ticket.trial && !amount;
        case "priced":
          return !ticket.trial && amount > 0;
        default:
          return tab === "history" && status(ticket) === historyFilters[filter];
      }
    });
}

export function canReplay(t: Ticket) {
  return (
    !t.trial &&
    t.status === "accepted" &&
    t.input.kind === "message" &&
    (t.roomStatus === "complete" || t.roomStatus === "paid")
  );
}

// Only the public page and the fields consumed by review_queue leave
// the inbox. Never spread a ticket or the host's private banner note.
export function queueExport(channel: Channel, tickets: Ticket[]) {
  const requests = tickets
    .filter(
      (t) => t.handle === channel.handle && t.status === "pending" && !t.trial,
    )
    .sort((a, b) => Date.parse(a.created) - Date.parse(b.created));
  const input = requests.map(({ input }: Ticket): RequestInput => {
    const { name, kind, message, amount, source, banner, requireObs } = input;
    return {
      name,
      kind,
      amount,
      message: banner ? "" : message,
      ...(source && { source }),
      ...(banner && {
        banner: { asset: banner.asset, placement: banner.placement },
      }),
      ...(requireObs && { requireObs }),
    };
  });
  return {
    page: channel.page,
    input,
    quotedSeconds: requests.map((t) => t.seconds),
  };
}
