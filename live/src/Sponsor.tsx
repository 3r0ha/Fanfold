import { useState } from "react";
import { Download, Printer } from "lucide-react";
import { type Banner, placements } from "../shared/banner.ts";
import { witnessLabel } from "../shared/roundReport.ts";
import { buildRequest } from "../shared/buildRequest.ts";
import { names, type Page, type Ticket } from "../shared/channel.ts";
import type { Stage } from "../shared/scenario.ts";
import { SponsorFrame } from "./SponsorFrame";
import { bannerTiming, requiredMs, playbackReport } from "./sponsorReport.ts";
import "./sponsor.css";

const duration = (ms: number) => `${ms / 1000}s`;
const localTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "long",
});

function RecordedTime({ label, at }: { label: string; at?: string }) {
  if (!at || !Number.isFinite(Date.parse(at))) return null;
  return (
    <small>
      {label}{" "}
      <time dateTime={at} title={at}>
        {localTime.format(new Date(at))}
      </time>
    </small>
  );
}

export function SponsorPreview({
  page,
  name,
  message,
  amount,
  banner,
  requireObs,
  trial,
}: {
  page: Page;
  name: string;
  message: string;
  amount: number;
  banner?: Banner;
  requireObs?: boolean;
  trial?: boolean;
}) {
  const [intro, chooseIntro] = useState(false);
  const offer = page.offers.find((o) => o.kind === "sponsor" && o.enabled);
  if (!offer) return null;
  const copy = message.replace(/[\r\n]+/g, " ").trim();
  const brand = name.trim();
  if (!banner && (!brand || !copy))
    return (
      <small className="dn-note">
        Enter a brand and message to preview both scenes.
      </small>
    );
  if (amount !== offer.amount || amount > 100 || !Number.isInteger(amount))
    return <small role="alert">Check the amount before previewing.</small>;

  let stages: Stage[];
  try {
    stages = buildRequest(
      {
        id: "preview",
        handle: "preview",
        created: "",
        status: "pending",
        seconds: offer.seconds,
        // A placeholder keeps the image preview usable while the sponsor
        // picks a position. The actual request still requires their name.
        input: {
          kind: "sponsor",
          name: brand || "Your brand",
          message: copy,
          amount,
          ...(banner && { banner }),
          ...(requireObs && !trial && amount > 0 && { requireObs: true }),
        },
      },
      page,
    ).stages;
  } catch {
    return (
      <small role="alert">
        {banner
          ? "Check the banner, brand and message before sending."
          : "Check your page and use plain text for the brand and message."}
      </small>
    );
  }
  const cue = stages[0];
  const spot = stages[stages.length - 1];
  const stage = intro ? cue : spot;
  return (
    <figure className="dn-ad">
      <fieldset className="dn-ad-switch" aria-label="Preview a scene">
        <button
          type="button"
          aria-pressed={intro}
          onClick={() => chooseIntro(true)}
        >
          Intro <span>{cue.seconds}s</span>
        </button>
        <button
          type="button"
          aria-pressed={!intro}
          onClick={() => chooseIntro(false)}
        >
          Ad <span>{spot.seconds}s</span>
        </button>
      </fieldset>
      <SponsorFrame stage={stage} />
      <figcaption>
        {banner && !brand && (
          <strong>Enter your brand name before sending. </strong>
        )}
        {banner && !intro && <>{placements[banner.placement].label} · </>}
        {trial ? "Free rehearsal. " : ""}The intro runs first
        {amount > 0 && !trial ? " and is excluded from paid time" : ""}.
      </figcaption>
    </figure>
  );
}

export function SponsorTerms({
  seconds,
  amount,
  banner,
  requireObs,
}: {
  seconds: number;
  amount: number;
  banner?: Banner;
  requireObs?: boolean;
}) {
  return (
    <section className="dn-ad-terms" aria-label="Placement terms">
      <strong>
        One {seconds}s ad · {amount ? `${amount} test CKB` : "Free"}
      </strong>
      {amount > 0 && (
        <p>
          Payment requires at least <b>{duration(requiredMs(seconds))} (75%)</b>{" "}
          of ad visibility in the host preview or browser overlay.{" "}
          {banner && bannerTiming}{" "}
          {requireObs && (
            <>
              <b>OBS required.</b> The active OBS source must also report
              streaming for at least {duration(requiredMs(seconds))}. The host
              preview alone cannot qualify.{" "}
            </>
          )}
          A shorter showing releases the hold. Browser reports cannot confirm
          what went on air or who saw it.
        </p>
      )}
    </section>
  );
}

export function BannerEvidence({
  banner,
  name,
}: {
  banner: Banner;
  name: string;
}) {
  const [unavailable, setUnavailable] = useState(false);
  return (
    <figure className="dn-ad-evidence">
      {unavailable ? (
        <small>Image unavailable</small>
      ) : (
        <img
          src={`/api/media/${banner.asset}`}
          alt={`Banner for ${name}`}
          onError={() => setUnavailable(true)}
        />
      )}
      <figcaption>
        <b>Banner · {placements[banner.placement].label}</b>
        <small>Image ID</small>
        <code>{banner.asset}</code>
      </figcaption>
    </figure>
  );
}

function Reading({
  label,
  value,
  seconds,
  required = true,
}: {
  label: string;
  value?: number;
  seconds: number;
  required?: boolean;
}) {
  const met = value !== undefined && value >= requiredMs(seconds);
  return (
    <div className="dn-ad-reading">
      <div>
        <b>{label}</b>
        <span>
          {value === undefined
            ? "No reading"
            : required
              ? `${duration(value)} · ${met ? "Met" : "Short"}`
              : duration(value)}
        </span>
      </div>
      <div aria-hidden="true" className="dn-ad-scale" data-required={required}>
        <i
          style={{ width: `${Math.min(100, (value ?? 0) / (seconds * 10))}%` }}
        />
      </div>
    </div>
  );
}

export function PlaybackReport({ ticket }: { ticket: Ticket }) {
  const data = playbackReport(ticket);
  if (!data) return null;
  const { input } = ticket;
  const {
    status,
    receipt,
    settledTestCkb: settled,
    banner,
    track,
    measurement,
  } = data;
  const { seconds, observedMs, audioMs, obsMs, streamMs, effects } =
    data.browserPlayback;
  const { requireObs, requireWitness, requiredMs: minimum } = data.threshold;
  const hasObs = requireObs || obsMs !== undefined || streamMs !== undefined;
  const paid = status === "paid";
  const audio = track !== undefined;
  return (
    <section className="dn-report dn-ad-report" aria-label="Playback report">
      <div className="dn-ad-print">
        <b>Fanfold · Playback report</b>
        <p>
          @{ticket.handle} · {names[input.kind]} ·{" "}
          {paid ? "Paid" : status === "cancelled" ? "Cancelled" : "Unverified"}
        </p>
        <p>Round {ticket.roomId}</p>
        <p>
          <bdi>{input.name}</bdi>
          {!banner && input.message && (
            <>
              {" "}
              · <bdi>{input.message}</bdi>
            </>
          )}
        </p>
        {ticket.reason && <p>{ticket.reason}</p>}
        <p>
          Quoted {input.amount} test CKB ·{" "}
          {settled === null
            ? "Settlement unverified"
            : `Settled ${settled} test CKB`}{" "}
          ·{" "}
          {ticket.fiberNetwork === "pudge"
            ? "CKB testnet Pudge"
            : "Local Fiber devnet"}
        </p>
      </div>
      {status === "unverified" && (
        <small role="status">
          Unverified payment. No matching Fiber receipt was found. Check with
          the host before retrying.
        </small>
      )}
      {banner && (
        <BannerEvidence key={banner.asset} banner={banner} name={input.name} />
      )}
      <strong>Final scene · {seconds}s</strong>
      <RecordedTime label="Submitted" at={data.submittedAt} />
      <RecordedTime label="Show started" at={data.startedAt} />
      <RecordedTime label="First visible in browser" at={data.firstVisibleAt} />
      <small>
        Minimum {duration(minimum)} (75%){" "}
        {requireWitness
          ? "each for browser visibility, OBS streaming and the banner in the operator’s feed."
          : `for visibility${audio ? " and audio" : ""}${requireObs ? " and OBS streaming" : ""}.`}
      </small>
      <Reading
        label="Visible in browser"
        value={observedMs}
        seconds={seconds}
      />
      {audio && (
        <Reading label={`Music · ${track}`} value={audioMs} seconds={seconds} />
      )}
      {hasObs && (
        <>
          <Reading
            label="OBS source active"
            value={obsMs}
            seconds={seconds}
            required={false}
          />
          <Reading
            label={requireObs ? "OBS streaming required" : "OBS streaming"}
            value={streamMs}
            seconds={seconds}
            required={requireObs}
          />
        </>
      )}
      {requireWitness && (
        <Reading
          label={witnessLabel}
          value={data.witnessMs ?? undefined}
          seconds={seconds}
        />
      )}
      {effects?.map(({ stageId, kind, observedMs, requiredMs: minimum }) => (
        <div key={stageId + kind}>
          <Reading
            label={kind === "mask" ? "Mask on face" : "Wheel in view"}
            seconds={minimum / requiredMs(1)}
            value={observedMs}
          />
          <small>
            Scene {stageId} · {duration(minimum)} minimum
          </small>
        </div>
      ))}
      <small>{measurement}</small>
      {receipt && (
        <div className="dn-ad-hash">
          <small>Fiber payment hash</small>
          <code>{receipt.hash}</code>
        </div>
      )}
      <div className="dn-ad-actions">
        <a
          href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(data, null, 2))}`}
          download={`fanfold-${ticket.handle}-${ticket.roomId}.json`}
        >
          <Download size={16} aria-hidden /> Download report (JSON)
        </a>
        <button type="button" onClick={() => window.print()}>
          <Printer size={16} aria-hidden /> Print
        </button>
      </div>
    </section>
  );
}
