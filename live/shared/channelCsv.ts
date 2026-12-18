import { parse } from "csv-parse/browser/esm/sync";

export const MAX_CHANNEL_CSV_BYTES = 1024 * 1024;
const MAX_ROWS = 1000;

type Share = { label: string; percentage: number };
type Daily = { date: string; averageViewers: number };
export type ChannelCsv =
  | { kind: "age" | "gender"; rows: Share[] }
  | { kind: "averageViewers"; rows: Daily[] };

export const channelCsvExamples = {
  age: "Viewer age,Views (%)\r\n18–24 years,42.5\r\n25–34 years,38\r\n35–44 years,19.5\r\n",
  gender:
    "Viewer gender,Views (%)\r\nFemale,52\r\nMale,46.6\r\nUser-specified,1.4\r\n",
  averageViewers:
    "Date,Average Viewers\r\n2026-03-20,48.5\r\n2026-03-21,63\r\n2026-03-22,56.2\r\n",
} satisfies Record<ChannelCsv["kind"], string>;

const ages = ["13–17", "18–24", "25–34", "35–44", "45–54", "55–64", "65+"];
const genders = ["Female", "Male", "User-specified", "Unknown"];
const missing = /^(?:[-–—]{1,2}|n\/a)?$/i;

// Accept the extra aggregate columns in Studio tables and Analytics Overview.
// Never pass arbitrary columns or CSV labels back to the caller.
const studioFields = new Set([
  "viewer age",
  "viewer gender",
  "views (%)",
  "views",
  "average view duration",
  "average percentage viewed (%)",
  "average percentage viewed",
  "watch time (hours) (%)",
  "watch time (hours)",
  "watch time (%)",
  "engaged views (%)",
]);
const overviewFields = new Set([
  "date",
  "average viewers",
  "follows",
  "new followers",
  "minutes streamed",
  "minutes watched",
  "time streamed",
  "live views",
  "max viewers",
  "unique views",
  "unique viewers",
  "hosts and raids viewers (%)",
  "raid viewers (%)",
  "chatters",
  "unique chatters",
  "chat messages",
  "clips created",
  "clip views",
  "subscriptions",
  "revenue",
  "ad breaks",
  "ad time per hour",
  "promotion impressions",
  "promotion clicks",
]);

function readTable(text: string) {
  if (
    text.length > MAX_CHANNEL_CSV_BYTES ||
    new TextEncoder().encode(text).length > MAX_CHANNEL_CSV_BYTES
  )
    throw Error("Choose a CSV file of 1 MiB or less.");
  if (text.startsWith("PK\x03\x04"))
    throw Error("Extract the archive and select the CSV table inside.");
  if (text.includes("\0") || text.includes("\uFFFD"))
    throw Error("Save the report as a UTF-8 CSV.");
  const firstLine = text.trimStart().split(/[\r\n]/, 1)[0];
  const delimiter = firstLine.match(/[,;\t]/)?.[0];
  if (!delimiter)
    throw Error("Choose a CSV with a header and at least two columns.");
  let data: string[][];
  try {
    data = parse(text, {
      delimiter,
      bom: true,
      trim: true,
      skip_empty_lines: true,
      max_record_size: 16384,
      to: MAX_ROWS + 2,
    });
  } catch {
    // The parser's diagnostics can include raw fields.
    throw Error(
      "Check the CSV quotes and use the same number of columns in each row.",
    );
  }
  if (data.length < 2)
    throw Error("Add at least one data row below the header.");
  if (data.length > MAX_ROWS + 1)
    throw Error("Choose a report with up to 1,000 data rows.");
  const headers = data[0].map((s) =>
    s.trim().toLowerCase().replace(/\s+/g, " "),
  );
  if (new Set(headers).size !== headers.length)
    throw Error("Remove duplicate column names.");
  return { headers, data: data.slice(1), delimiter };
}

function group(kind: "age" | "gender", value: string) {
  if (value.length > 64) return;
  if (kind === "age") {
    const range = value
      .replace(/^65 years (?:and older|and over|or older)$/i, "65+")
      .replace(/\s*years?(?: old)?$/i, "")
      .replace(/\s*[-–—]\s*/g, "–");
    return ages.find((age) => age === range);
  }
  const normalized = value
    .toLowerCase()
    .replace("user specified", "user-specified");
  return genders.find((gender) => gender.toLowerCase() === normalized);
}

function decimal(text: string) {
  if (!/^\d+(?:[.,]\d+)?$/.test(text)) return NaN;
  return Number(text.replace(",", "."));
}

function calendarDate(text: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const day = new Date(text);
  return Number.isFinite(day.valueOf()) && day.toISOString().startsWith(text);
}

export function parseChannelCsv(text: string): ChannelCsv {
  const { headers, data, delimiter } = readTable(text);
  const age = headers.includes("viewer age");
  const gender = headers.includes("viewer gender");
  const daily = headers.includes("date") && headers.includes("average viewers");
  if (Number(daily) + Number(age) + Number(gender) !== 1)
    throw Error(
      "Choose one report for viewer age, viewer gender or daily average viewers.",
    );
  const fields = daily ? overviewFields : studioFields;
  if (headers.some((name) => !fields.has(name)))
    throw Error(
      "Keep only the aggregate columns shown in the sample. Remove any personal data.",
    );
  const seen = new Set<string>();
  const noData = "The report has no available values. Try a wider date range.";
  if (daily) {
    const dateColumn = headers.indexOf("date");
    const countColumn = headers.indexOf("average viewers");
    const rows: Daily[] = [];
    for (const [i, record] of data.entries()) {
      const date = record[dateColumn].trim();
      const value = record[countColumn].trim();
      if (/^total$/i.test(date)) continue;
      if (!calendarDate(date))
        throw Error(`Use a valid YYYY-MM-DD date in row ${i + 2}.`);
      if (seen.has(date))
        throw Error(`Keep one entry per day. Check row ${i + 2}.`);
      seen.add(date);
      if (missing.test(value)) continue;
      const grouped =
        delimiter === "," && /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(value);
      const averageViewers = decimal(
        grouped ? value.replaceAll(",", "") : value,
      );
      if (!(averageViewers >= 0 && averageViewers <= Number.MAX_SAFE_INTEGER))
        throw Error(`Use a nonnegative viewer count in row ${i + 2}.`);
      rows.push({ date, averageViewers });
    }
    if (!rows.length) throw Error(noData);
    return {
      kind: "averageViewers",
      rows: rows.sort((a, b) => a.date.localeCompare(b.date)),
    };
  }

  const kind = age ? "age" : "gender";
  const dimension = headers.indexOf("viewer " + kind);
  const explicit = headers.includes("views (%)");
  const metric = headers.indexOf(explicit ? "views (%)" : "views");
  if (metric === -1)
    throw Error("Include the Views (%) column for this report.");
  const rows: Share[] = [];
  let total = 0;
  for (const [i, record] of data.entries()) {
    const value = record[metric].trim();
    const raw = record[dimension].trim();
    if (/^total$/i.test(raw)) continue;
    const label = group(kind, raw);
    if (!label)
      throw Error(
        `Check the viewer ${kind} group in row ${i + 2} against the sample.`,
      );
    if (seen.has(label))
      throw Error(`Keep one row per group. Check row ${i + 2}.`);
    seen.add(label);
    if (missing.test(value)) continue;
    if (!explicit && !value.endsWith("%"))
      throw Error("Use Views (%) or add a % sign to each view share.");
    const percentage = decimal(value.replace(/%$/, "").trimEnd());
    if (!(percentage >= 0 && percentage <= 100))
      throw Error(`Use a percentage from 0 to 100 in row ${i + 2}.`);
    rows.push({ label, percentage });
    total += percentage;
  }
  // Withheld groups may leave a gap. Never redistribute their share.
  if (!rows.length) throw Error(noData);
  if (total > 100.5)
    throw Error(
      "The view shares add up to more than 100%. Check the selected report.",
    );
  return { kind, rows };
}
