import { z } from "zod";
import { linkReceipt, receiptRoute } from "../src/receiptLinks.ts";
import { needsHold, verified } from "./receipt.ts";
import {
  bannerTiming,
  playbackReport,
  requiredMs,
} from "../src/sponsorReport.ts";
import { isTip, alertSettings } from "./alerts.ts";
import { operation, type Approval, type CallApi } from "./assistOperation.ts";
import { placements } from "./banner.ts";
import { buildRequest } from "./buildRequest.ts";
import {
  checkRequest,
  Handle,
  names,
  RequestSchema,
  type Channel,
  type RequestInput,
  type Ticket,
} from "./channel.ts";
import { tracks } from "./music.ts";
import { parseVideo } from "./video.ts";
import type { EffectKind } from "./contract.ts";
import { witnessLabel, witnessNote } from "./roundReport.ts";
import {
  effectFacts,
  effectTerms,
  measuredEffects,
  possibleEffects,
  videoTerms,
} from "./effectReport.ts";

const request = z.strictObject({
  handle: Handle,
  revision: z.int().positive().describe("Current revision from get_page."),
  input: RequestSchema.describe(
    "Use message for donations or video for a donation with a YouTube link in source and an optional note in message. Enter the exact test CKB amount, including zero for free offers. Use public media only. For a sponsor banner the message is a private note to the host. Leave it empty to omit it.",
  ),
});
const selection = z.strictObject({
  handle: Handle,
  ticketId: z
    .uuidv4()
    .toLowerCase()
    .describe("Request ID from send_request or my_requests."),
});
type Selection = z.infer<typeof selection>;
type Facts = NonNullable<Approval["facts"]>;

function price(amount: number) {
  return amount ? `${amount} test CKB` : "Free";
}

function terms(input: RequestInput, seconds: number, kinds: EffectKind[] = []) {
  const duration = `${requiredMs(seconds) / 1000}s`;
  const conditions = [
    `The final scene must be visible in the host preview or browser overlay for at least ${duration} (75%).`,
  ];
  if (input.kind === "music")
    conditions.push(`Audio must also play for at least ${duration}.`);
  if (input.kind === "video") conditions.push(videoTerms);
  conditions.push(...effectTerms(input.kind === "mask" ? ["mask"] : kinds));
  if (input.banner) conditions.push(bannerTiming);
  if (input.requireObs)
    conditions.push(`OBS must report streaming for at least ${duration}.`);
  if (input.requireWitness)
    conditions.push(
      `The banner must also match for at least ${duration} in the operator’s video feed.`,
      witnessNote,
    );
  conditions.push("A shorter showing releases the hold.");
  return conditions.join(" ");
}

// Keep only the video ID and timestamps, as in the viewer form.
function clip(source: string, seconds: number) {
  const { youtube, start, end = start + seconds } = parseVideo(source);
  if (end - start > seconds)
    throw Error(`Choose a clip up to ${seconds} seconds long.`);
  return `https://youtu.be/${youtube}?start=${start}&end=${end}`;
}

// Never pass a raw ticket back to the assistant. The host note and any
// query or path on a stream URL stay in the browser.
function content({
  banner,
  message,
  source,
  kind,
  requireObs,
  requireWitness,
}: RequestInput) {
  if (banner)
    return {
      banner,
      requireObs: !!requireObs,
      ...(requireWitness && { requireWitness }),
    };
  if (kind === "music" && source && !tracks.some((t) => t.id === source))
    return { message, audioHost: new URL(source).host };
  if (kind === "video" && source) return { message, video: parseVideo(source) };
  return { message, source, requireObs: !!requireObs };
}

function details(input: RequestInput, seconds: number, draft = false): Facts {
  const { kind, name, amount, message, source, banner } = input;
  const facts: Facts = [
    ["Request", names[kind]],
    [kind === "sponsor" ? "Brand" : "Display name", name],
    ["Offer", price(amount)],
    [kind === "video" ? "Viewer alert" : "Final scene", `${seconds}s`],
  ];
  if (message && (!banner || draft))
    facts.push([banner ? "Private note for host" : "Message", message]);
  if (source) {
    const media = content(input);
    if (!draft && "audioHost" in media && media.audioHost)
      facts.push(["Audio host", media.audioHost]);
    else facts.push(["Source", source]);
  }
  if (banner)
    facts.push(
      ["Banner", placements[banner.placement].label],
      ["Image ID", banner.asset],
    );
  if (kind === "sponsor" && amount)
    facts.push(["Live OBS stream", input.requireObs ? "Required" : "Optional"]);
  if (input.requireWitness) facts.push(["Operator video check", "Required"]);
  return facts;
}

function artwork(input: RequestInput) {
  return input.banner ? `/api/media/${input.banner.asset}` : undefined;
}

const invoiceStep =
  "Open the receipt in the original browser under My requests. Check the invoice there and authorize payment on a separate node on the same private Fiber devnet. Keep the invoice out of chat.";

function payerInfo(ticket: Ticket) {
  if (!ticket.externalPayer || !ticket.input.amount || ticket.trial) return {};
  return {
    externalPayer: true,
    ...(ticket.roomStatus === "funding" &&
      ticket.fundingRequested && { next: invoiceStep }),
  };
}

// Only create a local receipt bookmark after the request has been saved.
// The ticket ID itself must never appear in a link.
function bookmark(ticket: Ticket, next: NonNullable<Approval["next"]>) {
  const marker = typeof window !== "undefined" && linkReceipt(ticket);
  if (marker) {
    next.href = receiptRoute(ticket.handle, marker);
    next.label = "Open receipt";
  }
}

function saved(ticket: Ticket, next: NonNullable<Approval["next"]>) {
  bookmark(ticket, next);
  const {
    handle,
    id,
    status,
    input,
    roomId,
    roomStatus,
    deadline,
    fundingRequested,
  } = ticket;
  return {
    handle,
    ticketId: id,
    status,
    amount: input.amount,
    roomId,
    roomStatus,
    deadline,
    fundingRequested: !!fundingRequested,
    ...payerInfo(ticket),
  };
}

async function checkPayments(api: CallApi) {
  const config = await api<{
    payments: boolean;
    viewerPayer?: "shared" | "external";
  }>("config");
  if (config.payments !== true) throw Error("Test payments are offline.");
  return config.viewerPayer === "external";
}

function checkTicket(ticket: Ticket, { handle, ticketId }: Selection) {
  if (ticket.handle !== handle || ticket.id !== ticketId || ticket.trial)
    throw Error(
      "This request does not match the selected channel and browser.",
    );
  // The invoice is private to the receipt page, including its unpaid hash.
  const { externalInvoice: _invoice, ...safe } = ticket;
  return { ...safe, input: RequestSchema.parse(ticket.input) };
}

function summary(t: Ticket) {
  return {
    ticketId: t.id,
    handle: t.handle,
    kind: t.input.kind,
    name: t.input.name,
    amount: t.input.amount,
    seconds: t.seconds,
    created: t.created,
    status: t.status,
    roomId: t.roomId,
    roomStatus: t.roomStatus,
    fundingRequested: !!t.fundingRequested,
    stageBusy: !!t.stageBusy,
    deadline: t.deadline,
    ...payerInfo(t),
    ...(t.roomStatus === "paid" && {
      settlement: verified(t) ? "paid" : "unverified",
    }),
  };
}

function compose(send: boolean) {
  return operation(request, {
    role: "guest",
    description: send
      ? "Send one donation, music request, tip with a YouTube request, mask, challenge (including a wheel) or sponsor spot for host review. Use the reviewed revision and amount. A paid request needs a separate fund_request after acceptance."
      : "Check a viewer or sponsor request against the live channel. Return playback conditions, including any mask or wheel, and planned speech without submitting or placing a hold.",
    async review({ handle, revision, input }, api) {
      async function quote() {
        const channel = await api<Channel>(`channel/${handle}`);
        if (channel.handle !== handle || channel.revision !== revision)
          throw Error("The page changed. Check the latest revision and offer.");
        const { page } = channel;
        if (page.paused) throw Error("The host has paused new requests.");
        const offer = checkRequest(page, input);
        const externalPayer = input.amount > 0 && (await checkPayments(api));
        return { page, offer, externalPayer };
      }
      const { page, offer, externalPayer } = await quote();
      const snapshot = JSON.stringify(page);
      const { seconds } = offer;
      if (input.kind === "video" && input.source)
        input.source = clip(input.source, seconds);
      const id = crypto.randomUUID();
      const scenario = buildRequest(
        { id, handle, input, seconds, created: "", status: "pending" },
        page,
      );
      const facts = details(input, seconds, true);
      facts.push(
        ["Page revision", String(revision)],
        ["Menu item", offer.label],
      );
      if (page.rules) facts.push(["Channel rules", page.rules]);
      if (input.kind === "challenge" && page.challenge)
        facts.push(["Challenge", page.challenge.name]);
      const speech = scenario.stages.find(
        (s) => s.mode === "win",
      )?.announcement;
      const showAmount = alertSettings(page).showAmount;
      if (isTip(input.kind)) {
        facts.push(["Voice", speech?.text ?? "Off"]);
        if (input.amount)
          facts.push(["Amount on card", showAmount ? "Visible" : "Hidden"]);
      }
      const settlement = input.amount
        ? terms(input, seconds, possibleEffects(scenario))
        : undefined;
      if (settlement) facts.push(["For settlement", settlement]);
      if (externalPayer) facts.push(["Payment after acceptance", invoiceStep]);
      const next = { label: "Open donation page", href: receiptRoute(handle) };
      return {
        title: send
          ? `Send a request to @${handle}?`
          : `Check a request for @${handle}?`,
        detail: send
          ? (input.banner
              ? "The host receives your brand, banner and private note. The artwork can appear on stream."
              : "The host will review this request. Your name and content may appear on stream.") +
            (input.amount
              ? externalPayer
                ? " Nothing is charged now. After acceptance you have three minutes to request and pay the invoice."
                : " No hold yet. After acceptance you have three minutes to confirm a test hold."
              : "") +
            " The assistant receives the request ID, amount and status."
          : "Share this quote and public content with the assistant. Nothing goes to the host and no funds are held.",
        facts,
        image: artwork(input),
        next,
        confirm: send ? "Send request" : "Share quote",
        async run() {
          if (!send)
            return {
              submitted: false,
              handle,
              revision,
              seconds,
              kind: input.kind,
              name: input.name,
              amount: input.amount,
              ...content(input),
              ...(isTip(input.kind) && {
                announcement: speech ?? null,
                showAmount,
              }),
              ...(settlement && { terms: settlement }),
              ...(externalPayer && {
                externalPayer: true,
                paymentInstructions: invoiceStep,
              }),
            };
          const current = await quote();
          if (current.externalPayer !== externalPayer)
            throw Error("The payment method changed. Review it again.");
          if (JSON.stringify(current.page) !== snapshot)
            throw Error("The page changed. Review it again.");
          const ticket = checkTicket(
            await api<Ticket>(`channel/${handle}/request`, {
              id,
              revision,
              input,
            }),
            { handle, ticketId: id },
          );
          if (
            ticket.seconds !== seconds ||
            JSON.stringify(ticket.input) !== JSON.stringify(input)
          )
            throw Error(
              "The response did not match. Check My requests before sending again.",
            );
          // Pending tickets have no room yet. The payer is fixed at acceptance.
          return {
            ...saved(ticket, next),
            ...(ticket.status === "pending" &&
              externalPayer && { externalPayer: true }),
          };
        },
      };
    },
  });
}

async function readTicket(selected: Selection, api: CallApi) {
  return checkTicket(
    await api<Ticket>(`tickets/${selected.ticketId}`),
    selected,
  );
}

function ticketFacts(ticket: Ticket): Facts {
  const facts = details(ticket.input, ticket.seconds);
  facts.push(
    ["Request ID", ticket.id],
    ["Submitted", ticket.created],
    ["Status", ticket.status],
  );
  if (ticket.roomId) facts.push(["Round", ticket.roomId]);
  if (ticket.roomStatus) facts.push(["Round status", ticket.roomStatus]);
  if (ticket.externalPayer)
    facts.push(["Payer", "Separate node on the same private Fiber devnet"]);
  if (needsHold(ticket) && ticket.deadline)
    facts.push(["Confirm by", new Date(ticket.deadline).toISOString()]);
  return facts;
}

function readings({ report, input }: Ticket) {
  if (!report) return;
  const effects = measuredEffects(report.effects);
  const {
    seconds,
    startedAt,
    firstVisibleAt,
    observedMs,
    audioMs,
    obsMs,
    streamMs,
  } = report;
  return {
    seconds,
    ...(effects && { effects }),
    startedAt,
    firstVisibleAt,
    observedMs,
    audioMs,
    obsMs,
    streamMs,
    ...(input.requireWitness && { witnessMs: report.witnessMs ?? null }),
  };
}

async function changeRequest(
  selected: Selection,
  api: CallApi,
  amount?: number,
): Promise<Approval> {
  const fund = amount !== undefined;
  async function check() {
    const ticket = await readTicket(selected, api);
    if (!fund && ticket.status === "pending" && !ticket.fundingRequested)
      return ticket;
    if (ticket.fundingRequested || !needsHold(ticket) || !ticket.roomId)
      throw Error(
        "Check the original receipt. This request is no longer waiting for funding.",
      );
    if (!ticket.deadline || ticket.deadline <= Date.now())
      throw Error("The confirmation window has closed.");
    if (fund) {
      if (ticket.input.amount !== amount)
        throw Error("The amount must match the request exactly.");
      if (ticket.stageBusy)
        throw Error("The stage is busy. Check the request again later.");
      // The room keeps its original payer even if the global setting changes.
      await checkPayments(api);
    }
    return ticket;
  }
  const ticket = await check();
  const invoice = fund && ticket.externalPayer;
  const facts = ticketFacts(ticket);
  if (fund)
    facts.push([
      "For settlement",
      terms(ticket.input, ticket.seconds, ticket.requiredEffects),
    ]);
  const action = fund ? "fund" : "withdraw";
  const next = {
    label: "Open donation page",
    href: receiptRoute(selected.handle),
  };
  return {
    title: fund
      ? invoice
        ? `Request a ${price(amount)} invoice for @${selected.handle}?`
        : `Hold ${price(amount)} for @${selected.handle}?`
      : `Withdraw your request to @${selected.handle}?`,
    detail:
      (fund
        ? invoice
          ? `This only requests an invoice. You cannot withdraw after requesting it. ${invoiceStep}`
          : "Use the shared test payer on the local Fiber devnet. You cannot withdraw after requesting a hold. Browser reports cannot verify audience reach."
        : "This removes the request from the queue. No hold will be placed.") +
      " The assistant receives the request ID, amount and updated status.",
    facts,
    image: artwork(ticket.input),
    next,
    confirm: fund
      ? invoice
        ? `Request ${price(amount)} invoice`
        : `Hold ${price(amount)}`
      : "Withdraw request",
    async run() {
      const fresh = await check();
      if (
        fresh.status !== ticket.status ||
        fresh.roomId !== ticket.roomId ||
        fresh.deadline !== ticket.deadline ||
        fresh.externalPayer !== ticket.externalPayer ||
        fresh.seconds !== ticket.seconds ||
        JSON.stringify(fresh.requiredEffects ?? []) !==
          JSON.stringify(ticket.requiredEffects ?? []) ||
        JSON.stringify(fresh.input) !== JSON.stringify(ticket.input)
      )
        throw Error("The request changed. Review it again.");
      const result = checkTicket(
        await api<Ticket>(`tickets/${selected.ticketId}/${action}`, {}),
        selected,
      );
      if (
        JSON.stringify(result.input) !== JSON.stringify(ticket.input) ||
        (fund
          ? !result.fundingRequested ||
            result.roomId !== ticket.roomId ||
            result.externalPayer !== ticket.externalPayer
          : result.status !== "withdrawn")
      )
        throw Error(
          "Check My requests to confirm the outcome before trying again.",
        );
      return saved(result, next);
    },
  };
}

export const guestOps = {
  prepare_request: compose(false),
  send_request: compose(true),
  my_requests: operation(z.strictObject({ handle: Handle }), {
    role: "guest",
    description:
      "List up to 30 requests to one creator from this browser, with ticket IDs, amounts and status. Excludes messages, media and payment hashes.",
    async review({ handle }, api) {
      const tickets = await api<Ticket[]>(`channel/${handle}/requests`);
      const requests = tickets.slice(0, 30).map((ticket) =>
        summary(
          checkTicket(ticket, {
            handle,
            ticketId: z.uuidv4().parse(ticket.id),
          }),
        ),
      );
      return {
        title: `Share your request history for @${handle}?`,
        detail:
          "The assistant will receive the listed requests from this browser, including IDs, names, amounts, times and round status. Messages, media and payment hashes stay private.",
        facts: requests.length
          ? requests.map((r): [string, string] => [
              `${names[r.kind]} · ${price(r.amount)}`,
              `${r.name} · ${r.settlement ?? r.roomStatus ?? r.status} · ${r.created} · ${r.ticketId}`,
            ])
          : [["Requests", "None in this browser"]],
        confirm: "Share request history",
        run: async () => ({ handle, requests }),
      };
    },
  }),
  get_receipt: operation(selection, {
    role: "guest",
    description:
      "Read one request in the original browser. Check the agreed playback conditions before funding, then inspect measured times for the finale and each played effect and any matching payment receipt. Open invoices, private banner notes and stream URLs stay on the device.",
    async review(selected, api) {
      const ticket = await readTicket(selected, api);
      const facts = ticketFacts(ticket);
      const settlement =
        ticket.input.amount && ticket.roomStatus === "funding"
          ? terms(ticket.input, ticket.seconds, ticket.requiredEffects)
          : undefined;
      if (settlement) facts.push(["For settlement", settlement]);
      const receipt =
        verified(ticket) && ticket.receipt
          ? {
              hash: ticket.receipt.hash,
              amount: ticket.receipt.amount,
              status: ticket.receipt.status,
            }
          : null;
      if (receipt) facts.push(["Payment hash", receipt.hash]);
      else if (ticket.roomStatus === "paid")
        facts.push(["Payment", "Unverified"]);
      if (ticket.videoChoice)
        facts.push([
          "Host selected",
          ticket.videoChoice === "with-clip" ? "Alert with clip" : "Alert only",
        ]);
      if (ticket.reason) facts.push(["Reason", ticket.reason]);
      if (ticket.report) {
        const { observedMs, audioMs, obsMs, streamMs } = ticket.report;
        facts.push(["Visible", `${observedMs / 1000}s`]);
        if (audioMs !== undefined) facts.push(["Audio", `${audioMs / 1000}s`]);
        if (obsMs !== undefined) facts.push(["OBS active", `${obsMs / 1000}s`]);
        if (streamMs !== undefined)
          facts.push(["OBS streaming", `${streamMs / 1000}s`]);
        if (ticket.input.requireWitness)
          facts.push([
            witnessLabel,
            ticket.report.witnessMs == null
              ? "No reading"
              : `${ticket.report.witnessMs / 1000}s`,
          ]);
        facts.push(
          ...effectFacts(measuredEffects(ticket.report.effects) ?? []),
        );
      }
      const result = {
        ...summary(ticket),
        ...content(ticket.input),
        ...(settlement && { terms: settlement }),
        reason: ticket.reason,
        ...(ticket.videoChoice && { videoChoice: ticket.videoChoice }),
        videoStopped: !!ticket.videoStopped,
        interactive: !!ticket.interactive,
        receipt,
        report: playbackReport(ticket) ?? readings(ticket),
      };
      const next = ticket.externalPayer
        ? { label: "Open donation page", href: receiptRoute(selected.handle) }
        : undefined;
      return {
        title: `Share one receipt from @${selected.handle}?`,
        detail:
          "Share this request, public content, round status, playback conditions, readings and any verified payment hash with the assistant. Invoices, private host notes and audio stream links stay in this browser.",
        facts,
        image: artwork(ticket.input),
        next,
        confirm: "Share receipt",
        run: async () => {
          if (next) bookmark(ticket, next);
          return result;
        },
      };
    },
  }),
  fund_request: operation(
    selection.extend({
      amount: z
        .int()
        .min(1)
        .max(100)
        .describe("Exact test CKB amount on this request."),
    }),
    {
      role: "guest",
      description:
        "Check the approved terms with get_receipt. Request the exact hold on the shared payer or only an invoice in external mode. The viewer opens the receipt and authorizes payment on a separate node on the same private Fiber devnet. Never ask for the invoice. Requires a free stage and an open confirmation window.",
      review: (input, api) => changeRequest(input, api, input.amount),
    },
  ),
  withdraw_request: operation(selection, {
    role: "guest",
    description:
      "Withdraw a pending or accepted request before the viewer requests a hold or invoice in this browser.",
    review: (input, api) => changeRequest(input, api),
  }),
};
