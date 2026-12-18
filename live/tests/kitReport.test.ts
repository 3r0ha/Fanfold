import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  PlatformSnapshot,
  StatsSettings,
} from "../shared/platformStats.ts";
import { kitReport, kitSelection } from "../src/kitReport.ts";

const now = Date.parse("2026-03-26T14:00:00Z");
const profile = {
  platform: "YouTube",
  url: "https://www.youtube.com/channel/UC_13A",
} as const;
const youtube: PlatformSnapshot = {
  provider: "youtube",
  channelId: "UC_13A",
  name: "Imported channel title",
  url: profile.url,
  subscribers: 380,
  views: 0,
  startDate: "2026-02-26",
  endDate: "2026-03-25",
  demographics: [
    { ageGroup: "age65-", gender: "user_specified", viewerPercentage: 1.75 },
  ],
  countries: [{ country: "DE", views: 941 }],
};

function settings(snapshot: PlatformSnapshot = youtube): StatsSettings {
  return {
    actor: "studio",
    configured: { youtube: false, twitch: false, kick: false },
    records: [
      {
        snapshot,
        shared: false,
        fetchedAt: new Date(now - 60000).toISOString(),
        expiresAt: new Date(now + 60000).toISOString(),
      },
    ],
  };
}

test("a report needs the owner account and the exact channel ID", () => {
  assert.throws(() => kitReport(settings(), "other", profile, now));
  assert.throws(() => kitReport(settings(), "", profile, now));
  for (const url of [
    "https://youtube.com/channel/UC_13a",
    "https://youtube.com/@studio",
    "https://music.youtube.com/channel/UC_13A",
    "https://youtube.com/channel/UC_13A/videos",
    "https://www.twitch.tv/studio",
  ]) {
    assert.ok(
      "message" in kitReport(settings(), "studio", { ...profile, url }, now),
    );
  }
  assert.ok(
    "message" in
      kitReport(settings(), "studio", { ...profile, platform: "Other" }, now),
  );
  assert.ok(
    "message" in
      kitReport({ ...settings(), records: [] }, "studio", profile, now),
  );
});

test("print selection starts empty and never copies unrelated private fields", () => {
  const result = kitReport(
    settings(),
    "studio",
    { ...profile, url: "https://youtube.com/channel/UC_13A/?a=1" },
    now,
  );
  assert.ok("report" in result);
  const { report } = result;
  assert.equal(kitSelection(report, [], now), undefined);
  assert.equal(kitSelection(report, ["unknown"], now), undefined);
  const views = kitSelection(report, ["views", "views"], now);
  assert.equal(views?.source, "YouTube");
  assert.equal(views?.fetchedAt, settings().records[0].fetchedAt);
  assert.deepEqual(views?.metrics, [
    {
      id: "views",
      label: "Views",
      value: "0",
      period: "2026-02-26 to 2026-03-25",
    },
  ]);
  assert.doesNotMatch(
    JSON.stringify(views),
    /Imported channel title|380|941|user specified/,
  );
  const breakdown = kitSelection(report, ["demographics"], now);
  assert.deepEqual(breakdown?.metrics[0].breakdown, [
    ["65+ · user specified", "1.75%"],
  ]);
  assert.deepEqual(
    kitSelection(report, ["countries"], now)?.metrics[0].breakdown,
    [["DE", "941"]],
  );
});

test("expired or malformed reports are excluded including between preview and print", () => {
  const data = settings();
  const valid = kitReport(data, "studio", profile, now);
  assert.ok("report" in valid);
  assert.equal(kitSelection(valid.report, ["views"], now + 60000), undefined);
  for (const time of [now - 120000, now + 60000, now + 60001]) {
    assert.ok("message" in kitReport(data, "studio", profile, time));
  }
  data.records[0].expiresAt = "invalid";
  assert.ok("message" in kitReport(data, "studio", profile, now));
});

test("Kick and Twitch handle matching is platform-specific and snapshots never imply averages", () => {
  const common = {
    channelId: "100",
    name: "studio",
    live: { viewers: 0, category: "Music", language: "en" },
  };
  const data = settings({
    provider: "kick",
    ...common,
    url: "https://kick.com/studio",
    activeSubscribers: 169,
  });
  const twitch = settings({
    provider: "twitch",
    ...common,
    url: "https://www.twitch.tv/studio",
    followers: 230,
  });
  data.records.push(...twitch.records);
  const kick = kitReport(
    data,
    "studio",
    { platform: "Kick", url: "https://www.kick.com/STUDIO/" },
    now,
  );
  assert.ok("report" in kick);
  assert.deepEqual(
    kick.report.metrics.map((m) => m.id),
    ["active", "live"],
  );
  assert.deepEqual(kitSelection(kick.report, ["live"], now)?.metrics, [
    { id: "live", label: "Live viewers at import", value: "0" },
  ]);
  const result = kitReport(
    data,
    "studio",
    { platform: "Twitch", url: "https://twitch.tv/studio" },
    now,
  );
  assert.ok("report" in result);
  assert.deepEqual(
    result.report.metrics.map((m) => m.id),
    ["followers", "live"],
  );
  assert.ok(
    "message" in
      kitReport(
        data,
        "studio",
        { platform: "Kick", url: "https://kick.com/another" },
        now,
      ),
  );
});

test("no data is invented for offline or suppressed reports", () => {
  const inactive = settings({
    provider: "twitch",
    channelId: "30",
    url: "https://twitch.tv/sample",
    name: "sample",
    live: null,
  });
  assert.ok(
    "message" in
      kitReport(
        inactive,
        "studio",
        { platform: "Twitch", url: "https://twitch.tv/sample" },
        now,
      ),
  );
  const withheld = settings({
    ...youtube,
    subscribers: undefined,
    views: undefined,
    demographics: [],
    countries: [],
  });
  assert.ok("message" in kitReport(withheld, "studio", profile, now));
});
