import test from "node:test";
import assert from "node:assert/strict";
import { parse } from "csv-parse/sync";
import type { Statement, StatementEntry } from "../shared/statement.ts";
import {
  countRecords,
  collectStatementCsv,
  fetchStatement,
  statementCsv,
  type Filters,
} from "../src/statementData.ts";

const filters: Filters = { days: "7", source: "catalog", status: "all" };
const handle = "theater";
const sale: StatementEntry = {
  source: "catalog",
  title: 'Moon, "fly" 🌒',
  reference: "588121b4-41d9-4add-ac8f-b44427ce6dbd",
  hash: "0x" + "1".repeat(64),
  created: "2026-12-13T04:56:41.123456+00:00",
  status: "paid",
  amount: 7,
  invoice: "Paid",
  payment: "Success",
};
const release: StatementEntry = {
  ...sale,
  hash: "0x" + "2".repeat(64),
  status: "cancelled",
  title: "  =PROPER(A2)",
  amount: 4,
  invoice: "Cancelled",
  payment: null,
};
const nil = { count: 0, amount: 0 };
function page(final = false): Statement {
  const sales = { count: 1, amount: sale.amount };
  return {
    handle,
    totals: {
      paid: sales,
      held: nil,
      cancelled: { count: 1, amount: release.amount },
      pending: nil,
      error: nil,
    },
    confirmed: { catalog: sales, sponsor: nil, crowd: nil },
    entries: [final ? release : sale],
    nextCursor: final ? null : sale.hash,
  };
}

test("CSV follows the server cursor and exports selection, dates, and separate reservation and confirmed values", async (t) => {
  const progress: number[][] = [];
  let reads = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const { pathname, searchParams } = new URL(url, "http://localhost");
    assert.equal(pathname, "/api/statement");
    assert.equal(init.cache, "no-store");
    assert.deepEqual(Object.fromEntries(searchParams), {
      ...filters,
      limit: "100",
      ...(reads ? { cursor: sale.hash } : {}),
    });
    return Response.json(page(!!reads++));
  });
  const result = await statementCsv(
    page(),
    filters,
    new AbortController().signal,
    (done, count) => progress.push([done, count]),
  );
  assert.equal(reads, 2);
  assert.deepEqual(progress, [
    [1, 2],
    [2, 2],
  ]);
  const parsed = parse<Record<string, string>>(result, {
    columns: true,
    bom: true,
  });
  assert.equal(parsed.length, countRecords(page()));
  assert.equal(parsed[0].Network, "local Fiber devnet");
  assert.equal(parsed[0]["Recipient node"], "Shared node");
  assert.equal(parsed[0].Title, sale.title);
  assert.equal(parsed[0]["Reserved (ISO 8601)"], sale.created);
  assert.equal(parsed[0]["Confirmed (test CKB)"], "7");
  assert.equal(parsed[1].Title, "'" + release.title);
  assert.equal(parsed[1]["Reserved (test CKB)"], "4");
  assert.equal(parsed[1]["Confirmed (test CKB)"], "0");
  assert.equal(parsed[1]["Payment hash"], release.hash);
  assert.equal(parsed[1].Payment, "");
});

test("the exported recipient reflects each reservation even after a channel switches nodes", async (t) => {
  const report: Statement = {
    ...page(),
    dedicatedRecipient: true,
    entries: [sale, { ...release, dedicatedRecipient: true }],
    nextCursor: null,
  };
  t.mock.method(globalThis, "fetch", async () => Response.json(report));
  for (const active of [true, false]) {
    report.dedicatedRecipient = active;
    const text = await statementCsv(
      report,
      filters,
      new AbortController().signal,
      () => {},
    );
    const rows = parse<Record<string, string>>(text, {
      columns: true,
      bom: true,
    });
    assert.deepEqual(
      rows.map((row) => row["Recipient node"]),
      ["Shared node", "Dedicated channel node"],
    );
  }
});

test("external CSV records keep the sender status blank and explain the evidence", async (t) => {
  const report: Statement = {
    ...page(),
    confirmed: { crowd: { count: 1, amount: 7 }, sponsor: nil, catalog: nil },
    entries: [
      { ...sale, source: "crowd", external: true, payment: null },
      release,
    ],
    nextCursor: null,
  };
  t.mock.method(globalThis, "fetch", async () => Response.json(report));
  const text = await statementCsv(
    report,
    { days: "all", status: "all", source: "all" },
    new AbortController().signal,
    () => {},
  );
  const [outside, shared] = parse<Record<string, string>>(text, {
    columns: true,
    bom: true,
  });
  assert.equal(outside["Confirmation source"], "Receiver only");
  assert.equal(outside.Payment, "");
  assert.equal(outside.Invoice, "Paid");
  assert.equal(outside["Confirmed (test CKB)"], "7");
  assert.equal(shared["Confirmation source"], "Sender and receiver");
});

test("incomplete, duplicate and changed pages never produce a CSV", async (t) => {
  const queue: Statement[] = [];
  t.mock.method(globalThis, "fetch", async () => Response.json(queue.shift()));
  const changed = page(true);
  changed.totals.cancelled.amount += 1;
  for (const responses of [
    [{ ...page(), nextCursor: null }],
    [page(), { ...page(true), entries: [sale] }],
    [page(), changed],
    [page(), { ...page(true), entries: [{ ...release, amount: 2 }] }],
    [page(), { ...page(true), entries: [], nextCursor: sale.hash }],
  ]) {
    queue.push(...responses);
    await assert.rejects(
      statementCsv(page(), filters, new AbortController().signal, () => {}),
      /changed/,
    );
    assert.equal(queue.length, 0);
  }
});

test("a session change, even after the first page, stops export", async (t) => {
  const queue = [
    Response.json(page()),
    Response.json({ ...page(true), handle: "other" }),
    new Response("", { status: 401 }),
  ];
  t.mock.method(globalThis, "fetch", async () => queue.shift());
  const signal = new AbortController().signal;
  await assert.rejects(
    statementCsv(page(), filters, signal, () => {}),
    /signed-in channel changed/,
  );
  await assert.rejects(
    fetchStatement(handle, filters, signal),
    /Sign in again/,
  );
});

test("leaving the page cancels an active export", async (t) => {
  const controller = new AbortController();
  t.mock.method(globalThis, "fetch", async () => {
    controller.abort();
    return Response.json(page());
  });
  await assert.rejects(
    statementCsv(page(), filters, controller.signal, () => assert.fail()),
    { name: "AbortError" },
  );
});

test("the first export page must still match confirmed amounts by source on screen", async (t) => {
  const snapshot = page();
  const fresh = page();
  fresh.confirmed.crowd = fresh.confirmed.catalog;
  fresh.confirmed.catalog = nil;
  t.mock.method(globalThis, "fetch", async () => Response.json(fresh));
  await assert.rejects(
    statementCsv(snapshot, filters, new AbortController().signal, () =>
      assert.fail(),
    ),
    /changed/,
  );
});

test("a network change interrupts export even when counts and amounts stay the same", async () => {
  const first = page();
  const next = page(true);
  const moved: Statement = {
    ...next,
    fiberNetwork: "pudge",
    entries: [
      { ...release, source: "sponsor", external: true, fiberNetwork: "pudge" },
    ],
  };
  await assert.rejects(
    collectStatementCsv(first, async (cursor) => (cursor ? moved : first)),
    /changed/,
  );
  const other = {
    fiberNetwork: "pudge" as const,
    totals: moved.totals,
    confirmed: moved.confirmed,
  };
  const mixed = { ...first, additionalNetwork: other };
  const changed = structuredClone(other);
  changed.totals.paid.amount++;
  await assert.rejects(
    collectStatementCsv(mixed, async (cursor) =>
      cursor ? { ...next, additionalNetwork: changed } : mixed,
    ),
    /changed/,
  );
  await assert.rejects(
    collectStatementCsv(first, async (cursor) =>
      cursor ? { ...next, entries: moved.entries } : first,
    ),
    /changed/,
  );
});
