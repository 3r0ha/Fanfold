import assert from "node:assert/strict";
import { test } from "node:test";
import { partnerCalendar } from "../shared/partnerCalendar.ts";
import { deskRows } from "../shared/partnerDesk.ts";
import {
  BriefSchema,
  ProfileSchema,
  type Campaign,
  type Deal,
  type PartnerBoard,
} from "../shared/partners.ts";

const origin = "https://studio.example.com";
const now = Date.parse("2030-07-20T13:00:00Z");
const campaign: Campaign = {
  ...BriefSchema.parse({
    title: "Record release",
    brand: "Radio",
    description: "Private instructions",
    message: "Sponsor copy",
    category: "Music",
    language: "English",
    amount: 8,
    requireObs: false,
    seconds: 15,
    slots: 3,
    endsAt: "2030-07-24T11:00:00Z",
  }),
  id: "brief",
  sponsor: "radio",
  remaining: 1,
  closed: false,
  createdAt: "2030-07-19T13:00:00Z",
};
const updatedAt = "2030-07-20T12:23:45.447Z";
const booking: Deal = {
  id: "653532f3-56f1-40f3-a52f-411e4a30020f",
  creator: "deejay",
  sponsor: "radio",
  campaignId: campaign.id,
  creatorProfile: {
    ...ProfileSchema.parse({
      category: "Music",
      language: "English",
      platform: "Twitch",
      listed: false,
      schedule: "",
      pitch: "Private profile",
      url: "https://twitch.tv/deejay",
    }),
    handle: "deejay",
    name: "DJ",
    amount: 8,
    seconds: 30,
    completed: 0,
    revision: 1,
    placements: ["lower"],
  },
  offers: [{ by: "deejay", amount: 5, note: "Offer note", at: updatedAt }],
  messages: [{ by: "radio", at: updatedAt, note: "Private message" }],
  status: "booked",
  scheduledAt: "2030-07-21T04:59:55+05:00",
  proposedTime: { by: "deejay", at: "2030-07-22T13:00:00Z" },
  updatedAt,
  revision: 9,
};

function rows(deals: Deal[], actor: string | null = "radio", brief = campaign) {
  const board: PartnerBoard = {
    actor,
    deals,
    campaigns: [brief],
    creators: [],
    payments: true,
    externalPayer: false,
    profile: null,
    profileRevision: 0,
  };
  return deskRows(board, now);
}

function unfold(ics: string) {
  return ics.replace(/\r\n /g, "");
}

test("both parties get one private event for the agreed slot, in UTC across midnight", () => {
  const file = partnerCalendar(rows([booking]), origin);
  assert.equal(file, partnerCalendar(rows([booking], "deejay"), origin));
  assert.match(file, /^BEGIN:VCALENDAR\r\nVERSION:2.0\r\n/);
  assert.match(file, /END:VEVENT\r\nEND:VCALENDAR\r\n$/);
  const data = unfold(file);
  assert.match(data, /DTSTAMP:20300720T122345Z/);
  assert.match(data, /DTSTART:20300720T235955Z/);
  assert.match(data, /DTEND:20300721T000013Z/);
  assert.match(data, /3s intro followed by a 15s ad/);
  assert.match(data, /SUMMARY:Record release · @deejay/);
  assert.match(data, /CLASS:PRIVATE/);
  assert.match(data, /starts the spot manually/);
  assert(data.includes(`URL:${origin}/#partners/deal/${booking.id}\r\n`));
  assert.doesNotMatch(
    data,
    /20300722|Private |Sponsor copy|Offer note|twitch|ATTENDEE|METHOD:/,
  );
});

test("a confirmed reschedule keeps the identity and advances the deal revision", () => {
  const initial = unfold(partnerCalendar(rows([booking]), origin));
  const revised = {
    ...booking,
    scheduledAt: booking.proposedTime?.at,
    proposedTime: undefined,
    revision: 10,
    updatedAt: "2030-07-20T12:41:06.014Z",
  };
  const later = unfold(partnerCalendar(rows([revised]), origin));
  const uid = `UID:fanfold-${booking.id}@studio.example.com`;
  assert(initial.includes(uid));
  assert(later.includes(uid));
  assert.match(initial, /SEQUENCE:9\r\n/);
  assert.match(later, /SEQUENCE:10\r\n/);
  assert.match(later, /DTSTAMP:20300720T124106Z/);
  assert.match(later, /DTSTART:20300722T130000Z/);
});

test("unscheduled, unbooked, closed and unrelated deals stay out of exports", () => {
  for (const actor of [null, "unrelated"])
    assert.equal(partnerCalendar(rows([booking], actor), origin), "");
  const excluded: Deal[] = [
    { ...booking, status: "cancelled" },
    { ...booking, status: "negotiating" },
    { ...booking, scheduledAt: undefined },
    { ...booking, scheduledAt: "invalid" },
  ];
  assert.equal(partnerCalendar(rows(excluded), origin), "");
  const earlier = {
    ...booking,
    id: "second",
    scheduledAt: "2030-07-20T19:00:00Z",
  };
  const file = unfold(
    partnerCalendar(rows([booking, ...excluded, earlier]), origin),
  );
  assert.equal(file.match(/BEGIN:VEVENT/g)?.length, 2);
  assert(file.includes("DTSTART:20300720T190000Z"));
  assert(
    file.indexOf("DTSTART:20300720T190000Z") <
      file.indexOf("DTSTART:20300720T235955Z"),
  );
});

test("the prepared spot stays on the agenda until it ends, without exporting its invoice", () => {
  const prepared: Deal = {
    ...booking,
    status: "started",
    ticket: {
      id: booking.id,
      handle: booking.creator,
      input: {
        kind: "sponsor",
        amount: 5,
        message: "Sponsor copy",
        name: "Radio",
      },
      seconds: campaign.seconds,
      created: updatedAt,
      status: "accepted",
      roomStatus: "funding",
      externalPayer: true,
      externalInvoice: { address: "private-invoice", hash: "private-hash" },
    },
  };
  const file = unfold(partnerCalendar(rows([prepared]), origin));
  assert.match(file, /DTSTART:20300720T235955Z/);
  assert.doesNotMatch(file, /private-|Sponsor copy/);
  for (const roomStatus of ["cancelled", "paid", "complete"] as const) {
    const finished: Deal = {
      ...prepared,
      ticket: { ...prepared.ticket!, roomStatus },
    };
    assert.equal(partnerCalendar(rows([finished]), origin), "");
  }
});

test("the export escapes text, folds UTF-8 by octets and discards URL credentials and query strings", () => {
  const title = "夜🎧".repeat(16) + "\\;Mix,Vol.1\r\nBEGIN:VALARM";
  const list = rows([booking], "radio", {
    ...campaign,
    title,
    brand: "Pop;Rock, Inc.",
  });
  const file = partnerCalendar(
    list,
    "https://name:hidden@studio.example.com/secret?token=hidden#source",
  );
  assert(file.includes("\r\n "));
  for (const line of file.split("\r\n")) {
    assert(Buffer.byteLength(line) <= 75);
    assert.equal(Buffer.from(line).toString(), line);
  }
  const data = unfold(file);
  assert(
    data.includes("夜🎧".repeat(16) + "\\\\\\;Mix\\,Vol.1\\nBEGIN:VALARM"),
  );
  assert(data.includes("DESCRIPTION:Pop\\;Rock\\, Inc."));
  assert.doesNotMatch(data, /\r\nBEGIN:VALARM|token|hidden|secret|#source/);
  assert.equal(partnerCalendar(list, "data:text/plain,example"), "");
});
