import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "csv-parse/sync";
import type { CallApi } from "../shared/assistOperation.ts";
import { reportOps } from "../shared/assistReports.ts";
import { statementCsv } from "../src/statementData.ts";
import type { Statement, StatementEntry } from "../shared/statement.ts";

const handle = "theater";
const roomId = "974d7670-0630-4642-83d6-fae90dd32b23";
const choice = { handle, roomId };
const created = "2026-03-02T03:04:05.000Z";
const hash = (n: number) => "0x" + n.toString(16).padStart(64, "0");
const receipt = {
  status: "paid",
  invoice: "Paid",
  payment: "Success",
  amount: 5,
  hash: hash(1),
  confirmed: true,
  key: "private-payment-key",
  preimage: "private-preimage",
} as const;
const sponsor = {
  id: roomId,
  name: "Midnight",
  mode: "sponsor",
  sponsoredChannel: null,
  status: "paid",
  outcome: "paid",
  paidCKB: 5,
  amount: 5,
  goal: 1,
  reason: "",
  startedAt: created,
  trace: ["Cue", "Scene"],
  sponsor: "Café",
  receipts: [receipt],
  winMs: 10000,
  observedMs: 7500,
  obsMs: 9000,
  streamMs: 7500,
  requireObs: true,
  trackTitle: null,
  audioMs: null,
  sponsorBrowser: "private-browser",
  token: "private-token",
  banner: { placement: "lower", asset: "c".repeat(64), note: "private-note" },
};

function read(fn: (path: string) => unknown): CallApi {
  return async <T>(path: string, body?: unknown) => {
    assert.equal(body, undefined);
    return fn(path) as T;
  };
}

test("History filters use reconciled results and search hashes without disclosing them", async () => {
  const review = await reportOps.list_round_history.review(
    { handle, outcome: "unverified", query: hash(1) },
    read((path) => {
      assert.equal(path, "history");
      return [sponsor, { ...sponsor, outcome: "unverified", paidCKB: null }];
    }),
  );
  const data = await review.run();
  assert.deepEqual(data.rounds, [
    {
      roomId,
      name: sponsor.name,
      startedAt: created,
      mode: "sponsor",
      sponsor: "Café",
      trackTitle: null,
      outcome: "unverified",
      paidCKB: null,
    },
  ]);
  assert.doesNotMatch(JSON.stringify(data), /private-|0x0/);
});

test("Pudge reports keep their historical network and mixed round lists mark both networks", async () => {
  const pudge = {
    ...sponsor,
    fiberNetwork: "pudge",
    receipts: [{ ...receipt, external: true, payment: null }],
  };
  const approval = await reportOps.get_sponsor_proof.review(
    choice,
    read((path) => (path === "inbox" ? [] : pudge)),
  );
  assert.partialDeepStrictEqual((await approval.run()).report, {
    network: "CKB testnet Pudge",
  });
  assert.match(JSON.stringify(approval.facts), /Pudge/);
  const history = await reportOps.list_round_history.review(
    { handle },
    read(() => [sponsor, { ...pudge, id: crypto.randomUUID() }]),
  );
  assert.partialDeepStrictEqual(await history.run(), {
    network: "mixed",
    rounds: [
      { network: "local Fiber devnet" },
      { network: "CKB testnet Pudge" },
    ],
  });
});

test("the round report checks played effects separately from the finale", async () => {
  const reading = {
    kind: "mask",
    stageId: "cat",
    requiredMs: 3000,
    observedMs: 2999,
  };
  const action = await reportOps.get_round_report.review(
    choice,
    read(() => ({
      ...sponsor,
      effects: [{ ...reading, actor: "private-actor" }],
    })),
  );
  const result = await action.run();
  assert.partialDeepStrictEqual(result.report, {
    effects: [reading],
    threshold: { effectsMet: false, visibilityMet: true },
  });
  assert.doesNotMatch(JSON.stringify(result), /private-/);
});

test("MCP sponsor reports expose only the independent banner duration, with its own 75% check", async () => {
  for (const witnessMs of [null, 0, 7499, 7500]) {
    const approval = await reportOps.get_sponsor_proof.review(
      choice,
      read((path) =>
        path === "inbox"
          ? []
          : {
              ...sponsor,
              requireWitness: true,
              witnessMs,
              witnessClock: { at: 123 },
              witnessSource: "private-feed",
            },
      ),
    );
    const data = await approval.run();
    assert.partialDeepStrictEqual(data.report, {
      witnessMs,
      threshold: {
        requireWitness: true,
        witnessMet: witnessMs === null ? null : witnessMs === 7500,
        streamMet: true,
        visibilityMet: true,
        requiredMs: 7500,
      },
    });
    assert.match(JSON.stringify(approval.facts), /Banner in operator feed/);
    assert.match(JSON.stringify(data.report), /separate video feed/);
    assert.doesNotMatch(
      JSON.stringify(data),
      /private-|witnessClock|witnessSource/,
    );
  }
});

test("A room marked paid with unverified receipts has no confirmed total", async () => {
  const approval = await reportOps.get_round_report.review(
    choice,
    read(() => ({
      ...sponsor,
      outcome: "unverified",
      paidCKB: null,
      receipts: [{ ...receipt, confirmed: false }],
      winMs: null,
      observedMs: null,
      streamMs: null,
    })),
  );
  assert.match(JSON.stringify(approval.facts), /Unverified/);
  const result = await approval.run();
  assert.partialDeepStrictEqual(result.report, {
    status: "paid",
    outcome: "unverified",
    paidCKB: null,
    receipts: [{ confirmed: false }],
    threshold: { requiredMs: null, visibilityMet: null, streamMet: null },
  });
});

test("Sponsor proof shows 75% checks and timing, excludes the note and only returns reviewed data", async () => {
  const paths: string[] = [];
  const row = structuredClone(sponsor);
  const review = await reportOps.get_sponsor_proof.review(
    choice,
    read((path) => {
      paths.push(path);
      if (path !== "inbox") return row;
      return [
        {
          handle,
          roomId,
          created,
          status: "accepted",
          id: "private-ticket",
          input: { kind: "sponsor", message: "private-note" },
          report: { firstVisibleAt: created, seconds: 10, actor: "private-id" },
        },
      ];
    }),
  );
  assert.equal(review.image, "/api/media/" + sponsor.banner.asset);
  assert.match(JSON.stringify(review.facts), /7500 ms/);
  row.sponsor = "private-edit";
  const result = await review.run();
  assert.deepEqual(paths, [`history/${roomId}`, "inbox"]);
  assert.doesNotMatch(JSON.stringify([review, result]), /private-|trace/);
  assert.ok(result.report && typeof result.report === "object");
  assert.partialDeepStrictEqual(result.report, {
    request: { firstVisibleAt: created, bookedSeconds: 10 },
    threshold: {
      percent: 75,
      requiredMs: 7500,
      streamMet: true,
      visibilityMet: true,
    },
    paidCKB: 5,
    sponsor: "Café",
    receipts: [{ confirmed: true, hash: hash(1) }],
  });
  assert.match(JSON.stringify(result.report), /cannot verify/);
});

test("The exact browser, channel, mode and round are required", async () => {
  const guest = reportOps.get_backed_round_report;
  assert.equal(guest.role, "guest");
  await assert.rejects(
    guest.review(
      choice,
      read(() => sponsor),
    ),
    /browser/,
  );
  for (const mismatch of [
    { id: crypto.randomUUID() },
    { sponsoredChannel: "other" },
  ]) {
    await assert.rejects(
      reportOps.get_round_report.review(
        choice,
        read(() => ({ ...sponsor, ...mismatch })),
      ),
      /match/,
    );
  }
  await assert.rejects(
    reportOps.get_sponsor_proof.review(
      choice,
      read(() => ({ ...sponsor, mode: "free" })),
    ),
    /sponsor round/,
  );
  const review = await guest.review(
    choice,
    read((path) => {
      assert.equal(path, `history/${roomId}`);
      return {
        ...sponsor,
        sponsoredChannel: handle,
        streamMs: 7499,
        observedMs: 0,
        trackTitle: "Ambient",
        audioMs: null,
        status: "cancelled",
        outcome: "cancelled",
        paidCKB: 0,
        receipts: [],
      };
    }),
  );
  const result = await review.run();
  assert.partialDeepStrictEqual(result.report, {
    observedMs: 0,
    streamMs: 7499,
    audioMs: null,
    paidCKB: 0,
    threshold: { visibilityMet: false, streamMet: false, audioMet: null },
    trace: sponsor.trace,
  });
  assert.doesNotMatch(JSON.stringify(result), /private-/);
});

const filters = { source: "sponsor", status: "all", days: "7" } as const;
function entry(n: number): StatementEntry {
  return {
    ...receipt,
    source: "sponsor",
    reference: roomId,
    hash: hash(n),
    created,
    title: '  =SUM(2, "3")',
    dedicatedRecipient: n === 1,
  };
}
const nil = { count: 0, amount: 0 };
function statement(
  rows: StatementEntry[],
  offset: number,
  limit: number,
): Statement {
  const count = rows.length;
  const paid = { count, amount: 5 * count };
  const entries = rows.slice(offset, offset + limit);
  return {
    handle,
    entries,
    nextCursor: offset + limit < count ? entries.at(-1)!.hash : null,
    totals: { paid, cancelled: nil, held: nil, pending: nil, error: nil },
    confirmed: { sponsor: paid, crowd: nil, catalog: nil },
  };
}

test("Statement pages preserve source totals and filter scope and reject an unconfirmed paid row", async () => {
  const rows = [entry(1), entry(2)];
  const selection = { handle, ...filters, limit: 1, cursor: hash(1) };
  const review = await reportOps.get_payment_statement.review(
    selection,
    read((path) => {
      assert.equal(
        path,
        `statement?source=sponsor&status=all&days=7&limit=1&cursor=${hash(1)}`,
      );
      return statement(rows, 1, 1);
    }),
  );
  const data = await review.run();
  assert.partialDeepStrictEqual(data, {
    matchingRecords: 2,
    nextCursor: null,
    totals: { paid: { amount: 10 } },
    entries: [{ reference: roomId, hash: hash(2) }],
  });
  assert.doesNotMatch(JSON.stringify(data), /private-/);
  rows[1].invoice = "Open";
  await assert.rejects(
    reportOps.get_payment_statement.review(
      selection,
      read(() => statement(rows, 1, 1)),
    ),
    /selection/,
  );
  assert.throws(() =>
    reportOps.get_payment_statement.schema.parse({
      handle,
      token: "private-token",
    }),
  );
  assert.throws(() =>
    reportOps.export_statement_csv.schema.parse({ handle, days: "8" }),
  );
});

test("external viewer receipts use the recipient invoice and never expose the invoice address", async () => {
  const row = {
    ...entry(1),
    external: true as const,
    payment: null,
    address: "private-invoice",
  };
  const api = read(() => statement([row], 0, 1));
  const data = await (
    await reportOps.get_payment_statement.review({ handle }, api)
  ).run();
  assert.partialDeepStrictEqual(data, {
    entries: [{ external: true, invoice: "Paid", payment: null }],
  });
  const csv = await (
    await reportOps.export_statement_csv.review({ handle }, api)
  ).run();
  assert.match(String(csv.csv), /Receiver only/);
  const review = await reportOps.get_round_report.review(
    choice,
    read(() => ({ ...sponsor, receipts: [{ ...row, confirmed: true }] })),
  );
  const result = await review.run();
  assert.partialDeepStrictEqual(result.report, {
    receipts: [{ external: true, confirmed: true, payment: null }],
  });
  assert.doesNotMatch(JSON.stringify([review, result, data, csv]), /private-/);
  for (const bad of [
    { ...row, external: undefined },
    { ...row, invoice: "Open" },
    { ...row, payment: "Failed" },
    { ...row, source: "catalog" as const },
  ]) {
    await assert.rejects(
      reportOps.get_payment_statement.review(
        { handle },
        read(() => statement([bad], 0, 1)),
      ),
      /selection/,
    );
  }
});

test("mixed statements expose separate totals and label each CSV and JSON row", async () => {
  const first = entry(1);
  const second = {
    ...entry(2),
    external: true as const,
    payment: null,
    fiberNetwork: "pudge" as const,
  };
  const base = statement([first], 0, 1);
  const additionalNetwork = {
    fiberNetwork: "pudge" as const,
    totals: base.totals,
    confirmed: base.confirmed,
  };
  const mixed = { ...base, additionalNetwork, entries: [first, second] };
  const api = read(() => mixed);
  const json = await reportOps.get_payment_statement.review({ handle }, api);
  const result = await json.run();
  assert.partialDeepStrictEqual(result, {
    network: "mixed",
    matchingRecords: 2,
    networks: [
      { network: "local Fiber devnet", totals: { paid: { amount: 5 } } },
      { network: "CKB testnet Pudge", totals: { paid: { amount: 5 } } },
    ],
    entries: [
      { network: "local Fiber devnet" },
      { network: "CKB testnet Pudge" },
    ],
  });
  assert.equal(result.totals, undefined);
  assert.match(JSON.stringify(json.facts), /Pudge/);
  const csv = await (
    await reportOps.export_statement_csv.review({ handle }, api)
  ).run();
  const rows = parse<Record<string, string>>(String(csv.csv), {
    columns: true,
    bom: true,
  });
  assert.deepEqual(
    rows.map((row) => row.Network),
    ["local Fiber devnet", "CKB testnet Pudge"],
  );
  const only = await reportOps.get_payment_statement.review(
    { handle, network: "pudge" },
    read((path) => {
      assert.match(path, /network=pudge/);
      return { ...base, ...additionalNetwork, entries: [second] };
    }),
  );
  assert.partialDeepStrictEqual(await only.run(), {
    network: "CKB testnet Pudge",
    matchingRecords: 1,
  });
  await assert.rejects(
    reportOps.get_payment_statement.review({ handle, network: "pudge" }, api),
    /selection/,
  );
  await assert.rejects(
    reportOps.get_payment_statement.review(
      { handle },
      read(() => ({ ...base, entries: [second] })),
    ),
    /selection/,
  );
  assert.throws(() =>
    reportOps.export_statement_csv.schema.parse({ handle, network: "mainnet" }),
  );
});

test("CSV follows cursors and matches Studio export, including formula escaping and per-reservation routing", async (t) => {
  const rows = [entry(1), entry(2)];
  const pages = [statement(rows, 0, 1), statement(rows, 1, 1)];
  const paths: string[] = [];
  const review = await reportOps.export_statement_csv.review(
    { handle, ...filters },
    read((path) => {
      paths.push(path);
      return pages[paths.length - 1];
    }),
  );
  const result = await review.run();
  const url = "statement?source=sponsor&status=all&days=7&limit=100";
  assert.deepEqual(paths, [url, url + "&cursor=" + hash(1)]);
  assert.doesNotMatch(JSON.stringify(result), /private-/);
  t.mock.method(globalThis, "fetch", async (path: string) =>
    Response.json(pages[Number(path.includes("cursor"))]),
  );
  const csv = await statementCsv(
    pages[0],
    filters,
    new AbortController().signal,
    () => {},
  );
  assert.equal(result.csv, csv);
  const parsed = parse<Record<string, string>>(csv, {
    columns: true,
    bom: true,
  });
  assert.equal(parsed[0].Title, "'" + rows[0].title);
  assert.equal(parsed[0]["Recipient node"], "Dedicated channel node");
  assert.equal(parsed[1]["Recipient node"], "Shared node");
  assert.equal(result.nextCursor, null);
});

test("CSV rejects changed totals, switched channels, repeated rows and incomplete pages before approval", async () => {
  const rows = [entry(1), entry(2)];
  const first = statement(rows, 0, 1);
  const last = statement(rows, 1, 1);
  for (const bad of [
    statement([...rows, entry(3)], 1, 1),
    { ...last, handle: "other" },
    { ...last, entries: [rows[0]] },
    { ...last, entries: [] },
  ]) {
    await assert.rejects(
      reportOps.export_statement_csv.review(
        { handle },
        read((path) => (path.includes("cursor") ? bad : first)),
      ),
      /changed|selection/,
    );
  }
});

test("Large CSV results resume after the last whole line and stay below 120 KiB", async () => {
  const rows = Array.from({ length: 600 }, (_, i) => ({
    ...entry(i + 1),
    title: "🌕".repeat(23),
  }));
  const api = read((path) => {
    const after = new URL(path, "http://localhost").searchParams.get("cursor");
    return statement(rows, after ? Number(after) : 0, 100);
  });
  const hashes: string[] = [];
  let cursor: string | undefined;
  let parts = 0;
  do {
    const review = await reportOps.export_statement_csv.review(
      { handle, cursor },
      api,
    );
    const result = await review.run();
    assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 120 * 1024);
    const parsed = parse<Record<string, string>>(String(result.csv), {
      columns: true,
      bom: true,
    });
    hashes.push(...parsed.map((row) => row["Payment hash"]));
    cursor = result.nextCursor ? String(result.nextCursor) : undefined;
    if (cursor) assert.equal(cursor, hashes.at(-1));
    parts++;
    assert.ok(parts <= 5);
  } while (cursor);
  assert.ok(parts > 1);
  assert.deepEqual(
    hashes,
    rows.map((row) => row.hash),
  );
});
