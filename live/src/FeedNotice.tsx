import { useEffect, useState } from "react";
import { WITNESS_FRESH_MS, type Deal } from "../shared/partners.ts";
import { feedStatus } from "./feedStatus";
import "./feed-notice.css";

const labels = {
  recent: "Frames received",
  stale: "Frames stopped",
  missing: "Waiting for the first frame",
  disabled: "Channel disconnected",
  unknown: "Can’t confirm a signal",
} as const;

export function FeedNotice({
  feed,
  requestedAt = 0,
}: {
  feed: Deal["witnessFeed"];
  requestedAt?: number;
}) {
  const [, tick] = useState(0);
  useEffect(() => {
    const expiresIn = requestedAt + WITNESS_FRESH_MS - Date.now();
    if (expiresIn <= 0) return;
    const refresh = () => tick((n) => n + 1);
    const timer = window.setTimeout(refresh, expiresIn + 1);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [requestedAt]);
  const state = feedStatus(feed, requestedAt, Date.now());
  const recent = state === "recent";
  return (
    <div className="ff-feed-note" data-wait={!recent}>
      <strong role="status">Operator feed · {labels[state]}</strong>
      <p>
        {recent
          ? `The operator received video within ${WITNESS_FRESH_MS / 1000}s of the last check. Banner matching starts during the ad.`
          : "Ask the operator to check the video feed before you continue. Without a banner match the spot can’t qualify."}
      </p>
    </div>
  );
}
