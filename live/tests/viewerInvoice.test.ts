import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ticket } from "../shared/channel.ts";
import {
  historyProgress,
  receiptDeadline,
  receiptProgress,
} from "../src/receiptProgress.ts";
import { linkReceipt, receiptRoute } from "../src/receiptLinks.ts";

const now = Date.parse("2026-03-10T12:00:00Z");
const approved: Ticket = {
  id: crypto.randomUUID(),
  roomId: crypto.randomUUID(),
  handle: "radio",
  input: { kind: "message", name: "Anonymous", amount: 5, message: "Hello" },
  created: new Date(now - 90_000).toISOString(),
  seconds: 15,
  status: "accepted",
  roomStatus: "funding",
  deadline: now + 180_000,
  externalPayer: true,
};
const requested: Ticket = { ...approved, fundingRequested: true };
const invoice = {
  address: "fibd-test-only-" + "x".repeat(450),
  hash: "test-hash",
};
const open: Ticket = { ...requested, externalInvoice: invoice };
const view = (ticket: Ticket, when = now, payments = true) =>
  receiptProgress(ticket, "Thanks", when, payments);

test("the configuration previews payment before approval and the actual ticket decides afterward", () => {
  const shared: Ticket = { ...approved, externalPayer: undefined };
  const pending: Ticket = {
    ...shared,
    status: "pending",
    roomStatus: undefined,
  };
  const configured = (ticket: Ticket) =>
    receiptProgress(ticket, "Thanks", now, true, true);
  assert.match(configured(pending).detail, /private devnet/);
  assert.match(configured(pending).detail, /Testnet and mainnet/);
  assert.doesNotMatch(view(pending).detail, /invoice/);
  assert.equal(configured(shared).fundingLabel, "Confirm hold");
  assert.equal(view(approved).fundingLabel, "Get Fiber invoice");
  assert.equal(view(approved).canFund, true);
  assert.equal(view({ ...approved, stageBusy: true }).canFund, false);
  assert.equal(view(approved, now, false).canFund, false);
  for (const ticket of [
    { ...pending, trial: true },
    { ...pending, input: { ...pending.input, amount: 0 } },
  ]) {
    assert.equal(configured(ticket).external, false);
    assert.doesNotMatch(configured(ticket).detail, /invoice/);
  }
});

test("only a live open invoice is shown, with the original deadline and no new funding action", () => {
  for (const kind of ["message", "challenge", "music", "sponsor"] as const) {
    const input = { ...approved.input, kind };
    const live = { ...open, input };
    assert.equal(receiptDeadline(live), approved.deadline);
    assert.equal(view(live, now + 100_000).remaining, 80);
    assert.equal(view(live).invoiceOpen, true);
    assert.match(view(live).detail, /wait for Received/i);
    for (const snapshot of [
      { ...requested, input },
      live,
      { ...live, externalInvoice: undefined },
      { ...live, roomStatus: "ready" as const },
      { ...live, roomStatus: "playing" as const },
      { ...live, roomStatus: "settling" as const },
    ]) {
      const state = view(snapshot);
      assert.equal(state.invoiceOpen, snapshot === live);
      assert.equal(state.canFund, false);
      assert.equal(state.fundingLabel, undefined);
      assert.equal(state.canWithdraw, false);
      assert.equal(state.canRepeat, false);
    }
    assert.match(view({ ...live, roomStatus: "ready" }).title, /Received/);
  }
});

test("an expired, disabled or incomplete invoice is never offered", () => {
  for (const state of [
    view(open, now + 180_000),
    view(open, now, false),
    view({ ...open, deadline: undefined }),
    view({ ...open, externalPayer: undefined }),
    view({ ...open, trial: true }),
    view({ ...open, externalInvoice: { ...invoice, address: "" } }),
    view({ ...open, externalInvoice: { ...invoice, hash: "" } }),
  ]) {
    assert.equal(state.invoiceOpen, false);
    assert.equal(state.canFund, false);
  }
  assert.equal(
    view({ ...approved, externalInvoice: invoice }).invoiceOpen,
    false,
  );
});

test("history surfaces an outstanding invoice without offering another payment", () => {
  const shared: Ticket = {
    ...approved,
    externalPayer: undefined,
    id: "shared",
  };
  const due = { ...requested, deadline: now + 15_000 };
  const history = historyProgress([shared, due], undefined, now, true);
  assert.equal(history.toConfirm, 1);
  assert.equal(history.invoices, 1);
  assert.equal(history.next, "0:15");
  assert.equal(history.rows[0].notice, "Check invoice");
  assert.equal(history.rows[0].canFund, false);
  assert.equal(history.rows[0].checkInvoice, true);
  assert.equal(historyProgress([due], due.id, now, true).invoices, 0);
  const ended = historyProgress([due], undefined, now + 15_000, true);
  assert.equal(ended.invoices, 0);
  assert.equal(ended.rows[0].notice, "Checking");
  assert.equal(ended.rows[0].countdown, undefined);
});

test("the receiver's receipt never implies observation of the external sender", () => {
  const paid: Ticket = {
    ...requested,
    roomStatus: "paid",
    receipt: { status: "paid", hash: invoice.hash, amount: 5 },
  };
  assert.equal(view(paid).amountLabel, "Paid");
  for (const ticket of [
    paid,
    { ...requested, roomStatus: "cancelled" as const },
  ]) {
    assert.match(view(ticket).detail, /receiver/);
    assert.match(view(ticket).detail, /can’t see the independent sender/);
    assert.equal(view(ticket).invoiceOpen, false);
    assert.equal(view(ticket).canFund, false);
  }
  assert.equal(
    view({ ...paid, receipt: undefined }).title,
    "Payment unverified",
  );
});

test("an invoice address never enters a receipt link, bookmark or status message", () => {
  const data = new Map<string, string>();
  const marker = linkReceipt(open, {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  });
  assert.ok(marker);
  const text = JSON.stringify([
    receiptRoute(open.handle, marker),
    [...data],
    view(open),
  ]);
  assert.ok(!text.includes(invoice.address));
  assert.ok(!text.includes(invoice.hash));
});
