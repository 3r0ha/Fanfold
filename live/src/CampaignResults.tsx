import { Download } from "lucide-react";
import type { Campaign, Deal, PartnerBoard } from "../shared/partners.ts";
import { campaignExport, campaignResults } from "../shared/campaignResults.ts";
import { repeatInvitation } from "../shared/partnerDesk.ts";
import type { SpotReview } from "../shared/spotReview.ts";
import { sourceNames, shortBy } from "./SpotChecks";
import "./campaign-results.css";

function paymentLabel(r: SpotReview) {
  if (r.payment === "paid") return `${r.settledTestCkb} test CKB paid`;
  if (r.payment === "unverified") return "Unverified";
  if (r.status === "cancelled") return "Cancelled";
  return "Free";
}

export function CampaignResults({
  board,
  campaign,
  now,
  deals,
}: {
  board: PartnerBoard;
  deals: Deal[];
  campaign: Campaign;
  now: number;
}) {
  const report = campaignResults(board.actor, campaign, deals);
  if (!report) return null;
  const { summary, placements } = report;
  const minimum = placements[0].result.requiredMs;
  const byId = new Map(deals.map((d) => [d.id, d]));
  const json = JSON.stringify(campaignExport(report), null, 2);
  return (
    <section className="cr-results" aria-label="Placement results">
      <header>
        <h2>Placement results</h2>
        <a
          className="pm-link"
          href={`data:application/json;charset=utf-8,${encodeURIComponent(json)}`}
          download={`fanfold-placements-${campaign.id}.json`}
        >
          <Download size={16} aria-hidden /> Download comparison (JSON)
        </a>
      </header>
      {minimum === null ? (
        <p>
          {summary.finished} free{" "}
          {summary.finished === 1 ? "booking" : "bookings"} ended. No minimum
          time or payment applies.
        </p>
      ) : (
        <p>
          <strong>
            {summary.met} of {summary.finished}
          </strong>{" "}
          met the {minimum / 1000}s minimum for every required check.{" "}
          {summary.confirmed ? (
            <>
              Matching receipts confirm{" "}
              <strong>{summary.settledTestCkb} test CKB</strong> on{" "}
              {summary.network === "pudge" ? "Pudge" : "the private devnet"}.
            </>
          ) : (
            "No payments confirmed."
          )}
          {!!summary.unverified &&
            ` Unverified payments excluded from the total (${summary.unverified}).`}
        </p>
      )}
      <ul>
        {placements.map(({ id, creator, result }) => {
          const deal = byId.get(id);
          const repeat = deal && repeatInvitation(board, deal, campaign, now);
          return (
            <li key={id}>
              <a
                className="cr-channel"
                href={`#partners/deal/${id}`}
                aria-label={`Open deal with @${creator}`}
              >
                @{creator}
              </a>
              <dl>
                {result.checks.map((check) => (
                  <div key={check.source}>
                    <dt>
                      {sourceNames[check.source]}
                      {!check.required && minimum !== null && " (optional)"}
                    </dt>
                    <dd data-short={!!check.shortfallMs}>
                      {check.observedMs === null
                        ? "No reading"
                        : `${check.observedMs / 1000}s`}
                      {!!check.shortfallMs && (
                        <span>{shortBy(check.shortfallMs)}</span>
                      )}
                    </dd>
                  </div>
                ))}
                <div>
                  <dt>{minimum === null ? "Booking" : "Payment"}</dt>
                  <dd>{paymentLabel(result)}</dd>
                </div>
              </dl>
              {repeat && (
                <a
                  className="pm-link"
                  href={`#partners/rebook/${id}`}
                  aria-label={`Invite @${creator} again`}
                >
                  Invite again
                </a>
              )}
            </li>
          );
        })}
      </ul>
      <p>
        Open a channel’s deal for the full report. These times don’t measure
        audience reach.
      </p>
    </section>
  );
}
