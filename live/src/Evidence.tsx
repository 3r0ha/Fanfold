import { ArrowRight, ChevronDown, Download } from "lucide-react";
import reports from "../docs/rounds.json";
import spots from "../docs/spot-runs.json";
import "./evidence.css";

type Report = (typeof reports)[number];

// Use the original test IDs so a different cancellation (such as a host
// pressing Stop) can never end up in the missing-frames comparison.
const shown = reports.find(
  (r) => r.id === "04ec314d-531c-4356-9981-bd3e2cebe059",
);
const missing = reports.find(
  (r) => r.id === "9e7dfccf-24a1-4b37-92c5-3e0aedc05c2a",
);
const browser = reports.find(
  (r) => r.id === "3de70397-3402-492d-9dab-d2e23e26ac31",
);

function Receipt({ run }: { run: Report }) {
  return (
    <a
      href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(run, null, 2))}`}
      download={`fanfold-${run.id}.json`}
      aria-label={`Download ${run.name} ${run.status} receipt as JSON`}
    >
      <Download size={16} aria-hidden />
      JSON
    </a>
  );
}

export function Evidence() {
  if (
    !shown?.winMs ||
    !missing ||
    !browser?.winMs ||
    shown.observedMs === null ||
    missing.observedMs === null ||
    browser.observedMs === null ||
    shown.winMs !== missing.winMs ||
    shown.amount !== missing.amount ||
    shown.name !== missing.name
  )
    return null;
  const paid = shown.receipts[0];
  const released = missing.receipts[0];
  const live = browser.receipts[0];
  return (
    <details className="ff-proof">
      <summary>
        See playback reports and Fiber receipts
        <ChevronDown size={20} aria-hidden />
      </summary>
      <div className="ff-proof-runs">
        <div>
          <h3>Two free bookings</h3>
          <p>
            On 14 December 2026, test accounts booked two spots on a local
            server. Host measured each banner in a browser after a three-second
            intro. Both parties saw the same times. Neither spot went live on
            OBS.
          </p>
        </div>
        <div className="ff-proof-slip">
          <table aria-label="Free placements in Host">
            <thead>
              <tr>
                <th scope="col">Booking</th>
                <th scope="col">Visible</th>
                <th scope="col">Booked</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(spots).map(([route, spot]) => (
                <tr key={route}>
                  <th scope="row">{route}</th>
                  <td>{spot.observedMs / 1000}s</td>
                  <td>{spot.seconds}s</td>
                </tr>
              ))}
            </tbody>
          </table>
          <a
            href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(spots, null, 2))}`}
            download="fanfold-free-bookings.json"
          >
            <Download size={16} aria-hidden /> Both playback reports (JSON)
          </a>
        </div>
      </div>
      <div className="ff-proof-runs">
        <div>
          <h3>Fiber devnet · {shown.name}</h3>
          <p>
            Two runs of the same {shown.winMs / 1000}-second finale, each with a{" "}
            {shown.amount} test CKB hold. Fanfold required{" "}
            {(shown.winMs * 0.75) / 1000} seconds of reported visibility (75%)
            to settle.
          </p>
          <p>
            The test script simulated frame reports in one run and sent none in
            the other. Both sets of payment statuses came from two local Fiber
            nodes on 13 December 2026.
          </p>
        </div>
        <div className="ff-proof-slip">
          <table aria-label="Scripted sponsor checks on the local Fiber devnet">
            <thead>
              <tr>
                <th scope="col">Hold</th>
                <th scope="col">Settled</th>
                <th scope="col">Released</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Reported</th>
                <td>{shown.observedMs / 1000} s</td>
                <td>{missing.observedMs / 1000} s</td>
              </tr>
              <tr>
                <th scope="row">Invoice</th>
                <td>{paid.invoice}</td>
                <td>{released.invoice}</td>
              </tr>
              <tr>
                <th scope="row">Payment</th>
                <td>{paid.payment}</td>
                <td>{released.payment}</td>
              </tr>
              <tr>
                <th scope="row">Receipt</th>
                <td>
                  <Receipt run={shown} />
                </td>
                <td>
                  <Receipt run={missing} />
                </td>
              </tr>
            </tbody>
          </table>
          <details>
            <summary>
              Compare payment hashes
              <ChevronDown size={16} aria-hidden />
            </summary>
            Settled <code>{paid.hash}</code>
            Released <code>{released.hash}</code>
          </details>
        </div>
      </div>
      <details className="ff-proof-browser">
        <summary>
          Browser playback · {browser.name}
          <ChevronDown size={18} aria-hidden />
        </summary>
        <p>
          In a separate show, the browser reported {browser.observedMs / 1000}{" "}
          of {browser.winMs / 1000} seconds visible. Fiber settled {live.amount}{" "}
          test CKB. The receiver reported {live.invoice} and the sender reported{" "}
          {live.payment}. Browser signals can’t confirm OBS output or audience
          reach.
        </p>
        <code>{live.hash}</code>
        <Receipt run={browser} />
      </details>
      <p>
        To check a saved hash, use <code>get_invoice</code> on the original
        receiver and <code>get_payment</code> on the sender. A new run generates
        new hashes.
      </p>
      <a href="#docs/setup/verification">
        Reproduce the checks locally <ArrowRight size={16} aria-hidden />
      </a>
    </details>
  );
}
