import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_CHANNEL_CSV_BYTES,
  channelCsvExamples,
  parseChannelCsv as read,
} from "../shared/channelCsv.ts";

test("the three downloadable samples open in the offline reader", () => {
  for (const [kind, example] of Object.entries(channelCsvExamples)) {
    const report = read(example);
    assert.equal(report.kind, kind);
    assert.equal(report.rows.length, 3);
  }
});

test("Studio takes view share, not average percentage viewed or watch time", () => {
  const csv = [
    '\uFEFF"Viewer age","Views (%)","Average view duration","Average percentage viewed (%)","Watch time (hours) (%)"',
    "Total,100,0:00:48,35.9,100",
    '"18–24 years",59.7,0:00:43,38.4,61.1',
    '"25 - 34 years old",35,0:00:32,19.5,31.9',
    '"35-44 years",—,—,—,—',
    '"65+ years",0,0:00:00,0,0',
    "",
  ].join("\r\n");
  assert.deepEqual(read(csv), {
    kind: "age",
    rows: [
      { label: "18–24", percentage: 59.7 },
      { label: "25–34", percentage: 35 },
      { label: "65+", percentage: 0 },
    ],
  });
});

test("preserves rounding, decimal commas, percentage marks and withheld groups", () => {
  assert.deepEqual(
    read(
      ' Views ; Viewer gender\n"58,5%";Female\n\n41,6 %;MALE\n-;User specified',
    ),
    {
      kind: "gender",
      rows: [
        { label: "Female", percentage: 58.5 },
        { label: "Male", percentage: 41.6 },
      ],
    },
  );
  assert.deepEqual(
    read("Viewer gender\tViews (%)\r\nUser specified\t0.4\r\nMale\t0.6"),
    {
      kind: "gender",
      rows: [
        { label: "User-specified", percentage: 0.4 },
        { label: "Male", percentage: 0.6 },
      ],
    },
  );
});

test("daily averages retain their dates and exclude missing values and totals", () => {
  const csv = [
    "Date,Average Viewers,Follows,Minutes Streamed,Minutes Watched,Live Views,Max Viewers,Unique Views,Hosts and Raids Viewers (%),Chatters,Chat Messages,Clips Created,Clip Views",
    "Total,62,7,92,55,37,96,98,21,5,12,17,9",
    '2024-03-03,"1,240.2",7,92,55,37,1350,98,21,5,12,17,9',
    "2024-02-29,45.8,0,96,53,91,92,99,5,3,44,12,7",
    "2024-03-02,,0,0,0,0,0,0,0,0,0,0,0",
    "2024-03-01,0,0,0,0,0,0,0,0,0,0,0,0",
  ].join("\n");
  assert.deepEqual(read(csv), {
    kind: "averageViewers",
    rows: [
      { date: "2024-02-29", averageViewers: 45.8 },
      { date: "2024-03-01", averageViewers: 0 },
      { date: "2024-03-03", averageViewers: 1240.2 },
    ],
  });
  assert.deepEqual(read("Average Viewers;Date\n8,75;2026-03-02").rows, [
    { date: "2026-03-02", averageViewers: 8.75 },
  ]);
});

test("a plain Views column requires an explicit % on each value", () => {
  assert.throws(() => read("Viewer age,Views\n25-34,92"), /%/);
  assert.throws(
    () => read("Viewer gender,Average percentage viewed (%)\nFemale,20"),
    /Views/,
  );
  assert.deepEqual(read("Viewer gender,Views\nFemale,22.4%").rows, [
    { label: "Female", percentage: 22.4 },
  ]);
});

test("invalid metrics, unknown groups, duplicate rows and ambiguous reports fail closed", () => {
  for (const csv of [
    "Viewer age,Views (%)\n18-24 years,50\n18–24,50",
    "Viewer age,Views (%)\n21,50",
    "Viewer gender,Views (%)\nFemale,58\nMale,50",
    "Viewer gender,Views (%)\nFemale,101",
    "Viewer age,Views (%)\n18-24,-1",
    "Viewer age,Views (%)\nTotal,100\n18-24,—",
    "Viewer gender,Views (%)\nFemale,1.2.3",
    "Viewer gender,Views (%)\nFemale,40%%%",

    "Viewer age,Viewer gender,Views (%)\n18-24,Female,50",
    "Viewer age,Views (%),views (%)\n18-24,72,48",
    "Date,Average Viewers\n2026-02-29,50",
    "Date,Average Viewers\n02/04/2026,12",
    "Date,Average Viewers\n2026-01-21,12\n2026-01-21,13",
    "Date,Average Viewers\n2026-01-21,Infinity",
    "Date,Average Viewers\n2026-01-21,-4",
    "Date,Average Viewers\n2026-01-21,3.8%",
    "Date,Average Viewers\n2026-01-21,=4+3",
    "Date,Average Viewers\n2026-01-21,",
  ])
    assert.throws(() => read(csv));
});

test("reject personal columns, unrecognised values and malformed files without echoing private cells", () => {
  for (const csv of [
    "Viewer age,Views (%),Username\n25-34,67,private",
    "Viewer gender,Views (%)\nprivate,26",
    "Date,Average Viewers,Email\n2026-01-01,52,private",
    "Date,Average Viewers\nprivate,21,24",
    'Viewer gender,Views (%)\n"private,20',
  ]) {
    assert.throws(
      () => read(csv),
      (e) => e instanceof Error && !e.message.includes("private"),
    );
  }
});

test("enforces UTF-8, format, row and byte limits before returning any result", () => {
  assert.throws(() => read(""), /CSV/);
  assert.throws(() => read("PK\x03\x04"), /archive/);
  assert.throws(
    () => read("Date,Average Viewers\n2026-01-01,1\u0000"),
    /UTF-8/,
  );
  assert.throws(
    () => read("Date,Average Viewers\n2026-01-01,1\uFFFD"),
    /UTF-8/,
  );
  assert.throws(() => read("日".repeat(MAX_CHANNEL_CSV_BYTES / 2)), /1 MiB/);
  const daily = Array.from(
    { length: 1000 },
    (_, i) =>
      new Date(Date.UTC(2020, 0, i + 1)).toISOString().slice(0, 10) + ",10",
  );
  const csv = "Date,Average Viewers\n" + daily.join("\n");
  assert.equal(read(csv).rows.length, 1000);
  assert.throws(() => read(csv + "\n2026-03-01,10"), /1,000/);
});
