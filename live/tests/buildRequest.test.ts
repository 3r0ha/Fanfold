import assert from "node:assert/strict";
import { test } from "node:test";
import { alertSettings } from "../shared/alerts.ts";
import { buildRequest } from "../shared/buildRequest.ts";
import {
  defaultPage,
  kinds,
  type Ticket,
  type Kind,
  type Page,
} from "../shared/channel.ts";
import { examples } from "../shared/examples.ts";
import { masks } from "../shared/masks.ts";
import { tracks, requestStage } from "../shared/music.ts";
import {
  initial,
  step,
  validateScenario,
  type Stage,
} from "../shared/scenario.ts";

function offerFor(page: Page, kind: Kind) {
  const offer = page.offers.find((o) => o.kind === kind);
  assert(offer);
  return offer;
}

function make(kind: Kind, page: Page = defaultPage("Channel")): Ticket {
  const { amount, seconds } = offerFor(page, kind);
  return {
    id: crypto.randomUUID(),
    handle: "channel",
    created: new Date().toISOString(),
    status: "pending",
    seconds,
    input: {
      kind,
      name: "Bright",
      message: "Catch me on the next one",
      amount,
      source:
        kind === "video"
          ? "https://youtu.be/M7lc1UVf-VE?t=24s&end=65"
          : kind === "music"
            ? "hush"
            : kind === "mask"
              ? masks[0].name
              : undefined,
    },
  };
}

function copyOf(stage: Stage) {
  return stage.layers
    .filter((layer) => layer.kind === "text")
    .map((layer) => layer.text);
}

test("the cue and final card show the actual offer without suggesting it was paid", () => {
  const page = defaultPage("Channel");
  for (const kind of ["message", "music", "challenge"] as const) {
    const ticket = make(kind, page);
    ticket.input.amount = 5;
    ticket.input.name = "Мая {score}";
    ticket.input.message = "Спасибо за стрим!";
    ticket.reason = "Producer notes only";
    ticket.fundingRequested = true;
    const show = buildRequest(ticket, page);
    for (const card of [show.stages[0], show.stages.at(-1)!]) {
      const [heading, ...lines] = copyOf(card);
      assert.match(heading!, /Мая ｛score｝ · 5 test CKB$/u);
      assert.deepEqual(lines, [ticket.input.message]);
    }
    const publicShow = JSON.stringify(show);
    assert(!publicShow.includes(ticket.id));
    assert(!publicShow.includes(ticket.reason));
    assert.doesNotMatch(publicShow, /\b(paid|donated|received|settled)\b/i);
  }
});

test("a full-width sender, maximum offer and maximum label fit without truncation", () => {
  const page = defaultPage("Channel");
  offerFor(page, "message").label = "界".repeat(24);
  const ticket = make("message", page);
  ticket.input.name = "風".repeat(32);
  ticket.input.amount = 100;
  for (const card of buildRequest(ticket, page).stages) {
    const [heading, message] = copyOf(card);
    assert.equal(heading, `${ticket.input.name} · 100 test CKB`);
    assert.equal(message, ticket.input.message);
  }
});

test("a test from Anonymous never publishes or reads the listed amount", () => {
  const page = defaultPage("Channel");
  offerFor(page, "message").amount = 57;
  const ticket = make("message", page);
  ticket.trial = true;
  ticket.input.name = "Anonymous";
  const show = buildRequest(ticket, page);
  for (const card of show.stages) {
    assert.deepEqual(copyOf(card), [
      "Anonymous · Test · free",
      ticket.input.message,
    ]);
    assert.doesNotMatch(card.announcement?.text ?? "", /57|CKB/i);
  }
});

test("only the message card announces the viewer, actual offer and message", () => {
  const page = defaultPage("Channel");
  const ticket = make("message", page);
  ticket.input.amount = 5;
  const [cue, card] = buildRequest(ticket, page).stages;
  assert(!cue.speak);
  assert.equal(cue.announcement, undefined);
  assert.equal(card.mode, "win");
  assert.equal(card.speak, true);
  assert(card.announcement);
  assert(card.announcement.text.includes(ticket.input.name));
  assert(card.announcement.text.includes(ticket.input.message));
  assert.match(card.announcement.text, /\b5\b/);
});

test("the channel controls speech and the cue independently, and hidden amounts stay private", () => {
  const page = defaultPage("Channel");
  const ticket = make("message", page);
  ticket.input.amount = 43;
  page.alerts = {
    sound: "drum",
    voice: "full",
    showAmount: false,
    volume: 0.6,
    rate: 1.1,
  };
  const [cue, card] = buildRequest(ticket, page).stages;
  assert.equal(cue.sound, "drum");
  assert.equal(card.sound, "none");
  for (const stage of [cue, card]) {
    assert.deepEqual(copyOf(stage), [ticket.input.name, ticket.input.message]);
  }
  assert(card.announcement);
  assert.equal(card.announcement.volume, 0.6);
  assert.equal(card.announcement.rate, 1.1);
  assert.doesNotMatch(card.announcement.text, /43|CKB/i);
  assert(card.announcement.text.includes(ticket.input.name));
  page.alerts.voice = "message";
  page.alerts.sound = "none";
  const [quietCue, short] = buildRequest(ticket, page).stages;
  assert.equal(quietCue.sound, "none");
  assert.equal(short.announcement?.text, ticket.input.message);
  page.alerts.voice = "off";
  const muted = buildRequest(ticket, page).stages[1];
  assert(!muted.speak);
  assert.equal(muted.announcement, undefined);
});

test("the highest eligible alert styles both cards and sounds once without editing the channel", () => {
  const page = defaultPage("Channel");
  page.alerts = {
    ...alertSettings(page),
    sound: "chime",
    voiceMinimum: 10,
    variants: [
      { minimum: 100, accent: "#fcfffa", sound: "win" },
      { minimum: 5, accent: page.ink, sound: "drum" },
      { minimum: 20, accent: "#930f55", sound: "none" },
    ],
  };
  const original = structuredClone(page);
  const ticket = make("message", page);
  for (const [amount, accent, sound] of [
    [5, page.ink, "drum"],
    [9, page.ink, "drum"],
    [10, page.ink, "drum"],
    [19, page.ink, "drum"],
    [20, "#930f55", "none"],
    [99, "#930f55", "none"],
    [100, "#fcfffa", "win"],
    [4, page.accent, "chime"],
  ] as const) {
    ticket.input.amount = amount;
    const show = buildRequest(ticket, page);
    const [cue, card] = show.stages;
    assert.equal(show.accent, accent);
    assert.equal(cue.sound, sound);
    assert.equal(card.sound, "none");
    assert.equal(Boolean(card.speak), amount >= 10);
    assert.equal(Boolean(card.announcement), amount >= 10);
    for (const stage of [cue, card]) {
      assert.equal(
        stage.layers.find((l) => l.plate)?.plate?.tint,
        amount === 4 ? "#FF9ECD" : accent,
      );
      assert.notEqual(
        stage.layers.find((l) => l.kind === "text")?.color,
        accent,
      );
      assert.deepEqual(copyOf(stage), [
        `Bright · ${amount} test CKB`,
        ticket.input.message,
      ]);
    }
    assert.deepEqual(page, original);
  }
});

test("test messages preview their alert tier for free and other request types keep their own style", () => {
  const page = defaultPage("Channel");
  page.alerts = {
    ...alertSettings(page),
    sound: "chime",
    variants: [{ minimum: 5, accent: "#ab6723", sound: "win" }],
  };
  for (const kind of ["message", "challenge", "music", "sponsor"] as const) {
    const ticket = make(kind, page);
    ticket.input.amount = 5;
    ticket.trial = true;
    const show = buildRequest(ticket, page);
    const [cue, card] = show.stages;
    if (kind === "message") {
      assert.equal(show.accent, "#ab6723");
      assert.equal(cue.sound, "win");
      assert.equal(copyOf(cue)[0], "Bright · Test · free");
      assert.equal(copyOf(card)[0], "Bright · Test · free");
      assert.doesNotMatch(card.announcement?.text ?? "", /5|CKB/i);
    } else {
      assert.equal(show.accent, page.accent);
      assert.equal(cue.sound, kind === "sponsor" ? "pluck" : "chime");
    }
  }
});

test("the speech filter leaves the approved message and its alert style intact", () => {
  const page = defaultPage("Channel");
  page.alerts = {
    ...alertSettings(page),
    variants: [{ minimum: 1, accent: "#326712", sound: "drum" }],
  };
  const ticket = make("message", page);
  ticket.input.message = "go go go go go";
  const [cue, card] = buildRequest(ticket, page).stages;
  assert.equal(cue.sound, "drum");
  assert.equal(copyOf(card)[1], ticket.input.message);
  assert(!card.speak);
  assert.equal(card.announcement, undefined);
  page.alerts.skipSpam = false;
  const approved = buildRequest(ticket, page).stages[1];
  assert(approved.announcement?.text.includes(ticket.input.message));
  assert.deepEqual(approved.layers, card.layers);
});

test("ambiguous or out-of-range alert tiers cannot produce a show", () => {
  const page = defaultPage("Channel");
  const ticket = make("message", page);
  for (const thresholds of [[1, 1], [1, 2, 3, 4, 5], [0], [101], [1.5]]) {
    page.alerts = {
      ...alertSettings(page),
      variants: thresholds.map((minimum) => ({
        minimum,
        accent: "#002732",
        sound: "chime",
      })),
    };
    assert.throws(() => buildRequest(ticket, page), /variants/);
  }
});

test("a linked challenge uses the alert cue and final credit around the creator's show", () => {
  const page = defaultPage("Channel");
  page.alerts = {
    sound: "drum",
    voice: "full",
    showAmount: true,
    volume: 0.9,
    rate: 1.04,
  };
  page.challenge = examples.find((show) => show.name === "Summit rush");
  assert(page.challenge);
  const ticket = make("challenge", page);
  ticket.input.amount = 5;
  const { stages } = buildRequest(ticket, page);
  assert.equal(stages[0].sound, "drum");
  for (const card of [stages[0], stages.at(-1)!]) {
    assert.match(copyOf(card)[0]!, /Bright · 5 test CKB$/);
    assert.equal(card.announcement, undefined);
  }
});

test("a tip with a YouTube request reads only the approved note and keeps the alert settings", () => {
  const page = defaultPage("Channel");
  const ticket = make("video", page);
  const win = () => buildRequest(ticket, page).stages.at(-1)!;
  const regular = buildRequest(make("message", page), page).stages.at(-1)!;
  assert.equal(win().announcement?.text, regular.announcement?.text);
  assert.deepEqual(win().layers, regular.layers);
  assert(!win().announcement?.text.includes("M7lc1UVf-VE"));
  page.alerts = { ...alertSettings(page), voiceMinimum: 3 };
  assert(!win().speak);
  ticket.input.amount = 5;
  assert(win().speak);
  ticket.input.message = "";
  assert(!win().speak);
  ticket.input.message = "https://youtu.be/M7lc1UVf-VE";
  assert(!win().speak);
});

test("music, masks, challenges and sponsorships do not read viewer text aloud", () => {
  const page = defaultPage("Channel");
  for (const kind of kinds) {
    if (kind === "message" || kind === "video") continue;
    const show = buildRequest(make(kind, page), page);
    for (const card of show.stages) {
      assert(!card.speak);
      assert.equal(card.announcement, undefined);
      if (kind === "sponsor")
        assert.doesNotMatch(copyOf(card).join(" "), /CKB/);
      if (kind === "mask") assert.match(copyOf(card)[0]!, /1 test CKB/);
    }
  }
});

test("every request plays the full contracted window after a cue, including boundary values", () => {
  for (const kind of kinds)
    for (const seconds of [5, 90])
      for (const amount of [0, 1, 100]) {
        const page = defaultPage("C".repeat(32));
        Object.assign(offerFor(page, kind), {
          amount,
          seconds,
          label: "Я".repeat(24),
        });
        const ticket = make(kind, page);
        ticket.input.name = "界".repeat(32);
        ticket.input.message = "😀".repeat(60);
        const s = buildRequest(ticket, page);
        assert.deepEqual(validateScenario(s), s);
        assert.equal(s.stages[0].seconds, 3);
        assert.equal(s.stages[0].mode, "timer");
        const final = s.stages.at(-1);
        assert(final);
        assert.equal(final.mode, "win");
        assert.equal(final.seconds, seconds);
        assert.equal(
          final.layers
            .filter((l) => l.kind === "text")
            .slice(1)
            .map((l) => l.text)
            .join(""),
          ticket.input.message,
        );
        for (const block of s.stages) {
          assert(block.layers.length <= 24 && block.layers.length > 0);
          assert(
            block.layers.every((l) => !l.hidden && !l.delay && !l.duration),
          );
        }
        let run = step(s, initial(s), { type: "timeout" }, "");
        if (kind === "challenge")
          run = step(s, run, { type: "choose", index: 0 }, "host");
        assert.equal(run.stageId, final.id);
        assert.equal(run.outcome, "active");
        assert.equal(step(s, run, { type: "timeout" }, "").outcome, "win");
      }
});
test("challenges require the host's decision and a pass or timeout cancels", () => {
  const s = buildRequest(make("challenge"), defaultPage("Channel"));
  const attempt = step(s, initial(s), { type: "timeout" }, "");
  assert.equal(s.stages.find((b) => b.id === attempt.stageId)?.mode, "host");
  assert.equal(step(s, attempt, { type: "timeout" }, "").outcome, "cancel");
  assert.equal(
    step(s, attempt, { type: "choose", index: 1 }, "host").outcome,
    "cancel",
  );
});
test("channel colors, font, sponsor credit and literal viewer copy survive a round trip", () => {
  const page = defaultPage("Streamer");
  page.font = "mono";
  page.ink = page.surface;
  const ticket = make("sponsor", page);
  ticket.input.message = "Hello {score} from 東京 👩🏽‍🚀";
  ticket.input.name = "{track}";
  const s = buildRequest(ticket, page);
  const display = s.stages.at(-1);
  assert(display);
  assert.equal(s.accent, page.accent);
  const copy = display.layers.filter((l) => l.kind === "text");
  assert(copy.every((l) => l.font === "mono"));
  assert.equal(copy[0].text, "Sponsored by ｛track｝");
  assert.equal(copy[1].text, "Hello ｛score｝ from 東京 👩🏽‍🚀");
  assert.notEqual(copy[1].color, page.surface);
});
test("requested tracks remain single-source and do not publish the private ticket ID", () => {
  const page = defaultPage("Channel");
  const ticket = make("music", page);
  ticket.input.message = "";
  for (const track of tracks) {
    ticket.input.source = track.id;
    const s = buildRequest(ticket, page);
    assert.deepEqual(s.stages.at(-1)?.music?.tracks, [track]);
    assert.equal(requestStage(s), undefined);
  }
  ticket.input.source = "https://radio.example.org/live.mp3";
  const s = buildRequest(ticket, page);
  const music = s.stages.at(-1)?.music;
  assert(music);
  assert.equal(music.tracks[0].stream, ticket.input.source);
  assert.match(music.tracks[0].id, /^stream-[a-f0-9-]{36}$/);
  assert(!JSON.stringify(s).includes(ticket.id));
  assert.equal(music.offset, 0);
  assert.equal(music.tracks.length, 1);
});
test("free YouTube keeps the requested markers while dropping attribution parameters", () => {
  const ticket = make("video");
  ticket.input.source += "&si=sharingParam";
  const show = buildRequest(ticket, defaultPage("Channel"));
  assert.deepEqual(show.stages.at(-1)?.video, {
    youtube: "M7lc1UVf-VE",
    start: 24,
    end: 65,
    muted: true,
  });
  assert(!JSON.stringify(show).includes("sharingParam"));
});
test("all preset masks and a channel mask are selectable and copied into the room", () => {
  const page = defaultPage("Channel");
  page.customMasks = [
    { name: "Sky", mask: { parts: [masks[0].mask.parts[0]] } },
  ];
  const ticket = make("mask");
  for (const { name, mask } of [...masks, ...page.customMasks]) {
    ticket.input.source = name;
    const result = buildRequest(ticket, page).stages.at(-1)?.mask;
    assert.deepEqual(result, mask);
    assert.notEqual(result, mask);
  }
  ticket.input.source = "Unknown";
  assert.throws(() => buildRequest(ticket, page));
});
test("expired prices, durations, disabled offers, and malformed links never generate rooms", () => {
  const page = defaultPage("Channel");
  for (const kind of kinds) {
    const ticket = make(kind, page);
    assert.throws(() =>
      buildRequest({ ...ticket, seconds: ticket.seconds + 1 }, page),
    );
    const offer = offerFor(page, kind);
    ticket.input.amount = offer.amount ? 0 : 1;
    assert.throws(() => buildRequest(ticket, page));
    ticket.input.amount = offer.amount;
    offer.enabled = false;
    assert.throws(() => buildRequest(ticket, page));
    offer.enabled = true;
    if (kind === "music" || kind === "video") {
      ticket.input.source = "not a link";
      assert.throws(() => buildRequest(ticket, page));
    }
  }
});

test("sponsor spots use the quoted price while viewers can tip above the minimum", () => {
  const page = defaultPage("Channel");
  const sponsor = make("sponsor", page);
  const price = sponsor.input.amount;
  for (const delta of [-1, 1]) {
    sponsor.input.amount = price + delta;
    assert.throws(() => buildRequest(sponsor, page), /current price/);
  }
  const message = make("message", page);
  message.input.amount += 1;
  assert.doesNotThrow(() => buildRequest(message, page));
});

test("banner artwork is never covered by sponsor text or a producer note", () => {
  const page = defaultPage("Channel");
  const ticket = make("sponsor");
  for (const placement of ["upper", "lower", "corner", "full"] as const) {
    const banner = { asset: "a".repeat(64), placement };
    for (const message of ["", "Note for producer only"]) {
      const ad = buildRequest(
        { ...ticket, input: { ...ticket.input, banner, message } },
        page,
      );
      const [intro, spot] = ad.stages;
      assert.deepEqual(spot.banner, banner);
      assert.equal(intro.banner, undefined);
      assert.deepEqual(spot.layers, []);
      assert.equal(spot.mode, "win");
      for (const card of ad.stages) {
        assert(!card.speak);
        assert.equal(card.announcement, undefined);
      }
      assert(!JSON.stringify(ad).includes("Note for producer"));
      assert(!JSON.stringify(ad).includes("Sponsored by"));
    }
  }
  ticket.input.banner = { asset: "b".repeat(64), placement: "lower" };
  ticket.input.kind = "challenge";
  assert.throws(() => buildRequest(ticket, page), /Only a sponsor spot/);
});

test("banner slots can be restricted per channel without preventing text ads", () => {
  const page = defaultPage("Tess");
  const ticket = make("sponsor", page);
  page.bannerSlots = ["lower"];
  ticket.input.banner = { asset: "b".repeat(64), placement: "full" };
  assert.throws(() => buildRequest(ticket, page), /position is unavailable/);
  ticket.input.banner.placement = "lower";
  buildRequest(ticket, page);
  page.bannerSlots = [];
  assert.throws(() => buildRequest(ticket, page), /position is unavailable/);
  delete ticket.input.banner;
  buildRequest(ticket, page);
  page.bannerSlots = ["corner", "corner"];
  assert.throws(() => buildRequest(ticket, page), /position once/);
});
