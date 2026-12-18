import test from "node:test";
import assert from "node:assert/strict";
import type { Statement, StatementEntry } from "../shared/statement.ts";
import { findPayment, paymentExplanation } from "../src/statementView.ts";

const handle = "theater";
const viewer: StatementEntry = {
  source: "crowd",
  title: "Rain",
  reference: "588121b4-41d9-4add-ac8f-b44427ce6dbd",
  hash: "0x" + "a".repeat(64),
  created: "2026-10-19T04:56:41.123Z",
  status: "held",
  amount: 7,
  invoice: "Received",
  payment: "Inflight",
};
const sale: StatementEntry = {
  ...viewer,
  title: "Tiny lights",
  source: "catalog",
  hash: "0x" + "b".repeat(64),
  status: "paid",
  invoice: "Paid",
  payment: "Success",
};
const absent = "0x" + "1".repeat(64);
const signal = () => new AbortController().signal;
const quiet = () => {};

function report(first = true): Statement {
  const zero = { count: 0, amount: 0 };
  const total = { count: 1, amount: 7 };
  return {
    handle,
    totals: {
      paid: total,
      held: total,
      pending: zero,
      error: zero,
      cancelled: zero,
    },
    confirmed: { crowd: zero, catalog: total, sponsor: zero },
    entries: first ? [viewer] : [sale],
    nextCursor: first ? viewer.hash : null,
  };
}

test("receipt search checks all dates and sources and only sends server cursors", async (t) => {
  const progress: number[] = [];
  let reads = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const { pathname, searchParams } = new URL(url, "http://localhost");
    assert.equal(pathname, "/api/statement");
    assert.equal(url.includes(sale.hash), false);
    assert.deepEqual(Object.fromEntries(searchParams), {
      days: "all",
      source: "all",
      status: "all",
      limit: "100",
      ...(reads ? { cursor: viewer.hash } : {}),
    });
    return Response.json(report(!reads++));
  });
  assert.deepEqual(
    await findPayment(
      handle,
      "  " + sale.hash.toUpperCase() + "\n",
      signal(),
      (read, total) => {
        progress.push(read, total);
      },
    ),
    sale,
  );
  assert.equal(reads, 2);
  assert.deepEqual(progress, [1, 2]);
});

test("incomplete or invalid receipt hashes never start a search", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json(report()),
  );
  for (const hash of [
    "",
    "0x1234",
    sale.reference,
    sale.hash + "0",
    "0x" + "r".repeat(64),
  ])
    await assert.rejects(
      findPayment(handle, hash, signal(), quiet),
      /full payment hash/,
    );
  assert.equal(fetch.mock.callCount(), 0);
});

test("receipt search stops at a match, completes clean misses and honors cancellation", async (t) => {
  const queue = [report(), report(), report(false), report()];
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json(queue.shift()),
  );
  assert.deepEqual(
    await findPayment(handle, viewer.hash, signal(), quiet),
    viewer,
  );
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(await findPayment(handle, absent, signal(), quiet), null);
  const controller = new AbortController();
  await assert.rejects(
    findPayment(handle, absent, controller.signal, () => controller.abort()),
    { name: "AbortError" },
  );
  assert.equal(fetch.mock.callCount(), 4);
});

test("receipt search refuses changed accounts, missing pages, duplicate cursors and changed totals", async (t) => {
  const queue: Statement[] = [];
  t.mock.method(globalThis, "fetch", async () => Response.json(queue.shift()));
  const changed = report(false);
  changed.totals.held.count = 2;
  for (const pages of [
    [report(), { ...report(false), handle: "other" }],
    [{ ...report(), nextCursor: null }],
    [{ ...report(), nextCursor: sale.hash }],
    [report(), report()],
    [report(), changed],
  ]) {
    queue.push(...pages);
    await assert.rejects(
      findPayment(handle, sale.hash, signal(), quiet),
      /changed/,
    );
    assert.equal(queue.length, 0);
  }
});

test("paid catalog sales, held shows and unresolved payments have distinct next steps", () => {
  assert.match(paymentExplanation(sale), /catalog sales/);
  assert.match(paymentExplanation(viewer), /playback/);
  assert.match(paymentExplanation({ ...sale, status: "held" }), /No show/);
  assert.match(paymentExplanation({ ...viewer, status: "pending" }), /Refresh/);
  assert.match(
    paymentExplanation({ ...viewer, status: "cancelled" }),
    /without a payment/,
  );
  assert.match(paymentExplanation({ ...viewer, status: "error" }), /operator/);
});

test("external messages describe receiving evidence without implying access to the sender", () => {
  const received = {
    ...sale,
    source: "crowd",
    external: true,
    payment: null,
  } as const;
  assert.match(paymentExplanation(received), /recipient confirmed/);
  assert.doesNotMatch(
    paymentExplanation(received),
    /Both sides|couldn.t verify/,
  );
  for (const status of ["pending", "held", "cancelled", "error"] as const) {
    assert.match(
      paymentExplanation({ ...received, status }),
      /recipient|receiving invoice/,
    );
  }
});
