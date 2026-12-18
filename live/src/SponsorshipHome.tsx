import { useId, useState, type CSSProperties } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Play,
  SlidersHorizontal,
} from "lucide-react";
import { SampleAd } from "./SampleAd";
import { placements, type Banner } from "../shared/banner.ts";
import {
  sampleSeconds,
  sampleThreshold,
  sampleCounteroffer,
  sampleVisibleMs,
  qualifies,
} from "./spotExample.ts";
import { Evidence } from "./Evidence";

type Creative = { brand: string; onBrand: (value: string) => void };

function SpotPreview({ brand, onBrand }: Creative) {
  const [placement, place] = useState<Banner["placement"]>("lower");
  const [editing, edit] = useState(false);
  const [ms, setMs] = useState(sampleVisibleMs);
  const previewId = useId();
  const needId = useId();
  const met = qualifies(ms);
  const durationMs = sampleSeconds * 1000;
  return (
    <section className="fwc-machine fh-player" aria-label="Sample sponsor spot">
      <svg
        className="fwc-fold"
        aria-hidden="true"
        viewBox="0 0 640 520"
        fill="none"
      >
        <path d="M56 520 163 414H631L524 520Z" fill="#cabefb" />
        <path d="M163 414H631L521 304H53Z" fill="#8265eb" />
        <path d="M5 365 370 0H636L271 365Z" fill="#5a39d0" />
      </svg>
      <div className="fh-monitor">
        <div className="fwc-screen ff-stage">
          <img
            className="fwc-face"
            src="/portrait.png"
            alt="Max hosting a sample music stream"
            width={1672}
            height={941}
            fetchPriority="high"
          />
          {(ms > 0 || editing) && (
            <SampleAd
              brand={brand.trim() || "Tapefoil"}
              placement={placement}
            />
          )}
        </div>
        <div className="fh-controls">
          <div className="fh-readout">
            <b>Sample · {sampleCounteroffer} test CKB</b>
            <button
              type="button"
              aria-expanded={editing}
              aria-controls={previewId}
              onClick={() => edit(!editing)}
            >
              {editing ? <Check size={16} /> : <SlidersHorizontal size={16} />}
              {editing ? "Done" : "Edit banner"}
            </button>
          </div>
          <div id={previewId} hidden={!editing}>
            {editing && (
              <div className="fwc-readout">
                <div className="fwc-placement">
                  <label>
                    Sponsor name
                    <input
                      placeholder="Tapefoil"
                      value={brand}
                      onChange={(e) => onBrand(e.target.value)}
                      maxLength={24}
                    />
                  </label>
                  <label>
                    Placement
                    <select
                      value={placement}
                      onChange={(e) =>
                        place(e.target.value as Banner["placement"])
                      }
                    >
                      {Object.entries(placements).map(([id, slot]) => (
                        <option key={id} value={id}>
                          {slot.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
            )}
          </div>
          <div
            className="fh-timing"
            data-met={met}
            style={
              {
                "--progress": ms / durationMs,
                "--threshold": sampleThreshold / durationMs,
              } as CSSProperties
            }
          >
            <div className="fh-track">
              <input
                aria-label="Sample banner time in view"
                aria-describedby={needId}
                type="range"
                min={0}
                max={durationMs}
                step={250}
                value={ms}
                aria-valuetext={ms / 1000 + " seconds in view"}
                onChange={(event) => setMs(event.currentTarget.valueAsNumber)}
              />
            </div>
            <div className="fh-meter">
              <span>
                <b>{ms / 1000}s</b> of {sampleSeconds}s
              </span>
              <strong role="status">
                {met ? "Hold would settle" : "Hold would be released"}
              </strong>
            </div>
            <p id={needId}>
              Drag to test the {sampleThreshold / 1000}s minimum. No funds move.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

const paths = [
  {
    title: "For streamers",
    steps: [
      [
        "Browse sponsor briefs",
        "Check the audience, ad format and deadline before applying.",
        "#partners",
      ],
      [
        "List my channel",
        "Share your rates and available times. Set the brands you won’t accept.",
        "#partners/list",
      ],
      [
        "Build a media kit",
        "Show the audience you reach, your highlights and past spots.",
        "#partners/kit",
      ],
    ],
  },
  {
    title: "For sponsors",
    steps: [
      [
        "Find streamers",
        "Compare channels by language, interests and audience fit.",
        "#partners/creators",
      ],
      [
        "Post a brief",
        "Book one streamer or a lineup. Negotiate each rate privately.",
        "#partners/post",
      ],
      [
        "Preview my banner",
        "Try your own artwork on a sample stream before booking.",
        "#p/demo/sponsor",
      ],
    ],
  },
] as const;

export function SponsorshipHome({
  brand,
  onBrand,
  member,
}: { member: boolean } & Creative) {
  return (
    <>
      <div className="fwc-set fh-hero">
        <section className="fwc-intro">
          <h1>
            Livestream
            <br />
            <em>sponsorships.</em>
          </h1>
          <p>
            Find sponsors for your stream or book up to 25 creators at once.
            Agree on a rate, run the ad in OBS and share a playback report. Paid
            spots are held on Fiber and settle only when the ad ran.
          </p>
          <div className="fwc-actions">
            <a className="fwc-primary" href="#partners">
              Find sponsors <ArrowRight size={17} aria-hidden />
            </a>
            <a className="fwc-primary fh-post" href="#partners/post">
              Post a brief <ArrowRight size={17} aria-hidden />
            </a>
          </div>
          <div className="fh-try">
            <a href="#partners/example">
              <Play size={16} aria-hidden fill="currentColor" />
              Try a sample deal
            </a>
            {member ? (
              <a href="#partners/deals">
                My deals <ArrowUpRight size={15} />
              </a>
            ) : (
              <a href="#partners/receipts">
                See Fiber receipts <ArrowUpRight size={15} aria-hidden />
              </a>
            )}
          </div>
        </section>
        <SpotPreview brand={brand} onBrand={onBrand} />
      </div>
      <div className="fh-paths">
        {paths.map(({ title, steps }, index) => (
          <section key={title}>
            <h2>{title}</h2>
            {steps.map(([text, detail, href]) => (
              <a key={href} href={href}>
                <div>
                  <strong>{text}</strong>
                  <p>{detail}</p>
                </div>
                <ArrowUpRight size={21} aria-hidden />
              </a>
            ))}
            <a
              className="fh-rehearse"
              href={
                index === 0 ? "#partners/example" : "#partners/example/brand"
              }
            >
              Try the {index === 0 ? "streamer" : "sponsor"} side{" "}
              <ArrowRight size={16} aria-hidden />
            </a>
          </section>
        ))}
      </div>
      <section className="fh-settle">
        <div>
          <h2>A separate Fiber payment for each spot.</h2>
          <div className="fh-checks">
            <a className="fwc-link" href="#partners/example/checks">
              Simulate a missing banner <ArrowRight size={17} />
            </a>
            <a className="fwc-link" href="#partners/receipts">
              Compare Fiber receipts <ArrowUpRight size={17} />
            </a>
          </div>
        </div>
        <div>
          <p>
            In the pilot, each spot has its own hold. A missed ad on one channel
            leaves the other bookings intact. For a {sampleSeconds}-second
            banner, at least 95% of it has to stay in view for{" "}
            {sampleThreshold / 1000} seconds. A shorter run cancels that hold.
          </p>
          <p>
            A report shows the time recorded by the browser. A sponsor can also
            require OBS to be live or request a separate video check. These
            signals can’t tell you how many people watched.
          </p>
          <p className="fh-limit">
            Public bookings are free. The pilot uses test CKB and an operator’s
            receiver. Streamers can’t withdraw test funds.
          </p>
        </div>
      </section>
      <Evidence />
      <a className="fh-more" href="#docs/partnerships">
        Partnership guide <ArrowUpRight size={16} aria-hidden />
      </a>
    </>
  );
}
