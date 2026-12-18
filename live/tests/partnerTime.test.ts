import assert from "node:assert/strict";
import { test } from "node:test";
import {
  localChoices,
  localMinute,
  timeIssue,
  streamTimes,
} from "../src/partnerTime.ts";

function inZone(zone: string, run: () => void) {
  const local = process.env.TZ;
  try {
    process.env.TZ = zone;
    run();
  } finally {
    if (local === undefined) delete process.env.TZ;
    else process.env.TZ = local;
  }
}
test("stream suggestions preserve both UTC starts across a clock change and omit unusable times", () => {
  const endsAt = "2026-11-02T00:00:00.000Z";
  const first = "2026-11-01T05:30:00.000Z";
  const second = "2026-11-01T06:30:00.000Z";
  const scheduledAt = "2026-11-01T07:30:00.000Z";
  const proposedTime = { by: "dj", at: "2026-11-01T08:30:00.000Z" };
  const now = Date.parse("2026-11-01T00:00:00Z");
  assert.deepEqual(
    streamTimes(
      [
        second,
        scheduledAt,
        proposedTime.at,
        first,
        first,
        endsAt,
        "invalid",
        new Date(now).toISOString(),
      ],
      now,
      endsAt,
      { scheduledAt, proposedTime },
    ),
    [first, second],
  );
});

test("a local proposal crosses dates and supports fractional time zones", () => {
  inZone("Asia/Kathmandu", () => {
    const [iso] = localChoices("2027-01-01T00:15");
    assert.equal(iso, "2026-12-31T18:30:00.000Z");
    assert.equal(localMinute(Date.parse(iso)), "2027-01-01T00:15");
  });
});

test("nonexistent local hours and invalid dates cannot roll forward silently", () => {
  inZone("America/New_York", () => {
    for (const value of [
      "",
      "2026-03-08T02:30",
      "2026-02-29T11:00",
      "2026-06-02T24:00",
    ]) {
      assert.deepEqual(localChoices(value), []);
    }
  });
});

test("a repeated hour offers both UTC instants in chronological order", () => {
  inZone("America/New_York", () => {
    const wall = "2026-11-01T01:15";
    const choices = localChoices(wall);
    assert.deepEqual(choices, [
      "2026-11-01T05:15:00.000Z",
      "2026-11-01T06:15:00.000Z",
    ]);
    for (const instant of choices)
      assert.equal(localMinute(Date.parse(instant)), wall);
  });
  inZone("Australia/Lord_Howe", () => {
    assert.deepEqual(localChoices("2026-04-05T01:45"), [
      "2026-04-04T14:45:00.000Z",
      "2026-04-04T15:15:00.000Z",
    ]);
  });
});

test("proposal must be after the server clock and strictly before the deadline", () => {
  const start = "2026-12-30T12:00:00Z";
  const end = "2026-12-30T13:00:00Z";
  const problem = (time: string) => timeIssue(time, Date.parse(start), end, {});
  assert.match(problem(start), /future/);
  assert.match(problem(end), /deadline/);
  assert.match(problem(""), /valid/);
  assert.equal(problem("2026-12-30T12:59:59Z"), "");
});

test("a new proposal cannot duplicate the agreed or the pending time", () => {
  const deal = {
    scheduledAt: "2026-12-30T14:00:00.000Z",
    proposedTime: { by: "alice", at: "2026-12-30T16:30:00Z" },
  };
  const problem = (time: string) =>
    timeIssue(time, 0, "2027-01-01T00:00:00Z", deal);
  assert.match(problem("2026-12-30T14:00:00Z"), /agreed/);
  assert.match(problem("2026-12-30T16:30:00.000Z"), /proposed/);
  assert.equal(problem("2026-12-30T15:30:00Z"), "");
});
