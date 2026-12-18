import { useEffect, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { api } from "./document";

type Report = {
  id: string;
  name: string;
  status: "paid" | "cancelled" | "complete";
  channel: string | null;
};
export function SponsorReports({ focus }: { focus?: string }) {
  const [reports, setReports] = useState<Report[] | null>();

  useEffect(() => {
    if (reports !== undefined) return;
    let current = true;
    api<Report[]>("sponsorships")
      .then((rows) => {
        if (current) setReports(rows);
      })
      .catch(() => {
        if (current) setReports(null);
      });
    return () => {
      current = false;
    };
  }, [reports]);
  if (reports === undefined) return null;
  if (!reports)
    return (
      <button
        type="button"
        className="btn"
        onClick={() => setReports(undefined)}
      >
        Retry sponsor reports
      </button>
    );
  if (!reports.length) return null;
  return (
    <details className="ff-my-spots" open={!!focus}>
      <summary>My sponsor reports ({reports.length})</summary>
      <p>
        Finished shows backed from this browser. For requests made on a channel
        page, open My requests there.
      </p>
      {reports.map((row) => (
        <a href={"#history/" + row.id} key={row.id}>
          <strong>
            {row.id === focus ? "This show · " : ""}
            {row.name} <ArrowUpRight size={14} />
          </strong>
          <span>
            {row.channel ? "@" + row.channel : "Guest studio"} · {row.status} ·{" "}
            {row.id.slice(0, 8)}
          </span>
        </a>
      ))}
    </details>
  );
}
