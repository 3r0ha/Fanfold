import { createPortal } from "react-dom";
import { showMarks as symbols, MaskMark } from "./ShowMarks";
import { placements, type Banner } from "../shared/banner.ts";
import { BannerPicker } from "./BannerPicker";
import { MessageAudition } from "./MessageAudition";
import { Art } from "./Art";
import { alertSettings, alertVariant } from "../shared/alerts.ts";
import { cueNames, messageVoice, quickAmounts } from "./donationAmounts";
import {
  Activity,
  createContext,
  useContext,
  useLayoutEffect,
  type CSSProperties,
  type RefObject,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Check,
  Copy,
  Link2,
  Unlink,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Minus,
  Plus,
} from "lucide-react";
import {
  type Channel,
  type Kind,
  type Page,
  type RequestInput,
  type Ticket,
  Handle,
  RequestSchema,
  checkRequest,
  names,
  stageBusyNotice,
} from "../shared/channel.ts";
import { masks, neutralFace } from "../shared/masks.ts";
import { Listener, sourceLabel } from "./Listener";
import { SponsorPreview, SponsorTerms, PlaybackReport } from "./Sponsor";
import { MyRequests } from "./MyRequests";
import {
  reprice,
  readLink,
  reviewClip,
  youtubeWatchUrl,
  challengeEffects,
  effectTerms,
  type VideoLink as Link,
  lineForStream,
  messageStage,
  viewerName,
  revisedAmount,
  postRequest,
  ReviewRequired,
  type Quote,
} from "./requestReview";
import {
  finished as done,
  linkReceipt,
  receiptRoute,
  resolveReceipt,
} from "./receiptLinks";
import { MaskArt } from "./MaskArt";
import { portrait } from "./sampleFace";
import { api } from "./document";
import {
  devnetRequirement,
  receiptClockOffset,
  receiptDeadline,
  receiptProgress,
  timeLeft,
} from "./receiptProgress.ts";
import { requiredMs } from "./sponsorReport.ts";
import "./donate.css";
import "./receipt-progress.css";

const fonts = {
  archivo: "'Archivo Variable', sans-serif",
  round: "'Fredoka Variable', sans-serif",
  mono: "'Atkinson Hyperlegible Mono Variable', monospace",
  serif: "Georgia, serif",
  condensed: "'Barlow Condensed', sans-serif",
};
type Offer = Page["offers"][number];
const price = (amount: number) => (amount ? `${amount} test CKB` : "Free");
function contrast(hex: string) {
  const light = [1, 3, 5].map((i) => {
    const n = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  return light[0] * 0.2126 + light[1] * 0.7152 + light[2] * 0.0722 > 0.179
    ? "#100e16"
    : "#ffffff";
}
const PreviewSlot = createContext<HTMLElement | null>(null);

function PageFrame({
  page,
  preview,
  children,
}: {
  page: Page;
  preview: boolean;
  children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const target = useRef<HTMLDivElement>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const node = frame.current;
    if (!node || page.layout !== "split") {
      setSlot(null);
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      setSlot(entry.contentRect.width > 800 ? target.current : null);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [page.layout]);
  const style = {
    "--dn-base": page.background,
    "--dn-outer": contrast(page.background),
    "--dn-paper": page.surface,
    "--dn-ink": page.ink,
    "--dn-spot": page.accent,
    "--dn-on": contrast(page.accent),
    "--dn-face": fonts[page.font],
    "--dn-radius": `${page.radius}px`,
  } as CSSProperties;
  return (
    <div
      ref={frame}
      className="dn-frame"
      data-preview={preview}
      data-layout={page.layout}
      data-pattern={page.pattern}
      data-font={page.font}
      style={style}
    >
      {page.pattern === "waves" && (
        <svg
          className="dn-waves"
          aria-hidden
          viewBox="0 0 760 460"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
        >
          {Array.from({ length: 24 }, (_, i) => i * 9).map((d) => (
            <path
              key={d}
              d={`M-12 ${115 + d}C160 ${-98 + d} 248 ${441 - d / 2} 390 ${210 + d / 2}S606 ${60 + d} 798 ${286 + d}`}
            />
          ))}
        </svg>
      )}
      <div className="dn-sheet">
        <header className="dn-header">
          {page.cover && (
            <img className="dn-cover" alt="" src={`/api/media/${page.cover}`} />
          )}
          <div className="dn-copy">
            <div className="dn-owner">
              {page.avatar ? (
                <img alt="" src={`/api/media/${page.avatar}`} />
              ) : (
                <span aria-hidden>
                  {Array.from(page.name.trim())[0]?.toUpperCase()}
                </span>
              )}
              <strong>{page.name}</strong>
            </div>
            <h1>{page.headline}</h1>
            {page.bio && <p>{page.bio}</p>}
          </div>
          <div className="dn-stage-slot" ref={target} />
        </header>
        <section className="dn-paper" aria-label="Stream requests">
          <PreviewSlot.Provider value={slot}>{children}</PreviewSlot.Provider>
        </section>
      </div>
      <footer>
        {preview ? <span>Preview only</span> : <a href="#home">Fanfold</a>}
        <span>Fiber devnet · Test funds only</span>
      </footer>
    </div>
  );
}
function Picker({
  options,
  payments,
  current,
  select,
}: {
  options: Offer[];
  payments: boolean;
  current: Kind;
  select: (o: Offer) => void;
}) {
  return (
    <fieldset aria-label="Request type" className="dn-picker">
      {options.map((o) => {
        const Icon = symbols[o.kind];
        return (
          <button
            type="button"
            key={o.kind}
            disabled={!payments && o.amount > 0}
            title={names[o.kind]}
            aria-pressed={o.kind === current}
            onClick={() => select(o)}
          >
            <Icon size={24} />
            <span>
              <b>{o.label}</b>
              <small>
                {o.kind === "video" && o.amount > 0 && "Min. tip "}
                {price(o.amount)}
              </small>
            </span>
          </button>
        );
      })}
    </fieldset>
  );
}
function MaskPicker({
  page,
  selected,
  pick,
}: {
  page: Page;
  selected: string;
  pick: (value: string) => void;
}) {
  const [trying, tryOn] = useState(false);
  const list = [...page.customMasks, ...masks];
  const index = Math.max(
    0,
    list.findIndex((m) => m.name === selected),
  );
  const swipe = useRef<{ x: number; y: number; id: number } | null>(null);
  function step(by: number) {
    pick(list[(index + list.length + by) % list.length].name);
  }
  function arrows(e: React.KeyboardEvent<HTMLButtonElement>) {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      step(e.key === "ArrowLeft" ? -1 : 1);
    }
  }
  return (
    <div className="dn-mask-area">
      <button
        className="dn-try"
        type="button"
        aria-expanded={trying}
        onClick={() => tryOn(!trying)}
      >
        <MaskMark size={20} />
        {trying ? "Hide sample" : "Try on a sample portrait"}
      </button>
      {trying && (
        <figure className="dn-fitting">
          <div
            className="dn-portrait"
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              swipe.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
            }}
            onLostPointerCapture={() => {
              swipe.current = null;
            }}
            onPointerUp={(e) => {
              const start = swipe.current;
              if (!start || start.id !== e.pointerId) return;
              swipe.current = null;
              const dx = e.clientX - start.x,
                dy = e.clientY - start.y;
              if (Math.abs(dx) >= 30 && Math.abs(dx) > Math.abs(dy) * 1.4)
                step(dx < 0 ? 1 : -1);
            }}
          >
            <img
              src="/portrait.png"
              alt="Sample stream host"
              width={1672}
              height={941}
              draggable={false}
            />
            <MaskArt
              mask={list[index].mask}
              points={portrait}
              width={1672}
              height={941}
            />
          </div>
          <figcaption>
            <button
              type="button"
              onKeyDown={arrows}
              onClick={() => step(-1)}
              aria-label="Previous mask"
            >
              <ChevronLeft size={20} />
            </button>
            <span aria-live="polite">
              {list[index].name}{" "}
              <small>
                {index + 1} / {list.length}
              </small>
            </span>
            <button
              type="button"
              onKeyDown={arrows}
              onClick={() => step(1)}
              aria-label="Next mask"
            >
              <ChevronRight size={20} />
            </button>
          </figcaption>
        </figure>
      )}
      <fieldset className="dn-masks" aria-label="Mask">
        {list.map(({ name, mask }) => (
          <button
            type="button"
            key={name}
            aria-pressed={selected === name}
            onClick={() => pick(name)}
          >
            <span aria-hidden>
              <svg viewBox="0 0 100 100" aria-hidden>
                <ellipse cx="50" cy="55" rx="29" ry="34" fill="#ddd7ff" />
                <path
                  d="M37 49v3m26-3v3m-17 19q4 4 8 0"
                  fill="none"
                  stroke="#1b1924"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                />
              </svg>
              <MaskArt
                mask={mask}
                points={neutralFace}
                width={240}
                height={240}
              />
            </span>
            {name}
          </button>
        ))}
      </fieldset>
    </div>
  );
}
function Music({
  source,
  pick,
  seconds,
  video,
  switchTo,
}: {
  source: string;
  pick: (source: string) => void;
  seconds: number;
  video?: Offer;
  switchTo: (offer: Offer, link: Link) => void;
}) {
  return (
    <Listener
      source={source}
      pick={pick}
      seconds={seconds}
      onVideo={video ? (url) => switchTo(video, readLink(url)) : undefined}
    />
  );
}
function OpenVideo({ source }: { source?: string }) {
  const url = youtubeWatchUrl(source);
  if (!url) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="dn-subtle"
    >
      Open on YouTube ↗
    </a>
  );
}

function Youtube({
  link,
  clip,
  edit,
  seconds,
  field,
  detach,
}: {
  link: Link;
  clip: ReturnType<typeof reviewClip>;
  edit: (link: Link) => void;
  seconds: number;
  field: RefObject<HTMLInputElement | null>;
  detach?: () => void;
}) {
  const description = useId();
  const invalid = link.url.trim() ? clip.field : undefined;
  return (
    <div className="dn-source">
      <label>
        YouTube link or video ID
        <input
          ref={field}
          required
          value={link.url}
          aria-invalid={invalid === "url"}
          aria-describedby={description}
          maxLength={2048}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => edit(readLink(e.target.value))}
          placeholder="https://youtu.be/…"
        />
      </label>
      <div className="dn-inline">
        <label>
          Start
          <input
            value={link.start}
            aria-invalid={invalid === "start"}
            aria-describedby={description}
            maxLength={12}
            placeholder="0:00"
            onChange={(e) => edit({ ...link, start: e.target.value })}
          />
        </label>
        <label>
          End
          <input
            value={link.end}
            aria-invalid={invalid === "end"}
            aria-describedby={description}
            maxLength={12}
            placeholder={`Up to ${seconds}s later`}
            onChange={(e) => edit({ ...link, end: e.target.value })}
          />
        </label>
      </div>
      <small id={description} className="dn-clip-info" aria-live="polite">
        {link.url.trim() && (
          <>
            {clip.source ? (
              sourceLabel("video", clip.source, seconds)
            ) : (
              <strong>{clip.error}</strong>
            )}
            <br />
          </>
        )}
        Choose up to {seconds}s. Clips start muted.
      </small>
      <div className="dn-link-actions">
        <OpenVideo source={clip.source ?? link.url} />
        {detach && (
          <button
            type="button"
            className="dn-subtle"
            aria-label="Remove YouTube link"
            onClick={detach}
          >
            <Unlink size={15} aria-hidden />
            Remove link
          </button>
        )}
      </div>
    </div>
  );
}
function Amount({
  value,
  min,
  set,
}: {
  value: string;
  min: number;
  set: (v: string) => void;
}) {
  const number = +value;
  function nudge(by: number) {
    set(String(Math.max(min, Math.min(100, number + by))));
  }
  return (
    <div className="dn-money">
      <span>Test CKB</span>
      <button
        type="button"
        aria-label="Decrease amount"
        onClick={() => nudge(-1)}
        disabled={number <= min}
      >
        <Minus size={16} />
      </button>
      <input
        aria-label="Amount in test CKB"
        aria-invalid={number < min || number > 100}
        value={value}
        inputMode="numeric"
        maxLength={3}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(e) => {
          if (/^\d*$/.test(e.target.value)) set(e.target.value);
        }}
      />
      <button
        type="button"
        aria-label="Increase amount"
        onClick={() => nudge(1)}
        disabled={number >= 100}
      >
        <Plus size={16} />
      </button>
    </div>
  );
}

function AlertColor({ accent }: { accent: string }) {
  return (
    <span
      className="dn-alert-color"
      aria-hidden
      style={{ backgroundColor: accent }}
    />
  );
}

function QuickAmounts({
  choices,
  charge,
  set,
}: {
  choices: ReturnType<typeof quickAmounts>;
  charge: number;
  set: (value: string) => void;
}) {
  if (!choices.length) return null;
  return (
    <fieldset className="dn-quick" aria-label="Suggested amounts in test CKB">
      {choices.map(({ amount, startsVoice, variant }) => {
        const cue = variant && cueNames[variant.sound];
        const label = [
          price(amount),
          cue && (variant?.sound === "none" ? "No alert tone" : `${cue} alert`),
          startsVoice && "Voice from this amount if enabled",
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <button
            type="button"
            key={amount}
            aria-label={label}
            aria-pressed={charge === amount}
            onClick={() => set(String(amount))}
          >
            <span>
              {variant && <AlertColor accent={variant.accent} />}
              {amount}
            </span>
            {(startsVoice || cue) && (
              <small>{startsVoice ? "Voice" : cue}</small>
            )}
          </button>
        );
      })}
    </fieldset>
  );
}

function MessagePreview({
  page,
  name,
  message,
  amount,
  trial,
  videoSource,
}: {
  page: Page;
  name: string;
  message: string;
  amount: number;
  trial: boolean;
  videoSource?: string;
}) {
  const slot = useContext(PreviewSlot);
  const settings = alertSettings(page);
  const variant = alertVariant(page, {
    kind: videoSource ? "video" : "message",
    amount,
  });
  const cue = variant && (
    <span className="dn-alert-cue">
      <AlertColor accent={variant.accent} />
      {cueNames[variant.sound]}
    </span>
  );
  const voice = messageVoice(page, name, message);
  const quiet =
    voice === "off" || (!amount && !!settings.voiceMinimum)
      ? "Voice off"
      : voice === "filtered"
        ? "Voice off for links or repeated text"
        : amount < voice
          ? `Voice from ${price(voice)} if enabled`
          : undefined;
  const stage = useMemo(
    () => messageStage(page, name, message, amount, trial, videoSource),
    [page, name, message, amount, trial, videoSource],
  );
  if (!message.trim() && !videoSource)
    return (
      <small className="dn-message-hint" role="status">
        {cue && <>{cue} · </>}
        {quiet ?? "Type to preview your alert and voice line"}.
      </small>
    );
  if (!stage)
    return (
      <small className="dn-message-hint" role="status">
        Check the name, message and amount to preview your alert.
      </small>
    );
  const credit = stage.layers
    .slice(videoSource ? 0 : (page.messageArt?.length ?? 0))
    .find((l) => l.kind === "text")?.text;
  const figure = (
    <figure className="dn-message-preview">
      <figcaption>
        <b>After approval{cue && <> · {cue}</>}</b>
        <bdi>{credit}</bdi>
      </figcaption>
      <div
        className="dn-message-frame"
        data-backdrop={
          !!((!videoSource && page.messageArt) || page.alerts?.design)
        }
        role="img"
        aria-label={`Alert preview · ${credit} · ${stage.prompt}`}
      >
        {/* Sample after the entrance animation. The first frame of a pop is transparent. */}
        <Art
          stage={stage}
          count={0}
          score={0}
          remaining={stage.seconds - 1}
          elapsed={1}
          preview={false}
          scrub
        />
      </div>
      <p>
        {stage.announcement ? (
          <>
            <b>If voice is enabled</b> “<bdi>{stage.announcement.text}</bdi>”
          </>
        ) : (
          <b>
            {videoSource && !message.trim() && !quiet
              ? "Add a message for voice"
              : (quiet ?? "Voice off")}
          </b>
        )}
        {amount > 0 &&
          !trial &&
          !settings.showAmount &&
          " · Amount hidden on this alert"}
      </p>
      {stage.speak && stage.announcement && (
        <MessageAudition
          key={JSON.stringify([
            name,
            message,
            amount,
            trial,
            stage.seconds,
            stage.announcement,
          ])}
          line={stage.announcement}
          seconds={stage.seconds}
        />
      )}
    </figure>
  );
  return slot ? createPortal(figure, slot) : figure;
}

type Send = (input: RequestInput) => Promise<void>;
function RequestForm({
  page,
  send,
  payments = true,
  externalPayer = false,
  seed,
  initialBrand,
  preview = false,
  carried = false,
  trial = false,
  reload,
}: {
  reload?: () => Promise<Page>;
  carried?: boolean;
  trial?: boolean;
  page: Page;
  send: Send;
  payments?: boolean;
  externalPayer?: boolean;
  seed?: RequestInput;
  initialBrand?: string;
  preview?: boolean;
}) {
  const options = page.offers.filter((o) => o.enabled);
  const nameId = useId();
  const [selection, choose] = useState<Kind | undefined>(
    seed?.kind ?? (initialBrand !== undefined ? "sponsor" : undefined),
  );
  const [name, setName] = useState(
    seed && seed.kind !== "sponsor" && seed.name !== "Anonymous"
      ? seed.name
      : "",
  );
  const [hideName, setHidden] = useState(false);
  const [brand, setBrand] = useState(
    seed?.kind === "sponsor" ? seed.name : (initialBrand ?? ""),
  );
  const [viewerMessage, setViewerMessage] = useState(
    seed?.kind === "sponsor" ? "" : (seed?.message ?? ""),
  );
  // Producer notes must never become public copy when a banner is removed.
  const [hostNote, setHostNote] = useState(seed?.banner ? seed.message : "");
  const [adCopy, setAdCopy] = useState(
    seed?.kind === "sponsor" && !seed.banner ? seed.message : "",
  );
  const [stream, setStream] = useState(
    seed?.kind === "music" ? (seed.source ?? "") : "",
  );
  const [link, setLink] = useState<Link>(() =>
    readLink(seed?.kind === "video" ? (seed.source ?? "") : ""),
  );
  const linkField = useRef<HTMLInputElement>(null);
  const noteField = useRef<HTMLTextAreaElement>(null);
  const [mask, setMask] = useState(
    seed?.kind === "mask" ? (seed.source ?? "") : "",
  );
  const [banner, setBanner] = useState<Banner | undefined>(seed?.banner);
  const [requireObs, setRequireObs] = useState<boolean | undefined>(
    seed?.kind === "sponsor" && seed.amount > 0 ? !!seed.requireObs : undefined,
  );
  const [deliveryMissing, showDeliveryHint] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [amount, priceEntry] = useState<string | undefined>(
    seed && (preview || !carried) ? String(seed.amount) : undefined,
  );
  const [error, warn] = useState("");
  const [busy, working] = useState(false);
  const [quote, previous] = useState<Quote>();
  const [stale, invalidate] = useState(false);
  const [approved, approve] = useState("");
  const available = options.filter((o) => payments || o.amount === 0);
  const selectedOffer = available.find((o) => o.kind === selection);
  const offer =
    selectedOffer ??
    (quote || (carried && selection) ? undefined : available[0]);
  async function checkTerms() {
    if (!reload || busy) return;
    working(true);
    warn("");
    try {
      const updated = await reload();
      const offer = updated.offers.find((o) => o.kind === selection);
      priceEntry(revisedAmount(amount, offer));
      approve("");
      invalidate(false);
    } catch (e) {
      warn((e as Error).message);
    } finally {
      working(false);
    }
  }
  const reviewButton = reload && (
    <button
      className="dn-subtle"
      type="button"
      disabled={busy}
      onClick={checkTerms}
    >
      {busy ? "Checking…" : "Review updated terms"}
    </button>
  );
  if ((page.paused && !preview) || !offer)
    return (
      <div className="dn-fields">
        <p role="status">
          {page.paused
            ? "The host paused requests."
            : !options.length
              ? "Requests are closed for now."
              : available.length
                ? "The host no longer accepts this request. Choose another option or check again later."
                : "Paid requests are unavailable while the test payment network is offline."}
          {quote && " Your draft is still here."}
        </p>
        {!page.paused && available.length > 0 && (
          <Picker
            options={options}
            payments={payments}
            current={selection ?? available[0].kind}
            select={(next) => {
              choose(next.kind);
              priceEntry(undefined);
              warn("");
            }}
          />
        )}
        {error && <p role="alert">{error}</p>}
        {reviewButton}
      </div>
    );
  const { kind, seconds, amount: minimum } = offer;
  const sponsor = kind === "sponsor";
  const message = sponsor ? (banner ? hostNote : adCopy) : viewerMessage;
  const setMessage = sponsor
    ? banner
      ? setHostNote
      : setAdCopy
    : setViewerMessage;
  const charge = sponsor
    ? offer.amount
    : offer.amount
      ? +(amount ?? offer.amount)
      : 0;
  const publicName = sponsor ? brand : viewerName(name, hideName);
  const brandLength = brand.trim().length;
  const longBrand = sponsor && brandLength > 32;
  const deliveryChoice = sponsor && charge > 0 && !trial;
  const invalidCharge =
    charge < minimum || charge > 100 || !Number.isInteger(charge);
  const selectedMask =
    [...page.customMasks, ...masks].find((m) => m.name === mask)?.name ??
    page.customMasks[0]?.name ??
    masks[0].name;
  const suggested = quickAmounts(page, offer, publicName, message);
  const clip = kind === "video" ? reviewClip(link, seconds) : undefined;
  const videoTip = kind === "video" && minimum > 0;
  const attach =
    kind === "message" && available.find((o) => o.kind === "video");
  const detach =
    kind === "video" && available.find((o) => o.kind === "message");
  const termsKey = [
    kind,
    seconds,
    charge,
    sponsor && requireObs,
    banner?.placement,
    selectedMask,
    clip?.source,
  ].join("/");
  const changedMask = kind === "mask" && !!mask && selectedMask !== mask;
  const conditions =
    minimum > 0 && !trial
      ? effectTerms(kind, seconds, challengeEffects(page.challenge))
      : undefined;
  const invalidSource =
    changedMask ||
    (sponsor &&
      !!banner &&
      !!page.bannerSlots &&
      !page.bannerSlots.includes(banner.placement)) ||
    (!!link.url.trim() && !!clip?.error);
  const textRequired = sponsor || kind === "challenge" || kind === "message";
  function select(next: Offer) {
    if (next.kind === kind) return;
    choose(next.kind);
    // Both forms edit one tip. Keep the amount even if it is below the
    // new minimum so the viewer explicitly chooses any increase.
    const sameTip = next === attach || next === detach;
    priceEntry(
      sameTip ? (amount ?? (minimum ? String(minimum) : undefined)) : undefined,
    );
    warn("");
  }
  async function submit() {
    if (
      busy ||
      uploading ||
      stale ||
      invalidSource ||
      (quote && approved !== termsKey)
    )
      return;
    working(true);
    warn("");
    try {
      if (invalidCharge)
        throw Error(`Choose between ${minimum} and 100 test CKB.`);
      if (sponsor && !brand.trim()) throw Error("Add your brand name first.");
      if (longBrand) throw Error("Shorten the brand name to 32 characters.");
      if (deliveryChoice && requireObs === undefined)
        throw Error("Choose what should count as a paid showing.");
      if (clip?.error) throw Error(clip.error);
      const source =
        kind === "music"
          ? stream
          : kind === "video"
            ? clip?.source
            : kind === "mask"
              ? selectedMask
              : undefined;
      const parsed = RequestSchema.safeParse({
        ...(sponsor && banner && { banner }),
        ...(sponsor &&
          charge > 0 &&
          !trial &&
          requireObs && { requireObs: true }),
        name: publicName,
        kind,
        amount: charge,
        message: lineForStream(message),
        source,
      });
      if (!parsed.success) throw Error(parsed.error.issues[0].message);
      checkRequest(page, parsed.data);
      await send(parsed.data);
    } catch (e) {
      if (e instanceof ReviewRequired && reload) {
        previous({ kind, amount: charge, seconds });
        choose(kind);
        if (kind === "mask") setMask(selectedMask);
        invalidate(true);
        approve("");
        warn("The channel changed. Your draft is still here.");
        return;
      }
      warn(
        e instanceof TypeError || e instanceof DOMException
          ? "Delivery is uncertain. Check My requests before trying again."
          : (e as Error).message,
      );
    } finally {
      working(false);
    }
  }
  return (
    <form
      data-donation-form=""
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <fieldset disabled={busy}>
        {preview && page.paused && (
          <p className="dn-rules">
            Your page is paused. You can still rehearse here.
          </p>
        )}
        {selection === "sponsor" && !sponsor && (
          <p role="status">
            Sponsor spots are unavailable on this channel. Choose another
            request below.
          </p>
        )}
        {seed && seed.kind === kind && !preview && (
          <p role="status" className="dn-repeat-note">
            {carried
              ? "Draft copied from the sample page."
              : "Copied your last request."}{" "}
            Review the current price and details before sending.
            {sponsor &&
              charge === 0 &&
              " This spot is free. OBS streaming is not required."}
          </p>
        )}
        <Picker
          options={options}
          payments={payments}
          current={kind}
          select={select}
        />
        {available.length !== options.length && (
          <p className="dn-rules">
            Only free requests are available while test payments are offline.
          </p>
        )}
        <div className="dn-tear" />
        <div className="dn-fields">
          <div className="dn-length">
            <strong>
              {videoTip && offer.label === names.video
                ? "Tip with video request"
                : offer.label}
            </strong>
            <span>
              {kind === "video" && !videoTip && "Up to "}
              {seconds}s{" "}
              {videoTip
                ? "tip alert"
                : kind === "challenge" && page.challenge
                  ? "final card"
                  : "on screen"}
            </span>
          </div>
          {kind === "challenge" &&
            (page.challenge ? (
              <div className="dn-show">
                <strong>
                  {page.challenge.name} · {page.challenge.stages.length} scenes
                </strong>
                <p>{page.challenge.description}</p>
                <details>
                  <summary>What happens to my request?</summary>
                  <p>
                    Your message opens the show. A win brings it back for{" "}
                    {seconds}s. If the challenge is cancelled, the final card is
                    skipped{offer.amount ? " and the hold is released" : ""}.
                  </p>
                  <ol>
                    {page.challenge.stages.map((s) => (
                      <li key={s.id}>
                        {s.title} · {s.mode} · {s.seconds}s
                      </li>
                    ))}
                  </ol>
                </details>
              </div>
            ) : (
              <p className="dn-rules">
                The host has {seconds}s to complete the challenge. A pass or
                timeout cancels it.
              </p>
            ))}
          {changedMask && (
            <p role="alert">
              That mask is no longer available. Pick a mask again to continue.
            </p>
          )}
          {kind === "mask" && (
            <MaskPicker page={page} selected={selectedMask} pick={setMask} />
          )}
          {kind === "music" && (
            <Music
              source={stream}
              pick={setStream}
              seconds={seconds}
              video={available.find((o) => o.kind === "video")}
              switchTo={(next, cue) => {
                setLink(cue);
                select(next);
              }}
            />
          )}
          {sponsor && (
            <BannerPicker
              allowed={page.bannerSlots}
              value={banner}
              onChange={setBanner}
              onBusyChange={setUploading}
              disabled={busy}
            />
          )}
          <div className="dn-person">
            <div className="dn-name">
              <label htmlFor={nameId}>
                {sponsor ? "Brand name" : "Display name"}
              </label>
              {sponsor && <small>{brandLength}/32</small>}
              {!sponsor && (
                <label className="dn-hide-name">
                  <input
                    type="checkbox"
                    checked={hideName}
                    onChange={(e) => setHidden(e.target.checked)}
                  />
                  Hide name
                </label>
              )}
              <input
                id={nameId}
                maxLength={sponsor ? undefined : 32}
                aria-invalid={longBrand}
                aria-describedby={longBrand ? nameId + "-limit" : undefined}
                placeholder={sponsor ? "Your brand" : "Anonymous"}
                value={sponsor ? brand : hideName ? "" : name}
                disabled={!sponsor && hideName}
                autoComplete="off"
                onChange={(e) => (sponsor ? setBrand : setName)(e.target.value)}
              />
              {longBrand && (
                <small
                  className="dn-name-limit"
                  role="alert"
                  id={nameId + "-limit"}
                >
                  Shorten your brand name by {brandLength - 32}{" "}
                  {brandLength === 33 ? "character" : "characters"} to fit the
                  spot.
                </small>
              )}
            </div>
            {!!offer.amount && !sponsor && (
              <Amount
                value={amount ?? String(offer.amount)}
                min={offer.amount}
                set={priceEntry}
              />
            )}
          </div>
          <QuickAmounts choices={suggested} charge={charge} set={priceEntry} />
          {invalidCharge && (
            <p role="status" className="dn-rules">
              Choose between {minimum} and 100 test CKB.
            </p>
          )}
          <label>
            <span className="dn-length">
              {kind === "challenge"
                ? "Challenge"
                : sponsor
                  ? banner
                    ? "Note for the host (optional)"
                    : "On-screen copy"
                  : kind === "video"
                    ? "On-screen message (optional)"
                    : `Message${textRequired ? "" : " (optional)"}`}
              <small>{message.length}/120</small>
            </span>
            <textarea
              ref={noteField}
              rows={2}
              placeholder={
                sponsor
                  ? banner
                    ? "Instructions for this placement"
                    : "What should appear in the ad?"
                  : kind === "video"
                    ? "Can you play this on stream?"
                    : page.placeholder
              }
              maxLength={120}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </label>
          {attach && (
            <button
              className="dn-subtle"
              type="button"
              onClick={() => {
                select(attach);
                requestAnimationFrame(() => linkField.current?.focus());
              }}
            >
              <Link2 size={17} aria-hidden />
              Add YouTube link
              {attach.amount !== minimum &&
                (attach.amount
                  ? ` · Min. ${price(attach.amount)}`
                  : " · Free request")}
            </button>
          )}
          {clip && (
            <Youtube
              link={link}
              clip={clip}
              field={linkField}
              detach={
                detach
                  ? () => {
                      setLink(readLink(""));
                      select(detach);
                      requestAnimationFrame(() => noteField.current?.focus());
                    }
                  : undefined
              }
              edit={(value) => {
                setLink(value);
                warn("");
              }}
              seconds={seconds}
            />
          )}
          {(kind === "message" || clip?.source) && !invalidCharge && (
            <MessagePreview
              page={page}
              name={publicName}
              amount={charge}
              message={message}
              trial={trial}
              videoSource={clip?.source}
            />
          )}
          {deliveryChoice && (
            <fieldset
              className="dn-delivery"
              onInvalid={(e) => {
                e.preventDefault();
                showDeliveryHint(true);
                e.currentTarget.querySelector("input")?.focus();
              }}
            >
              <legend>What counts as a paid showing?</legend>
              {deliveryMissing && requireObs === undefined && (
                <small role="alert">
                  Choose one of the two playback conditions.
                </small>
              )}
              <label className="dn-obs-choice">
                <input
                  type="radio"
                  name={nameId + "-delivery"}
                  required
                  checked={requireObs === true}
                  onChange={() => setRequireObs(true)}
                />
                <span>
                  Require a live OBS stream
                  <small>
                    OBS must also report streaming for at least 75% of the spot.
                  </small>
                </span>
              </label>
              <label className="dn-obs-choice">
                <input
                  type="radio"
                  name={nameId + "-delivery"}
                  required
                  checked={requireObs === false}
                  onChange={() => setRequireObs(false)}
                />
                <span>
                  Allow preview playback
                  <small>
                    The host preview or overlay can qualify even when the stream
                    is offline.
                  </small>
                </span>
              </label>
            </fieldset>
          )}
          {sponsor && !longBrand && (
            <SponsorPreview
              banner={banner}
              requireObs={charge > 0 && requireObs}
              trial={trial}
              page={page}
              amount={charge}
              name={brand}
              message={message}
            />
          )}
          {sponsor && (
            <SponsorTerms
              banner={banner}
              requireObs={!trial && charge > 0 && requireObs}
              seconds={seconds}
              amount={trial ? 0 : charge}
            />
          )}
          {conditions && <p className="dn-rules">{conditions}</p>}
          <p className="dn-rules">
            {sponsor
              ? banner
                ? "The host reviews your banner and note. Only the artwork and a small AD label appear in the spot."
                : "Your brand and copy may appear on stream."
              : publicName === "Anonymous"
                ? "You’ll appear as Anonymous. Your message may be shown on stream."
                : "The stream may show your name and message."}
            {kind === "music" || kind === "video"
              ? " Share public links only."
              : ""}
            {page.rules && ` ${page.rules}`}
          </p>
          {error && <p role="alert">{error}</p>}
          {stale && reviewButton}
          {externalPayer && offer.amount > 0 && !trial && (
            <p className="dn-payer-note">
              <strong>Pay from your own node</strong>
              {devnetRequirement}
            </p>
          )}
          {quote && !stale && (
            <div className="dn-requote">
              <p role="status">
                <b>Updated terms</b>
                <br />
                Previously · {names[quote.kind]} · {quote.seconds}s ·{" "}
                {price(quote.amount)}
              </p>
              <label className="dn-obs-choice">
                <input
                  type="checkbox"
                  checked={approved === termsKey}
                  onChange={(e) => approve(e.target.checked ? termsKey : "")}
                />
                <span>
                  I accept{" "}
                  {videoTip ? "a tip with a video request" : names[kind]} ·{" "}
                  {kind === "video" && !videoTip && "up to "}
                  {seconds}s{videoTip && " tip alert"}
                  {kind === "challenge" &&
                    page.challenge &&
                    " final card"} · {price(charge)} under the updated rules.
                </span>
              </label>
            </div>
          )}
          {!stale && (
            <div className="dn-checkout">
              <button
                type="submit"
                disabled={
                  uploading ||
                  longBrand ||
                  invalidCharge ||
                  invalidSource ||
                  (!!quote && approved !== termsKey)
                }
                className="dn-submit"
              >
                <b>
                  {busy
                    ? "Sending…"
                    : preview
                      ? "Review request"
                      : videoTip && page.button === "Send request"
                        ? "Send for approval"
                        : page.button}
                </b>
                <span>
                  {trial
                    ? "Free test"
                    : invalidCharge
                      ? "Check amount"
                      : price(charge)}
                </span>
              </button>
            </div>
          )}
          <small className="dn-note">
            {trial
              ? "Your rehearsal skips payment."
              : offer.amount
                ? externalPayer
                  ? "Test funds only. After approval, you have 3 minutes to get and pay a Fiber invoice."
                  : "Test funds only. You have 3 minutes to confirm after approval."
                : "The host reviews requests before they go live."}
          </small>
        </div>
      </fieldset>
    </form>
  );
}

function PrivateLink({ handle, mark }: { handle: string; mark: string }) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState("");
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 3500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  async function copy() {
    const url = new URL(
      receiptRoute(handle, mark),
      location.origin + location.pathname,
    ).href;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setManual("");
    } catch {
      setManual(url);
    }
  }
  return (
    <div className="dn-private">
      <button type="button" onClick={copy}>
        {copied ? <Check size={16} /> : <Link2 size={16} />}
        <span aria-live="polite">
          {copied ? "Link copied" : "Copy request link"}
        </span>
      </button>
      <small>Opens in this browser only</small>
      {manual && (
        <input
          readOnly
          aria-label="Private request link"
          value={manual}
          onFocus={(event) => event.target.select()}
        />
      )}
    </div>
  );
}
function FiberInvoice({
  address,
  amount,
  deadline,
  skew,
}: {
  address: string;
  amount: number;
  deadline: number;
  skew: number;
}) {
  const [result, setResult] = useState<"copied" | "manual">();
  const code = useRef<HTMLElement>(null);
  useEffect(() => {
    if (result !== "copied") return;
    const timer = window.setTimeout(() => setResult(undefined), 3500);
    return () => window.clearTimeout(timer);
  }, [result]);
  async function copy() {
    if (Date.now() + skew >= deadline) return;
    try {
      await navigator.clipboard.writeText(address);
      setResult("copied");
    } catch {
      // Some mobile browsers block clipboard writes. Leave the entire
      // original value selected for the device's own Copy command.
      if (code.current) window.getSelection()?.selectAllChildren(code.current);
      setResult("manual");
    }
  }
  return (
    <section className="dn-invoice" aria-label="Private Fiber invoice">
      <strong>Invoice amount · {price(amount)}</strong>
      <p>{devnetRequirement}</p>
      <code ref={code} dir="ltr" translate="no">
        {address}
      </code>
      <button className="dn-submit" type="button" onClick={copy}>
        {result === "copied" ? <Check size={17} /> : <Copy size={17} />}
        <b aria-live="polite">
          {result === "copied" ? "Invoice copied" : "Copy invoice"}
        </b>
      </button>
      {result === "manual" && (
        <small role="status">
          Use your device’s Copy command on the full invoice above.
        </small>
      )}
      <small>
        Keep the invoice private. Never publish or edit it. Check the amount on
        your node before paying. Settlement is final.
      </small>
    </section>
  );
}

type Command = "fund" | "withdraw";
function Receipt({
  page,
  ticket,
  action,
  payments,
  externalBeforeApproval,
  offline = false,
  busy,
  command,
  mark,
  skew,
  hasForm,
  error,
  reset,
  repeat,
}: {
  page: Page;
  ticket: Ticket;
  action: (command: Command) => void;
  command?: Command;
  mark?: string;
  skew: number;
  hasForm: boolean;
  error?: string;
  payments: boolean;
  externalBeforeApproval: boolean;
  offline?: boolean;
  busy: boolean;
  reset: () => void;
  repeat: () => void;
}) {
  const [now, setNow] = useState(Date.now);
  const deadline = receiptDeadline(ticket);
  const pending = ticket.status === "pending";
  useEffect(() => {
    if (!deadline) return;
    const tick = () => setNow(Date.now());
    tick();
    const clock = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(clock);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [deadline]);
  const {
    title,
    detail,
    amountLabel,
    step,
    steps,
    remaining,
    canFund,
    canWithdraw,
    canRepeat,
    external,
    invoiceOpen,
    fundingLabel,
    clockLabel,
    awaiting: awaitingHold,
  } = receiptProgress(
    ticket,
    page.thanks,
    now + skew,
    payments,
    externalBeforeApproval,
  );
  const { input } = ticket;
  const slip = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    const top = slip.current?.getBoundingClientRect().top;
    if (top !== undefined && (top < 0 || top > window.innerHeight / 2))
      slip.current?.scrollIntoView({ block: "start" });
  }, []);
  useEffect(() => {
    const previous = document.title;
    document.title =
      (offline
        ? "Reconnecting"
        : canFund
          ? fundingLabel
          : pending
            ? "Awaiting review"
            : title) + " · Fanfold";
    return () => {
      document.title = previous;
    };
  }, [canFund, fundingLabel, pending, title, offline]);
  const source = input.source;
  const label = source && sourceLabel(input.kind, source, ticket.seconds);
  const current = step ? steps.indexOf(step) : -1;
  const minimum = requiredMs(ticket.seconds) / 1000;
  const conditions = effectTerms(
    input.kind,
    ticket.seconds,
    ticket.requiredEffects,
  );
  const terms = useId();
  const holdOpen = awaitingHold && payments && !!remaining;
  return (
    <div className="dn-receipt dn-slip" ref={slip}>
      <div className="dn-slip-top">
        <div>
          <strong>
            {input.kind === "video" && input.amount > 0 && !ticket.trial
              ? "Tip with video request"
              : names[input.kind]}
          </strong>
          <small>
            <bdi>{input.name}</bdi>
            {label && (
              <>
                {" · "}
                <bdi>{label}</bdi>
              </>
            )}
          </small>
        </div>
        <div>
          {amountLabel && <small>{amountLabel}</small>}
          <strong>{ticket.trial ? "Free test" : price(input.amount)}</strong>
        </div>
      </div>
      {current >= 0 && (
        <ol className="dn-slip-steps" aria-label="Request progress">
          {steps.map((item, index) => (
            <li
              key={item}
              data-done={index < current}
              aria-current={index === current ? "step" : undefined}
            >
              {index < current && <Check size={14} aria-hidden />}
              {item}
            </li>
          ))}
        </ol>
      )}
      <div role="status" aria-atomic="true" className="dn-slip-status">
        <h2 ref={heading} tabIndex={-1}>
          {offline ? "Reconnecting…" : title}
        </h2>
        <p>
          {offline
            ? "We’ll check your request when the connection returns. Wait for an update before trying again."
            : detail}
        </p>
      </div>
      {!!remaining && !offline && (
        <div className="dn-slip-clock" data-action={canFund || invoiceOpen}>
          <span>{clockLabel}</span>
          <strong role="timer" aria-label={clockLabel}>
            {timeLeft(remaining)}
          </strong>
        </div>
      )}
      {invoiceOpen &&
        !offline &&
        ticket.externalInvoice &&
        deadline !== undefined && (
          <FiberInvoice
            key={ticket.externalInvoice.hash}
            address={ticket.externalInvoice.address}
            amount={input.amount}
            deadline={deadline}
            skew={skew}
          />
        )}
      {ticket.roomId && ticket.roomStatus === "playing" && !offline && (
        <a
          className="dn-submit"
          href={`#view/${ticket.handle}/${ticket.roomId}`}
        >
          {ticket.interactive ? "Join live round" : "View live scene"}
        </a>
      )}
      <div className="dn-tear" />
      {input.kind === "video" && <OpenVideo source={input.source} />}
      {input.message && (
        <blockquote dir="auto">
          {input.banner && <strong>Host note · </strong>}
          {input.message}
        </blockquote>
      )}
      {input.banner && !done(ticket) && (
        <figure className="dn-approved">
          <img
            src={`/api/media/${input.banner.asset}`}
            alt={`${input.name} banner`}
          />
          <figcaption>
            {placements[input.banner.placement].label} · {ticket.seconds}s
          </figcaption>
        </figure>
      )}
      {input.requireObs && !done(ticket) && !holdOpen && (
        <small className="dn-rules">Live OBS stream required for payment</small>
      )}
      {(holdOpen || (invoiceOpen && conditions)) && (
        <div className="dn-slip-terms" id={terms}>
          {input.kind === "sponsor" ? (
            <SponsorTerms
              banner={input.banner}
              requireObs={input.requireObs}
              amount={input.amount}
              seconds={ticket.seconds}
            />
          ) : conditions ? (
            <p>{conditions}</p>
          ) : (
            <p>
              {input.kind === "music"
                ? "The final overlay and music must each play for at least "
                : input.kind === "message"
                  ? "Your card must appear in the host’s browser or overlay for at least "
                  : "The final overlay must be visible for at least "}
              <strong>
                {minimum}s of {ticket.seconds}s (75%)
              </strong>{" "}
              for payment.
              {input.kind === "message" &&
                " Voice and live streaming are optional."}
            </p>
          )}
          <small>
            {external
              ? devnetRequirement
              : "Shared test funds only. No personal wallet needed."}
          </small>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {holdOpen && (
        <button
          type="button"
          disabled={busy || offline || !canFund}
          className="dn-submit"
          aria-describedby={terms}
          onClick={() => {
            if (deadline && Date.now() + skew < deadline) action("fund");
            else setNow(Date.now());
          }}
        >
          <b>
            {command === "fund"
              ? external
                ? "Getting invoice…"
                : "Requesting hold…"
              : ticket.stageBusy
                ? "Stage busy"
                : fundingLabel}
          </b>
          <span>{price(input.amount)}</span>
        </button>
      )}
      {canWithdraw && (
        <button
          type="button"
          className="dn-subtle"
          disabled={busy || offline}
          onClick={() => {
            if (deadline && Date.now() + skew < deadline) action("withdraw");
            else setNow(Date.now());
          }}
        >
          {command === "withdraw" ? "Withdrawing…" : "Withdraw request"}
        </button>
      )}
      <div className="dn-again">
        {canRepeat && (
          <button
            disabled={busy}
            type="button"
            className="dn-submit"
            onClick={repeat}
          >
            <RotateCcw size={16} />
            Use this request again
          </button>
        )}
        <button
          disabled={busy}
          type="button"
          className={done(ticket) ? "dn-subtle" : "dn-new"}
          onClick={reset}
        >
          {hasForm ? "Back to form" : "New request"}
        </button>
      </div>
      {mark && <PrivateLink handle={ticket.handle} mark={mark} />}
      {done(ticket) && <PlaybackReport ticket={ticket} />}
    </div>
  );
}
type Trial = {
  input: RequestInput;
  seconds: number;
  handle?: string;
  revision?: number;
};
type CarryRequest = (handle: string, input: RequestInput) => void;
function ChooseChannel({
  input,
  onUse,
}: {
  input: RequestInput;
  onUse: CarryRequest;
}) {
  const [busy, working] = useState(false);
  const [error, warn] = useState("");
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  async function visit(raw: string) {
    if (busy) return;
    const parsed = Handle.safeParse(
      raw
        .trim()
        .split("#p/")
        .at(-1)
        ?.replace(/^@/, "")
        .replace(/\/sponsor$/, ""),
    );
    if (!parsed.success || parsed.data === "demo")
      return warn("Enter the handle of a creator with a saved page.");
    working(true);
    warn("");
    try {
      const { channel, payments } = await loadMenu(parsed.data);
      const next = reprice(channel.page, input, payments);
      if (here.current) onUse(channel.handle, next);
    } catch (e) {
      if (here.current) warn((e as Error).message);
    } finally {
      if (here.current) working(false);
    }
  }
  return (
    <form
      className="dn-carry"
      onSubmit={(e) => {
        e.preventDefault();
        void visit(String(new FormData(e.currentTarget).get("handle")));
      }}
    >
      <label>
        Creator handle or page link
        <input
          required
          name="handle"
          placeholder="@channel"
          autoCapitalize="none"
          spellCheck={false}
        />
      </label>
      <button className="dn-submit" type="submit" disabled={busy}>
        {busy ? "Checking page…" : "Review on creator’s page"}
      </button>
      <small>
        Bring this draft to a channel and check its terms. Nothing is sent until
        you confirm.
      </small>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

// Saving can change the test's terms while the review stays open. Keep the
// original input and recheck it against the exact revision we will submit.
function checkTrial(trial: Trial, channel: Channel) {
  if (trial.handle !== channel.handle)
    return { error: "This test belongs to another page." };
  try {
    const { seconds } = checkRequest(channel.page, trial.input);
    if (trial.input.kind === "video" && trial.input.source) {
      const clip = reviewClip(readLink(trial.input.source), seconds);
      if (clip.error) return { error: clip.error };
    }
    return { seconds };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

function PreviewReceipt({
  carry,
  trial,
  channel,
  unsaved,
  page,
  reset,
}: {
  trial: Trial;
  carry?: CarryRequest;
  channel?: Channel;
  unsaved?: boolean;
  page: Page;
  reset: () => void;
}) {
  const [busy, working] = useState(false);
  const [queued, success] = useState(false);
  const [failure, warn] = useState("");
  const trialId = useRef<string | undefined>(undefined);
  const sponsorOffer = page.offers.find((offer) => offer.kind === "sponsor");
  const saved = channel && !unsaved ? checkTrial(trial, channel) : undefined;
  const updated = channel && trial.revision !== channel.revision;
  const conditions =
    !channel && trial.input.amount > 0
      ? effectTerms(
          trial.input.kind,
          trial.seconds,
          challengeEffects(page.challenge),
        )
      : undefined;
  async function sendTrial() {
    if (!channel || !saved?.seconds || busy || queued) return;
    working(true);
    warn("");
    try {
      trialId.current ??= crypto.randomUUID();
      await api<Ticket>("account/trial", {
        handle: channel.handle,
        revision: channel.revision,
        id: trialId.current,
        input: trial.input,
      });
      success(true);
    } catch (error) {
      warn((error as Error).message);
    } finally {
      working(false);
    }
  }
  return (
    <div className="dn-receipt">
      {queued && <Check size={24} />}
      <h2>{queued ? "Test sent to inbox" : "Review request"}</h2>
      <div className="dn-length">
        <strong>
          {trial.input.kind === "video" && trial.input.amount > 0
            ? "Tip with video request"
            : names[trial.input.kind]}
        </strong>
        <b>{channel ? "Free test" : price(trial.input.amount)}</b>
      </div>
      {channel && trial.input.amount > 0 && (
        <small>Regular price · {price(trial.input.amount)}</small>
      )}
      <p>
        {trial.input.name}
        {trial.input.source &&
          ` · ${sourceLabel(trial.input.kind, trial.input.source, saved?.seconds ?? trial.seconds)}`}
      </p>
      {trial.input.kind === "video" && (
        <OpenVideo source={trial.input.source} />
      )}
      {conditions ? (
        <small className="dn-rules">{conditions}</small>
      ) : (
        (trial.input.kind === "video" || trial.input.kind === "mask") && (
          <small className="dn-rules">
            The host controls this output. What appears on stream can’t be
            verified.
          </small>
        )
      )}
      {(trial.input.kind === "message" || trial.input.kind === "video") && (
        <MessagePreview
          page={page}
          name={trial.input.name}
          amount={trial.input.amount}
          message={trial.input.message}
          trial={!!channel}
          videoSource={
            trial.input.kind === "video" ? trial.input.source : undefined
          }
        />
      )}
      {trial.input.kind !== "message" &&
        trial.input.kind !== "video" &&
        trial.input.message && (
          <blockquote>
            {trial.input.banner && <strong>Host note · </strong>}
            {trial.input.message}
          </blockquote>
        )}
      {trial.input.kind === "sponsor" && (
        <SponsorPreview
          page={page}
          banner={trial.input.banner}
          name={trial.input.name}
          amount={trial.input.amount}
          message={trial.input.message}
          trial={!!channel}
          requireObs={trial.input.requireObs}
        />
      )}
      {trial.input.kind === "sponsor" && sponsorOffer && !channel && (
        <SponsorTerms
          amount={trial.input.amount}
          seconds={sponsorOffer.seconds}
          banner={trial.input.banner}
          requireObs={trial.input.requireObs}
        />
      )}
      {queued ? (
        <>
          <p role="status">Your free test is waiting for review.</p>
          <a className="dn-submit" href="#inbox">
            Open inbox
          </a>
        </>
      ) : channel && unsaved ? (
        <p role="status">
          Use <b>Save page</b> to publish your changes and try this request for
          free. Your input will stay here.
        </p>
      ) : saved?.error ? (
        <p role="alert">
          {saved.error} Go back to edit your test without losing your text.
        </p>
      ) : saved?.seconds ? (
        <>
          {updated && (
            <p role="status">
              Updated for the saved page · {saved.seconds}s
              {trial.input.kind === "challenge" &&
                page.challenge &&
                " final card"}
            </p>
          )}
          <p>
            This test is free. Starting it in Host will also show it on
            connected overlays.
          </p>
          <button
            type="button"
            className="dn-submit"
            disabled={busy}
            onClick={sendTrial}
          >
            {busy ? "Sending test…" : "Send a test to inbox"}
          </button>
        </>
      ) : carry ? (
        <ChooseChannel input={trial.input} onUse={carry} />
      ) : (
        <p>Preview only. No request was sent.</p>
      )}
      {failure && <p role="alert">{failure}</p>}
      <button
        className="dn-subtle"
        type="button"
        disabled={busy}
        onClick={reset}
      >
        Back to form
      </button>
    </div>
  );
}
export function DonationPreview({
  carry,
  page,
  channel,
  unsaved,
  brand,
}: {
  brand?: string;
  carry?: CarryRequest;
  page: Page;
  channel?: Channel;
  unsaved?: boolean;
}) {
  const [trial, show] = useState<Trial>();
  const [review, setReview] = useState(false);
  return (
    <PageFrame page={page} preview>
      {trial && review ? (
        <PreviewReceipt
          carry={carry}
          trial={trial}
          page={page}
          channel={channel}
          unsaved={unsaved}
          reset={() => setReview(false)}
        />
      ) : (
        <RequestForm
          preview
          trial={!!channel}
          seed={trial?.input}
          initialBrand={brand}
          page={page}
          send={async (input) => {
            setReview(true);
            show({
              input,
              seconds: checkRequest(page, input).seconds,
              handle: channel?.handle,
              revision: channel?.revision,
            });
          }}
        />
      )}
    </PageFrame>
  );
}
function remember(key: string, id?: string) {
  try {
    if (id) localStorage.setItem(key, id);
    else localStorage.removeItem(key);
  } catch {
    /* The current receipt remains usable without local storage. */
  }
}
function lastTicket(key: string) {
  try {
    const value = localStorage.getItem(key);
    return value && /^[a-f0-9-]{36}$/.test(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function saveRoute(handle: string, marker?: string, sponsor = false) {
  // Keep the current history entry so Back still returns to the creator.
  const hash = sponsor
    ? "#p/" + handle + "/sponsor"
    : receiptRoute(handle, marker);
  if (
    location.hash === hash ||
    location.hash.split("/")[1] !== handle ||
    !location.hash.startsWith("#p/")
  )
    return;
  try {
    history.replaceState(history.state, "", hash);
  } catch {
    // Embedded webviews may restrict history. The copy button still works.
  }
}

type ViewerConfig = { payments: boolean; viewerPayer?: "shared" | "external" };
async function loadMenu(handle: string) {
  const [channel, config] = await Promise.all([
    api<Channel>(`channel/${handle}`),
    api<ViewerConfig>("config").catch((): ViewerConfig => ({
      payments: false,
    })),
  ]);
  return {
    channel,
    payments: config.payments === true,
    externalPayer: config.viewerPayer === "external",
  };
}
function Viewer({
  channel: initial,
  payments: enabled,
  externalPayer: external,
  brand,
  draft,
  receipt,
}: {
  receipt?: string;
  draft?: RequestInput;
  brand?: string;
  channel: Channel;
  payments: boolean;
  externalPayer: boolean;
}) {
  const [{ channel, payments, externalPayer }, refresh] = useState({
    channel: initial,
    payments: enabled,
    externalPayer: external,
  });
  const [seed, prefill] = useState<RequestInput | undefined>(draft);
  const { handle, page, revision } = channel;
  const key = `ff-receipt-${handle}`;
  const [id, select] = useState(() =>
    receipt
      ? resolveReceipt(handle, receipt)
      : draft || brand !== undefined
        ? undefined
        : lastTicket(key),
  );
  const [mark, setMark] = useState<string>();
  const [missing, setMissing] = useState(!!receipt && !id);
  const [ticket, show] = useState<Ticket>();
  const [error, warn] = useState("");
  const [offline, disconnected] = useState(false);
  const [busy, working] = useState(false);
  const [command, setCommand] = useState<Command>();
  const [skew, setSkew] = useState(0);
  const [hasForm, preserveForm] = useState(false);
  const [formKey, newForm] = useState(0);
  const attempt = useRef<{ input: string; id: string } | undefined>(undefined);
  const terminal = !!ticket && done(ticket);
  const active = ticket?.id;
  const roomId = ticket?.roomId;
  useEffect(() => {
    if (!active) return;
    const saved = linkReceipt({ handle, id: active, roomId });
    setMark(saved);
    saveRoute(handle, saved);
    // A public creator link should not keep reopening a finished order.
    if (terminal && saved && lastTicket(key) === active) remember(key);
  }, [handle, active, roomId, terminal, key]);

  // A stale alias or lost guest cookie is different from a network failure.
  // Stop on 404 and never fall back silently to another request.
  useEffect(() => {
    if (!id || busy || terminal || missing) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    let fetching = false;
    async function poll() {
      if (fetching || signal.aborted) return;
      window.clearTimeout(timer);
      fetching = true;
      try {
        const response = await fetch(`/api/tickets/${id}`, {
          cache: "no-store",
          signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        });
        if (signal.aborted) return;
        const next: Ticket | undefined = response.ok
          ? await response.json()
          : undefined;
        if (signal.aborted) return;
        if (
          response.status === 404 ||
          response.status === 400 ||
          (next && (next.handle !== handle || next.id !== id))
        ) {
          disconnected(false);
          setMissing(true);
          show(undefined);
          if (lastTicket(key) === id) remember(key);
          return;
        }
        if (!next) throw Error();
        // Keep the 3-minute decision usable if the device clock is off.
        setSkew(receiptClockOffset(response.headers.get("date"), Date.now()));
        show(next);
        if (next.fundingRequested || done(next) || next.stageBusy) warn("");
        disconnected(false);
        if (done(next)) return;
      } catch {
        if (signal.aborted) return;
        disconnected(true);
      } finally {
        fetching = false;
      }
      timer = window.setTimeout(poll, document.hidden ? 6000 : 1600);
    }
    const resume = () => {
      if (!document.hidden) void poll();
    };
    void poll();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, [id, handle, key, busy, terminal, missing]);
  async function send(input: RequestInput) {
    const data = JSON.stringify(input);
    if (attempt.current?.input !== data)
      attempt.current = { input: data, id: crypto.randomUUID() };
    const requestId = attempt.current.id;
    working(true);
    remember(key, requestId);
    const created = await postRequest(handle, {
      input,
      id: requestId,
      revision,
    })
      .catch((e: unknown) => {
        // Preserve the request ID after a connection loss so a refresh can
        // recover an acknowledged request. Validation failures create no ticket.
        if (
          e instanceof Error &&
          !(e instanceof TypeError) &&
          !(e instanceof DOMException) &&
          lastTicket(key) === requestId
        )
          remember(key);
        throw e;
      })
      .finally(() => working(false));
    show(created);
    select(created.id);
    attempt.current = undefined;
  }
  async function action(command: Command) {
    if (!id || !ticket || ticket.id !== id || busy || offline || missing)
      return;
    const progress = receiptProgress(
      ticket,
      page.thanks,
      Date.now() + skew,
      payments,
    );
    if (command === "fund" ? !progress.canFund : !progress.canWithdraw) return;
    working(true);
    setCommand(command);
    warn("");
    try {
      show(await api<Ticket>(`tickets/${id}/${command}`, {}));
    } catch (error) {
      // Another viewer can claim the stage between the last poll and the
      // click. Refresh availability immediately, without placing a retry.
      if (
        command === "fund" &&
        error instanceof Error &&
        error.message === stageBusyNotice
      )
        show((current) => current && { ...current, stageBusy: true });
      else {
        // A missing response does not imply a failed invoice request.
        // Wait for a fresh viewer ticket before exposing another action.
        if (command === "fund" && progress.external) disconnected(true);
        warn((error as Error).message);
      }
    } finally {
      setCommand(undefined);
      working(false);
    }
  }
  async function repeat() {
    if (!ticket || !terminal || busy) return;
    working(true);
    warn("");
    try {
      const menu = await loadMenu(handle);
      const next = reprice(
        menu.channel.page,
        ticket.input,
        menu.payments,
        "repeat",
      );
      refresh(menu);
      reset();
      newForm((n) => n + 1);
      prefill(next);
    } catch (error) {
      warn((error as Error).message);
    } finally {
      working(false);
    }
  }
  function reset() {
    if (!hasForm) prefill(undefined);
    preserveForm(false);
    attempt.current = undefined;
    saveRoute(handle, undefined, brand !== undefined);
    setMark(undefined);
    setMissing(false);
    if (lastTicket(key) === id) remember(key);
    show(undefined);
    disconnected(false);
    warn("");
    select(undefined);
  }
  return (
    <PageFrame page={page} preview={false}>
      {/* Keep the unfinished form while inspecting another request, but
          suspend its effects (audio preview, etc.) until the viewer returns. */}
      {((!id && !missing) || hasForm) && (
        <Activity mode={id || missing ? "hidden" : "visible"}>
          <RequestForm
            key={formKey}
            initialBrand={brand}
            page={page}
            send={send}
            reload={async () => {
              const updated = await loadMenu(handle);
              refresh(updated);
              attempt.current = undefined;
              return updated.channel.page;
            }}
            carried={!!draft && seed === draft}
            payments={payments}
            externalPayer={externalPayer}
            seed={seed}
          />
        </Activity>
      )}
      {missing ? (
        <div className="dn-receipt">
          <h2>Request unavailable</h2>
          <p role="alert">
            Open this link in the browser you used to send it. Clearing site
            data or switching browsers can make a link unavailable.
          </p>
          <button type="button" className="dn-subtle" onClick={reset}>
            {hasForm ? "Back to form" : "Open a new form"}
          </button>
        </div>
      ) : !id ? null : ticket ? (
        <Receipt
          key={ticket.id}
          page={page}
          ticket={ticket}
          action={action}
          payments={payments}
          externalBeforeApproval={externalPayer}
          command={command}
          mark={mark}
          skew={skew}
          hasForm={hasForm}
          error={error}
          busy={busy || offline}
          offline={offline}
          reset={reset}
          repeat={repeat}
        />
      ) : (
        !offline && <p role="status">Checking your last request…</p>
      )}
      {offline && !ticket && (
        <div role="alert">
          Couldn’t check your request in this browser. Retrying…
          <button type="button" className="dn-subtle" onClick={reset}>
            {hasForm ? "Back to form" : "Open a new form"}
          </button>
        </div>
      )}
      <MyRequests
        handle={handle}
        active={id}
        payments={payments}
        disabled={busy}
        onOpen={(next) => {
          if (next === id || busy) return;
          remember(key, next);
          setMissing(false);
          setMark(undefined);
          if (!id && !missing) preserveForm(true);
          show(undefined);
          select(next);
          disconnected(false);
          warn("");
          window.scrollTo(0, 0);
        }}
      />
    </PageFrame>
  );
}
type PublicPageProps = {
  handle: string;
  brand?: string;
  draft?: RequestInput;
  receipt?: string;
};
function LoadChannel({ handle, brand, draft, receipt }: PublicPageProps) {
  const [menu, setMenu] = useState<Awaited<ReturnType<typeof loadMenu>>>();
  const [failure, warn] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let alive = true;
    const parsed = Handle.safeParse(handle);
    if (!parsed.success) {
      warn("Check the channel link.");
      return;
    }
    loadMenu(parsed.data).then(
      (next) => {
        if (alive) setMenu(next);
      },
      (error) => {
        if (alive)
          warn(attempt ? `Still unavailable. ${error.message}` : error.message);
      },
    );
    return () => {
      alive = false;
    };
  }, [handle, attempt]);
  return menu ? (
    <Viewer {...menu} brand={brand} draft={draft} receipt={receipt} />
  ) : (
    <div className="dn-loading">
      {failure ? (
        <>
          <p role="alert">{failure}</p>
          <form
            className="dn-retry"
            onSubmit={(e) => {
              e.preventDefault();
              const raw = String(
                new FormData(e.currentTarget).get("handle"),
              ).trim();
              const next = Handle.safeParse(
                raw
                  .split("#p/")
                  .at(-1)
                  ?.replace(/^@/, "")
                  .replace(/\/sponsor$/, ""),
              );
              if (!next.success) return warn("Check the channel name or link.");
              const hash = `#p/${next.data}${brand !== undefined || raw.endsWith("/sponsor") ? "/sponsor" : ""}`;
              if (hash === location.hash) {
                warn("");
                retry(attempt + 1);
              } else location.hash = hash;
            }}
          >
            <input
              aria-label="Channel name or link"
              name="handle"
              defaultValue={handle}
              required
            />
            <button type="submit" className="btn primary">
              Open page
            </button>
          </form>
          <a href="#home">Back to Fanfold</a>
          <button
            className="btn"
            type="button"
            onClick={() => {
              warn("");
              retry(attempt + 1);
            }}
          >
            Try again
          </button>
        </>
      ) : (
        <p role="status">Opening requests…</p>
      )}
    </div>
  );
}
export function Donate(props: PublicPageProps) {
  return <LoadChannel key={props.handle} {...props} />;
}
