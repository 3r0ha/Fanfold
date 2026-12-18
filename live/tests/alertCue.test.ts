import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AlertCueSchema,
  cueHasSound,
  defaultCue,
  type AlertCue,
} from "../shared/alertCue.ts";
import { alertSettings } from "../shared/alerts.ts";
import { defaultPage, PageSchema, type Ticket } from "../shared/channel.ts";
import { buildRequest } from "../shared/buildRequest.ts";
import { StageSchema } from "../shared/scenario.ts";
import { playSound } from "../src/sound.ts";

function message() {
  const page = defaultPage("Keyboard");
  page.alerts = { ...alertSettings(page), sound: "none", cue: defaultCue() };
  const offer = page.offers.find((o) => o.kind === "message")!;
  const ticket: Ticket = {
    id: crypto.randomUUID(),
    handle: "keyboard",
    created: new Date().toISOString(),
    status: "pending",
    seconds: offer.seconds,
    input: {
      kind: "message",
      amount: offer.amount,
      name: "Rae",
      message: "Thanks!",
    },
  };
  return { page, ticket };
}

test("page and stage accept only short local melodies with audible notes", () => {
  const { page, ticket } = message();
  const cue = defaultCue();
  const stage = buildRequest(ticket, page).stages[0];
  for (const patch of [
    { steps: [] },
    { steps: [0] },
    { steps: [1, 0, 9] },
    { steps: [1.1] },
    { steps: Array(9).fill(1) },
    { bpm: 99 },
    { bpm: 130.4 },
    { bpm: 241 },
    { volume: 0 },
    { volume: 1.01 },
    { instrument: "flute" },
    { url: "https://example.com/song.mp3" },
  ]) {
    const invalid = { ...cue, ...patch };
    assert(!StageSchema.safeParse({ ...stage, cue: invalid }).success);
    assert(
      !PageSchema.safeParse({
        ...page,
        alerts: { ...page.alerts, cue: invalid },
      }).success,
    );
  }
  assert.deepEqual(AlertCueSchema.parse(cue), cue);
});

test("melodies are snapshotted for the arrival, independent of voice, including trials", () => {
  const { page, ticket } = message();
  for (const trial of [true, false]) {
    const [opening, card] = buildRequest({ ...ticket, trial }, page).stages;
    assert.equal(opening.sound, "none");
    assert(cueHasSound(opening));
    assert.deepEqual(opening.cue, defaultCue());
    assert.notEqual(opening.cue, page.alerts?.cue);
    assert(!cueHasSound(card));
    assert(card.announcement);
  }
  page.alerts!.voice = "off";
  const [opening, card] = buildRequest(ticket, page).stages;
  assert(cueHasSound(opening));
  assert.equal(card.announcement, undefined);
});

test("the highest matching rule overrides the melody, including an explicit silent variant", () => {
  const { page, ticket } = message();
  page.alerts!.variants = [
    { minimum: 10, accent: "#2266ff", sound: "none" },
    { minimum: 5, accent: "#993399", sound: "win" },
  ];
  for (const amount of [5, 9, 10]) {
    const [opening] = buildRequest(
      { ...ticket, input: { ...ticket.input, amount } },
      page,
    ).stages;
    assert.equal(opening.cue, undefined);
    assert.equal(opening.sound, amount < 10 ? "win" : "none");
    assert.equal(cueHasSound(opening), amount < 10);
  }
  const offer = page.offers.find((o) => o.kind === "music")!;
  const [music] = buildRequest(
    {
      ...ticket,
      seconds: offer.seconds,
      input: {
        ...ticket.input,
        kind: "music",
        amount: offer.amount,
        source: "hush",
      },
    },
    page,
  ).stages;
  assert.equal(music.cue, undefined);
  assert.equal(music.sound, "none");
});

function output() {
  const notes: {
    start: number;
    stop: number;
    gain: number;
    frequency: number;
    close: () => void;
  }[] = [];
  const ctx = {
    currentTime: 0,
    state: "running",
    createOscillator() {
      const row = { start: 0, stop: 0, gain: 0, frequency: 0, close() {} };
      notes.push(row);
      return {
        frequency: {
          setValueAtTime(hz: number) {
            row.frequency = hz;
          },
        },
        connect(gain: object) {
          return gain;
        },
        disconnect() {},
        start(at: number) {
          row.start = at;
        },
        stop(at = 0) {
          row.stop = at;
        },
        set onended(cb: () => void) {
          row.close = cb;
        },
      };
    },
    createGain() {
      const row = notes.at(-1)!;
      return {
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime(v: number) {
            row.gain = v;
          },
          exponentialRampToValueAtTime() {},
        },
        disconnect() {},
        connect() {},
      };
    },
  };
  return { ctx: ctx as unknown as AudioContext, notes };
}

test("each instrument respects rests, tempo, gain and the three-second arrival budget", () => {
  for (const instrument of AlertCueSchema.shape.instrument.options) {
    const cue: AlertCue = {
      instrument,
      steps: [1, 0, 8, 2, 3, 4, 0, 5],
      bpm: 100,
      volume: 0.5,
    };
    const { ctx, notes } = output();
    let ended = 0;
    playSound(cue, ctx, () => ended++);
    assert.equal(notes.length, 12);
    assert.ok(Math.abs(notes[2].start - notes[0].start - 0.6) < 1e-6);
    assert.equal(notes[2].frequency, 2 * notes[0].frequency);
    assert.ok(
      notes.every((note) => note.stop < 3 && note.gain > 0 && note.gain < 0.09),
    );
    const louder = output();
    playSound({ ...cue, volume: 1, bpm: 200 }, louder.ctx);
    assert.equal(louder.notes[0].gain, 2 * notes[0].gain);
    assert.ok(
      Math.abs(louder.notes[2].start - louder.notes[0].start - 0.3) < 1e-6,
    );
    for (const note of notes.slice(0, -1)) note.close();
    assert.equal(ended, 0);
    notes.at(-1)!.close();
    assert.equal(ended, 1);
  }
});

test("interrupting a melody stops every scheduled oscillator without starting a subsequent voice", () => {
  const { ctx, notes } = output();
  let called = false;
  const cancel = playSound(defaultCue(), ctx, () => {
    called = true;
  });
  assert(cancel);
  cancel();
  assert(notes.length > 0 && notes.every((n) => n.stop === 0));
  for (const n of notes) n.close();
  assert.equal(called, false);
});
