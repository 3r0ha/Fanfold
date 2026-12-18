import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ticket } from "../shared/channel.ts";
import {
  finished,
  linkReceipt,
  needsHold,
  receiptOrder,
  receiptRoute,
  resolveReceipt,
  roundReceipt,
  verified,
} from "../src/receiptLinks.ts";

function storage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
    data,
  };
}
function ticket(patch: Partial<Ticket> = {}): Ticket {
  return {
    handle: "radio",
    id: crypto.randomUUID(),
    status: "pending",
    seconds: 15,
    input: {
      kind: "sponsor",
      message: "Host note",
      name: "Listener",
      amount: 5,
    },
    created: new Date().toISOString(),
    ...patch,
  };
}

test("a bookmark is local to this channel and browser, excludes ticket and payment details", () => {
  const local = storage();
  const t = ticket({
    receipt: { amount: 5, status: "paid", hash: "local-payment-hash" },
  });
  const marker = linkReceipt(t, local);
  assert(marker);
  const route = receiptRoute(t.handle, marker);
  assert.match(route, /^#p\/radio\/receipt-[a-f0-9]{32}$/);
  assert(!route.includes(t.id.replaceAll("-", "")));
  assert(!route.includes(t.id));
  assert.equal(resolveReceipt("radio", marker, local), t.id);
  assert.equal(resolveReceipt("radio", marker, storage()), undefined);
  assert.equal(resolveReceipt("other-channel", marker, local), undefined);
  assert(!JSON.stringify([...local.data]).includes("Host note"));
  assert(!JSON.stringify([...local.data]).includes("local-payment-hash"));
});

test("acceptance preserves the link and return from a round finds that receipt after opening others", () => {
  const local = storage();
  const a = ticket();
  const marker = linkReceipt(a, local);
  assert(marker);
  const roomId = crypto.randomUUID();
  const route = "#view/radio/" + roomId;
  assert.equal(roundReceipt("radio", route, local), undefined);
  assert.equal(linkReceipt({ ...a, roomId }, local), marker);
  const b = ticket({ roomId: crypto.randomUUID() });
  const other = linkReceipt(b, local);
  assert.notEqual(other, marker);
  assert.equal(roundReceipt("radio", route, local), marker);
  assert.equal(roundReceipt("radio", "#view/radio/" + b.roomId, local), other);
  assert.equal(
    roundReceipt("radio", "#view/other/" + roomId, local),
    undefined,
  );
  assert.equal(roundReceipt("radio", "#view/radio", local), undefined);
  assert.equal(resolveReceipt("radio", marker, local), a.id);
  assert.equal(linkReceipt(a, local), marker);
  assert.equal(roundReceipt("radio", route, local), undefined);
});

test("missing and damaged local storage cannot point to an arbitrary request", () => {
  const local = storage();
  const a = ticket();
  const marker = linkReceipt(a, local);
  assert(marker);
  const [key] = local.data.keys();
  for (const s of [
    "bad-json",
    JSON.stringify({ id: a.id, tag: marker }),
    JSON.stringify([{ id: "../other", tag: marker }]),
  ]) {
    local.setItem(key, s);
    assert.equal(resolveReceipt("radio", marker, local), undefined);
  }
  assert.equal(receiptRoute("radio", a.id), "#p/radio");
  const fail = (): never => {
    throw Error("blocked");
  };
  const blocked = { getItem: fail, setItem: fail, removeItem: fail };
  assert.equal(resolveReceipt("radio", marker, blocked), undefined);
  assert.equal(linkReceipt(a, blocked), undefined);
});

test("the browser retains 60 local bookmarks per channel", () => {
  const local = storage();
  const tags = Array.from({ length: 61 }, () => linkReceipt(ticket(), local)!);
  assert.equal(resolveReceipt("radio", tags[0], local), undefined);
  for (const t of tags.slice(1)) assert(resolveReceipt("radio", t, local));
});

test("approvals with less time to confirm appear first, with no second hold on a pending payment", () => {
  const early = ticket({
    status: "accepted",
    roomStatus: "funding",
    deadline: 123,
  });
  const late = ticket({
    status: "accepted",
    roomStatus: "funding",
    deadline: 456,
  });
  const sent = { ...early, fundingRequested: true };
  const closed = ticket({ status: "rejected" });
  const pending = ticket();
  assert(finished(closed));
  assert(!finished(sent));
  assert(needsHold(early));
  assert(!needsHold(sent));
  assert(!needsHold({ ...early, input: { ...early.input, amount: 0 } }));
  assert.deepEqual([closed, pending, late, sent, early].sort(receiptOrder), [
    early,
    late,
    pending,
    sent,
    closed,
  ]);
});

test("a paid room without a matched receipt is unverified", () => {
  const t = ticket({ status: "accepted", roomStatus: "paid" });
  assert(!verified(t));
  t.receipt = { amount: 4, hash: "test", status: "paid" };
  assert(!verified(t));
  t.receipt.amount = 5;
  assert(verified(t));
  assert(!verified({ ...t, roomStatus: "cancelled" }));
  t.receipt.hash = "";
  assert(!verified(t));
});
