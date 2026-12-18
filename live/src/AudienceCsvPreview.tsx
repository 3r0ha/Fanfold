import { useId, useRef, useState } from "react";
import {
  type ChannelCsv,
  channelCsvExamples,
  MAX_CHANNEL_CSV_BYTES,
  parseChannelCsv,
} from "../shared/channelCsv.ts";

const formats = [
  ["age", "YouTube age", "youtube-age.csv"],
  ["gender", "YouTube gender", "youtube-gender.csv"],
  ["averageViewers", "Twitch viewers", "twitch-viewers.csv"],
] as const;

function Breakdown({ report }: { report: ChannelCsv }) {
  const daily = report.kind === "averageViewers";
  const scale = daily
    ? Math.max(...report.rows.map((r) => r.averageViewers)) || 1
    : 100;
  const group = daily
    ? "Date"
    : report.kind === "age"
      ? "Viewer age"
      : "Viewer gender";
  const value = daily ? "Average viewers" : "Share of views";
  return (
    <section
      className="cs-breakdown"
      aria-label={value + " by " + group.toLowerCase()}
      tabIndex={report.rows.length > 8 ? 0 : undefined}
    >
      <table>
        <thead>
          <tr>
            <th scope="col">{group}</th>
            <th scope="col">{value}</th>
          </tr>
        </thead>
        <tbody>
          {report.rows.map((row) => {
            const label = "date" in row ? row.date : row.label;
            const count =
              "percentage" in row ? row.percentage : row.averageViewers;
            return (
              <tr key={label}>
                <th scope="row">{label}</th>
                <td>
                  <div>
                    <span aria-hidden="true">
                      <span style={{ width: (count / scale) * 100 + "%" }} />
                    </span>
                    {count}
                    {daily ? "" : "%"}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

export default function AudienceCsvPreview() {
  const hint = useId();
  const input = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<{
    name: string;
    report: ChannelCsv;
  }>();
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");

  async function read(file: File) {
    setPreview(undefined);
    setError("");
    if (file.size > MAX_CHANNEL_CSV_BYTES) {
      setError("Choose a CSV file of 1 MiB or less.");
      return;
    }
    setReading(true);
    try {
      const text = await file.text();
      const report = parseChannelCsv(text);
      setPreview({ name: file.name, report });
    } catch (e) {
      setError(
        e instanceof Error && !(e instanceof DOMException)
          ? e.message
          : "Couldn’t read this file. Choose another CSV.",
      );
    } finally {
      setReading(false);
    }
  }

  return (
    <section className="cs-row" aria-label="CSV preview">
      <div className="cs-source">
        <h3>Preview a CSV</h3>
        <p>
          Read an export in this tab without connecting an account. Fanfold
          never uploads or saves the file.
        </p>
      </div>
      <div className="cs-tools">
        <p id={hint}>
          Choose YouTube views by age or gender, or Twitch daily average
          viewers. One UTF-8 CSV at a time, up to 1 MiB and 1,000 rows.
        </p>
        <div className="cs-links">
          <input
            type="file"
            hidden
            ref={input}
            accept=".csv,text/csv"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void read(file);
            }}
          />
          <button
            className="btn"
            type="button"
            ref={choose}
            disabled={reading}
            aria-describedby={hint}
            onClick={() => input.current?.click()}
          >
            {reading ? "Reading CSV…" : "Choose CSV"}
          </button>
          {(preview || error) && (
            <button
              className="cs-delete"
              type="button"
              onClick={() => {
                setPreview(undefined);
                setError("");
                choose.current?.focus();
              }}
            >
              Clear preview
            </button>
          )}
        </div>
        <details className="cs-consent">
          <summary>Column names and example files</summary>
          <p>
            Use the two column names shown below. Download an example to check
            the format.
          </p>
          <dl className="cs-samples">
            {formats.map(([kind, title, file]) => (
              <div key={kind}>
                <dt>
                  <a
                    download={file}
                    href={
                      "data:text/csv;charset=utf-8," +
                      encodeURIComponent(channelCsvExamples[kind])
                    }
                  >
                    {title} ↓
                  </a>
                </dt>
                <dd>
                  <code>{channelCsvExamples[kind].split(/\r?\n/, 1)[0]}</code>
                </dd>
              </div>
            ))}
          </dl>
        </details>
        {error && <p role="alert">{error}</p>}
        {preview && (
          <>
            <p role="status">
              <bdi>{preview.name}</bdi> · {preview.report.rows.length}{" "}
              {preview.report.rows.length === 1 ? "row" : "rows"}.
              {preview.report.kind === "averageViewers"
                ? " Bars use the highest daily average as the scale."
                : " Percentages refer to views."}
            </p>
            <Breakdown report={preview.report} />
          </>
        )}
      </div>
    </section>
  );
}
