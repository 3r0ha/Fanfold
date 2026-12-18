import type { HostSetup } from "../shared/assistStudio.ts";
import { enableAudio } from "./Art";
import { prepareSpeech } from "./speech";
import { lazy, Suspense, useState, useRef, useEffect } from "react";
import { ArrowRight, Check } from "lucide-react";
import { ZodError } from "zod";

import { Art } from "./Art";
import { api } from "./document";
import { inspectReview, WrongStudio } from "./assistReviewModel";
import type { Approval } from "../shared/assistOperation.ts";
import "./control-review.css";
import "./assist-review.css";

const Preview = lazy(() =>
  import("./Donate").then((m) => ({ default: m.DonationPreview })),
);
type Review = Awaited<ReturnType<typeof inspectReview>>;
function Artwork({ approval: a }: { approval: Approval }) {
  const [index, select] = useState(0);
  const [fraction, scrub] = useState(0.5);
  const [preview, expand] = useState(false);
  const stages =
    a.previewScenario?.stages ?? (a.previewStage ? [a.previewStage] : []);
  const stage = stages[index];
  const at = stage
    ? Math.min(stage.seconds - 0.01, stage.seconds * fraction)
    : 0;
  const source = a.previewPage ?? a.previewScenario ?? a.layers;
  return (
    <>
      {stage && (
        <>
          <div className="ar-stage">
            <Art
              stage={stage}
              score={0}
              count={0}
              elapsed={at}
              remaining={stage.seconds - at}
              preview={false}
              scrub
              vars={a.previewScenario?.variables}
            />
          </div>
          <label className="ar-scrub">
            <span>Preview time</span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.001"
              value={fraction}
              aria-valuetext={at.toFixed(1) + " seconds"}
              onChange={(e) => scrub(e.target.valueAsNumber)}
            />
            <output>
              {at.toFixed(1)} / {stage.seconds}s
            </output>
          </label>
          {stages.length > 1 && (
            <select
              aria-label="Preview a scene"
              value={index}
              onChange={(e) => select(Number(e.target.value))}
            >
              {stages.map((s, i) => (
                <option key={s.id} value={i}>
                  {i + 1} · {s.title}
                </option>
              ))}
            </select>
          )}
        </>
      )}
      {a.previewPage && (
        <details onToggle={(e) => expand(e.currentTarget.open)}>
          <summary>Preview the donation page</summary>
          {preview && (
            <div className="ar-page">
              <Suspense fallback="Loading preview…">
                <Preview page={a.previewPage} />
              </Suspense>
            </div>
          )}
        </details>
      )}
      {source && (
        <details>
          <summary>Inspect all settings</summary>
          <pre>{JSON.stringify(source, null, 2)}</pre>
        </details>
      )}
    </>
  );
}
function message(e: unknown) {
  return e instanceof ZodError
    ? "These details don’t match the current studio. Check the selection and request a new review."
    : e instanceof Error
      ? e.message
      : "Open Fanfold to check the outcome before trying again.";
}
export function AssistReview({
  id,
  onAccount,
  onHost,
}: {
  id: string;
  onHost: (setup: HostSetup) => void;
  onAccount: (channel: import("../shared/channel.ts").Channel) => void;
}) {
  const [plan, prepare] = useState<HostSetup>();
  const [goHost, transition] = useState<string>();
  const [outcome, setOutcome] = useState<{
    title: string;
    description: string;
  }>();
  const [review, set] = useState<Review>();
  const [done, finish] = useState<"confirmed" | "declined">();
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  const [login, signIn] = useState(false);
  const [image, loaded] = useState<"ready" | "failed">();
  const active = useRef(false);
  const lock = useRef(false);
  useEffect(() => {
    let stale = false;
    active.current = true;
    inspectReview(id, api).then(
      (r) => {
        if (!stale) set(r);
      },
      (e) => {
        if (!stale) {
          warn(message(e));
          signIn(e instanceof WrongStudio);
        }
      },
    );
    return () => {
      stale = true;
      active.current = false;
    };
  }, [id]);
  useEffect(() => {
    if (!review || busy || done) return;
    const timer = setTimeout(
      () => warn("This review expired. Ask for a new one."),
      Math.max(0, review.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [review, busy, done]);
  const a = review?.approval;
  const allowed = !!a && (!a.image || image === "ready");
  const stillHere = () => active.current && location.hash === "#assist/" + id;
  async function decide(accept: boolean) {
    if (
      lock.current ||
      done ||
      !stillHere() ||
      (accept && (!review || !allowed || error))
    )
      return;
    lock.current = true;
    wait(true);
    try {
      if (accept && review) {
        const data = await review.accept(stillHere);
        if (review.tool === "send_request") {
          setOutcome({
            title: "Sent for review",
            description: data.externalPayer
              ? "Open your receipt. Once the host accepts, you have three minutes to request an invoice and pay it from your own node on the same private Fiber devnet. Nothing has been charged."
              : data.amount
                ? "Keep your receipt open. Once the host accepts, you have three minutes to confirm the hold. Nothing has been charged."
                : "Follow your request in My requests. This show is free.",
          });
        } else if (review.tool === "prepare_request") {
          setOutcome({
            title: "Quote shared",
            description:
              "The assistant can read your quote once. No request was sent and no funds were reserved.",
          });
        } else if (review.tool === "fund_request" && data.externalPayer) {
          setOutcome({
            title: "Invoice requested",
            description:
              "Open your receipt in My requests. Check the amount and pay from a separate node on the same private Fiber devnet before the timer ends. Keep the invoice out of chat.",
          });
        } else if (
          review.tool === "fund_request" ||
          review.tool === "fund_round"
        ) {
          setOutcome({
            title: "Check your reservation",
            description:
              "Keep the receipt or show open while Fiber confirms the hold. Payment depends on the outcome of the show.",
          });
        }
        if (review.tool === "configure_host") {
          prepare(data.settings as HostSetup);
          transition(
            "Choose Open Host here to apply your settings. Other tabs will stay as they are.",
          );
        }
        if (review.tool === "start_round") {
          if (data.started === false)
            transition(
              "Your round is still ready. Open Host and press Start there to enable playback.",
            );
          else {
            if (data.roomId && data.status === "playing") {
              try {
                sessionStorage.setItem(
                  "fanfold.assistedStart",
                  String(data.roomId),
                );
              } catch {
                /* Host can still stop the entire round. */
              }
            }
            transition(
              "The show has started. Open Host in this tab to keep the controls available. Keep your player or OBS source visible.",
            );
          }
        }
      } else await api("assist/decline", { id });
      finish(accept ? "confirmed" : "declined");
      if (accept && review?.role === "owner") {
        const channel = await api<
          import("../shared/channel.ts").Channel | null
        >("account").catch(() => null);
        if (channel?.handle === review.handle && stillHere())
          onAccount(channel);
      }
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  const next =
    done === "confirmed" && a?.next?.href.startsWith("#")
      ? a.next
      : { href: "#home", label: "Back to Fanfold" };
  return (
    <main className="control-review ff-assist">
      <header>
        <a className="ff-word" href="#home">
          <img src="/fanfold.png" alt="" />
          Fanfold
        </a>
        {review && (
          <bdi>
            {review.role === "owner" ? "Studio" : "Viewer"} · @{review.handle}
          </bdi>
        )}
      </header>
      {done ? (
        <>
          <h1 role="status">
            <Check aria-hidden="true" />
            {done === "declined"
              ? "Request declined"
              : goHost
                ? plan
                  ? "Host settings ready"
                  : "Continue in Host"
                : (outcome?.title ?? "Request completed")}
          </h1>
          <p>
            {done === "declined"
              ? "No action was taken. The assistant will only see that you declined."
              : (outcome?.description ??
                goHost ??
                "Your assistant can now collect this result once. You can close this tab.")}
          </p>
          {plan ? (
            <button
              className="btn primary"
              type="button"
              onClick={() => {
                if (plan.audioOutput === "host" && plan.autoPlay) {
                  enableAudio();
                  prepareSpeech();
                }
                onHost(plan);
                location.hash = "host";
              }}
            >
              Open Host <ArrowRight size={16} />
            </button>
          ) : (
            <a className="btn primary" href={next.href}>
              {next.label}
              <ArrowRight size={16} />
            </a>
          )}
        </>
      ) : error ? (
        <>
          <h1>{login ? "Open the right studio" : "Review unavailable"}</h1>
          <p role="alert">{error}</p>
          {!lock.current && (
            <button
              type="button"
              className="btn"
              onClick={() => decide(false)}
              disabled={busy}
            >
              Decline request
            </button>
          )}
          {login ? (
            <footer>
              <a
                className="btn"
                target="_blank"
                rel="noreferrer"
                href="#account/login"
              >
                Open account
              </a>
              <button
                type="button"
                className="btn primary"
                onClick={() => location.reload()}
              >
                Check again
              </button>
            </footer>
          ) : (
            <a className="btn" href="#home">
              Back to Fanfold
            </a>
          )}
        </>
      ) : review && a ? (
        <>
          <h1>{a.title}</h1>
          <p>{a.detail}</p>
          {a.image && (
            <img
              className="ar-image"
              alt="Artwork for this request"
              src={a.image}
              onLoad={() => loaded("ready")}
              onError={() => loaded("failed")}
            />
          )}
          {image === "failed" && (
            <p role="alert">
              The artwork didn’t load. Reload this page to review it before
              continuing.
            </p>
          )}
          {!!a.facts?.length && (
            <dl>
              {a.facts.map(([label, value]) => (
                <div key={JSON.stringify([label, value])}>
                  <dt>{label}</dt>
                  <dd dir="auto">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          <Artwork approval={a} />
          <p className="ar-permission">
            Only approve a request you made. Your assistant can collect the
            result once. This link closes at{" "}
            <time>
              {new Date(review.expiresAt).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </time>
            .
          </p>
          <footer>
            <button
              type="button"
              className="btn"
              onClick={() => decide(false)}
              disabled={busy}
            >
              Decline
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={!allowed || busy}
              onClick={() => decide(true)}
            >
              {busy ? "Please wait…" : a.confirm}
            </button>
          </footer>
        </>
      ) : (
        <p role="status">Opening your review…</p>
      )}
    </main>
  );
}
