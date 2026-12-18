import assert from "node:assert/strict";
import { test } from "node:test";
import {
  agenda,
  deskBalance,
  deskRows,
  deskStatus,
  matchesFilter,
  messageWindow,
  repeatInvitation,
} from "../shared/partnerDesk.ts";
import type { Ticket } from "../shared/channel.ts";
import {
  BriefSchema,
  ProfileSchema,
  type Campaign,
  type Deal,
  type PartnerBoard,
} from "../shared/partners.ts";

const now = Date.parse("2030-07-20T14:00:00Z");
const iso = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
const brief: Campaign = {
  ...BriefSchema.parse({
    title: "Record release",
    brand: "Radio",
    description: "Before the final track",
    message: "Listen on Sunday",
    category: "Music",
    language: "English",
    amount: 8,
    requireObs: false,
    seconds: 15,
    slots: 10,
    endsAt: iso(120),
  }),
  id: "brief",
  sponsor: "radio",
  remaining: 8,
  closed: false,
  createdAt: iso(-500),
};
function deal(id: string, updates: Partial<Deal> = {}): Deal {
  return {
    id,
    creator: "dj",
    sponsor: brief.sponsor,
    campaignId: brief.id,
    revision: 1,
    creatorProfile: {
      ...ProfileSchema.parse({
        category: "Music",
        language: "English",
        platform: "Twitch",
        listed: true,
        schedule: "",
        pitch: "Music",
        url: "https://twitch.tv/deejay",
      }),
      handle: "dj",
      name: "DJ",
      amount: 8,
      seconds: 15,
      completed: 0,
      revision: 1,
      placements: ["lower"],
    },
    status: "negotiating",
    offers: [{ by: "dj", amount: 5, note: "", at: iso(-1) }],
    updatedAt: iso(-1),
    ...updates,
  };
}
function spot(
  id: string,
  roomStatus: Ticket["roomStatus"],
  changes: Partial<Ticket> = {},
) {
  return deal(id, {
    status: "started",
    ticket: {
      id,
      status: "accepted",
      handle: "dj",
      seconds: 15,
      created: iso(-2),
      input: {
        kind: "sponsor",
        name: "Radio",
        message: "Listen on Sunday",
        amount: 5,
      },
      roomStatus,
      ...changes,
    },
  });
}
function board(deals: Deal[], actor: string | null = "radio"): PartnerBoard {
  return {
    actor,
    deals,
    campaigns: [brief],
    creators: [],
    payments: true,
    externalPayer: false,
    profile: null,
    profileRevision: 0,
  };
}

test("the desk shows only the actor’s deals and prioritises deadlines before ordinary offers", () => {
  const funded = spot("urgent", "funding", { deadline: now + 90_000 });
  const reply = deal("reply");
  const shorter = deal("soon", { campaignId: "rush" });
  const data = board([
    reply,
    deal("done", { status: "declined" }),
    shorter,
    funded,
  ]);
  data.campaigns.push({ ...brief, id: "rush", endsAt: iso(5) });
  const rows = deskRows(data, now);
  assert.deepEqual(
    rows.map((r) => r.deal.id),
    ["urgent", "soon", "reply", "done"],
  );
  assert.equal(rows[0].role, "sponsor");
  assert.equal(rows.filter((r) => matchesFilter(r, "needs")).length, 3);
  assert.equal(rows.filter((r) => matchesFilter(r, "active")).length, 3);
  assert.equal(rows.filter((r) => matchesFilter(r, "closed")).length, 1);
  assert.equal(
    deskRows({ ...data, actor: "dj" }, now).every(
      (r) => r.role === "creator" && !r.needsMe,
    ),
    true,
  );
  assert.deepEqual(deskRows({ ...data, actor: "other" }, now), []);
  assert.deepEqual(deskRows({ ...data, actor: null }, now), []);
  assert.equal(
    deskStatus(reply, "radio", now, { ...brief, remaining: 0 }).needsMe,
    false,
  );
  assert.equal(
    deskStatus(reply, "radio", now, { ...brief, endsAt: iso(0) }).closed,
    true,
  );
});

test("only ready or playing spots have holds, and only matching, distinct receipts count as paid", () => {
  const paid = {
    receipt: { hash: "verified", amount: 5, status: "paid" as const },
  };
  const entries = [
    deal("open"),
    deal("declined", { status: "declined" }),
    deal("booked", { status: "booked" }),
    spot("pending", "funding", {
      fundingRequested: true,
      deadline: now + 60_000,
    }),
    spot("held", "ready"),
    spot("live", "playing"),
    spot("checking", "settling"),
    spot("paid", "paid", paid),
    spot("duplicate", "paid", paid),
    spot("wrong", "paid", { receipt: { ...paid.receipt, amount: 50 } }),
    spot("missing", "paid"),
    spot("ended", "cancelled", paid),
    spot("trial", "ready", { trial: true }),
  ];
  const rows = deskRows(board(entries), now);
  assert.deepEqual(deskBalance(rows), { agreed: 45, held: 10, paid: 5 });
  assert.equal(
    rows.find((r) => r.deal.id === "missing")?.label,
    "Payment unverified",
  );
  assert.equal(deskStatus(entries[3], "radio", now).needsMe, false);
  assert.equal(deskStatus(entries[4], "dj", now).urgent, true);
  assert.equal(deskStatus(entries[4], "radio", now).urgent, false);
});

test("an invoice can require action before its deadline even when the hold has been requested", () => {
  const d = spot("invoice", "funding", {
    externalPayer: true,
    fundingRequested: true,
    deadline: now + 10_000,
  });
  assert.equal(deskStatus(d, "radio", now).label, "Check invoice");
  assert.equal(deskStatus(d, "radio", now, brief, false).needsMe, false);
  assert.equal(deskStatus(d, "radio", now + 10_000).needsMe, false);
});

test("schedule respects absolute time, previous confirmed bookings, closed slots and time proposals", () => {
  const proposedTime = { by: "radio", at: iso(55) };
  const negotiation = deal("open", { proposedTime });
  const [entry] = deskRows(board([negotiation], "dj"), now);
  assert.equal(entry.label, "Review time");
  assert.equal(entry.needsMe, true);
  assert.equal(entry.proposed, Date.parse(iso(55)));
  assert.deepEqual(agenda([entry]), []);
  assert.equal(
    deskStatus(
      { ...negotiation, proposedTime: { ...proposedTime, by: "dj" } },
      "radio",
      now,
    ).label,
    "Review offer and time",
  );
  const scheduled = deal("scheduled", {
    status: "booked",
    scheduledAt: iso(45),
  });
  const revised = deal("revised", {
    status: "booked",
    scheduledAt: "2030-07-20T16:30:00+02:00",
    proposedTime,
  });
  const pending = deal("pending", { status: "booked", proposedTime });
  const cancelled = deal("cancelled", {
    status: "cancelled",
    scheduledAt: iso(15),
  });
  const data = board([pending, scheduled, revised, cancelled], "dj");
  assert.deepEqual(
    agenda(deskRows(data, now)).map((r) => r.deal.id),
    ["revised", "scheduled"],
  );
  assert.equal(deskStatus(pending, "dj", now).needsMe, true);
  assert.equal(deskStatus(pending, "radio", now).needsMe, false);
  assert.equal(deskStatus(scheduled, "dj", now).needsMe, false);
  assert.equal(deskStatus(scheduled, "dj", now + 45 * 60_000).needsMe, true);
  assert.equal(
    deskStatus(scheduled, "dj", now, { ...brief, closed: true }).closed,
    false,
  );
  assert.deepEqual(agenda(deskRows(data, now + 120 * 60_000)), []);
});

test("the report filter includes measured free and cancelled spots, never puts a value on trial playback", () => {
  const report = { observedMs: 13_000, seconds: 15 };
  const free = spot("free", "complete", {
    report,
    input: { kind: "sponsor", amount: 0, name: "Radio", message: "Listen" },
  });
  free.offers[0].amount = 0;
  const rows = deskRows(
    board([
      free,
      spot("late", "cancelled", { report }),
      spot("missing", "cancelled"),
      spot("active", "playing", { report }),
    ]),
    now,
  );
  assert.deepEqual(
    rows
      .filter((r) => matchesFilter(r, "reports"))
      .map((r) => r.deal.id)
      .sort(),
    ["free", "late"],
  );
  assert.deepEqual(deskBalance(rows.filter((r) => r.report)), {
    agreed: 0,
    held: 0,
    paid: 0,
  });
});

test("the same account can host and sponsor without mixing the two totals", () => {
  const hosting = deal("hosting", {
    campaignId: "guest",
    creator: "radio",
    sponsor: "festival",
    status: "booked",
    offers: [{ by: "festival", amount: 13, note: "", at: iso(-5) }],
  });
  const sponsoring = spot("sponsoring", "ready");
  const data = board([hosting, sponsoring]);
  data.campaigns.push({ ...brief, id: "guest", sponsor: "festival" });
  const rows = deskRows(data, now);
  assert.deepEqual(deskBalance(rows.filter((r) => r.role === "creator")), {
    agreed: 13,
    held: 0,
    paid: 0,
  });
  assert.deepEqual(deskBalance(rows.filter((r) => r.role === "sponsor")), {
    agreed: 5,
    held: 5,
    paid: 0,
  });
});

test("incoming notes surface waiting and archived deals without hiding the next action", () => {
  const d = deal("waiting", { unreadMessages: 1 });
  const end = deal("archive", { unreadMessages: 3, status: "cancelled" });
  const [first, second, last] = deskRows(
    board([deal("read"), end, d], "dj"),
    now,
  );
  assert.equal(first.label, "Awaiting reply");
  assert.equal(second.label, "Cancelled");
  assert.equal(second.closed, true);
  for (const row of [first, second]) {
    assert(matchesFilter(row, "unread"));
    assert(matchesFilter(row, "needs"));
  }
  assert(!matchesFilter(last, "unread"));
  assert.equal(deskStatus(d, "other", now).needsMe, false);
  assert.equal(deskStatus(d, "radio", now).label, "Review offer");
});

test("show an active ready signal only to the booked parties on the right network", () => {
  const booked = deal("show", {
    status: "booked",
    scheduledAt: iso(30),
    sponsorReadyUntil: iso(4),
  });
  const creator = board([booked], "dj");
  const [row] = deskRows(creator, now);
  assert.equal(row.readyUntil, now + 240_000);
  assert.equal(row.label, "Sponsor ready");
  assert(row.urgent);
  const [sponsor] = deskRows(board([booked]), now);
  assert.equal(sponsor.label, "Ready to fund");
  assert(!sponsor.needsMe);
  const [expired] = deskRows(creator, now + 240_000);
  assert.equal(expired.readyUntil, undefined);
  assert.equal(expired.label, "Scheduled");
  const [offline] = deskRows({ ...creator, fiberNetwork: "pudge" }, now);
  assert.equal(offline.label, "Payments offline");
  assert.equal(offline.readyUntil, undefined);
  assert.equal(
    deskRows(creator, now, [
      { ...booked, proposedTime: { by: "radio", at: iso(10) } },
    ])[0].readyUntil,
    undefined,
  );
});

test("the conversation exposes all unread notes, even with interleaved outgoing messages", () => {
  const messages = [
    "dj",
    "radio",
    "dj",
    "dj",
    "radio",
    "dj",
    "radio",
    "dj",
  ].map((by, i) => ({ by, at: iso(i), note: String(i) }));
  const result = messageWindow({ messages, unreadMessages: 2 }, "dj");
  assert.deepEqual(result.earlier, messages.slice(0, 4));
  assert.deepEqual(result.recent, messages.slice(4));
  assert.equal(result.unreadFrom, 0);
  assert.equal(messageWindow({ messages }, "dj").unreadFrom, 2);
  assert.equal(
    messageWindow({ messages, unreadMessages: 1 }, "radio").unreadFrom,
    1,
  );
  assert.deepEqual(messageWindow({}, "radio").recent, []);
});

test("repeat orders invite one listed creator at the last price and never reopen the old campaign", () => {
  const ended = deal("old", { status: "cancelled" });
  const b = board([ended]);
  assert.equal(repeatInvitation(b, ended, brief, now), undefined);
  b.creators.push(ended.creatorProfile);
  const draft = repeatInvitation(b, ended, brief, now);
  assert(draft);
  assert.equal(draft.target.handle, "dj");
  assert.equal(draft.repeat.target, "dj");
  assert.equal(draft.repeat.slots, 1);
  assert.equal(draft.repeat.amount, 5);
  assert.equal(brief.target, undefined);
  assert.equal(brief.amount, 8);
  assert.equal(
    repeatInvitation({ ...b, actor: "dj" }, ended, brief, now),
    undefined,
  );
  assert.equal(
    repeatInvitation(b, { ...ended, status: "booked" }, brief, now),
    undefined,
  );
  assert.equal(
    repeatInvitation(b, ended, { ...brief, target: "another" }, now),
    undefined,
  );
});
