import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Worker, workerData } from "node:worker_threads";
import devnet from "../shared/devnet.json" with { type: "json" };

// Keep the known Pudge hash independent of the production constant.
const pins = {
  network: "CKB testnet Pudge",
  chain: "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606",
  recipient: devnet.recipient,
  version: "0.10.1",
};
const config = {
  FANFOLD_FIBER_NETWORK: "pudge",
  FANFOLD_ORIGIN: "https://studio.example.org",
  FANFOLD_PARTNER_SANDBOX: "on",
  FANFOLD_SANDBOX_ACCOUNTS: "alice,bob",
  FANFOLD_VIEWER_PAYER: "external",
  FANFOLD_PAYMENTS: "off",
};

async function exerciseReceiver(previousPin: string) {
  const fiber = await import("../server/fiber.ts");
  const routing = await import("../server/recipients.ts");
  const { partnerPayments } = await import("../server/partnerSandbox.ts");
  assert(partnerPayments("alice", "bob"));
  assert(!partnerPayments("eve", "bob"));
  assert.equal(fiber.invoiceCurrency, "Fibt");
  const binding = routing.bindRecipient("bob", true);
  assert.notEqual(binding.route_pin, previousPin);

  const hash = "0x" + "17".repeat(32);
  const node = {
    pubkey: pins.recipient,
    version: pins.version,
    chain_hash: pins.chain,
  };
  const result = {
    invoice_address: "fibt1test",
    status: "Open",
    invoice: {
      amount: "0x5f5e100",
      currency: "Fibt",
      data: {
        payment_hash: hash,
        timestamp: "0x1000",
        attrs: [{ hash_algorithm: "sha256" }, { expiry_time: "0xe10" }],
      },
    },
  };
  const calls: string[] = [];
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "http://127.0.0.1:18222");
    const { method, params } = JSON.parse(String(init?.body));
    if (method === "new_invoice") assert.equal(params[0].currency, "Fibt");
    calls.push(method);
    return Response.json({
      id: 1,
      jsonrpc: "2.0",
      result: method === "node_info" ? node : result,
    });
  };
  const conflict = { code: "state_conflict" };
  await assert.rejects(
    routing.assertExternalReceiver({ ...binding, route_pin: previousPin }),
    conflict,
  );
  await assert.rejects(routing.assertDevnet(binding), conflict);
  await assert.rejects(fiber.rpc(1, "node_info"), conflict);
  await assert.rejects(fiber.rpc({ port: 18221 }, "node_info"), conflict);
  await assert.rejects(fiber.rpc(2, "send_payment"), conflict);
  await assert.rejects(fiber.send("fibt1test"), conflict);
  await assert.rejects(fiber.rpc(2, "new_invoice", [{ currency: "Fibd" }]), {
    code: "invoice_mismatch",
  });
  assert.deepEqual(calls, []);
  const receiver = await routing.assertExternalReceiver(binding);
  await fiber.rpc(receiver, "new_invoice", [
    { currency: fiber.invoiceCurrency, payment_hash: hash },
  ]);
  const bill = await fiber.invoice(hash, receiver);
  assert(fiber.validateInvoice(bill, hash, 1) instanceof Date);
  assert.deepEqual(calls, ["node_info", "new_invoice", "get_invoice"]);
  result.invoice.currency = "Fibd";
  await assert.rejects(fiber.invoice(hash), { code: "invalid_response" });
  result.invoice.currency = "Fibb";
  await assert.rejects(fiber.invoice(hash), { code: "invalid_response" });
  result.invoice.currency = "Fibt";
  result.invoice_address = "fibd1test";
  await assert.rejects(fiber.invoice(hash), { code: "invalid_response" });
  for (const change of [
    { version: "0.9.9" },
    { pubkey: devnet.payer },
    { chain_hash: devnet.chain },
  ]) {
    Object.assign(
      node,
      { pubkey: pins.recipient, version: pins.version, chain_hash: pins.chain },
      change,
    );
    await assert.rejects(routing.assertExternalReceiver(binding), conflict);
  }
  process.env.FANFOLD_PARTNER_SANDBOX = "off";
  assert.throws(
    () => partnerPayments("alice", "bob"),
    /FANFOLD_PARTNER_SANDBOX/,
  );
}

if (workerData) {
  if (workerData.previousPin) await exerciseReceiver(workerData.previousPin);
  else
    await assert.rejects(import("../server/recipients.ts"), /Pudge|FANFOLD_/);
} else
  test("Pudge accepts only an external pilot, pinned testnet receiver and Fibt invoices", async (t) => {
    const root = mkdtempSync(join(tmpdir(), "fanfold-pudge-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const path = join(root, "pins.json");
    const { bindRecipient } = await import("../server/recipients.ts");
    const previousPin = bindRecipient("bob", true).route_pin;
    assert(previousPin);
    const run = async (
      env: Record<string, string>,
      data: object,
      success = false,
    ) => {
      writeFileSync(path, JSON.stringify(data));
      const worker = new Worker(new URL(import.meta.url), {
        env: { ...config, FANFOLD_DEVNET_FILE: path, ...env },
        workerData: { previousPin: success ? previousPin : null },
      });
      const [exit] = await once(worker, "exit");
      assert.equal(exit, 0);
    };
    await run({}, pins, true);
    await run({ FANFOLD_FIBER_NETWORK: "mainnet" }, pins);
    await run({ FANFOLD_PARTNER_SANDBOX: "off" }, pins);
    await run({ FANFOLD_PAYMENTS: "on" }, pins);
    await run({ FANFOLD_VIEWER_PAYER: "shared" }, pins);
    await run({ FANFOLD_DEVNET_FILE: "" }, pins);
    await run({ FANFOLD_RECIPIENTS_FILE: path }, pins);
    await run({}, devnet);
    await run({}, { ...pins, chain: devnet.chain });
    await run({}, { ...pins, version: "0.9.9" });
    await run(
      { FANFOLD_FIBER_NETWORK: "devnet" },
      { ...devnet, chain: pins.chain },
    );
    await run(
      { FANFOLD_FIBER_NETWORK: "devnet" },
      {
        ...devnet,
        chain:
          "0x92b197aa1fba0f63633922c61c92375c9c074a93e85963554f5499fe1450d0e5",
      },
    );
  });
