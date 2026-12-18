import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { invoice, observe, payment, send } from "../server/fiber.ts";

const hash = "0x" + "12".repeat(32);
const other = "0x" + "34".repeat(32);
const bill = {
  invoice_address: "fibd1test",
  status: "Received",
  invoice: {
    currency: "Fibd",
    amount: "0x5f5e100",
    data: {
      payment_hash: hash,
      timestamp: "0x1000",
      attrs: [{ hash_algorithm: "sha256" }, { expiry_time: "0xe10" }],
    },
  },
};
const pay = { payment_hash: hash, status: "Inflight" };

function fakeNodes(t: TestContext, reply: (method: string) => object) {
  const methods: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, init?: RequestInit) => {
      const { method, id } = JSON.parse(String(init?.body));
      methods.push(method);
      return Response.json({ jsonrpc: "2.0", id, ...reply(method) });
    },
  );
  return methods;
}

test("a conflicting not-found reply never becomes permission to recreate an invoice or send again", async (t) => {
  let conflict = "get_payment";
  const methods = fakeNodes(t, (method) => {
    const message =
      method === "get_payment"
        ? "InvalidParameter: Payment session not found"
        : "invoice not found";
    return {
      result: method === "get_payment" ? pay : bill,
      ...(method === conflict && { error: { code: -32602, message } }),
    };
  });
  await assert.rejects(observe(hash), { code: "invalid_response" });
  conflict = "get_invoice";
  await assert.rejects(observe(hash), { code: "invalid_response" });
  conflict = "";
  assert.deepEqual(await observe(hash), { bill, pay });
  assert.equal(methods.length, 6);
  assert.ok(methods.every((m) => m === "get_payment" || m === "get_invoice"));
});

test("only explicit, unambiguous not-found replies count as absent", async (t) => {
  let ambiguous = true;
  fakeNodes(t, (method) => ({
    error: {
      message:
        method === "get_payment"
          ? "InvalidParameter: Payment session not found"
          : "invoice not found",
    },
    ...(ambiguous && { result: null }),
  }));
  await assert.rejects(observe(hash), { code: "invalid_response" });
  ambiguous = false;
  assert.deepEqual(await observe(hash), { bill: null, pay: null });
});

test("single reads and paired reconciliation reject responses from a different reservation", async (t) => {
  const payer = { ...pay };
  fakeNodes(t, (method) => ({
    result: method === "get_payment" ? payer : bill,
  }));
  await assert.rejects(invoice(other), { code: "invoice_mismatch" });
  await assert.rejects(payment(other), { code: "state_conflict" });
  assert.deepEqual(await observe(hash), { bill, pay });
  payer.payment_hash = other;
  await assert.rejects(observe(other), { code: "invoice_mismatch" });
  await assert.rejects(observe(hash), { code: "state_conflict" });
});

test("a lost send acknowledgement can be reconciled by reading both nodes without another transfer", async (t) => {
  const methods = fakeNodes(t, (method) => {
    if (method === "send_payment") throw Error("lost acknowledgement");
    return { result: method === "get_payment" ? pay : bill };
  });
  await assert.rejects(send(bill.invoice_address), { code: "node_offline" });
  assert.deepEqual(await observe(hash), { bill, pay });
  assert.deepEqual(methods, ["send_payment", "get_invoice", "get_payment"]);
});
