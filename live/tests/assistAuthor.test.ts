import assert from "node:assert/strict";
import { test } from "node:test";
import { alertSettings } from "../shared/alerts.ts";
import { authorOps } from "../shared/assistAuthor.ts";
import type { CallApi } from "../shared/assistOperation.ts";
import { defaultPage } from "../shared/channel.ts";
import type { Scenario } from "../shared/scenario.ts";

const handle = "echo";
const id = "77777777-7777-4777-b777-777777777777";
const otherId = "88888888-8888-4888-a888-888888888888";
const selection = { handle, id };
const stream = "https://radio.example.com/live";
const scenario: Scenario = {
  name: "Evening show",
  description: "Play the station.",
  accent: "#eeeeee",
  stages: [
    {
      id: "opening",
      mode: "timer",
      title: "Opening",
      prompt: "Ready?",
      seconds: 5,
      target: 1,
      sound: "none",
      choices: [{ label: "Play", to: "end" }],
      layers: [
        {
          kind: "text",
          x: 20,
          y: 30,
          size: 12,
          color: "#aaaaaa",
          text: "Hello",
        },
      ],
    },
    {
      id: "end",
      mode: "win",
      title: "Radio",
      prompt: "Listen",
      seconds: 10,
      target: 1,
      sound: "none",
      choices: [],
      layers: [],
      music: {
        volume: 0.6,
        offset: 0,
        tracks: [{ id: `stream-${id}`, stream, title: "Live", seconds: 10 }],
      },
    },
  ],
};
const listing = {
  name: "Opening card",
  author: "Echo",
  description: "Text",
  price: 2,
  layers: scenario.stages[0].layers,
};
const row = {
  id,
  name: scenario.name,
  source: "mcp",
  created: "2026-07-12T12:00:00Z",
  listing: true,
};
const channel = { handle, revision: 3, page: defaultPage("Echo") };
const publish = { ...selection, revision: channel.revision };

function studio(responses: Record<string, unknown> = {}) {
  const reads: string[] = [];
  const writes: [string, unknown][] = [];
  const api: CallApi = async <T>(path: string, body?: unknown) => {
    if (body === undefined) reads.push(path);
    else writes.push([path, body]);
    assert.ok(Object.hasOwn(responses, path), `Unexpected API call to ${path}`);
    const response = responses[path];
    if (response instanceof Error) throw response;
    return response as T;
  };
  return { api, reads, writes };
}

test("private draft list discloses only the selected summaries", async () => {
  const { api, reads, writes } = studio({
    drafts: [
      { ...row, scenario, extra: "private" },
      { ...row, id: otherId, name: "Another" },
    ],
  });
  const review = await authorOps.list_private_drafts.review(
    { handle, limit: 1 },
    api,
  );
  assert.deepEqual(reads, ["drafts"]);
  assert.match(JSON.stringify(review.facts), /Evening show/);
  assert.doesNotMatch(JSON.stringify(review.facts), /Another/);
  assert.deepEqual(await review.run(), {
    handle,
    drafts: [row],
    total: 2,
    nextOffset: 1,
  });
  assert.deepEqual(writes, []);
});

test("reading a scenario requires a match in the private library, even for guest review links", async () => {
  const { api, reads, writes } = studio({
    drafts: [row],
    [`draft/${id}?review=1`]: { scenario, listing },
  });
  await assert.rejects(
    authorOps.get_private_draft.review({ handle, id: otherId }, api),
    /Select a draft/,
  );
  assert.deepEqual(reads, ["drafts"]);
  const review = await authorOps.get_private_draft.review(selection, api);
  assert.deepEqual(review.previewScenario, scenario);
  assert.ok(review.facts?.some(([, value]) => value === stream));
  assert.match(JSON.stringify(review.facts), /Opening card/);
  assert.deepEqual(await review.run(), { ...selection, scenario, listing });
  assert.deepEqual(writes, []);
});

test("private save sends an immutable, signed-in copy only on approval", async () => {
  const { api, writes } = studio({ draft: { id, listing: true } });
  const input = { handle, scenario: structuredClone(scenario), listing };
  const review = await authorOps.submit_private_draft.review(input, api);
  assert.deepEqual(writes, []);
  input.scenario.name = "Later edit";
  assert.ok(review.previewScenario);
  review.previewScenario.name = "Preview edit";
  assert.deepEqual(await review.run(), {
    ...selection,
    source: "mcp",
    listing: true,
    published: false,
  });
  assert.deepEqual(writes, [
    ["draft", { handle, source: "mcp", scenario, listing }],
  ]);
});

test("owner operations enforce strict inputs and never attach a listing implicitly", async () => {
  for (const op of Object.values(authorOps)) assert.equal(op.role, "owner");
  assert.equal(
    authorOps.publish_page_draft.schema.safeParse({
      ...publish,
      page: channel.page,
    }).success,
    false,
  );
  assert.equal(
    authorOps.submit_private_draft.schema.safeParse({
      handle,
      scenario,
      source: "studio",
    }).success,
    false,
  );
  const { api, writes } = studio({ draft: { id } });
  const review = await authorOps.submit_private_draft.review(
    { handle, scenario },
    api,
  );
  assert.equal((await review.run()).listing, false);
  assert.deepEqual(writes, [["draft", { handle, scenario, source: "mcp" }]]);
});

test("malformed graphs, stale listing layers and large UTF-8 drafts fail during review", async () => {
  const { api, writes } = studio();
  const save = authorOps.submit_private_draft.review;
  const invalid = structuredClone(scenario);
  invalid.stages[0].choices[0].to = "missing";
  await assert.rejects(
    save({ handle, scenario: invalid }, api),
    /Unknown destination/,
  );
  const changed = structuredClone(scenario);
  changed.stages[0].layers[0].text = "Changed";
  await assert.rejects(
    save({ handle, scenario: changed, listing }, api),
    /must match/,
  );
  const huge = structuredClone(scenario);
  huge.stages = Array.from({ length: 20 }, (_, i) => ({
    ...huge.stages[0],
    id: `show${i}`,
    choices: [{ label: "Next", to: i === 19 ? "end" : `show${i + 1}` }],
    layers: Array.from({ length: 24 }, () => ({
      ...huge.stages[0].layers[0],
      text: "音".repeat(72),
    })),
  }));
  huge.stages.push(scenario.stages[1]);
  assert.ok(JSON.stringify(huge).length < 120 * 1024);
  await assert.rejects(save({ handle, scenario: huge }, api), /120 KiB/);
  assert.deepEqual(writes, []);
});

test("page reading shares only the reviewed draft and never publishes", async () => {
  const page = { ...defaultPage("Next"), challenge: scenario };
  const { api, reads, writes } = studio({ [`page-draft/${id}`]: page });
  const review = await authorOps.get_page_draft.review(selection, api);
  assert.deepEqual(review.previewPage, page);
  assert.ok(review.facts?.some(([, value]) => value === stream));
  assert.deepEqual(await review.run(), { ...selection, page });
  assert.deepEqual(reads, [`page-draft/${id}`]);
  assert.deepEqual(writes, []);
});

test("publication compares offers by kind and sends only the reviewed page at the expected revision", async () => {
  const page = {
    ...defaultPage("New name"),
    paused: true,
    challenge: scenario,
  };
  page.offers.reverse();
  page.offers.find((offer) => offer.kind === "message")!.amount = 7;
  const reviewed = structuredClone(page);
  const { api, writes } = studio({
    account: channel,
    [`page-draft/${id}`]: page,
    "account/page": { handle, revision: 4, page: reviewed },
  });
  const review = await authorOps.publish_page_draft.review(publish, api);
  assert.deepEqual(writes, []);
  const facts = Object.fromEntries(review.facts ?? []);
  assert.equal(facts["New requests"], "Open → Paused");
  assert.equal(facts.Name, "Echo → New name");
  assert.match(facts.Message, /1 test CKB.*→.*7 test CKB/);
  assert.ok(facts["Request order"]);
  assert.equal(facts.Music, undefined);
  assert.equal(facts["Audio link"], stream);
  assert.ok(review.previewPage);
  review.previewPage.name = "Changed preview";
  page.name = "Another draft";
  assert.deepEqual(await review.run(), {
    ...selection,
    published: true,
    revision: 4,
  });
  assert.deepEqual(writes, [
    ["account/page", { handle, revision: 3, page: reviewed }],
  ]);
});

test("publication rejects wrong accounts, stale revisions, unchanged pages and concurrent edits", async () => {
  const review = authorOps.publish_page_draft.review;
  const { api, writes } = studio({
    account: channel,
    [`page-draft/${id}`]: channel.page,
  });
  await assert.rejects(
    review({ ...publish, handle: "other" }, api),
    /revision changed/,
  );
  await assert.rejects(
    review({ ...publish, revision: 2 }, api),
    /revision changed/,
  );
  await assert.rejects(review(publish, api), /already matches/);
  assert.deepEqual(writes, []);
  const race = studio({
    account: channel,
    [`page-draft/${id}`]: defaultPage("Next"),
    "account/page": Error("Updated elsewhere"),
  });
  await assert.rejects(
    (await review(publish, race.api)).run(),
    /Updated elsewhere/,
  );
  assert.equal(race.writes.length, 1);
});

test("publication calls out removed media, changed speech and sponsor placement limits", async () => {
  const page = defaultPage("Echo");
  page.alerts = {
    voice: "off",
    showAmount: false,
    sound: "none",
    volume: 1,
    rate: 1,
  };
  page.bannerSlots = ["upper"];
  const { api, writes } = studio({
    account: {
      ...channel,
      page: { ...channel.page, challenge: scenario, cover: "a".repeat(64) },
    },
    [`page-draft/${id}`]: page,
  });
  const review = await authorOps.publish_page_draft.review(publish, api);
  const facts = Object.fromEntries(review.facts ?? []);
  assert.equal(facts.Challenge, "Evening show → None");
  assert.equal(facts.Cover, `${"a".repeat(64)} → None`);
  assert.equal(facts["Banner positions"], "All → Upper strip");
  assert.match(facts["Message alerts"], /Voice off.*hide amount/);
  assert.deepEqual(writes, []);
});

test("page review shows a change to the alert icon size alone", async () => {
  const live = defaultPage("Echo");
  live.alerts = { ...alertSettings(live), design: { icon: "star" } };
  const draft = structuredClone(live);
  draft.alerts!.design!.iconSize = 40;
  const { api, writes } = studio({
    account: { ...channel, page: live },
    [`page-draft/${id}`]: draft,
  });
  const review = await authorOps.publish_page_draft.review(publish, api);
  const facts = Object.fromEntries(review.facts ?? []);
  assert.equal(facts["Alert icon size"], "100% → 40%");
  assert.deepEqual(review.previewPage, draft);
  assert.deepEqual(writes, []);
});

test("page review discloses a private melody, card placement, text and image before publishing", async () => {
  const page = defaultPage("Echo");
  const asset = "c".repeat(64);
  page.alerts = {
    voice: "full",
    showAmount: true,
    sound: "chime",
    volume: 0.9,
    rate: 1.04,
    design: { icon: "image", asset, shape: "ticket", width: 52, font: "round" },
    cue: { steps: [1, 0, 3], instrument: "keys", bpm: 120, volume: 0.5 },
  };
  const { api, writes } = studio({
    account: channel,
    [`page-draft/${id}`]: page,
  });
  const review = await authorOps.publish_page_draft.review(publish, api);
  const facts = Object.fromEntries(review.facts ?? []);
  assert.match(facts["Message melody"], /keys.*C rest E.*120 BPM.*50%/);
  assert.match(facts["Alert card"], /ticket.*52% wide.*icon image/);
  assert.match(facts["Alert text"], /round/);
  assert.equal(facts["Alert image"], `None → ${asset}`);
  assert.equal(facts["Message alerts"], undefined);
  assert.deepEqual(writes, []);
});
