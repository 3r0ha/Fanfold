import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Copy, Download } from "lucide-react";
import { placements } from "../shared/banner.ts";
import { defaultPage, type Channel, type Ticket } from "../shared/channel.ts";
import { matchAudience } from "../shared/audience.ts";
import { readyUntil, repeatInvitation } from "../shared/partnerDesk.ts";
import {
  SPONSOR_READY_MINUTES,
  partnerPrice,
  priceOf,
  type Campaign,
  type Deal,
  type PartnerBoard,
  type PartnerCommand,
  type PartnerResult,
} from "../shared/partners.ts";
import { Highlights } from "./CreatorInvites";
import { AudienceSummary } from "./AudienceFields";
import { PartnerConversation, when } from "./PartnerConversation";
import {
  devnetRequirement,
  receiptClockOffset,
  receiptProgress,
  timeLeft,
} from "./receiptProgress.ts";
import { PlaybackReport, SponsorPreview } from "./Sponsor";
import { freeSpotResult } from "./freeSpotReport.ts";
import { FeedNotice } from "./FeedNotice";
import { needsFeedCheck } from "./feedStatus";
import { spotReview } from "../shared/spotReview.ts";
import { ReviewedSpot } from "./SpotChecks";
import { spotTiming } from "./spotTiming.ts";
import { requiredMs } from "./sponsorReport.ts";
import "./partner-deal.css";

type Props = {
  board: PartnerBoard;
  channel: Channel;
  deal: Deal;
  campaign: Campaign;
  submit: (cmd: PartnerCommand) => Promise<PartnerResult>;
  busy: boolean;
  refresh: () => Promise<void>;
  clockOffset?: number;
  requestedAt?: number;
};
type Decision =
  | "counter"
  | "accept"
  | "decline"
  | "withdraw"
  | "cancel"
  | "prepare"
  | "fund"
  | "release";

function Audience({ deal, campaign }: Pick<Props, "deal" | "campaign">) {
  const creator = deal.creatorProfile;
  const { matches, unknown, misses } = matchAudience(campaign, creator);
  const compared = matches.length + misses.length;
  return (
    <details className="pdeal-audience">
      <summary>
        Compare audiences
        <span>
          {compared > 0 &&
            (compared === 1
              ? matches.length
                ? "1 field matches"
                : "1 field differs"
              : matches.length + " of " + compared + " fields match")}
          {unknown.length > 0 &&
            (compared ? ", " : "") + unknown.length + " unreported"}
          {!compared && !unknown.length && "No targeting requested"}
        </span>
      </summary>
      <div className="pdeal-stack">
        <div>
          <h3>Who {campaign.brand} wants to reach</h3>
          <p>
            {campaign.category === "Any" ? "Any category" : campaign.category},{" "}
            {campaign.language === "Any" ? "any language" : campaign.language}
          </p>
          <AudienceSummary compact value={campaign.targetAudience} brand />
        </div>
        <div>
          <h3>@{deal.creator}’s audience</h3>
          <p>
            {creator.category}, {creator.language}
          </p>
          <AudienceSummary
            compact
            value={creator.targetAudience}
            brand={false}
          />
        </div>
        <div className="pdeal-explain">
          {!!matches.length && (
            <p>
              <b>Match</b> {matches.join(", ")}
            </p>
          )}
          {!!misses.length && (
            <p>
              <b>Different</b> {misses.join(", ")}
            </p>
          )}
          {!!unknown.length && (
            <p>
              <b>Unreported</b> {unknown.join(", ")}
            </p>
          )}
          <p>
            Creators describe their audience themselves. Each requested field
            matches when at least one choice overlaps. Unreported fields are
            excluded.
          </p>
        </div>
      </div>
    </details>
  );
}

function Creative({
  campaign,
  channel,
  deal,
}: Pick<Props, "campaign" | "channel" | "deal">) {
  const { banner, message, description } = campaign;
  const slot = banner && placements[banner.placement];
  const amount = priceOf(deal).amount;
  // Use the creator's own layout in their session. Sponsors get a sample,
  // so no private channel settings need to be added to the shared deal.
  const creatorPage =
    channel.handle === deal.creator ? channel.page : undefined;
  const page = creatorPage ?? defaultPage("Sample");
  const offers = page.offers.map((offer) =>
    offer.kind === "sponsor"
      ? { ...offer, enabled: true, amount, seconds: campaign.seconds }
      : offer,
  );
  return (
    <aside className="pdeal-creative pdeal-stack" aria-label="Spot details">
      <h2>{slot ? slot.label + " banner" : "Ad preview"}</h2>
      <SponsorPreview
        page={{ ...page, offers }}
        name={campaign.brand}
        message={message}
        amount={amount}
        banner={banner}
        requireObs={campaign.requireObs}
      />
      {!creatorPage && !banner && (
        <small>
          Sample styling. The creator controls the on-screen design.
        </small>
      )}
      {message && (
        <p>
          <b>{banner ? "Host note" : "On-screen message"}</b>{" "}
          <bdi>{message}</bdi>
        </p>
      )}
      <p>
        <bdi>{description}</bdi>
      </p>
      <a className="pdeal-link" href={"#partners/brief/" + campaign.id}>
        View brief
      </a>
    </aside>
  );
}

function History({ deal }: Pick<Props, "deal">) {
  return (
    <details className="pdeal-history">
      <summary>
        Offer history <span>{deal.offers.length}</span>
      </summary>
      <ol>
        {deal.offers.map((entry, i) => (
          <li key={entry.at + entry.by}>
            <div>
              <b>@{entry.by}</b> offered{" "}
              <b>{entry.amount ? partnerPrice(entry.amount) : "a free spot"}</b>
              {i === deal.offers.length - 1 && " (latest)"}
            </div>
            <small>{when(entry.at)}</small>
            {entry.note && (
              <p>
                <bdi>{entry.note}</bdi>
              </p>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}

type Invoice = NonNullable<Ticket["externalInvoice"]>;

// A direct, sponsor-only read. The board, deal history and download never
// carry a payment address. An empty response must clear an earlier invoice.
function PrivateInvoice({
  dealId,
  ticket,
  pilot,
}: {
  dealId: string;
  ticket: Ticket;
  pilot?: boolean;
}) {
  const [invoice, setInvoice] = useState<Invoice>();
  const [notice, setNotice] = useState("");
  const [error, fail] = useState(false);
  const {
    id,
    roomId,
    handle,
    input: { amount },
  } = ticket;
  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    async function read() {
      try {
        const response = await fetch(
          "/api/partners/deals/" + encodeURIComponent(dealId) + "/receipt",
          {
            cache: "no-store",
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(6000),
            ]),
          },
        );
        if (!response.ok) throw Error();
        const data: Ticket = await response.json();
        if (controller.signal.aborted) return;
        if (
          data.fiberNetwork !== ticket.fiberNetwork ||
          (data.externalInvoice &&
            !data.externalInvoice.address.startsWith(
              ticket.fiberNetwork === "pudge" ? "fibt" : "fibd",
            )) ||
          data.id !== id ||
          data.handle !== handle ||
          data.roomId !== roomId ||
          data.input.amount !== amount ||
          data.input.kind !== "sponsor"
        )
          throw Error();
        const now = Date.now();
        const offset = receiptClockOffset(response.headers.get("date"), now);
        setInvoice(
          receiptProgress(data, "", now + offset, true).invoiceOpen
            ? data.externalInvoice
            : undefined,
        );
        fail(false);
      } catch {
        if (controller.signal.aborted) return;
        fail(true);
        setInvoice(undefined);
      }
      timer = window.setTimeout(read, 3000);
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [dealId, id, roomId, amount, handle, ticket.fiberNetwork]);
  if (!invoice)
    return (
      <p role="status">
        {error
          ? "Couldn’t check this invoice. Retrying…"
          : "Checking for an open invoice in this browser…"}{" "}
        Only the browser that requested the invoice can display it. If you
        already paid, wait for confirmation.
      </p>
    );
  return (
    <div className="pdeal-invoice pdeal-stack">
      <p>
        {ticket.fiberNetwork === "pudge" ? (
          "Pay once from a Fiber node on CKB testnet Pudge. Check the recipient and amount. Keep this invoice private."
        ) : pilot ? (
          "Ask the pilot operator to approve this invoice once on the private test network. Keep it private. Do not send real funds."
        ) : (
          <>
            {devnetRequirement} Check the amount and recipient. Pay once, then
            wait for the hold. Keep this invoice private.
          </>
        )}
      </p>
      <div>
        <strong>Payment hash</strong>
        <code dir="ltr">{invoice.hash}</code>
        <small>
          Check this hash and the {partnerPrice(amount)} amount on the sending
          node before confirming.
        </small>
      </div>
      <textarea
        readOnly
        rows={3}
        aria-label="Private Fiber invoice"
        value={invoice.address}
        onFocus={(e) => e.currentTarget.select()}
      />
      <div className="pdeal-actions">
        <button
          className="btn"
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(invoice.address);
              setNotice("Invoice copied");
            } catch {
              setNotice("Select the invoice and copy it manually.");
            }
          }}
        >
          <Copy size={15} aria-hidden />
          Copy invoice
        </button>
        <small role="status">{notice}</small>
      </div>
    </div>
  );
}

function actionCopy(props: Props, action: Decision) {
  const { deal, campaign } = props;
  const price = partnerPrice(priceOf(deal).amount);
  const partner =
    props.channel.handle === deal.creator ? deal.sponsor : deal.creator;
  const common = "One " + campaign.seconds + "s spot with @" + partner + ". ";
  switch (action) {
    case "accept":
      return [
        common +
          "This reserves one place. No funds move yet." +
          (deal.proposedTime
            ? " The proposed time still needs a separate reply."
            : ""),
        campaign.amount ? "Book spot for " + price : "Book free spot",
      ];
    case "decline":
      return ["This ends negotiations for this spot.", "Decline offer"];
    case "withdraw":
      return [
        "This closes your offer and ends this negotiation.",
        "Withdraw offer",
      ];
    case "cancel":
      return [
        "This ends the booking for both sides. No hold has been placed.",
        "Cancel booking",
      ];
    case "prepare":
      return [
        (deal.proposedTime
          ? "Preparing closes chat and ends the pending time proposal. "
          : "Preparing closes chat. ") +
          (campaign.amount
            ? "The sponsor will have three minutes to confirm funding. "
            : "This spot is free. ") +
          "You start playback manually in Host.",
        "Prepare in Host",
      ];
    case "fund":
      return deal.ticket?.externalPayer
        ? [
            common +
              "Get a private invoice for " +
              price +
              (props.board.fiberNetwork === "pudge"
                ? ". Use your Fiber testnet node on Pudge before the timer ends."
                : props.board.operatorSandbox
                  ? ". The pilot operator must approve it before the timer ends."
                  : ". Pay it once from your Fiber node before the timer ends."),
            "Get Fiber invoice",
          ]
        : [
            common +
              "The shared devnet node will reserve " +
              price +
              ". Fiber settles the invoice if the ad passes all required checks. Otherwise, it releases the hold.",
            "Confirm hold for " + price,
          ];
    case "release":
      return [
        "This closes the booking before any payment is requested.",
        "Cancel unfunded spot",
      ];
    case "counter":
      return [
        "Only the price changes. The other party must accept before the spot is booked.",
        "Send counteroffer",
      ];
  }
}

function Actions(props: Props & { available: Decision[] }) {
  const { channel, deal, submit, busy, available } = props;
  const [choice, choose] = useState<Decision>();
  const [amount, change] = useState("");
  const [note, write] = useState("");
  const [error, fail] = useState("");
  const sending = useRef(false);
  const selected = choice && available.includes(choice) ? choice : undefined;
  const last = priceOf(deal);
  const counter = selected === "counter";
  const labels: Record<Decision, string> = {
    accept: "Accept offer",
    counter: "Counteroffer",
    decline: "Decline",
    withdraw: "Withdraw offer",
    cancel: "Cancel booking",
    prepare: "Prepare spot",
    fund: deal.ticket?.externalPayer ? "Review invoice request" : "Review hold",
    release: "Cancel spot",
  };
  if (!available.length) return null;
  if (!selected)
    return (
      <div className="pdeal-actions">
        {available.map((action) => (
          <button
            key={action}
            type="button"
            className={
              ["decline", "cancel", "withdraw", "release"].includes(action)
                ? "pdeal-link"
                : action === "counter"
                  ? "btn"
                  : "btn accent"
            }
            disabled={busy}
            onClick={() => {
              fail("");
              choose(action);
            }}
          >
            {labels[action]}
          </button>
        ))}
      </div>
    );
  const [detail, button] = actionCopy(props, selected);
  const base = { actor: channel.handle, id: deal.id, revision: deal.revision };
  return (
    <form
      className="pdeal-confirm pdeal-stack"
      aria-busy={busy}
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy || sending.current) return;
        if (counter && Number(amount) === last.amount) {
          fail("Choose a different amount or accept the current offer.");
          return;
        }
        const cmd: PartnerCommand =
          selected === "counter"
            ? {
                ...base,
                action: selected,
                amount: Number(amount),
                note: note.trim(),
              }
            : selected === "prepare"
              ? {
                  ...base,
                  action: selected,
                  expectedReadyUntil: deal.sponsorReadyUntil,
                }
              : { ...base, action: selected };
        sending.current = true;
        fail("");
        try {
          await submit(cmd);
          choose(undefined);
        } catch (err) {
          fail(
            err instanceof Error
              ? err.message
              : "We couldn’t update this deal. Try again.",
          );
        } finally {
          sending.current = false;
        }
      }}
    >
      {counter && (
        <>
          <label>
            Your price for this spot (test CKB)
            <input
              inputMode="numeric"
              type="number"
              min={1}
              max={100}
              step={1}
              required
              placeholder="1 to 100"
              value={amount}
              onChange={(e) => {
                change(e.target.value);
                fail("");
              }}
              disabled={busy}
            />
          </label>
          <label>
            Note to @{last.by} (optional)
            <input
              maxLength={240}
              value={note}
              onChange={(e) => write(e.target.value)}
              disabled={busy}
            />
          </label>
        </>
      )}
      <p>{detail}</p>
      {error && <p role="alert">{error}</p>}
      <div className="pdeal-actions">
        <button type="submit" className="btn primary" disabled={busy}>
          {button}
        </button>
        <button
          type="button"
          className="pdeal-link"
          disabled={busy}
          onClick={() => choose(undefined)}
        >
          Go back
        </button>
      </div>
    </form>
  );
}

function FreeSpotResult({
  dealId,
  result,
  reason,
  timing,
}: {
  dealId: string;
  result: NonNullable<ReturnType<typeof freeSpotResult>>;
  reason?: string;
  timing?: string;
}) {
  const { title, data } = result;
  const json = JSON.stringify(data, null, 2);
  return (
    <>
      <div className="pdeal-stack" role="status">
        <h2>{title}</h2>
        {reason && <p>{reason}</p>}
        <p>This placement was free. No payment was required.</p>
      </div>
      {data ? (
        <section className="pdeal-measurement" aria-label="Playback report">
          <h3>Playback report</h3>
          <dl>
            <div>
              <dt>Visible in browser</dt>
              <dd>
                {data.observedMs / 1000}s of {data.seconds}s
              </dd>
            </div>
            {data.startedAt && (
              <div>
                <dt>Show started</dt>
                <dd>{when(data.startedAt, true)}</dd>
              </div>
            )}
            {timing && (
              <div>
                <dt>Compared with schedule</dt>
                <dd>{timing}</dd>
              </div>
            )}
            {data.firstVisibleAt && (
              <div>
                <dt>First visible</dt>
                <dd>{when(data.firstVisibleAt, true)}</dd>
              </div>
            )}
            {data.streamMs !== undefined && (
              <div>
                <dt>OBS streaming</dt>
                <dd>{data.streamMs / 1000}s</dd>
              </div>
            )}
          </dl>
          <p className="pdeal-explain">{data.measurement}</p>
          <div className="pdeal-links">
            <a
              className="pdeal-link"
              href={`data:application/json;charset=utf-8,${encodeURIComponent(json)}`}
              download={`fanfold-spot-${dealId}.json`}
            >
              <Download size={16} aria-hidden /> Download report (JSON)
            </a>
            <details className="pdeal-source">
              <summary>View JSON</summary>
              <textarea
                aria-label="Playback report JSON"
                readOnly
                rows={8}
                value={json}
                onFocus={(e) => e.currentTarget.select()}
              />
            </details>
          </div>
        </section>
      ) : (
        <p className="pdeal-explain">
          No reliable playback measurements are available for this spot.
        </p>
      )}
    </>
  );
}

function ScheduledStart({
  at,
  funding = false,
  creator = false,
  offset = 0,
}: {
  at: string;
  funding?: boolean;
  creator?: boolean;
  offset?: number;
}) {
  const early = Date.now() + offset < Date.parse(at);
  return (
    <p className="pdeal-explain">
      <b>Scheduled start</b> {when(at, true)}.{" "}
      {early && "Check with your partner before starting early. "}
      {funding && "The funding window is already open. "}
      {creator
        ? "You start playback manually in Host."
        : "The creator starts playback manually in Host."}
    </p>
  );
}

function Stage({ props, ticket }: { props: Props; ticket: Ticket }) {
  const { deal, channel, board, clockOffset = 0 } = props;
  const sponsor = channel.handle === deal.sponsor;
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    if (ticket.roomStatus !== "funding") return;
    const timer = window.setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticket.roomStatus]);
  const free = freeSpotResult(ticket);
  const review = spotReview(deal, props.campaign);
  const timing = spotTiming(deal.scheduledAt, ticket.report?.startedAt);
  if (
    !review &&
    (ticket.roomStatus === "paid" ||
      ticket.roomStatus === "cancelled" ||
      ticket.roomStatus === "complete") &&
    ticket.status === "accepted"
  )
    return (
      <p role="status">
        This result doesn’t match the booking. Check the original round before
        trying again.
      </p>
    );
  if (
    free &&
    deal.id === ticket.id &&
    deal.creator === ticket.handle &&
    priceOf(deal).amount === 0
  )
    return (
      <FreeSpotResult
        dealId={deal.id}
        result={free}
        reason={ticket.reason}
        timing={timing}
      />
    );
  const {
    remaining,
    canFund,
    canWithdraw,
    invoicing,
    checking,
    detail,
    title,
  } = receiptProgress(ticket, "", now + clockOffset, board.payments);
  const { roomStatus } = ticket;
  const funding = roomStatus === "funding";
  const ready = roomStatus === "ready";
  const active = ready || roomStatus === "playing";
  const decisions: Decision[] = [];
  if (sponsor && funding && canFund) decisions.push("fund");
  if (sponsor && funding && canWithdraw) decisions.push("release");
  const state = {
    funding: ticket.fundingRequested
      ? "Waiting for Fiber to confirm the hold"
      : "Waiting for the sponsor to confirm funding",
    ready: ticket.input.amount
      ? "Funds on hold. Ready to show"
      : "Ready to show",
    playing: "Spot in progress",
    settling: "Checking the outcome with Fiber",
    paid: "Room marked paid",
    complete: "Spot finished",
    cancelled: "Booking cancelled",
  };
  return (
    <>
      <div className="pdeal-stack" role="status">
        <h2>
          {sponsor
            ? invoicing
              ? "Fiber invoice"
              : title
            : roomStatus
              ? state[roomStatus]
              : ticket.status === "withdrawn"
                ? "Sponsor cancelled before funding"
                : "Spot closed"}
        </h2>
        {sponsor ? (
          (!invoicing || checking) && (
            <p>
              {canFund &&
              !ticket.stageBusy &&
              board.operatorSandbox &&
              !board.fiberNetwork
                ? "Request a private invoice when the pilot operator is ready. They approve the test payment before this timer ends."
                : detail}
            </p>
          )
        ) : roomStatus === "paid" ? (
          <p>
            Check your round report or payment statement for the receiving
            invoice. The sponsor’s receipt is private.
          </p>
        ) : active ? (
          <p>
            {ticket.input.requireObs
              ? "Keep the OBS browser source visible while streaming."
              : "Keep the spot visible in Host or in your OBS overlay."}
          </p>
        ) : (
          ticket.reason && <p>{ticket.reason}</p>
        )}
      </div>
      {deal.scheduledAt && (funding || ready) && (
        <ScheduledStart
          at={deal.scheduledAt}
          funding={funding}
          creator={!sponsor}
          offset={clockOffset}
        />
      )}
      {timing && (
        <p>
          Show start compared with schedule · <b>{timing}</b>
        </p>
      )}
      {funding && remaining !== undefined && (
        <p className="pdeal-clock" role="timer">
          Funding window <b>{timeLeft(remaining)}</b>
        </p>
      )}
      {sponsor && invoicing && !checking && board.payments && (
        <PrivateInvoice
          dealId={deal.id}
          ticket={ticket}
          pilot={props.board.operatorSandbox}
        />
      )}
      {sponsor && invoicing && !board.payments && (
        <p>
          Payments are offline. Check the status on your own node before trying
          again.
        </p>
      )}
      <Actions {...props} available={decisions} />
      {!sponsor && active && (
        <a className="btn accent" href="#host">
          Open Host
        </a>
      )}
      {review && ticket.report && <ReviewedSpot review={review} />}
      {sponsor &&
        review &&
        ticket.report &&
        (roomStatus === "paid" || roomStatus === "cancelled") && (
          <details className="pdeal-evidence">
            <summary>Full report and payment details</summary>
            <PlaybackReport ticket={ticket} />
          </details>
        )}
      {!sponsor && roomStatus === "paid" && (
        <a className="pdeal-link" href="#statement">
          Open payment statement
        </a>
      )}
    </>
  );
}

function Booking(props: Props) {
  const { board, channel, deal, submit, busy, clockOffset = 0 } = props;
  const creator = channel.handle === deal.creator;
  const paid = priceOf(deal).amount > 0;
  const [error, fail] = useState("");
  const [saving, save] = useState(false);
  const [clock, tick] = useState(Date.now);
  const now = clock + clockOffset;
  const until = readyUntil(deal, now);
  const active = !!until;
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => tick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  async function signal() {
    if (busy || saving) return;
    save(true);
    fail("");
    try {
      await submit({
        action: "readiness",
        actor: channel.handle,
        id: deal.id,
        revision: deal.revision,
        ready: !active,
      });
    } catch (reason) {
      fail(
        reason instanceof Error
          ? reason.message
          : "Couldn’t update your availability. Try again.",
      );
    } finally {
      save(false);
    }
  }
  const canPrepare = creator && (!paid || board.payments);
  return (
    <>
      <h2>Spot booked</h2>
      {deal.scheduledAt && (
        <ScheduledStart
          at={deal.scheduledAt}
          creator={creator}
          offset={clockOffset}
        />
      )}
      {paid && !board.payments ? (
        <p>Payments are offline. Paid spots can’t start right now.</p>
      ) : deal.proposedTime ? (
        <p>
          {deal.proposedTime.by === channel.handle
            ? "Withdraw your proposed time below or wait for a reply."
            : "Confirm or decline the proposed time below."}
          {creator && " Preparing now closes the time proposal."}
        </p>
      ) : !paid ? (
        !deal.scheduledAt && (
          <p>
            {creator
              ? "Prepare this spot when you’re ready. You choose when to play it in Host."
              : "@" +
                deal.creator +
                " will prepare the spot and start it in Host."}
          </p>
        )
      ) : (
        <>
          {until && (
            <div className="pdeal-ready">
              <b>
                {creator
                  ? "@" + deal.sponsor + " is ready to fund"
                  : "@" + deal.creator + " can see you’re ready"}
              </b>
              <span role="timer" aria-label="Time left on the ready signal">
                {timeLeft(Math.ceil((until - now) / 1000))}
              </span>
            </div>
          )}
          {creator ? (
            <p>
              {!until &&
                "Check that @" + deal.sponsor + " is here before preparing. "}
              Preparing gives the sponsor three minutes to confirm funding.
              {!deal.scheduledAt && " You start the ad in Host."}
            </p>
          ) : until ? (
            <p>
              Stay on this page. Once the creator prepares the spot, you’ll have
              three minutes to confirm funding.
            </p>
          ) : (
            <p>
              Let @{deal.creator} know you’re here for up to{" "}
              {SPONSOR_READY_MINUTES} minutes. You’ll confirm funding separately
              after they prepare the spot.
            </p>
          )}
        </>
      )}
      {!creator &&
        paid &&
        (active || (board.payments && !deal.proposedTime)) && (
          <button
            type="button"
            className={active ? "btn" : "btn accent"}
            disabled={busy || saving}
            onClick={signal}
          >
            {saving
              ? "Updating…"
              : active
                ? "Withdraw readiness"
                : "I’m ready to fund"}
          </button>
        )}
      {error && <p role="alert">{error}</p>}
      <Actions
        key={active ? "ready" : "idle"}
        {...props}
        deal={active ? deal : { ...deal, sponsorReadyUntil: undefined }}
        available={canPrepare ? ["prepare", "cancel"] : ["cancel"]}
      />
    </>
  );
}

function Progress(props: Props) {
  const { deal, campaign, channel, board } = props;
  const last = priceOf(deal);
  const self = channel.handle === deal.creator;
  const sent = last.by === channel.handle;
  const counter = last.amount > 0 && board.payments && deal.offers.length < 12;
  const decisions: Decision[] = [];
  if (deal.status === "started")
    return deal.ticket ? (
      <Stage props={props} ticket={deal.ticket} />
    ) : (
      <p role="status">Checking the booking…</p>
    );
  if (
    (deal.status === "negotiating" || deal.status === "booked") &&
    Date.parse(campaign.endsAt) <= Date.now() + (props.clockOffset ?? 0)
  )
    return <h2>Booking window closed</h2>;
  if (deal.status === "negotiating") {
    const open = !campaign.closed && campaign.remaining > 0;
    if (sent) decisions.push("withdraw");
    else {
      if (open && (!last.amount || board.payments)) {
        decisions.push("accept");
        if (counter) decisions.push("counter");
      }
      decisions.push("decline");
    }
    return (
      <>
        <h2>
          {!open
            ? campaign.closed
              ? "Brief closed"
              : "All spots reserved"
            : sent
              ? "Waiting for @" + (self ? deal.sponsor : deal.creator)
              : "Your turn to respond"}
        </h2>
        <div className="pdeal-offer">
          <b>
            {sent ? "You" : "@" + last.by} offered{" "}
            {last.amount ? partnerPrice(last.amount) : "a free spot"}
          </b>
          <small>{when(last.at)}</small>
          {last.note && (
            <p>
              <bdi>{last.note}</bdi>
            </p>
          )}
        </div>
        {last.amount !== campaign.amount && (
          <p>
            The brief originally offered <b>{partnerPrice(campaign.amount)}</b>{" "}
            per spot.
          </p>
        )}
        {last.amount > 0 && !board.payments && (
          <p>Payments are offline. New bookings are paused.</p>
        )}
        {!sent && deal.offers.length >= 12 && (
          <p>
            This is the final offer. Accept or decline to close the negotiation.
          </p>
        )}
        <Actions {...props} available={decisions} />
      </>
    );
  }
  if (deal.status === "booked") return <Booking {...props} />;
  const closed = {
    declined: "Offer declined",
    withdrawn: "Offer withdrawn",
    expired: "Booking window closed",
    cancelled: "Booking cancelled",
  };
  return (
    <>
      <h2>{closed[deal.status]}</h2>
      {deal.status === "expired" ? (
        <p>Deadline {when(campaign.endsAt)}</p>
      ) : deal.status === "cancelled" && campaign.closed ? (
        <p>The sponsor has closed this brief.</p>
      ) : (
        <p>Closed {when(deal.updatedAt)}</p>
      )}
    </>
  );
}

export function PartnerDeal(props: Props) {
  const { board, channel, campaign, deal } = props;
  const discussion = useRef<HTMLElement>(null);
  const self = deal.creator === channel.handle;
  if (
    board.actor !== channel.handle ||
    (!self && deal.sponsor !== channel.handle) ||
    campaign.id !== deal.campaignId ||
    campaign.sponsor !== deal.sponsor
  )
    return (
      <p role="alert">
        Open this booking from the account that made the offer.
      </p>
    );
  const profile = deal.creatorProfile;
  const { amount } = priceOf(deal);
  const minimum = requiredMs(campaign.seconds) / 1000;
  const ticket = deal.ticket;
  const otherNetwork =
    amount > 0 && campaign.fiberNetwork !== board.fiberNetwork;
  const rebook = repeatInvitation(
    board,
    deal,
    campaign,
    Date.now() + (props.clockOffset ?? 0),
  );
  const version = [
    deal.id,
    channel.handle,
    // A message or a proposed time shouldn't discard an unfinished counteroffer.
    deal.status === "negotiating" ? deal.offers.length : deal.revision,
    deal.status,
    ticket?.roomStatus,
    ticket?.fundingRequested,
  ].join("/");
  return (
    <article className="pdeal-deal">
      <div className="pdeal-links">
        <a className="pdeal-link" href="#partners/deals">
          <ArrowLeft size={16} aria-hidden />
          All deals
        </a>
        {!self && (!rebook || !campaign.target) && (
          <a className="pdeal-link" href={"#partners/repeat/" + campaign.id}>
            Reuse this brief
          </a>
        )}
      </div>
      <header>
        <h1>
          <bdi>{campaign.title}</bdi>
        </h1>
        <p>
          <bdi>{campaign.brand}</bdi> (@{deal.sponsor}) with @{deal.creator}
        </p>
        {!!deal.unreadMessages && (
          <button
            type="button"
            className="pdeal-link"
            onClick={() => {
              discussion.current?.focus({ preventScroll: true });
              discussion.current?.scrollIntoView({ block: "start" });
            }}
          >
            {deal.unreadMessages} unread{" "}
            {deal.unreadMessages === 1 ? "message" : "messages"}
          </button>
        )}
      </header>
      <div className="pdeal-layout">
        <div className="pdeal-left pdeal-stack">
          <div className="pdeal-action pdeal-stack">
            <div className="pdeal-rate">
              <strong>{partnerPrice(amount)}</strong> for one {campaign.seconds}
              s spot
            </div>
            {(deal.status === "negotiating" || deal.status === "booked") && (
              <p>
                {deal.status === "booked" ? "Prepare" : "Book"} by{" "}
                {when(campaign.endsAt)}
              </p>
            )}
            {amount > 0 && !spotReview(deal, campaign) && (
              <p className="pdeal-explain">
                {campaign.requireWitness ? (
                  <>
                    For payment, each check needs <b>{minimum}s</b> of coverage.
                    Keep the banner visible in Host or the overlay, stream
                    through OBS and show the same artwork in the operator’s
                    feed.{" "}
                  </>
                ) : (
                  <>
                    Keep the ad visible in Host or the overlay for at least{" "}
                    <b>{minimum}s</b>.{" "}
                    {campaign.requireObs &&
                      "OBS must also report streaming for that long. "}
                  </>
                )}
                {campaign.banner && "Keep 95% or more of the banner in frame. "}
                A short showing releases the hold.{" "}
                {board.payments &&
                  !otherNetwork &&
                  (deal.status === "negotiating" || deal.status === "booked") &&
                  (campaign.fiberNetwork === "pudge"
                    ? "The sponsor pays from a Fiber node on CKB testnet Pudge."
                    : board.operatorSandbox
                      ? "The pilot operator funds the hold on the private test network."
                      : board.externalPayer
                        ? "The sponsor needs a Fiber node on this private devnet."
                        : "A shared node funds the hold on a private devnet.")}
              </p>
            )}
            {otherNetwork && (
              <p>
                This booking is on{" "}
                {campaign.fiberNetwork === "pudge"
                  ? "CKB testnet Pudge"
                  : "the private devnet"}
                . Funding on this network is currently unavailable.
              </p>
            )}
            {campaign.requireWitness && needsFeedCheck(deal) && (
              <FeedNotice
                feed={deal.witnessFeed}
                requestedAt={props.requestedAt}
              />
            )}
            <Progress
              key={version}
              {...props}
              board={otherNetwork ? { ...board, payments: false } : board}
            />
            {self &&
              ticket?.roomId &&
              ticket.report &&
              ticket.handle === channel.handle && (
                <a className="pdeal-link" href={`#history/${ticket.roomId}`}>
                  Open round report <ArrowUpRight size={16} aria-hidden />
                </a>
              )}
            {rebook && (
              <a className="pdeal-link" href={"#partners/rebook/" + deal.id}>
                Invite @{deal.creator} to a new spot{" "}
                <ArrowUpRight size={16} aria-hidden />
              </a>
            )}
          </div>
          <PartnerConversation
            discussionRef={discussion}
            availability={
              (self
                ? board.profile
                : (board.creators.find((c) => c.handle === deal.creator) ??
                  deal.creatorProfile)
              )?.availability ?? []
            }
            refresh={props.refresh}
            key={deal.id + "/" + channel.handle}
            deal={deal}
            actor={channel.handle}
            endsAt={campaign.endsAt}
            clockOffset={props.clockOffset ?? 0}
            busy={props.busy}
            submit={props.submit}
          />
          <Audience deal={deal} campaign={campaign} />
          <History deal={deal} />
          <details className="pdeal-profile">
            <summary>
              About {profile.name} <span>@{deal.creator}</span>
            </summary>
            <p>{profile.pitch}</p>
            <Highlights creator={profile} />
            <a
              className="pdeal-link"
              href={profile.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              Visit {profile.platform} channel{" "}
              <ArrowUpRight size={16} aria-hidden />
            </a>
            {profile.schedule && (
              <p>
                <b>Schedule</b> {profile.schedule}
              </p>
            )}
            {profile.audience !== undefined && (
              <p>
                {profile.audience.toLocaleString("en-US")} average live viewers,
                reported by the creator
              </p>
            )}
          </details>
        </div>
        <Creative
          key={deal.id + channel.handle}
          campaign={campaign}
          channel={channel}
          deal={deal}
        />
      </div>
    </article>
  );
}
