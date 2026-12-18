import { strict as assert } from "node:assert";
import { test, type TestContext } from "node:test";
import pins from "../shared/devnet.json" with { type: "json" };
import { dryRunRoute, FiberError, ports } from "../server/fiber.ts";
import { checkRoute, routeFailure, routeOptions } from "../check-route.ts";

type Frame = {
  method: string;
  params: Record<string, unknown>[];
  port: number;
};
const payer = { version: "0.10.1", chain_hash: pins.chain, pubkey: pins.payer };
const receiver = { ...payer, pubkey: pins.recipient };

function fakeNodes(t: TestContext) {
  const calls: Frame[] = [];
  const fixture = {
    calls,
    payer: { ...payer },
    receiver: { ...receiver },
    quote: { fee: "0x0" } as Record<string, unknown>,
    reject: false,
  };
  t.mock.method(
    globalThis,
    "fetch",
    async (url: unknown, init?: RequestInit) => {
      const port = Number(new URL(String(url)).port);
      const { id, method, params } = JSON.parse(String(init?.body));
      calls.push({ method, params, port });
      const ok = (result: unknown) =>
        Response.json({ id, jsonrpc: "2.0", result });
      if (method === "node_info")
        return ok(port === ports[1] ? fixture.payer : fixture.receiver);
      if (method !== "send_payment" || params[0].dry_run !== true)
        throw Error("Unexpected RPC");
      if (fixture.reject)
        return Response.json({
          id,
          jsonrpc: "2.0",
          error: { message: "private node detail" },
        });
      return ok({
        payment_hash: params[0].payment_hash,
        status: "Created",
        ...fixture.quote,
      });
    },
  );
  return fixture;
}

test("the operator can check a default 1 CKB route or name an exact amount and channel", () => {
  assert.deepEqual(routeOptions([]), { amount: 1, handle: undefined });
  assert.deepEqual(routeOptions(["--channel", "@Radio", "--amount", "100"]), {
    amount: 100,
    handle: "radio",
  });
  assert.equal(routeOptions(["-h"]), null);
  for (const amount of ["-1", "0", "1.5", "101", "1e2"])
    assert.throws(() => routeOptions(["--amount", amount]));
  for (const args of [
    ["--channel", "demo"],
    ["--channel", "?"],
    ["--send"],
    ["--dry-run=false"],
  ])
    assert.throws(() => routeOptions(args));
});

test("preflight pins both nodes, requests exactly one native CKB dry run and reports a single shannon", async (t) => {
  const nodes = fakeNodes(t);
  nodes.quote = { fee: "0x1", payment_preimage: null, failed_error: null };
  const report = await checkRoute();
  assert.match(report, /shared node/);
  assert.match(report, /0\.00000001 test CKB/);
  assert.match(report, /1\.00000001 test CKB/);
  assert.match(report, /Dry run only/);
  assert.deepEqual(
    nodes.calls.map((c) => [c.method, c.port]),
    [
      ["node_info", ports[1]],
      ["node_info", ports[2]],
      ["send_payment", ports[1]],
    ],
  );
  const params = nodes.calls[2].params;
  const hash = params[0].payment_hash;
  assert.match(String(hash), /^0x[0-9a-f]{64}$/);
  assert.deepEqual(params, [
    {
      target_pubkey: pins.recipient,
      amount: "0x5f5e100",
      payment_hash: hash,
      keysend: false,
      dry_run: true,
    },
  ]);
});

test("wrong node, chain, unsupported versions and invalid amounts never reach send_payment", async (t) => {
  const nodes = fakeNodes(t);
  nodes.receiver.version = "0.9.9";
  await assert.rejects(checkRoute(), (err) =>
    /0\.10\.1/.test(routeFailure(err)),
  );
  nodes.receiver = { ...receiver, pubkey: payer.pubkey };
  await assert.rejects(checkRoute(), { code: "state_conflict" });
  nodes.receiver = { ...receiver, chain_hash: "0x" + "ac".repeat(32) };
  await assert.rejects(checkRoute(), { code: "state_conflict" });
  for (const amount of [0, 0.1, NaN, Infinity, 101])
    await assert.rejects(dryRunRoute({ payer, receiver }, amount), {
      code: "state_conflict",
    });
  assert.ok(nodes.calls.every((frame) => frame.method === "node_info"));
});

test("the fee stays exact in shannons and each rehearsal uses its own throwaway hash", async (t) => {
  const nodes = fakeNodes(t);
  assert.equal(await dryRunRoute({ payer, receiver }, 1), 0n);
  nodes.quote.fee = "0x20000000000001";
  assert.equal(await dryRunRoute({ payer, receiver }, 100), 9007199254740993n);
  assert.equal(nodes.calls[1].params[0].amount, "0x2540be400");
  assert.notEqual(
    nodes.calls[0].params[0].payment_hash,
    nodes.calls[1].params[0].payment_hash,
  );
});

test("missing fees, mismatched hashes and uncertain replies fail closed without a fallback send", async (t) => {
  const nodes = fakeNodes(t);
  const bad = [
    {},
    { fee: 0 },
    { fee: "0x" },
    { fee: "0x" + "1".repeat(33) },
    { fee: "0x1", status: "Success" },
    { fee: "0x1", status: "Inflight" },
    { fee: "0x1", failed_error: "failed" },
    { fee: "0x1", payment_hash: "0x" + "00".repeat(32) },
    { fee: "0x1", payment_preimage: "should not exist" },
  ];
  for (const quote of bad) {
    nodes.quote = quote;
    await assert.rejects(dryRunRoute({ payer, receiver }, 1), FiberError);
  }
  nodes.reject = true;
  await assert.rejects(dryRunRoute({ payer, receiver }, 1), (error) => {
    assert.match(routeFailure(error), /channel readiness/);
    assert.doesNotMatch(routeFailure(error), /private node detail/);
    return true;
  });
  assert.equal(nodes.calls.length, bad.length + 1);
  assert.ok(
    nodes.calls.every(
      (c) => c.method === "send_payment" && c.params[0].dry_run === true,
    ),
  );
});
