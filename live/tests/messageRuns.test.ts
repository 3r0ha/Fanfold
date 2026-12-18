import assert from "node:assert/strict";
import { test } from "node:test";
import { checkReceipts, receiptFailure } from "../check-receipts.ts";
import evidence from "../docs/message-runs.json" with { type: "json" };
import { FiberError, ports } from "../server/fiber.ts";
import pins from "../shared/devnet.json" with { type: "json" };
import { validateMessageRuns } from "../shared/messageRuns.ts";

const [cancelled, paid] = evidence.runs;

test("the saved OBS runs fall on opposite sides of the 75% threshold", () => {
  const record = validateMessageRuns(evidence);
  assert.deepEqual(record, evidence);
  assert.equal(record.requiredMs, record.durationMs * 0.75);
  const boundary = { observedMs: 22_500, obsMs: 22_500 };
  validateMessageRuns({
    ...evidence,
    runs: [cancelled, { ...paid, ...boundary }],
  });
  assert.throws(() =>
    validateMessageRuns({
      ...evidence,
      runs: [{ ...cancelled, ...boundary }, paid],
    }),
  );
});

test("reject altered terms, duplicate identifiers and inconsistent measurements or receipts", () => {
  for (const patch of [
    { network: "other" },
    { currency: "Fib" },
    { amount: 2 },
    { durationMs: 31_000 },
    { requiredMs: 22_000 },
    { runs: [paid] },
    { runs: [paid, cancelled] },
    { runs: [cancelled, paid, paid] },
  ])
    assert.throws(() => validateMessageRuns({ ...evidence, ...patch }));
  for (const patch of [
    { id: cancelled.id },
    { id: "invalid" },
    { hash: cancelled.hash },
    { hash: paid.hash.slice(0, -1) },
    { createdAt: cancelled.createdAt },
    { observedMs: 30_001 },
    { observedMs: 22_499, obsMs: 22_499 },
    { obsMs: paid.observedMs + 1 },
    { obsMs: 22_499 },
    { streamMs: 1 },
    { obsAudio: "preparing" },
    { invoice: "Cancelled" },
    { payment: "Failed" },
    { status: "cancelled" },
    { extra: true },
  ]) {
    assert.throws(() =>
      validateMessageRuns({
        ...evidence,
        runs: [cancelled, { ...paid, ...patch }],
      }),
    );
  }
});

test("read only the two node identities and both sides of each saved receipt", async (t) => {
  const calls: string[] = [];
  let amount = "0x5f5e100";
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const { id, method, params } = JSON.parse(String(init.body));
    const port = Number(new URL(url).port);
    calls.push(method);
    const reply = (result: unknown) =>
      Response.json({ id, jsonrpc: "2.0", result });
    if (method === "node_info")
      return reply({
        version: pins.version,
        chain_hash: pins.chain,
        pubkey: port === ports[1] ? pins.payer : pins.recipient,
      });
    const run = evidence.runs.find((r) => r.hash === params[0].payment_hash);
    assert(run);
    if (method === "get_payment") {
      assert.equal(port, ports[1]);
      return reply({ payment_hash: run.hash, status: run.payment });
    }
    assert.equal(method, "get_invoice");
    assert.equal(port, ports[2]);
    return reply({
      status: run.invoice,
      invoice_address: "fibd-test",
      invoice: {
        currency: evidence.currency,
        amount,
        data: {
          payment_hash: run.hash,
          timestamp: "0x1",
          attrs: [{ hash_algorithm: "sha256" }, { expiry_time: "0xe10" }],
        },
      },
    });
  });
  const report = await checkReceipts();
  for (const run of evidence.runs) assert(report.includes(run.hash));
  assert.deepEqual(calls, [
    "node_info",
    "node_info",
    "get_invoice",
    "get_payment",
    "get_invoice",
    "get_payment",
  ]);
  amount = "0x5f5e101";
  await assert.rejects(checkReceipts(), { code: "invoice_mismatch" });
});

test("a different devnet or absent receipt explains why original node data is needed", () => {
  for (const issue of [
    "state_conflict",
    "invoice_missing",
    "payment_unknown",
  ] as const)
    assert.match(
      receiptFailure(new FiberError(issue)),
      /New nodes do not contain the old receipts/,
    );
});
