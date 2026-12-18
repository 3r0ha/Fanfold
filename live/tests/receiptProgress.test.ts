import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ticket } from "../shared/channel.ts";
import {
  historyProgress,
  receiptClockOffset,
  receiptDeadline,
  receiptProgress,
} from "../src/receiptProgress.ts";

const now = Date.parse("2026-03-10T12:00:00Z");
const waiting: Ticket = {
  id: crypto.randomUUID(),
  handle: "radio",
  input: { kind: "message", name: "Anonymous", amount: 5, message: "Let’s go" },
  created: new Date(now - 90_000).toISOString(),
  seconds: 15,
  status: "pending",
};
const approved: Ticket = {
  ...waiting,
  status: "accepted",
  roomStatus: "funding",
  deadline: now + 180_000,
};
const confirmed = { ...approved, fundingRequested: true };
const view = (ticket: Ticket, when = now, payments = true) =>
  receiptProgress(ticket, "Thanks for tuning in!", when, payments);

test("history removes the confirmation prompt at the receipt deadline without a new response", () => {
  const history = (when: number) =>
    historyProgress([approved], undefined, when, true);
  const last = history(now + 179_999);
  assert.equal(last.next, "0:01");
  assert.equal(last.toConfirm, 1);
  assert.equal(last.rows[0].notice, "Confirm hold");
  for (const when of [now + 180_000, now + 180_001]) {
    const passed = history(when);
    assert.equal(passed.toConfirm, 0);
    assert.equal(passed.next, undefined);
    assert.equal(passed.rows[0].countdown, undefined);
    assert.equal(passed.rows[0].notice, "Checking");
    assert.equal(passed.rows[0].canFund, view(approved, when).canFund);
  }
});

test("only other actionable approvals count toward the earliest confirmation", () => {
  const tickets: Ticket[] = [
    { ...approved, id: "active", deadline: now + 1000 },
    { ...approved, id: "busy", stageBusy: true, deadline: now + 2000 },
    { ...confirmed, id: "sent" },
    { ...approved, id: "missing", deadline: undefined },
    approved,
    { ...approved, id: "next", deadline: now + 67_000 },
  ];
  const history = historyProgress(tickets, "active", now, true);
  assert.equal(history.toConfirm, 2);
  assert.equal(history.next, "1:07");
  assert.equal(history.rows[1].notice, "Stage busy");
  assert.equal(history.rows[1].countdown, "0:02");
  assert.equal(history.rows[2].countdown, undefined);
  assert.equal(history.rows[3].notice, "Checking");
  const offline = historyProgress(tickets, "active", now, false);
  assert.equal(offline.toConfirm, 0);
  assert.equal(offline.next, undefined);
  assert.equal(offline.rows[4].notice, "Payments offline");
});

test("history and receipt share the clock adjustment for a skewed device", () => {
  const local = now + 240_000;
  const adjusted =
    local + receiptClockOffset(new Date(now).toUTCString(), local);
  assert.equal(
    historyProgress([approved], undefined, adjusted, true).next,
    "3:00",
  );
  assert.equal(view(approved, adjusted).remaining, 180);
  assert.equal(receiptClockOffset(null, now), 0);
  assert.equal(receiptClockOffset(new Date(now).toUTCString(), now - 1000), 0);
});

test("review keeps the creator's message and limits withdrawal to the unexpired window", () => {
  assert.partialDeepStrictEqual(view(waiting), {
    title: "Thanks for tuning in!",
    step: "Review",
    remaining: 1710,
    canWithdraw: true,
    canFund: false,
    amountLabel: "Requested",
  });
  assert.match(view(waiting).detail, /3 minutes/);
  const atDeadline = view(waiting, now + 1710_000);
  assert.equal(atDeadline.canWithdraw, false);
  assert.equal(atDeadline.canRepeat, false);
  assert.match(atDeadline.title, /Checking/);
  assert.equal(
    view({ ...waiting, status: "rejected", reason: "expired" }).title,
    "Request expired",
  );
  assert.equal(
    view({ ...waiting, status: "rejected" }).title,
    "Request declined",
  );
  assert.equal(
    view({ ...waiting, status: "withdrawn" }).title,
    "Request withdrawn",
  );
});

test("a hold uses the original three-minute deadline, including after reload", () => {
  assert.equal(view(approved).remaining, 180);
  const last = view(approved, now + 179_500);
  assert.partialDeepStrictEqual(last, {
    remaining: 1,
    step: "Hold",
    canFund: true,
    canWithdraw: true,
  });
  for (const blocked of [
    view(approved, now + 180_000),
    view(approved, now + 180_001),
    view({ ...approved, deadline: undefined }),
    view({ ...approved, deadline: NaN }),
  ]) {
    assert.equal(blocked.canFund, false);
    assert.equal(blocked.canWithdraw, false);
    assert.equal(blocked.canRepeat, false);
  }
  const timeout = {
    roomStatus: "cancelled" as const,
    reason: "Funding timed out.",
  };
  assert.equal(view({ ...approved, ...timeout }).title, "Confirmation expired");
  assert.equal(view({ ...confirmed, ...timeout }).title, "Round cancelled");
});

test("a busy stage and offline test payer allow withdrawal before a hold, never an automatic retry", () => {
  const busy = view({ ...approved, stageBusy: true });
  assert.match(busy.title, /busy/);
  const offline = view(approved, now, false);
  assert.match(offline.title, /offline/);
  for (const state of [busy, offline]) {
    assert.equal(state.canFund, false);
    assert.equal(state.canWithdraw, true);
    assert.equal(state.remaining, 180);
  }
  assert.equal(receiptDeadline(confirmed), undefined);
  assert.partialDeepStrictEqual(view(confirmed), {
    title: "Placing your hold",
    canWithdraw: false,
    canFund: false,
    canRepeat: false,
    amountLabel: "Requested",
  });
});

test("reserved funds, playback, release pending, cancellation and confirmed payment stay distinct", () => {
  for (const roomStatus of ["ready", "playing"] as const) {
    assert.partialDeepStrictEqual(view({ ...confirmed, roomStatus }), {
      amountLabel: "On hold",
      canFund: false,
      canRepeat: false,
      step: "Show",
    });
  }
  const settling = { ...confirmed, roomStatus: "settling" as const };
  assert.equal(view(settling).title, "Checking playback");
  const releasing = view({ ...settling, reason: "Host stopped the show." });
  assert.equal(releasing.title, "Cancellation in progress");
  assert.equal(releasing.canRepeat, false);
  assert.doesNotMatch(releasing.detail, /released|no payment/i);
  const cancelled = view({ ...confirmed, roomStatus: "cancelled" });
  assert.match(cancelled.detail, /No payment/);
  assert.equal(cancelled.canRepeat, true);
  const paid = view({
    ...confirmed,
    roomStatus: "paid",
    receipt: { amount: 5, status: "paid", hash: "0x" + "b".repeat(64) },
  });
  assert.doesNotMatch(paid.detail, /report/);
  assert.partialDeepStrictEqual(paid, {
    step: "Receipt",
    title: "Played and paid",
    amountLabel: "Paid",
    canRepeat: true,
  });
});

test("mismatched and missing receipts never offer a one-click repeat", () => {
  for (const state of [
    view({ ...confirmed, roomStatus: "paid" }),
    view({
      ...confirmed,
      roomStatus: "paid",
      receipt: { amount: 3, status: "paid", hash: "bad" },
    }),
    view({ ...confirmed, roomStatus: "complete" }),
  ]) {
    assert.equal(state.title, "Payment unverified");
    assert.equal(state.canRepeat, false);
    assert.notEqual(state.amountLabel, "Paid");
  }
});

test("free requests skip the hold and media status never asserts a live broadcast", () => {
  const clip: Ticket = {
    ...waiting,
    input: { ...waiting.input, kind: "video", amount: 0 },
  };
  assert.deepEqual(view(clip).steps, ["Review", "Show", "Receipt"]);
  const playing: Ticket = {
    ...clip,
    status: "accepted",
    roomStatus: "playing",
  };
  assert.match(view(playing).detail, /can’t confirm/);
  assert.equal(view({ ...playing, videoStopped: true }).title, "Clip stopped");
  const finished = view({ ...playing, roomStatus: "complete" });
  assert.equal(finished.canRepeat, true);
  assert.equal(finished.amountLabel, undefined);
});

test("video tips require the usual approval and hold even when the viewer leaves the note empty", () => {
  const input: Ticket["input"] = {
    ...waiting.input,
    kind: "video",
    source: "M7lc1UVf-VE",
    message: "",
  };
  const pending = view({ ...waiting, input });
  assert.equal(pending.canFund, false);
  assert.match(pending.detail, /Nothing is held yet/);
  const accepted = view({ ...approved, input });
  assert.equal(accepted.canFund, true);
  assert.equal(accepted.fundingLabel, "Confirm hold");
  assert.equal(accepted.amountLabel, "Requested");
  const ready = view({ ...confirmed, input, roomStatus: "ready" });
  assert.equal(ready.title, "Ready to show your tip");
  assert.equal(ready.canFund, false);
  assert.equal(ready.amountLabel, "On hold");
  assert.match(ready.detail, /choose whether to play/);
});

test("stopping an optional clip never conceals a tip's hold, settlement or cancellation", () => {
  const ticket: Ticket = {
    ...confirmed,
    input: { ...confirmed.input, kind: "video", source: "M7lc1UVf-VE" },
    videoStopped: true,
  };
  const playing = view({ ...ticket, roomStatus: "playing" });
  assert.equal(playing.title, "Tip alert started");
  assert.equal(playing.amountLabel, "On hold");
  assert.match(playing.detail, /stopped the clip/);
  assert.match(playing.detail, /alert is visible/);
  assert.doesNotMatch(playing.detail, /was free/);
  const settling = view({ ...ticket, roomStatus: "settling" });
  assert.equal(settling.step, "Receipt");
  assert.equal(settling.title, "Confirming tip");
  assert.equal(
    view({ ...ticket, roomStatus: "cancelled" }).title,
    "Round cancelled",
  );
  assert.equal(
    view({ ...ticket, roomStatus: "paid" }).title,
    "Payment unverified",
  );
  const result = view({
    ...ticket,
    roomStatus: "paid",
    receipt: { amount: 5, status: "paid", hash: "0x" + "c".repeat(64) },
  });
  assert.equal(result.title, "Tip confirmed");
  assert.equal(result.amountLabel, "Paid");
  assert.equal(result.canRepeat, true);
});

test("receipts distinguish the host's decision from video playback", () => {
  const request: Ticket = {
    ...confirmed,
    input: { ...confirmed.input, kind: "video", source: "M7lc1UVf-VE" },
    roomStatus: "paid",
    receipt: { amount: 5, status: "paid", hash: "0x" + "c".repeat(64) },
  };
  assert.match(
    view({ ...request, videoChoice: "alert-only" }).detail,
    /without the clip/,
  );
  assert.match(
    view({ ...request, videoChoice: "with-clip" }).detail,
    /Playback isn’t tracked/,
  );
  assert.doesNotMatch(view(request).detail, /selected|without the clip/);
});

test("priced mask requests distinguish browser signals from broadcast delivery", () => {
  const mask: Ticket = {
    ...confirmed,
    input: { ...confirmed.input, kind: "mask", source: "Mask" },
    roomStatus: "playing",
  };
  const state = view(mask);
  assert.equal(state.amountLabel, "On hold");
  assert.match(state.detail, /Mask camera/);
  assert.doesNotMatch(state.detail, /aired|broadcast|free/i);
});
