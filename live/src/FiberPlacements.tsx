import { ArrowRight, ArrowUpRight, Download } from "lucide-react";
import evidence from "../docs/fiber-placements.json";
import testnet from "../docs/testnet-payments.json";
import { validatePlacementRuns } from "../shared/placementRuns.ts";
import { reviewPlayback } from "../shared/spotReview.ts";
import { SpotChecks } from "./SpotChecks";
import "./fiber-placements.css";

const record = validatePlacementRuns(evidence);
const seconds = record.durationMs / 1000;
const samples = testnet.payments.filter((p) => p.label.startsWith("Live site"));
const recorded = new Date(testnet.recorded).toLocaleDateString("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const short = (hash: string) => `${hash.slice(0, 10)}…${hash.slice(-6)}`;

export function FiberPlacements() {
  return (
    <article className="fp-proof">
      <header>
        <h1>Fiber receipts</h1>
        <p>
          Holds paid from a separate node on public CKB testnet, and a playback
          comparison on a private devnet.
        </p>
      </header>
      <section className="fp-testnet" aria-labelledby="fp-testnet">
        <h2 id="fp-testnet">Public CKB testnet</h2>
        <p>
          On {recorded}, a node on another computer paid the sample deal on this
          site through the public relays bottle and bracer. Fanfold’s receiver
          settled or cancelled each hold. Playback was simulated.
        </p>
        <div className="fp-table">
          <table>
            <thead>
              <tr>
                <th scope="col">Sample run</th>
                <th scope="col">Amount</th>
                <th scope="col">Receiver</th>
                <th scope="col">Sender</th>
                <th scope="col">Route fee</th>
                <th scope="col">Payment hash</th>
              </tr>
            </thead>
            <tbody>
              {samples.map((p) => (
                <tr key={p.paymentHash} data-result={p.decision}>
                  <td data-label="Run">
                    {p.label.replace("Live site sample deal, ", "")}
                  </td>
                  <td data-label="Amount">{p.testCkb} test CKB</td>
                  <td data-label="Receiver">
                    Received → <b>{p.receiverInvoice}</b>
                  </td>
                  <td data-label="Sender">
                    Inflight → <b>{p.senderPayment}</b>
                  </td>
                  <td data-label="Route fee">
                    {(p.senderFeeShannons / 1e8).toFixed(3)} CKB
                  </td>
                  <td data-label="Hash">
                    <code title={p.paymentHash}>{short(p.paymentHash)}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="fp-links">
          <a
            href={testnet.receiver.channel.explorer}
            target="_blank"
            rel="noreferrer"
          >
            Receiver channel on the explorer{" "}
            <ArrowUpRight size={16} aria-hidden />
          </a>
          <a
            href={testnet.sender.channel.explorer}
            target="_blank"
            rel="noreferrer"
          >
            Sender channel on the explorer{" "}
            <ArrowUpRight size={16} aria-hidden />
          </a>
          <a href="#partners/example/brand">
            Pay one from your node <ArrowRight size={16} aria-hidden />
          </a>
        </div>
      </section>
      <section className="fp-devnet" aria-labelledby="fp-devnet">
        <h2 id="fp-devnet">Two holds on a private devnet. One paid.</h2>
        <p>
          Two nodes on a private Fiber devnet held {record.amount} test CKB per
          spot. We simulated the browser, OBS and video feed. Only the second
          feed showed the banner.
        </p>
      </section>
      <div className="fp-runs">
        {record.runs.map((run) => (
          <section key={run.hash} data-result={run.status}>
            <h2>
              {run.invoice}{" "}
              <span>
                {run.status === "paid" ? "Banner matched" : "Missing banner"}
              </span>
            </h2>
            <SpotChecks
              review={reviewPlayback({ ...run, seconds, requireWitness: true })}
            />
            <dl>
              <div>
                <dt>Invoice</dt>
                <dd>
                  {run.heldInvoice} → <b>{run.invoice}</b>
                </dd>
              </div>
              <div>
                <dt>Payment</dt>
                <dd>
                  {run.heldPayment} → <b>{run.payment}</b>
                </dd>
              </div>
            </dl>
            <details>
              <summary>
                Payment hash{" "}
                <code>
                  {run.hash.slice(0, 10)}…{run.hash.slice(-6)}
                </code>
              </summary>
              <code>{run.hash}</code>
              <time dateTime={run.createdAt}>
                {new Date(run.createdAt).toUTCString()}
              </time>
            </details>
          </section>
        ))}
      </div>
      <p className="fp-note">
        Saved results from operator accounts. No public broadcast, viewer counts
        or creator payouts.
      </p>
      <div className="fp-links">
        <a href="#partners/example/checks">
          Try the playback checks <ArrowRight size={16} aria-hidden />
        </a>
        <a href="#docs/review">How to verify</a>
        <a
          download="fiber-placements.json"
          href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(record, null, 2))}`}
        >
          <Download size={16} aria-hidden /> Both receipts (JSON)
        </a>
      </div>
    </article>
  );
}
