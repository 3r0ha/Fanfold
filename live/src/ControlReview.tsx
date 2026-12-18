import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check } from "lucide-react";
import { announcement, alertSettings } from "../shared/alerts.ts";
import { names, type Channel } from "../shared/channel.ts";
import { price, summary } from "./inboxItems";
import {
  confirmAction,
  inspectAction,
  type Review,
} from "./controlReviewModel";
import "./control-review.css";

type Props = {
  encoded: string;
  channel: Channel;
  onSave: (c: Channel) => void;
};

function copy({ action: a, ticket }: Review) {
  switch (a.action) {
    case "pause":
      return [
        "Pause new requests",
        "Viewers won’t be able to send anything new. Existing requests and your live show stay as they are.",
        "Pause requests",
        "New requests paused",
      ];
    case "resume":
      return [
        "Reopen requests",
        "Viewers can send requests again through the offers enabled on your donation page.",
        "Reopen requests",
        "Requests reopened",
      ];
    case "cooldown":
      return [
        "Change the wait between requests",
        "This applies per viewer in the same browser. Your blocked words, videos and audio sites stay the same.",
        a.seconds ? "Set wait time" : "Turn off wait",
        "Wait time updated",
      ];
    case "trial":
      return [
        "Try a donation",
        "This adds one free test to your inbox. Accept the test there and start it in Host when you’re ready.",
        "Add free test",
        "Test added to your inbox",
      ];
    case "replay":
      return [
        "Prepare a free replay",
        "Host will use the original card and voice settings. You start the replay separately. The viewer won’t be charged again.",
        "Prepare replay",
        "Replay ready in Host",
      ];
    case "accept":
      return [
        "Accept this request",
        ticket?.trial || !ticket?.input.amount
          ? "This free request will take the stage. You start playback separately in Host."
          : `The ${ticket.input.kind === "sponsor" ? "sponsor" : "viewer"} will have 3 minutes to confirm a hold. You still decide when to start the show in Host.`,
        "Accept request",
        "Request accepted",
      ];
    case "reject":
      return [
        "Decline this request",
        "The request will close without a charge. To try again, the sender must submit a new request.",
        "Decline request",
        "Request declined",
      ];
  }
}

function Details({
  review,
  onImage,
}: {
  review: Review;
  onImage: (status: "ready" | "error") => void;
}) {
  const { before, action, ticket, channel } = review;
  if (action.action === "cooldown")
    return (
      <div className="cr-wait">
        {before ? `${before}s` : "Off"}{" "}
        <ArrowRight size={22} aria-label="changes to" />{" "}
        <strong>{action.seconds ? `${action.seconds}s` : "Off"}</strong>
      </div>
    );
  if (!ticket) return null;
  const { input, seconds } = ticket;
  const { kind, banner } = input;
  const reading =
    kind === "message" &&
    (action.action === "trial" || action.action === "accept");
  const line = reading && announcement(channel.page, input, !!ticket.trial);
  return (
    <section className="cr-ticket" aria-label="Request details">
      <header>
        <strong>
          <bdi>{input.name}</bdi>
        </strong>
        <span>{price(ticket)}</span>
      </header>
      <small>
        {names[kind]} · {seconds}s{input.requireObs && " · Live OBS required"}
      </small>
      {input.message && (
        <p dir="auto">
          {banner && <strong>Private note · </strong>}
          {input.message}
        </p>
      )}
      {input.source && <p dir="auto">{input.source}</p>}
      {kind === "challenge" && channel.page.challenge && (
        <small>Challenge · {channel.page.challenge.name}</small>
      )}
      {banner && (
        <>
          <img
            src={`/api/media/${banner.asset}`}
            alt="Sponsor artwork"
            onLoad={() => onImage("ready")}
            onError={() => onImage("error")}
          />
          <small>{summary(ticket)}</small>
        </>
      )}
      {reading && (
        <div>
          {line ? (
            <>
              <small>Spoken on air</small>
              <p dir="auto">{line.text}</p>
            </>
          ) : (
            <small>Voice off for this message</small>
          )}
          {!ticket.trial &&
            input.amount > 0 &&
            !alertSettings(channel.page).showAmount && (
              <small>Amount hidden on air</small>
            )}
        </div>
      )}
    </section>
  );
}

function errorMessage(e: unknown, applying = false) {
  if (
    !(e instanceof Error) ||
    e instanceof TypeError ||
    e.name === "TimeoutError" ||
    e instanceof SyntaxError
  )
    return applying
      ? "Couldn’t confirm the result. Check your channel before trying again."
      : "Couldn’t reach the studio. Check your connection and try again.";
  return e.message;
}

export function ControlReview(props: Props) {
  const [attempt, reload] = useState(0);
  return (
    <ReviewPage
      key={`${props.channel.handle}/${props.encoded}/${attempt}`}
      {...props}
      retry={() => reload((n) => n + 1)}
    />
  );
}

function ReviewPage({
  encoded,
  channel,
  onSave,
  retry,
}: Props & { retry: () => void }) {
  const [review, setReview] = useState<Review>();
  const [image, setImage] = useState<"ready" | "error">();
  const [problem, warn] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, finish] = useState(false);
  const active = useRef(false);
  const saving = useRef(false);
  useEffect(() => {
    let closed = false;
    active.current = true;
    let timer: number | undefined;
    inspectAction(encoded, channel.handle)
      .then((next) => {
        if (closed) return;
        setReview(next);
        timer = window.setTimeout(
          () => {
            if (!closed && !saving.current)
              warn("This review expired. Ask for a new link.");
          },
          Math.max(0, next.action.expiresAt - Date.now()),
        );
      })
      .catch((err) => {
        if (!closed) warn(errorMessage(err));
      });
    return () => {
      closed = true;
      active.current = false;
      clearTimeout(timer);
    };
  }, [encoded, channel.handle]);

  async function apply() {
    if (!review || saving.current || done || problem) return;
    saving.current = true;
    setBusy(true);
    try {
      const updated = await confirmAction(
        encoded,
        review,
        () => active.current && location.hash === `#confirm/${encoded}`,
      );
      if (!active.current) return;
      finish(true);
      if (updated) onSave(updated);
    } catch (e) {
      if (active.current) warn(errorMessage(e, true));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  const action = review?.action;
  const [title, impact, button, result] = review ? copy(review) : [];
  const ready =
    action?.action === "replay" ||
    (action?.action === "accept" &&
      (review?.ticket?.trial || !review?.ticket?.input.amount));
  const needsImage =
    !!review?.ticket?.input.banner && action?.action === "accept";
  return (
    <main className="control-review">
      <header>
        <span>
          Review for <bdi>@{channel.handle}</bdi>
        </span>
        {action && !done && !problem && (
          <small>
            Expires at{" "}
            {new Date(action.expiresAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </small>
        )}
      </header>
      {done ? (
        <>
          <h1 role="status">
            <Check aria-hidden="true" />
            {result}
          </h1>
          <a className="btn primary" href={ready ? "#host" : "#inbox"}>
            {ready ? "Open Host" : "Open inbox"}{" "}
            <ArrowRight size={16} aria-hidden="true" />
          </a>
        </>
      ) : problem ? (
        <>
          <h1>Review unavailable</h1>
          <p role="alert">{problem}</p>
          <footer>
            <a className="btn" href="#inbox">
              Open inbox
            </a>
            <button type="button" className="btn primary" onClick={retry}>
              Check again
            </button>
          </footer>
        </>
      ) : review ? (
        <>
          <h1>{title}?</h1>
          <Details review={review} onImage={setImage} />
          <p>{impact}</p>
          {needsImage && image !== "ready" && (
            <p role="status">
              {image === "error"
                ? "The banner couldn’t load. Check the image in your inbox."
                : "Loading the banner for review…"}
            </p>
          )}
          <footer>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => location.replace("#inbox")}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={busy || (needsImage && image !== "ready")}
              onClick={apply}
            >
              {busy ? "Checking…" : button}
            </button>
          </footer>
        </>
      ) : (
        <p role="status">Checking your channel…</p>
      )}
    </main>
  );
}
