import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkRequest,
  defaultPage,
  type RequestInput,
} from "../shared/channel.ts";
import { masks } from "../shared/masks.ts";
import { extras } from "../shared/extras.ts";
import { alertSettings } from "../shared/alerts.ts";
import {
  postRequest,
  messageStage,
  viewerName,
  lineForStream,
  ReviewRequired,
  reprice,
  readLink,
  reviewClip,
  revisedAmount,
  youtubeWatchUrl,
  challengeEffects,
  effectTerms,
} from "../src/requestReview.ts";

const sample: RequestInput = {
  kind: "message",
  name: "Guest",
  message: "Save my draft",
  amount: 5,
};

test("a stale request requires review, never a speculative retry with a new revision", async () => {
  const id = crypto.randomUUID();
  const body = { input: sample, id, revision: 7 };
  const sent: unknown[] = [];
  const post: typeof fetch = async (url, params) => {
    assert.equal(url, "/api/channel/radio/request");
    assert.equal(params?.method, "POST");
    sent.push(JSON.parse(params?.body as string));
    return Response.json({ message: "The page changed." }, { status: 409 });
  };
  await assert.rejects(postRequest("radio", body, post), ReviewRequired);
  assert.deepEqual(sent, [body]);
});

test("validation and moderation errors remain separate from a changed menu", async () => {
  const body = { input: sample, id: crypto.randomUUID(), revision: 7 };
  for (const status of [400, 429, 500])
    await assert.rejects(
      postRequest("radio", body, async () =>
        Response.json({ error: "Please wait." }, { status }),
      ),
      (e: unknown) =>
        e instanceof Error &&
        !(e instanceof ReviewRequired) &&
        e.message === "Please wait.",
    );
});

test("menu refresh preserves a valid tip, follows a changed minimum and respects a fixed price", () => {
  const offer = { ...defaultPage("Channel").offers[0], amount: 8 };
  assert.equal(revisedAmount(undefined, offer), undefined);
  assert.equal(revisedAmount("2", offer), undefined);
  assert.equal(revisedAmount("9", offer), "9");
  assert.equal(revisedAmount("9", { ...offer, amount: 0 }), undefined);
  assert.equal(revisedAmount("9", { ...offer, kind: "sponsor" }), undefined);
});

test("moving a sample to a channel keeps the input and quotes the actual offer", () => {
  const page = defaultPage("Channel");
  page.offers[0].amount = 3;
  const copied = reprice(page, sample, true);
  assert.equal(copied.message, sample.message);
  assert.equal(copied.amount, 3);
  assert.equal(sample.amount, 5);
  assert.throws(() => reprice(page, sample, false), /unavailable/);
  assert.throws(
    () => reprice({ ...page, paused: true }, sample, true),
    /paused/,
  );
  page.offers[0].enabled = false;
  assert.throws(() => reprice(page, sample, true), /offer/);
  const stream = { ...sample, kind: "music" as const, source: "orbit" };
  assert.equal(reprice(page, stream, true).source, stream.source);
  const mask = { ...sample, kind: "mask" as const, source: masks[0].name };
  assert.equal(reprice(page, mask, true).amount, 1);
  page.offers.find((o) => o.kind === "mask")!.amount = 0;
  assert.equal(reprice(page, mask, true).amount, 0);
  assert.throws(
    () => reprice(page, { ...mask, source: "Retired" }, true),
    /available mask/,
  );
});

test("viewer can open a YouTube link before sending a request, without passing through the pasted URL", () => {
  const watch = "https://www.youtube.com/watch?v=M7lc1UVf-VE";
  assert.equal(youtubeWatchUrl("M7lc1UVf-VE"), watch);
  assert.equal(
    youtubeWatchUrl("https://youtu.be/M7lc1UVf-VE?t=1m5s&si=tracking"),
    watch + "&t=65s",
  );
  assert.equal(
    youtubeWatchUrl("https://youtu.be/M7lc1UVf-VE?start=5&end=15"),
    watch + "&t=5s",
  );
  for (const raw of [
    "",
    "not a link",
    "https://other.example/M7lc1UVf-VE",
    "https://youtube.com@other.example/watch?v=M7lc1UVf-VE",
    "javascript:void(0)",
  ])
    assert.equal(youtubeWatchUrl(raw), undefined);
});

test("viewer terms use the actual card duration and the approved mask and wheel conditions", () => {
  assert.match(
    effectTerms("video", 15)!,
    /11\.25s of 15s.*The streamer decides whether to play the video/,
  );
  assert.match(effectTerms("mask", 30)!, /mask on a face.*22\.5s of 30s/);
  const show = extras.find((s) => s.stages[0].id === "wheel")!;
  assert.deepEqual(challengeEffects(show), ["wheel"]);
  const effects = challengeEffects({
    ...show,
    stages: show.stages.map((s) => ({ ...s, mask: masks[0].mask })),
  });
  assert.deepEqual(effects, ["wheel", "mask"]);
  assert.equal(effectTerms("challenge", 30, []), undefined);
  const terms = effectTerms("challenge", 30, effects)!;
  assert.match(terms, /wheel/i);
  assert.match(terms, /no cash prize/);
  assert.match(terms, /mask/i);
  assert.doesNotMatch(effectTerms("challenge", 30, ["wheel"])!, /mask/);
  assert.doesNotMatch(effectTerms("challenge", 30, ["mask"])!, /wheel/);
});

test("video cards and face masks follow devnet prices, repeat tips, and free channels", () => {
  for (const [kind, source] of [
    ["video", "M7lc1UVf-VE"],
    ["mask", masks[0].name],
  ] as const) {
    const page = defaultPage("Host");
    const paid = { ...sample, kind, source };
    const offer = page.offers.find((o) => o.kind === kind)!;
    assert.equal(reprice(page, paid, true).amount, 1);
    assert.equal(reprice(page, paid, true, "repeat").amount, 5);
    assert.throws(() => reprice(page, paid, false), /unavailable/);
    offer.amount = 0;
    assert.equal(reprice(page, paid, false, "repeat").amount, 0);
  }
});

test("a repeat keeps the tip unless the current price is higher, free or fixed", () => {
  const page = defaultPage("Channel");
  const offer = page.offers[0];
  assert.equal(reprice(page, sample, true, "repeat").amount, 5);
  offer.amount = 7;
  assert.equal(reprice(page, sample, true, "repeat").amount, 7);
  offer.amount = 0;
  assert.equal(reprice(page, sample, true, "repeat").amount, 0);
  assert.equal(
    reprice(page, { ...sample, kind: "sponsor", amount: 40 }, true, "repeat")
      .amount,
    5,
  );
});
test("transfer never truncates an ordered clip or changes its start time", () => {
  const page = defaultPage("Channel");
  const source = "https://youtu.be/M7lc1UVf-VE?start=5&end=19";
  const clip = { ...sample, kind: "video" as const, source };
  assert.equal(reprice(page, clip, true).source, source);
  page.offers.find((o) => o.kind === "video")!.seconds = 12;
  assert.throws(() => reprice(page, clip, true), /up to 12s/);
});

test("a repeat opens a shorter channel's editor with the original clip intact", () => {
  const page = defaultPage("Channel");
  const video = page.offers.find((o) => o.kind === "video")!;
  video.seconds = 10;
  const source = "https://youtu.be/M7lc1UVf-VE?start=50&end=65";
  const original = { ...sample, amount: 0, kind: "video" as const, source };
  const draft = reprice(page, original, true, "repeat");
  assert.equal(draft.message, original.message);
  assert.equal(draft.source, source);
  const fields = readLink(draft.source!);
  assert.deepEqual(fields, { url: source, start: "0:50", end: "1:05" });
  const invalid = reviewClip(fields, video.seconds);
  assert.equal(invalid.field, "end");
  assert.match(invalid.error!, /1:00/);
  assert.equal(invalid.source, undefined);
  const fixed = reviewClip({ ...fields, end: "1:00" }, video.seconds);
  assert.equal(fixed.source, "https://youtu.be/M7lc1UVf-VE?start=50&end=60");
  assert.equal(reviewClip({ ...fields, start: "-1" }, 10).field, "start");
  assert.equal(reviewClip({ ...fields, url: "" }, 10).field, "url");
  video.enabled = false;
  assert.throws(() => reprice(page, original, true, "repeat"), /offer/);
});

test("retired masks and banner placements can be edited but cannot be sent unchanged", () => {
  const page = { ...defaultPage("Channel"), bannerSlots: [] };
  const inputs: RequestInput[] = [
    { ...sample, kind: "mask", amount: 1, source: "Retired" },
    {
      ...sample,
      kind: "sponsor",
      banner: { placement: "full", asset: "c".repeat(64) },
    },
  ];
  for (const original of inputs) {
    const draft = reprice(page, original, true, "repeat");
    assert.partialDeepStrictEqual(draft, original);
    assert.throws(() => checkRequest(page, draft), /available/);
    assert.throws(() => reprice(page, original, true));
  }
});

test("sponsor transfer checks permitted positions and omits the payment rule for a free offer", () => {
  const page = defaultPage("Channel");
  const input: RequestInput = {
    ...sample,
    kind: "sponsor",
    requireObs: true,
    banner: { asset: "c".repeat(64), placement: "full" },
  };
  assert.equal(reprice(page, input, true).requireObs, true);
  page.offers.find((o) => o.kind === "sponsor")!.amount = 0;
  const free = reprice(page, input, true);
  assert.equal(free.requireObs, undefined);
  assert.deepEqual(free.banner, input.banner);
  assert.throws(
    () => reprice({ ...page, bannerSlots: ["corner"] }, input, true),
    /Corner/,
  );
});

test("the viewer can hide and restore a display name without submitting it", () => {
  const name = "  Alex  ";
  assert.equal(viewerName(name, false), "Alex");
  assert.equal(viewerName(name, true), "Anonymous");
  assert.equal(viewerName("   ", false), "Anonymous");
  assert.equal(lineForStream(" A\r\nB\nC  "), "A B C");
  const page = defaultPage("Channel");
  const anonymous = messageStage(
    page,
    viewerName(name, true),
    "Всем привет!",
    11,
    false,
  );
  assert(anonymous);
  assert.doesNotMatch(JSON.stringify(anonymous), /Alex/);
  assert.match(anonymous.announcement!.text, /Аноним/);
  assert.match(anonymous.announcement!.text, /11 тестовых/);
});

test("message preview respects amount visibility, free tests and each voice mode", () => {
  const page = defaultPage("Channel");
  const offer = page.offers.find((o) => o.kind === "message")!;
  for (const voice of ["off", "full", "message"] as const)
    for (const showAmount of [true, false])
      for (const amount of [0, 5])
        for (const trial of [true, false]) {
          offer.amount = amount;
          page.alerts = { ...alertSettings(page), voice, showAmount };
          const stage = messageStage(
            page,
            "Jo",
            "Nice\nstream!",
            amount,
            trial,
          );
          assert(stage);
          const credit = stage.layers.find((l) => l.kind === "text")?.text;
          const visible = !!amount && showAmount && !trial;
          assert.equal(
            credit,
            trial ? "Jo · Test · free" : visible ? "Jo · 5 test CKB" : "Jo",
          );
          assert.equal(stage.prompt, "Nice stream!");
          assert.equal(
            stage.announcement?.text,
            voice === "off"
              ? undefined
              : voice === "message"
                ? "Nice stream!"
                : (trial ? "Test. " : "") +
                  "Jo" +
                  (visible ? ", 5 test C K B" : "") +
                  ". Nice stream!",
          );
        }
});

test("an invalid or missing message never previews invented copy or a free donation", () => {
  const page = defaultPage("Channel");
  for (const bad of ["", "    ", "<bad>", "a".repeat(121)])
    assert.equal(messageStage(page, "Alex", bad, 1, false), undefined);
  assert.equal(messageStage(page, "Alex", "Valid", 0, false), undefined);
  assert.equal(messageStage(page, "Alex", "Valid", 101, false), undefined);
  const stage = messageStage(page, "Alex", "{score}", 1, false);
  assert.equal(
    stage?.layers.filter((l) => l.kind === "text")[1]?.text,
    "｛score｝",
  );
});
