import { useEffect, useId, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { emptyAudience, matchAudience } from "../shared/audience.ts";
import { SampleAd } from "./SampleAd";
import { reviewPlayback, type SpotCheck } from "../shared/spotReview.ts";
import { SpotChecks } from "./SpotChecks";
import {
  sampleSeconds as seconds,
  sampleThreshold as threshold,
  sampleCounteroffer as counter,
  sampleVisibleMs,
} from "./spotExample.ts";
import {
  clock,
  finished,
  SampleInvoice,
  SampleOutcome,
  useSampleConfig,
  useSampleHold,
  useSecondsLeft,
} from "./SampleHold";
import { api } from "./document";
import "./partner-example.css";

type Role = "brand" | "creator";
type Turn = "brief" | "offer" | "counter" | "booked" | "held" | "result";
const audience = {
  ...emptyAudience(),
  ages: ["18–24"],
  interests: ["Music", "Beat making"],
};
const fit = matchAudience(
  { category: "Music", language: "English", targetAudience: audience },
  {
    category: "Music",
    language: "English",
    targetAudience: {
      ...emptyAudience(),
      ages: ["18–24", "25–34"],
      interests: ["Beat making", "Technology"],
    },
  },
);
type Source = SpotCheck["source"];
const matched = { browser: sampleVisibleMs, obs: 11_500, witness: 9_750 };
const absent = { ...matched, witness: 0 };

type Frame = "browser" | "witness";
function Broadcast({
  readings,
  compare,
  source,
  view,
}: {
  readings: Record<Source, number>;
  compare: boolean;
  source: Frame;
  view: (frame: Frame) => void;
}) {
  const current = compare ? source : "browser";
  return (
    <figure className="pex-preview">
      <div className="pex-stream">
        <img
          src="/portrait.png"
          width={1672}
          height={941}
          alt="Max hosting a sample music stream"
        />
        {readings[current] > 0 && (
          <SampleAd brand="Tapefoil" placement="lower" />
        )}
      </div>
      {compare ? (
        <figcaption className="pex-compare">
          <fieldset aria-label="Sample frame">
            <button
              type="button"
              aria-pressed={current === "browser"}
              onClick={() => view("browser")}
            >
              Host preview
            </button>
            <button
              type="button"
              aria-pressed={current === "witness"}
              onClick={() => view("witness")}
            >
              Operator feed
            </button>
          </fieldset>
          <span>
            {current === "browser"
              ? "Simulated frame from Max’s browser."
              : readings.witness > 0
                ? "Sample match from the operator’s separate video."
                : "No banner matched in the simulated operator feed."}
          </span>
        </figcaption>
      ) : (
        <figcaption>
          <b>{fit.matches.length} audience criteria match</b>
          <span>
            Music streams in English for beat makers aged {audience.ages[0]}.
          </span>
        </figcaption>
      )}
    </figure>
  );
}

function Practice({ start, checksOnly }: { start: Role; checksOnly: boolean }) {
  const [turn, setTurn] = useState<Turn>(checksOnly ? "result" : "brief");
  const [independent, requireFeed] = useState(true);
  const [readings, record] = useState(checksOnly ? absent : matched);
  const [source, view] = useState<Frame>("witness");
  function preset(values: Record<Source, number>) {
    record(values);
    view("witness");
  }
  const [role, setRole] = useState(start);
  const live = useSampleConfig() && !checksOnly;
  const [holdId, setHoldId] = useState<string | null>(null);
  const {
    state: hold,
    error: holdError,
    setState: setHold,
  } = useSampleHold(holdId);
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const locked = !!hold?.decision;
  const left = useSecondsLeft(hold?.deadline);
  async function payForReal(amount: number) {
    setBusy(true);
    setIssue("");
    try {
      const { id } = await api<{ id: string }>("partners/sample/holds", {
        amount,
      });
      setHoldId(id);
      setTurn("held");
    } catch (e) {
      setIssue((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function finish(pass: boolean) {
    if (!holdId) return;
    setBusy(true);
    setIssue("");
    try {
      setHold(await api(`partners/sample/holds/${holdId}/finish`, { pass }));
    } catch (e) {
      setIssue((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const id = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const lastTurn = useRef(turn);
  useEffect(() => {
    if (lastTurn.current !== turn) {
      lastTurn.current = turn;
      const heading = title.current;
      if (heading) {
        heading.focus({ preventScroll: true });
        const top = heading.getBoundingClientRect().top;
        if (top < 70 || top > window.innerHeight - 190) {
          heading.scrollIntoView({ block: "center" });
        }
      }
    }
  }, [turn]);
  const creator = role === "creator";
  const offer = creator ? 7 : 5;
  const [price, setPrice] = useState<number>(checksOnly ? counter : 0);
  const review = reviewPlayback({
    seconds,
    observedMs: readings.browser,
    requireWitness: independent,
    ...(independent && { streamMs: readings.obs, witnessMs: readings.witness }),
  });
  const met = review.playback === "met";
  const prompts: Record<Turn, string> = {
    brief: creator ? "Apply for a sponsor spot" : "Invite Max to your launch",
    offer: creator ? "Review Max’s quote" : "Review Tapefoil’s offer",
    counter: creator
      ? "Tapefoil made a counteroffer"
      : "Max made a counteroffer",
    booked: "Spot booked",
    held: "Payment on hold",
    result: "Would this spot qualify?",
  };
  function accept(amount: number) {
    setPrice(amount);
    setTurn("booked");
  }
  function reset() {
    setTurn("brief");
    setRole(start);
    preset(matched);
    setPrice(0);
    // Release a paid hold right away instead of at its deadline.
    if (holdId && hold && !hold.decision && !finished(hold))
      api(`partners/sample/holds/${holdId}/finish`, { pass: false }).catch(
        () => {},
      );
    setHoldId(null);
    setIssue("");
  }
  return (
    <section className="pex" aria-labelledby={id}>
      <div className="pex-head">
        <h2 id={id}>Example sponsorship</h2>
        <p>
          {live
            ? "Play both sides of a fictional deal. Pay real test CKB from your own Fiber node, or simulate the hold."
            : "Play both sides of a fictional deal. No funds move."}
        </p>
        {turn === "result" && (
          <a className="pex-link" href="#partners/receipts">
            See Fiber receipts
          </a>
        )}
      </div>
      <div className="pex-body">
        <Broadcast
          readings={turn === "result" ? readings : matched}
          compare={independent && turn === "result"}
          source={source}
          view={view}
        />
        <div className="pex-controls">
          <h3 ref={title} tabIndex={-1}>
            {prompts[turn]}
          </h3>
          {turn === "brief" && (
            <>
              <p>
                Tapefoil offers 5 test CKB for a {seconds}-second Dust Kit
                banner during a live beat session. Max asks for 7 test CKB.
              </p>
              <label className="pex-require">
                <input
                  type="checkbox"
                  checked={independent}
                  onChange={(e) => requireFeed(e.target.checked)}
                />
                <span>
                  Also require live OBS and a banner match in the operator’s
                  video.
                </span>
              </label>
              <div className="pex-actions">
                <button
                  className="btn accent"
                  type="button"
                  onClick={() => setTurn("offer")}
                >
                  {creator ? "Apply" : "Invite Max"} for {offer} test CKB
                </button>
                <button
                  className="pex-link"
                  type="button"
                  onClick={() => setRole(creator ? "brand" : "creator")}
                >
                  {creator ? "Start as the brand" : "Start as the creator"}
                </button>
              </div>
            </>
          )}
          {turn === "offer" && (
            <>
              <p>
                {creator
                  ? "You’re now Tapefoil. Max wants 7 test CKB for your 5 test CKB brief."
                  : "You’re now Max. Tapefoil offered 5 test CKB. Your usual rate is 7."}{" "}
                You can meet in the middle.
              </p>
              <div className="pex-actions">
                <button
                  className="btn accent"
                  type="button"
                  onClick={() => setTurn("counter")}
                >
                  Counter at {counter} test CKB
                </button>
                <button
                  className="btn"
                  type="button"
                  onClick={() => accept(offer)}
                >
                  Accept {offer} test CKB
                </button>
              </div>
            </>
          )}
          {turn === "counter" && (
            <>
              <p>
                Back to {creator ? "Max" : "Tapefoil"}. The new price covers the
                same {seconds}-second slot. Accept it to reserve the spot.
              </p>
              <div className="pex-actions">
                <button
                  className="btn accent"
                  type="button"
                  onClick={() => accept(counter)}
                >
                  Accept {counter} test CKB
                </button>
                <button
                  className="pex-link"
                  type="button"
                  onClick={() => setTurn("offer")}
                >
                  Back to first offer
                </button>
              </div>
            </>
          )}
          {turn === "booked" && (
            <>
              <p>
                Max prepares the agreed spot in Host. Tapefoil can now reserve{" "}
                {price} test CKB on Fiber. The banner needs {threshold / 1000}{" "}
                seconds in view.
                {independent &&
                  " OBS streaming and the independent match must each reach the same minimum."}
                {live &&
                  " To pay from your node, open a testnet channel first. The invoice and hold last 15 minutes."}
              </p>
              <div className="pex-actions">
                {live && (
                  <button
                    className="btn accent"
                    type="button"
                    disabled={busy}
                    onClick={() => payForReal(price)}
                  >
                    Pay {price} test CKB from my Fiber node
                  </button>
                )}
                <button
                  className={live ? "btn" : "btn accent"}
                  type="button"
                  onClick={() => setTurn("held")}
                >
                  Simulate a Fiber hold
                </button>
              </div>
              {issue && <p role="alert">{issue}</p>}
            </>
          )}
          {turn === "held" && (
            <>
              {holdId ? (
                <SampleInvoice state={hold} />
              ) : (
                <p>
                  Fiber would hold {price} test CKB while Max runs the banner.
                  {independent
                    ? " Check the host preview against the operator’s feed."
                    : " Check how long the banner stays in Max’s browser."}
                </p>
              )}
              {holdError && <p role="alert">{holdError}</p>}
              <div className="pex-actions">
                <button
                  className="btn accent"
                  type="button"
                  disabled={!!holdId && hold?.status !== "held"}
                  onClick={() => {
                    record(independent ? absent : matched);
                    view("browser");
                    setTurn("result");
                  }}
                >
                  Run the sample spot
                </button>
              </div>
            </>
          )}
          {turn === "result" && (
            <>
              {independent && (
                <fieldset aria-label="Example outcomes" className="pex-cases">
                  <button
                    type="button"
                    disabled={locked}
                    aria-pressed={readings.witness === 0}
                    onClick={() => preset(absent)}
                  >
                    Missing banner
                  </button>
                  <button
                    type="button"
                    disabled={locked}
                    aria-pressed={met}
                    onClick={() => preset(matched)}
                  >
                    All checks pass
                  </button>
                </fieldset>
              )}
              <p role="status" className="pex-result" data-met={met}>
                {holdId
                  ? locked
                    ? met
                      ? "The checks passed."
                      : "The checks failed."
                    : met
                      ? `The checks pass. Settle the ${price} test CKB hold.`
                      : `The checks fail. Cancel the ${price} test CKB hold.`
                  : met
                    ? `The ${price} test CKB hold would settle.`
                    : `The ${price} test CKB hold would be cancelled.`}
              </p>
              {holdId && hold && (
                <div className="pex-actions">
                  {hold.decision ? (
                    <SampleOutcome state={hold} />
                  ) : (
                    <>
                      <button
                        className="btn accent"
                        type="button"
                        disabled={busy || hold.status !== "held"}
                        onClick={() => finish(met)}
                      >
                        {met
                          ? `Settle ${price} test CKB on Fiber`
                          : "Cancel the hold on Fiber"}
                      </button>
                      {hold.status === "held" && (
                        <span className="pex-left">{clock(left)} left</span>
                      )}
                    </>
                  )}
                </div>
              )}
              {holdError && <p role="alert">{holdError}</p>}
              {issue && <p role="alert">{issue}</p>}
              <SpotChecks
                review={review}
                change={(clock, ms) => {
                  if (locked) return;
                  if (clock !== "obs") view(clock);
                  record((prev) => ({ ...prev, [clock]: ms }));
                }}
              />
              <p>
                {independent
                  ? "Drag any time below the mark. A missing banner can stop settlement even if the stream stayed live."
                  : "Drag the slider to test a shorter spot. At least 95% of the banner must stay in view."}
              </p>
              <p className="pex-limits">
                {holdId
                  ? "You play the operator here, so your choice decides the outcome. In a booking, the playback reports decide. Test CKB go to the pilot’s receiving node, not to a real creator."
                  : "In the pilot, the operator receives test payments. Max can’t withdraw them. These checks can’t measure audience reach."}
              </p>
              {!independent && (
                <a className="pex-link" href="#partners/example/checks">
                  Try the separate video check
                </a>
              )}
            </>
          )}
          <div className="pex-next">
            {turn !== "brief" && (
              <button className="pex-link" type="button" onClick={reset}>
                <RotateCcw size={15} aria-hidden />
                Start over
              </button>
            )}
            <a href={creator ? "#partners/list" : "#partners/post"}>
              {creator ? "List my channel" : "Post a brief"}
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

export function PartnerExample({
  start = "creator",
  checksOnly = false,
}: {
  start?: Role;
  checksOnly?: boolean;
}) {
  return (
    <Practice
      key={checksOnly ? "checks" : start}
      start={start}
      checksOnly={checksOnly}
    />
  );
}
