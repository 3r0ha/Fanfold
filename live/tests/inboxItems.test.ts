import assert from "node:assert/strict";
import { test } from "node:test";
import { type Ticket, defaultPage, RequestSchema } from "../shared/channel.ts";
import { defaultPolicy } from "../shared/moderation.ts";
import {
  active,
  canReplay,
  queueExport,
  waiting,
  stageOccupied,
  needsStage,
  holdTime,
  inboxItems,
  price,
  requestLabel,
  reviewTime,
  status,
  summary,
} from "../src/inboxItems.ts";

const now = Date.parse("2026-12-13T21:40:00.000Z");
const base = {
  tab: "queue",
  kind: "all",
  filter: "all",
  search: "",
  now,
} as const;

function make(
  id: string,
  age = 0,
  input: Partial<Ticket["input"]> = {},
): Ticket {
  return {
    id,
    handle: "channel",
    created: new Date(now - age * 60000).toISOString(),
    status: "pending",
    seconds: 15,
    input: {
      kind: "message",
      name: "Ari",
      message: "Next round!",
      amount: 1,
      ...input,
    },
  };
}

test("the queue is oldest first, history is newest first, and live work stays separate", () => {
  const playing: Ticket = {
    ...make("live", 4),
    status: "accepted",
    roomStatus: "playing",
  };
  const queue: Ticket[] = [
    make("new", 1),
    { ...make("declined", 20), status: "rejected" },
    playing,
    make("oldest", 5),
    { ...make("complete", 6), status: "accepted", roomStatus: "complete" },
  ];
  const ids = (archive = false) =>
    inboxItems(queue, { ...base, tab: archive ? "history" : "queue" }).map(
      (row) => row.ticket.id,
    );
  assert.deepEqual(ids(), ["oldest", "new"]);
  assert.deepEqual(ids(true), ["complete", "declined"]);
  assert.equal(queue[0].id, "new");
  for (const roomStatus of ["ready", "playing"] as const) {
    assert(active({ ...playing, roomStatus }));
  }
  assert.equal(
    status({ ...playing, roomStatus: "funding", fundingRequested: true }),
    "Holding pledge",
  );
});

test("only settlement in the current room holds the stage, older settlements stay in history", () => {
  const previous: Ticket = {
    ...make("first", 4),
    status: "accepted",
    roomId: "room-1",
    roomStatus: "settling",
  };
  const current: Ticket = {
    ...previous,
    id: "second",
    created: make("second", 1).created,
    roomId: "room-2",
  };
  const tickets: Ticket[] = [
    previous,
    current,
    { ...make("paid", 2), status: "accepted", roomStatus: "paid" },
    make("free", 0, { amount: 0 }),
  ];
  const settling = (currentRoomId?: string) =>
    inboxItems(tickets, {
      ...base,
      tab: "history",
      filter: "settling",
      currentRoomId,
    }).map(({ ticket }) => ticket.id);

  assert.equal(
    tickets.find((t) => active(t, current.roomId)),
    current,
  );
  assert.deepEqual(settling(current.roomId), ["first"]);
  assert.equal(status(previous), "Settling");
  assert(!canReplay(previous));
  assert(!active({ ...previous, roomId: undefined }));

  // When the server releases the stage, a pending free alert can start.
  assert(!tickets.some((t) => active(t)));
  assert.deepEqual(settling(), ["second", "first"]);
  assert.deepEqual(
    inboxItems(tickets, base).map(({ ticket }) => ticket.id),
    ["free"],
  );

  const next: Ticket = {
    ...current,
    id: "third",
    roomId: "room-3",
    roomStatus: "ready",
  };
  tickets.push(next);
  assert.equal(
    tickets.find((t) => active(t, next.roomId)),
    next,
  );
  assert.deepEqual(settling(next.roomId), ["second", "first"]);
});

test("host can find a name, message, clip time, track or ad position using multiple words", () => {
  const clip = make("clip", 7, {
    kind: "video",
    name: "Мария",
    source: "https://youtu.be/M7lc1UVf-VE?start=30&end=40",
    message: "новая весна",
    amount: 0,
  });
  const song = make("song", 4, {
    kind: "music",
    source: "orbit",
    name: "ＳＯＬ",
  });
  const ad = make("ad", 6, {
    kind: "sponsor",
    name: "Wave",
    message: "After the song",
    requireObs: true,
    banner: { asset: "a".repeat(64), placement: "upper" },
  });
  const find = (search: string) =>
    inboxItems([clip, song, ad], { ...base, search }).map(
      (row) => row.ticket.id,
    );
  assert.deepEqual(find("   0:30 МАРИЯ   веснА "), ["clip"]);
  assert.deepEqual(find("oRBiT sol"), ["song"]);
  assert.deepEqual(find("upper OBS wave"), ["ad"]);
  assert.deepEqual(find("After sponsor"), ["ad"]);
  assert.deepEqual(find(".*"), []);
  assert.equal(summary(clip), "0:30–0:40 · M7lc1UVf-VE");
  assert.equal(summary(ad), "Banner · Upper strip");
  assert(!summary(ad).includes("After"));
});

test("video tips stay searchable by both the tip and the linked source without mislabeling free trials", () => {
  const tip = make("tip", 2, {
    kind: "video",
    source: "M7lc1UVf-VE",
    message: "",
  });
  const trial = { ...tip, id: "trial", trial: true };
  const free = { ...tip, id: "free", input: { ...tip.input, amount: 0 } };
  assert.equal(requestLabel(tip), "Tip with video request");
  assert.equal(requestLabel(trial), "YouTube");
  assert.equal(requestLabel(free), "YouTube");
  assert.deepEqual(
    inboxItems([tip, trial, free], {
      ...base,
      search: "tip YouTube M7lc1UVf",
    }).map((row) => row.ticket.id),
    ["tip"],
  );
});

test("prices and free filters never mix a rehearsal with real submissions", () => {
  const tickets = [
    make("free", 3, { amount: 0 }),
    make("paid", 4),
    { ...make("trial", 5), trial: true },
  ];
  for (const [filter, id] of [
    ["free", "free"],
    ["priced", "paid"],
    ["tests", "trial"],
  ] as const) {
    assert.deepEqual(
      inboxItems(tickets, { ...base, filter }).map((row) => row.ticket.id),
      [id],
    );
  }
  assert.equal(price(tickets[2]), "Test · Free");
});

test("manual queue sorting keeps ties fair and trial amounts out of real offers", () => {
  const tickets = [
    { ...make("test", 8, { amount: 100 }), trial: true, seconds: 12 },
    make("new", 1, { amount: 4 }),
    make("high", 2, { amount: 10 }),
    { ...make("old", 6, { amount: 4 }), seconds: 9 },
    make("free", 3, { amount: 0 }),
  ];
  const ids = (order: "amount" | "newest" | "duration" | "oldest") =>
    inboxItems(tickets, { ...base, order }).map(({ ticket }) => ticket.id);
  assert.deepEqual(ids("amount"), ["high", "old", "new", "test", "free"]);
  assert.deepEqual(ids("duration"), ["old", "test", "free", "high", "new"]);
  assert.deepEqual(ids("newest"), ["new", "high", "free", "old", "test"]);
  assert.deepEqual(ids("oldest"), ["test", "old", "free", "high", "new"]);
  assert.deepEqual(
    inboxItems(tickets, { ...base, order: "amount", filter: "priced" }).map(
      ({ ticket }) => ticket.id,
    ),
    ["high", "old", "new"],
  );
  assert.equal(tickets[0].id, "test");
});

test("changing queue priority leaves confirmations ordered by deadline and history by recency", () => {
  const tickets: Ticket[] = [
    {
      ...make("high", 4, { amount: 10 }),
      status: "accepted",
      roomStatus: "funding",
      deadline: now + 30_000,
    },
    {
      ...make("urgent", 7),
      status: "accepted",
      roomStatus: "funding",
      deadline: now + 5_000,
    },
    { ...make("latest", 7), status: "rejected" },
    { ...make("past", 25, { amount: 10 }), status: "withdrawn" },
  ];
  const ids = (tab: "waiting" | "history") =>
    inboxItems(tickets, { ...base, order: "amount", tab }).map(
      ({ ticket }) => ticket.id,
    );
  assert.deepEqual(ids("waiting"), ["urgent", "high"]);
  assert.deepEqual(ids("history"), ["latest", "past"]);
});

test("blocked audio and messages obey saved policy and active search without affecting history", () => {
  const policy = {
    ...defaultPolicy(),
    blockedWords: ["round"],
    blockedHosts: ["example.org"],
  };
  const items: Ticket[] = [
    make("radio", 4, {
      kind: "music",
      message: "",
      source: "https://listen.example.org/stream",
    }),
    make("clean", 1, { message: "Hello" }),
    make("text", 2),
    { ...make("old", 60), status: "rejected" },
  ];
  const result = inboxItems(items, { ...base, filter: "blocked", policy });
  assert.deepEqual(
    result.map((r) => r.ticket.id),
    ["radio", "text"],
  );
  assert.equal(result[0].issue, "Blocked audio domain");
  assert.deepEqual(
    inboxItems(items, {
      ...base,
      filter: "blocked",
      kind: "music",
      search: "example",
      policy,
    }).map((r) => r.ticket.id),
    ["radio"],
  );
  assert.equal(
    inboxItems(items, { ...base, tab: "history", policy })[0].issue,
    undefined,
  );
});

test("remaining review time rounds up and flags the last five minutes", () => {
  const request = make("sample");
  assert.equal(reviewTime(request, now - 1000).left, "30:00 left");
  assert.equal(reviewTime(request, now + 59_999).wait, "Just in");
  assert.equal(reviewTime(request, now + 60_000).wait, "1m wait");
  assert(!reviewTime(request, now + 1_499_999).soon);
  assert(reviewTime(request, now + 1_500_000).soon);
  assert.equal(reviewTime(request, now + 1_799_999).left, "0:01 left");
  assert(reviewTime(request, now + 1_800_000).expired);
  assert.equal(reviewTime(request, now + 1_800_001).left, "Time up");
  const due = inboxItems([make("sample", 22), make("soon", 25)], {
    ...base,
    filter: "soon",
  });
  assert.deepEqual(
    due.map((r) => r.ticket.id),
    ["soon"],
  );
});

test("expiry, manual decline, paid and cancelled history are distinct", () => {
  const history: Ticket[] = [
    {
      ...make("expired", 31),
      status: "rejected",
      reason: "The request expired after 30 minutes.",
    },
    { ...make("declined", 33), status: "rejected" },
    { ...make("withdrawn", 35), status: "withdrawn" },
    { ...make("paid", 37), status: "accepted", roomStatus: "paid" },
    { ...make("cancelled", 40), status: "accepted", roomStatus: "cancelled" },
  ];
  for (const filter of [
    "expired",
    "declined",
    "withdrawn",
    "paid",
    "cancelled",
  ] as const) {
    assert.deepEqual(
      inboxItems(history, { ...base, tab: "history", filter }).map(
        (r) => r.ticket.id,
      ),
      [filter],
    );
  }
});

test("approvals wait independently of the active request and leave both queue and history", () => {
  const waitA: Ticket = {
    ...make("one", 17),
    status: "accepted",
    roomStatus: "funding",
    deadline: now + 78000,
  };
  const waitB: Ticket = {
    ...make("two", 4, { kind: "sponsor" }),
    status: "accepted",
    roomStatus: "funding",
    deadline: now + 8000,
  };
  const inFlight: Ticket = { ...waitA, id: "inflight", fundingRequested: true };
  const set = [waitA, waitB, inFlight, make("pending", 1)];
  assert(!active(waitA));
  assert(waiting(waitA));
  assert(!waiting(inFlight));
  assert(active(inFlight));
  assert.equal(status(waitB), "Waiting for sponsor");
  assert.deepEqual(
    set.filter((t) => active(t)).map((t) => t.id),
    ["inflight"],
  );
  assert.deepEqual(
    inboxItems(set, base).map((r) => r.ticket.id),
    ["pending"],
  );
  assert.deepEqual(inboxItems(set, { ...base, tab: "history" }), []);
  assert.deepEqual(
    inboxItems(set, { ...base, tab: "waiting" }).map((r) => r.ticket.id),
    ["two", "one"],
  );
  assert.deepEqual(
    inboxItems(set, {
      ...base,
      tab: "waiting",
      kind: "sponsor",
      search: "ari",
    }).map((r) => r.ticket.id),
    ["two"],
  );
  assert.deepEqual(holdTime(waitA, now), { left: "1:18 left", soon: false });
  assert.deepEqual(holdTime(waitB, now + 7999), {
    left: "0:01 left",
    soon: true,
  });
  assert.equal(holdTime(waitB, now + 8000).left, "Checking…");
  assert.equal(
    holdTime({ ...waitB, deadline: undefined }, now).left,
    "Waiting",
  );
});

test("only free and trial approvals need an idle stage, including standalone shows", () => {
  const paid = make("paid");
  assert(!needsStage(paid));
  assert(needsStage({ ...paid, trial: true }));
  assert(needsStage(make("free", 0, { amount: 0 })));
  assert(!stageOccupied(null));
  assert(stageOccupied({ status: "playing" }));
  assert(stageOccupied({ status: "funding" }));
  assert(!stageOccupied({ status: "funding", ticket: true }));
  assert(!stageOccupied({ status: "cancelled" }));
  assert(!stageOccupied({ status: "complete" }));
});

test("replay controls are available only on completed real messages", () => {
  const real: Ticket = {
    ...make("sent"),
    status: "accepted",
    roomStatus: "paid",
  };
  assert(canReplay(real));
  assert(
    canReplay({
      ...real,
      roomStatus: "complete",
      input: { ...real.input, amount: 0 },
    }),
  );
  assert(!canReplay({ ...real, trial: true }));
  assert(!canReplay({ ...real, status: "pending" }));
  assert(!canReplay({ ...real, roomStatus: "cancelled" }));
  assert(!canReplay({ ...real, roomStatus: "ready" }));
  for (const kind of [
    "sponsor",
    "music",
    "video",
    "mask",
    "challenge",
  ] as const) {
    assert(!canReplay({ ...real, input: { ...real.input, kind } }));
  }
});

test("MCP queue export keeps submitted durations in order and strips unrelated data and private notes", () => {
  const channel = {
    handle: "channel",
    revision: 9,
    page: defaultPage("Studio"),
  };
  const ad = make("private-id-1", 3, {
    kind: "sponsor",
    name: "Brand",
    amount: 5,
    banner: { asset: "a".repeat(64), placement: "lower" },
    requireObs: true,
    message: "Host only",
  });
  const message = make("private-id-2", 1, { message: "Hello" });
  message.seconds = 17;
  const items: Ticket[] = [
    message,
    { ...make("private-id-3"), trial: true },
    { ...make("private-id-4"), status: "accepted", roomStatus: "funding" },
    { ...make("private-id-5"), status: "rejected" },
    { ...make("private-id-6"), handle: "neighbor" },
    ad,
  ];
  const payload = queueExport(channel, items);
  assert.deepEqual(Object.keys(payload).sort(), [
    "input",
    "page",
    "quotedSeconds",
  ]);
  assert.deepEqual(payload.quotedSeconds, [15, 17]);
  assert.deepEqual(
    payload.input.map((v) => RequestSchema.parse(v)),
    [{ ...ad.input, message: "" }, message.input],
  );
  assert.doesNotMatch(
    JSON.stringify(payload),
    /private-id|Host only|neighbor|revision/,
  );
  assert.equal(ad.input.message, "Host only");
  assert.equal(items[0], message);
});
