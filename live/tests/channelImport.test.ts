import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyAudience } from "../shared/audience.ts";
import { reportTitle, type PlatformSnapshot } from "../shared/platformStats.ts";
import {
  clearDraft,
  keepDraft,
  profileLink,
  readDraft,
  statsView,
} from "../src/channelImport.ts";

function inTab(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    key: (index) => Array.from(values.keys())[index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
    clear: () => values.clear(),
  };
}

const pending = { actor: "studio", revision: 3, provider: "youtube" as const };
const report: PlatformSnapshot = {
  provider: "youtube",
  channelId: "UC_test",
  name: "Private report",
  url: "https://www.youtube.com/channel/UC_test",
  startDate: "2026-11-15",
  endDate: "2026-12-12",
  subscribers: 1200,
  views: 23000,
  demographics: [],
  countries: [{ country: "GB", views: 245 }],
};

test("the editor names a single configured provider and directs mixed setups to statistics", () => {
  const none = { youtube: false, twitch: false, kick: false };
  assert.equal(reportTitle(none), "Channel statistics");
  assert.equal(reportTitle({ ...none, youtube: true }), "YouTube statistics");
  assert.equal(reportTitle({ ...none, twitch: true }), "Twitch statistics");
  assert.equal(reportTitle({ ...none, kick: true }), "Kick statistics");
  assert.equal(
    reportTitle({ ...none, youtube: true, kick: true }),
    "Channel statistics",
  );
  for (const id of ["stats", "connected", "failed"])
    assert.equal(statsView(id), true);
  for (const id of [
    undefined,
    "logins",
    "link-failed",
    "f75b36f7-b86c-4c7a-8b84-e2ac33487d86",
  ])
    assert.equal(statsView(id), false);
});
test("using a report in a profile copies only the platform and channel URL", () => {
  assert.deepEqual(profileLink(report), {
    platform: "YouTube",
    url: report.url,
  });
  const base = { name: "Private report", channelId: "1", live: null };
  for (const [provider, platform] of [
    ["twitch", "Twitch"],
    ["kick", "Kick"],
  ] as const) {
    const url =
      provider === "kick"
        ? "https://kick.com/studio"
        : "https://www.twitch.tv/studio";
    assert.deepEqual(profileLink({ ...base, provider, url }), {
      platform,
      url,
    });
  }
});
test("without edits, the provider selection survives without duplicating profile data", () => {
  const tab = inTab();
  keepDraft(tab, pending);
  const draft = readDraft(tab, pending.actor, pending.revision);
  assert.equal(draft?.provider, "youtube");
  assert.equal(draft?.fields, undefined);
  clearDraft(tab);
  assert.equal(tab.length, 0);
});
test("a round trip restores partial edits and a brief without retaining a report or UI IDs", () => {
  const tab = inTab();
  const brief = "f75b36f7-b86c-4c7a-8b84-e2ac33487d86";
  const profile = {
    platform: "Twitch",
    url: "https://",
    pitch: "still typing",
    category: "Gaming",
    language: "English",
    schedule: "",
    targetAudience: emptyAudience(),
    listed: false,
  } as const;
  const fields = {
    profile: { ...profile, report },
    clips: [{ id: 7, title: "", url: "https://" }],
    size: "0",
  };
  keepDraft(tab, { ...pending, brief, fields });
  const draft = readDraft(tab, pending.actor, pending.revision);
  assert.equal(draft?.brief, brief);
  assert.deepEqual(draft?.fields, {
    profile,
    clips: [{ title: "", url: "https://" }],
    size: "0",
  });
  assert.doesNotMatch(
    tab.getItem(tab.key(0)!)!,
    /Private report|subscribers|demographics/,
  );
});
test("drafts never cross accounts, revisions, tabs or the ten minute window", () => {
  const tab = inTab();
  const before = Date.now();
  keepDraft(tab, pending);
  assert.equal(readDraft(tab, "someone", 3), undefined);
  assert.equal(readDraft(tab, "studio", 4), undefined);
  assert.equal(readDraft(inTab(), "studio", 3), undefined);
  const draft = readDraft(tab, "studio", 3);
  assert.ok(
    draft &&
      draft.until >= before + 600000 &&
      draft.until <= Date.now() + 600000,
  );
  const key = tab.key(0)!;
  tab.setItem(key, JSON.stringify({ ...draft, until: Date.now() - 1 }));
  assert.equal(readDraft(tab, "studio", 3), undefined);
  tab.setItem(key, "{");
  assert.equal(readDraft(tab, "studio", 3), undefined);
  tab.getItem = () => {
    throw Error("unavailable");
  };
  assert.equal(readDraft(tab, "studio", 3), undefined);
});
