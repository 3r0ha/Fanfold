import { type CSSProperties } from "react";
import type { SpotReview, SpotCheck } from "../shared/spotReview.ts";
import "./spot-checks.css";

type Playback = Pick<
  SpotReview,
  "checks" | "playback" | "seconds" | "requiredMs"
>;

export const sourceNames = {
  browser: "Visible in browser",
  obs: "OBS streaming",
  witness: "Banner in operator feed",
} as const;

export const playbackLabels = {
  met: "All playback checks passed",
  short: "Playback fell short",
  unknown: "Incomplete playback data",
  free: "Free placement",
};

export function shortBy(ms: number) {
  return ms < 1000 ? `${ms}ms short` : `${ms / 1000}s short`;
}

function outcome(check: SpotCheck) {
  if (check.observedMs === null) return "No reading";
  if (!check.required) return "Optional";
  return check.shortfallMs ? shortBy(check.shortfallMs) : "Passed";
}

export function SpotChecks({
  review,
  change,
}: {
  review: Playback;
  change?: (source: SpotCheck["source"], ms: number) => void;
}) {
  if (review.requiredMs === null) return null;
  const duration = review.seconds * 1000;
  const threshold = review.requiredMs / duration;
  return (
    <div className="sc-readings">
      <p className="sc-key">
        Each required check needs{" "}
        <strong>
          {review.requiredMs / 1000}s of {review.seconds}s
        </strong>
        .
      </p>
      {review.checks.map((check) => {
        const { source, observedMs, required } = check;
        const state = outcome(check);
        const description =
          observedMs === null ? state : `${observedMs / 1000}s · ${state}`;
        const name = sourceNames[source];
        const style = {
          "--sc-value": (observedMs ?? 0) / duration,
          "--sc-mark": threshold,
        } as CSSProperties;
        return (
          <div
            className="sc-reading"
            key={source}
            data-result={
              required
                ? check.shortfallMs === 0
                  ? "met"
                  : "missing"
                : "optional"
            }
          >
            <div className="sc-caption">
              <span>{name}</span>
              <strong>{description}</strong>
            </div>
            <div className="sc-track" style={style} data-edit={!!change}>
              <div aria-hidden className="sc-line">
                {required && <i />}
              </div>
              {change && (
                <input
                  type="range"
                  min={0}
                  max={duration}
                  step={250}
                  aria-label={name}
                  aria-valuetext={description}
                  value={observedMs ?? 0}
                  onChange={(event) =>
                    change(source, event.currentTarget.valueAsNumber)
                  }
                />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ReviewedSpot({ review }: { review: SpotReview }) {
  if (review.requiredMs === null) return null;
  const insufficient = review.checks.filter(
    (c) => c.required && c.shortfallMs !== 0,
  );
  return (
    <section className="sc-review" aria-label="Playback checks">
      <h3>{playbackLabels[review.playback]}</h3>
      <SpotChecks review={review} />
      {insufficient.length > 0 && (
        <p>
          {insufficient.some((c) => c.source === "witness")
            ? "Before another spot, ask the operator to check the video delay, banner position and cropping."
            : insufficient.some((c) => c.source === "obs")
              ? "Check that OBS is streaming and the browser source is active in the live scene."
              : "Keep the ad visible for the full spot. Check the browser source and avoid switching scenes."}
        </p>
      )}
      <p>These times can’t show how many people watched.</p>
    </section>
  );
}
