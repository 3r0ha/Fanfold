import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { checkPlacements } from "../check-placements.ts";
import evidence from "../docs/fiber-placements.json" with { type: "json" };
import pins from "../shared/devnet.json" with { type: "json" };
import { validatePlacementRuns } from "../shared/placementRuns.ts";

const [cancelled, paid] = evidence.runs;

test("offline comparison needs no nodes and makes no live verification claim", async (t) => {
  const request = t.mock.method(globalThis, "fetch", () => {
    throw Error("Unexpected RPC");
  });
  assert.deepEqual(validatePlacementRuns(evidence), evidence);
  const report = await checkPlacements();
  assert.match(report, /Offline check passed/);
  assert.match(report, /Synthetic/);
  for (const run of evidence.runs) assert.ok(report.includes(run.hash));
  assert.equal(request.mock.callCount(), 0);
});

test("the banner alone fails the first placement and all three clocks pass the second", () => {
  const atMinimum = {
    observedMs: 3750,
    streamMs: 3750,
    witnessMs: 3750,
  };
  validatePlacementRuns({
    ...evidence,
    runs: [cancelled, { ...paid, ...atMinimum }],
  });
  for (const patch of [
    { observedMs: 3749 },
    { streamMs: 3749 },
    { witnessMs: 3749 },
    { witnessMs: undefined },
    { witnessMs: 5001 },
    { witnessMs: 4000.5 },
    { observedMs: 3999, streamMs: 4000 },
  ])
    assert.throws(() =>
      validatePlacementRuns({
        ...evidence,
        runs: [cancelled, { ...paid, ...patch }],
      }),
    );
  for (const patch of [{ witnessMs: 1 }, { streamMs: 0 }, { observedMs: 0 }])
    assert.throws(() =>
      validatePlacementRuns({
        ...evidence,
        runs: [{ ...cancelled, ...patch }, paid],
      }),
    );
});

test("reject altered terms, duplicate invoices, missing disclosures and extra fields", () => {
  for (const patch of [
    { amount: 2 },
    { network: "CKB testnet Pudge" },
    { currency: "Fibt" },
    { durationMs: 4999 },
    { requiredMs: 3749 },
    { simulation: "Verified audience" },
    { runs: [cancelled] },
    { runs: [paid, cancelled] },
    { runs: [cancelled, paid, paid] },
    { cookie: "extra" },
  ])
    assert.throws(() => validatePlacementRuns({ ...evidence, ...patch }));
  for (const patch of [
    { hash: cancelled.hash },
    { hash: paid.hash.slice(1) },
    { createdAt: cancelled.createdAt },
    { createdAt: "invalid" },
    { heldInvoice: "Open" },
    { heldPayment: "Failed" },
    { invoice: "Cancelled" },
    { payment: "Failed" },
    { status: "cancelled" },
    { address: "extra" },
  ])
    assert.throws(() =>
      validatePlacementRuns({
        ...evidence,
        runs: [cancelled, { ...paid, ...patch }],
      }),
    );
});

test("optional read-only check matches the original nodes, invoice times and outcomes", async (t) => {
  const calls: string[] = [];
  let modified = "";
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const { id, method, params } = JSON.parse(String(init.body));
    const receiver = url === "http://127.0.0.1:18222";
    assert.ok(receiver || url === "http://127.0.0.1:18221");
    assert.equal(init.redirect, "error");
    calls.push(method);
    const reply = (result: unknown) =>
      Response.json({ id, jsonrpc: "2.0", result });
    if (method === "node_info")
      return reply({
        version: pins.version,
        chain_hash: pins.chain,
        pubkey: receiver && modified !== "node" ? pins.recipient : pins.payer,
      });
    const run = evidence.runs.find((r) => r.hash === params[0].payment_hash);
    assert(run);
    if (!receiver) {
      assert.equal(method, "get_payment");
      return reply({
        payment_hash: run.hash,
        status: modified === "payment" ? "Inflight" : run.payment,
      });
    }
    assert.equal(method, "get_invoice");
    return reply({
      status: modified === "invoice" ? "Received" : run.invoice,
      invoice_address: "fibd-test",
      invoice: {
        currency: evidence.currency,
        amount: modified === "amount" ? "0x5f5e101" : "0x5f5e100",
        data: {
          payment_hash: run.hash,
          timestamp:
            "0x" +
            (Date.parse(run.createdAt) + Number(modified === "time")).toString(
              16,
            ),
          attrs: [{ hash_algorithm: "sha256" }, { expiry_time: "0xe10" }],
        },
      },
    });
  });
  assert.match(await checkPlacements(true), /original Fiber nodes confirm/);
  assert.deepEqual(calls, [
    "node_info",
    "node_info",
    "get_invoice",
    "get_payment",
    "get_invoice",
    "get_payment",
  ]);
  for (modified of ["time", "amount", "payment", "invoice"])
    await assert.rejects(checkPlacements(true), { code: "invoice_mismatch" });
  modified = "node";
  await assert.rejects(checkPlacements(true), { code: "state_conflict" });
});

test("offline checks ignore operator settings and node checks reject rerouting", () => {
  const run = (args: string[], extra: NodeJS.ProcessEnv) =>
    spawnSync(process.execPath, ["live/check-placements.ts", ...args], {
      encoding: "utf8",
      env: { ...process.env, ...extra },
    });
  const pudge = { FANFOLD_FIBER_NETWORK: "pudge" };
  assert.equal(run([], pudge).status, 0);
  assert.match(run(["--nodes"], pudge).stderr, /original local devnet/);
  assert.match(run(["--nodes"], { FIBER_PAYER_PORT: "1" }).stderr, /18221/);
  assert.equal(run(["--node"], {}).status, 1);
});
