import type { Ticket } from "../shared/channel.ts";
import { finished, needsHold, verified } from "./receiptLinks.ts";

type Step = "Review" | "Hold" | "Show" | "Receipt";
type Message = {
  title: string;
  detail: string;
  step?: Step;
};

export function receiptClockOffset(serverDate: string | null, now: number) {
  const delta = Date.parse(serverDate ?? "") - now;
  return Math.abs(delta) > 5000 ? delta : 0;
}

export function timeLeft(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export const devnetRequirement =
  "You need a Fiber node on this same private devnet. Testnet and mainnet won’t work.";

// GET /tickets/:id may omit the address while the invoice is being created
// or after the receiver saw it. Neither case allows a second funding request.
export function invoicePending(ticket: Ticket) {
  return (
    ticket.externalPayer === true &&
    ticket.input.amount > 0 &&
    !ticket.trial &&
    ticket.status === "accepted" &&
    ticket.roomStatus === "funding" &&
    !!ticket.fundingRequested
  );
}

// Only review has a fixed client-side window. The host can approve while
// the viewer is away, so never start a fresh three minutes on page load.
export function receiptDeadline(ticket: Ticket) {
  const end =
    ticket.status === "pending"
      ? Date.parse(ticket.created) + 30 * 60_000
      : needsHold(ticket) || invoicePending(ticket)
        ? ticket.deadline
        : undefined;
  return end !== undefined && Number.isFinite(end) ? end : undefined;
}

function message(
  t: Ticket,
  thanks: string,
  checking: boolean,
  payments: boolean,
  unmatched: boolean,
  external: boolean,
  invoiceOpen: boolean,
): Message {
  const priced = !!t.input.amount && !t.trial;
  const videoTip = priced && t.input.kind === "video";
  if (t.status === "rejected") {
    const expired = t.reason?.includes("expired");
    return {
      title: expired ? "Request expired" : "Request declined",
      detail:
        (expired
          ? "The host didn’t respond in 30 minutes."
          : "The host declined this request.") +
        (priced ? " No funds were reserved." : ""),
    };
  }
  if (t.status === "withdrawn")
    return {
      title: "Request withdrawn",
      detail: priced
        ? "You cancelled before placing a hold. Nothing was charged."
        : "This request is out of the queue.",
    };
  if (checking)
    return {
      title: "Checking status…",
      detail: "Wait for the latest update before sending anything else.",
      step: t.status === "pending" ? "Review" : "Hold",
    };
  if (t.status === "pending")
    return {
      title: thanks,
      detail: external
        ? `Keep this page open. After approval, you’ll have 3 minutes to request and pay the invoice. ${devnetRequirement}`
        : priced
          ? "Keep this page open. Once the host approves, you’ll have 3 minutes to confirm. Nothing is held yet."
          : "The host will review your free request. This page updates automatically.",
      step: "Review",
    };
  if (unmatched)
    return {
      title: "Payment unverified",
      detail:
        "The receipt doesn’t match this request. Ask the host to check before trying again.",
    };
  if (!priced && t.input.kind === "video" && t.videoStopped)
    return {
      title: "Clip stopped",
      detail: "The host stopped the clip. This video request was free.",
    };
  switch (t.roomStatus) {
    case "funding":
      if (external && t.fundingRequested)
        return {
          title: invoiceOpen ? "Your Fiber invoice" : "Checking invoice…",
          detail: invoiceOpen
            ? "Use this invoice once. If you already sent payment, wait for Received. This page updates automatically."
            : "Keep this page open while Fiber checks the invoice. If you already sent payment, don’t pay again.",
          step: "Hold",
        };
      if (t.fundingRequested)
        return {
          title: "Placing your hold",
          detail:
            "Fiber is checking the reservation. Wait here for the result. To cancel, contact the host.",
          step: "Hold",
        };
      if (!payments)
        return {
          title: "Test payments are offline",
          detail: "No hold was placed. Withdraw now or let the request expire.",
          step: "Hold",
        };
      if (t.stageBusy)
        return {
          title: "The stage is busy",
          detail: external
            ? "When the stage clears, request and pay the invoice before the timer ends."
            : "Nothing is held. When the stage clears, choose Confirm hold before the timer ends.",
          step: "Hold",
        };
      return {
        title: "The host accepted",
        detail: external
          ? "Get the invoice, then pay it from your own node before the timer ends. Requesting the invoice sends no funds."
          : "Confirm the hold to reserve your spot. If time runs out, nothing is charged.",
        step: "Hold",
      };
    case "ready":
      if (videoTip)
        return {
          title: "Ready to show your tip",
          detail: external
            ? "The receiving node reports a hold. The streamer can now show your alert. No further payment is needed."
            : "Your test funds are on hold. The streamer can now show your alert and choose whether to play the video.",
          step: "Show",
        };
      return {
        title: external ? "Received · Ready to play" : "Ready to play",
        detail: external
          ? "The receiving node reports a hold. The host can now start the show. No further payment is needed."
          : priced
            ? "Test funds are on hold. The host can now start the show."
            : "Waiting for the host to start your free request.",
        step: "Show",
      };
    case "playing":
      if (videoTip)
        return {
          title: "Tip alert started",
          detail: "Your tip depends on how long the alert is visible.",
          step: "Show",
        };
      if (priced && t.input.kind === "mask")
        return {
          title: "Mask request in progress",
          detail:
            "The host’s browser reports visible card time. Mask camera reports when the mask appears on a face.",
          step: "Show",
        };
      return {
        title:
          t.input.kind === "video" || t.input.kind === "mask"
            ? "Show started"
            : "Playing now",
        detail:
          t.input.kind === "video" || t.input.kind === "mask"
            ? "The scene started. We can’t confirm what appeared on stream."
            : t.interactive
              ? "Join the round to take part. Return here for the result."
              : priced
                ? "Your hold stays in place while the show runs."
                : "The host started your request.",
        step: "Show",
      };
    case "settling":
      if (t.reason)
        return {
          title: "Cancellation in progress",
          detail: t.reason + " Wait for Fiber to confirm the final status.",
        };
      return {
        title: videoTip ? "Confirming tip" : "Checking playback",
        detail:
          "Fiber is confirming the outcome. Your receipt will update here.",
        step: "Receipt",
      };
    case "cancelled":
      if (t.reason === "Funding timed out." && priced && !t.fundingRequested)
        return {
          title: "Confirmation expired",
          detail: "The 3-minute window closed. No test funds were reserved.",
        };
      if (external)
        return {
          title: "Round cancelled",
          detail:
            (t.reason ? t.reason + " " : "") +
            "The receiver collected no payment. Fanfold can’t see the independent sender’s status. Check your node to verify the release.",
        };
      return {
        title: "Round cancelled",
        detail:
          (t.reason || "This request did not complete.") +
          (priced ? " No payment was collected." : ""),
      };
    case "paid":
      return {
        title: videoTip ? "Tip confirmed" : "Played and paid",
        detail: external
          ? "The receiving node confirmed payment. This receipt covers the receiver only. Fanfold can’t see the independent sender’s status."
          : t.report
            ? "Fiber confirmed the test payment. The report below includes the payment hash."
            : "Fiber confirmed the test payment.",
        step: "Receipt",
      };
    case "complete":
      return {
        title: "Show finished",
        detail:
          t.input.kind === "video" || t.input.kind === "mask"
            ? "The scene ended. We can’t confirm what appeared on stream."
            : "Thanks for joining in.",
        step: "Receipt",
      };
    default:
      return {
        title: "Request accepted",
        detail: "Waiting for the round. This page updates automatically.",
      };
  }
}

export function receiptProgress(
  ticket: Ticket,
  thanks: string,
  serverNow: number,
  payments: boolean,
  externalBeforeApproval = false,
) {
  const deadline = receiptDeadline(ticket);
  const remaining =
    deadline === undefined
      ? undefined
      : Math.max(0, Math.ceil((deadline - serverNow) / 1000));
  const pending = ticket.status === "pending";
  const priced = ticket.input.amount > 0 && !ticket.trial;
  const external =
    priced &&
    (ticket.externalPayer === true || (pending && externalBeforeApproval));
  const awaiting = priced && needsHold(ticket);
  const invoicing = invoicePending(ticket);
  const checking = (pending || awaiting || invoicing) && !remaining;
  const invoiceOpen =
    invoicing &&
    !checking &&
    payments &&
    !!ticket.externalInvoice?.address.trim() &&
    !!ticket.externalInvoice.hash;
  const paid = verified(ticket);
  const unmatched =
    (ticket.roomStatus === "paid" && !paid) ||
    (ticket.roomStatus === "complete" && priced);
  const state = message(
    ticket,
    thanks,
    checking,
    payments,
    unmatched,
    external,
    invoiceOpen,
  );
  if (ticket.input.kind === "video") {
    // A host's choice says nothing about autoplay, embedding or watch time.
    if (ticket.videoStopped && priced)
      state.detail += " The host stopped the clip.";
    else if (!ticket.videoStopped && ticket.videoChoice === "alert-only")
      state.detail += " The host chose the alert without the clip.";
    else if (!ticket.videoStopped && ticket.videoChoice === "with-clip")
      state.detail += " The host selected your clip. Playback isn’t tracked.";
  }
  const steps: Step[] = priced
    ? ["Review", "Hold", "Show", "Receipt"]
    : ["Review", "Show", "Receipt"];
  return {
    ...state,
    checking,
    external,
    invoicing,
    invoiceOpen,
    fundingLabel:
      awaiting && !checking && payments
        ? external
          ? "Get Fiber invoice"
          : "Confirm hold"
        : undefined,
    clockLabel: pending
      ? "Review expires in"
      : external
        ? "Time to pay"
        : "Time to confirm",
    steps: state.step ? steps : [],
    amountLabel: paid
      ? "Paid"
      : priced && ["ready", "playing"].includes(ticket.roomStatus ?? "")
        ? "On hold"
        : priced
          ? "Requested"
          : undefined,
    remaining,
    awaiting,
    canFund: awaiting && !checking && !ticket.stageBusy && payments,
    canWithdraw: (pending || awaiting) && !checking,
    canRepeat: finished(ticket) && !unmatched,
  };
}

// Keep the full receipt and history in agreement between server updates.
// The open receipt has its own countdown, so the badge counts other requests.
export function historyProgress(
  tickets: Ticket[],
  active: string | undefined,
  serverNow: number,
  payments: boolean,
) {
  let count = 0;
  let toConfirm = 0;
  let invoices = 0;
  let soonest: number | undefined;
  const rows = tickets.map((ticket) => {
    const { awaiting, remaining, canFund, checking, external, invoicing } =
      receiptProgress(ticket, "", serverNow, payments);
    const checkInvoice = invoicing && !checking && payments;
    if (ticket.id !== active && !finished(ticket)) {
      count++;
      if ((canFund || checkInvoice) && remaining) {
        if (external) invoices++;
        else toConfirm++;
        soonest = Math.min(soonest ?? Infinity, remaining);
      }
    }
    const notice = checking
      ? "Checking"
      : awaiting || invoicing
        ? !payments
          ? "Payments offline"
          : invoicing
            ? "Check invoice"
            : ticket.stageBusy
              ? "Stage busy"
              : external
                ? "Get invoice"
                : "Confirm hold"
        : undefined;
    return {
      ticket,
      notice,
      canFund,
      checkInvoice,
      countdown:
        (awaiting || invoicing) && remaining ? timeLeft(remaining) : undefined,
    };
  });
  if (rows.some((row) => row.checkInvoice)) {
    const due = (row: (typeof rows)[number]) =>
      row.canFund || row.checkInvoice
        ? (row.ticket.deadline ?? Infinity)
        : Infinity;
    rows.sort((a, b) => due(a) - due(b));
  }
  return {
    rows,
    count,
    toConfirm,
    invoices,
    next: soonest && timeLeft(soonest),
  };
}
