import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  chain,
  canReceive,
  listen,
  localRpc,
  pinsFor,
  receiver,
  response,
} from "./bridge.mjs";

const pins = pinsFor("02" + "1".repeat(64));
const node = {
  chain_hash: chain,
  pubkey: pins.recipient,
  version: "0.10.1",
  addresses: ["omitted"],
};
const preimage = "0x" + "33".repeat(32);
const payment_hash =
  "0x" +
  createHash("sha256")
    .update(Buffer.from(preimage.slice(2), "hex"))
    .digest("hex");
const header = { id: 1, jsonrpc: "2.0" };
const lookup = { payment_hash };
const terms = {
  payment_hash,
  amount: "0x5f5e100",
  currency: "Fibt",
  hash_algorithm: "sha256",
  expiry: "0xe10",
  description: "Fanfold",
};
const result = () => ({
  invoice_address: "fibt1demo",
  invoice: {
    currency: "Fibt",
    amount: terms.amount,
    data: {
      payment_hash,
      timestamp: "0x1",
      attrs: [
        { hash_algorithm: "sha256" },
        { expiry_time: "0xe10" },
        { description: "Fanfold" },
        { payee_public_key: pins.recipient },
        { memo: "extra-data" },
      ],
    },
  },
  payment_preimage: preimage,
  status: "Open",
});
const call = (method, item) => ({
  ...header,
  method,
  params: item ? [item] : [],
});
const missing = { ...header, error: { message: "invoice not found" } };
function scratch(t) {
  const path = mkdtempSync(join(tmpdir(), "ffp-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}
test("the web app accepts only Pudge pins and refuses a devnet fallback after socket failure", (t) => {
  const file = join(scratch(t), "devnet.json");
  function start(identity, overrides = {}) {
    writeFileSync(file, JSON.stringify(identity));
    const r = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("../../server/recipients.ts", import.meta.url))],
      {
        env: {
          FANFOLD_FIBER_NETWORK: "pudge",
          FANFOLD_PAYMENTS: "off",
          FANFOLD_PARTNER_SANDBOX: "on",
          FANFOLD_VIEWER_PAYER: "external",
          FANFOLD_DEVNET_FILE: file,
          ...overrides,
        },
        encoding: "utf8",
      },
    );
    return r.status;
  }
  assert.equal(start(pins), 0);
  assert.equal(start(pins, { FANFOLD_PARTNER_SANDBOX: "off" }), 1);
  assert.equal(start(pins, { FANFOLD_FIBER_NETWORK: "devnet" }), 1);
  assert.equal(
    start({
      ...pins,
      network: "local Fiber devnet",
      payer: "03" + "3".repeat(64),
      chain: payment_hash,
    }),
    1,
  );
  assert.equal(start({ ...pins, chain: payment_hash }), 1);
});
test("a loopback test double returns only the verified Pudge identity through the Unix socket", async (t) => {
  const mock = createServer((req, res) => {
    assert.equal(req.method, "POST");
    assert.equal(req.url, "/");
    req.resume();
    res.end(JSON.stringify({ ...header, result: node }));
  });
  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  t.after(() => mock.close());
  const path = scratch(t);
  const socket = join(path, "receiver.sock");
  const server = listen(
    receiver(localRpc(mock.address().port), pins, path),
    socket,
  );
  await once(server, "listening");
  t.after(() => server.close());
  const conn = createConnection(socket);
  conn.write(JSON.stringify(call("node_info")) + "\n");
  let reply = "";
  for await (const data of conn) reply += data;
  assert.deepEqual(JSON.parse(reply), {
    ...header,
    result: {
      chain_hash: chain,
      pubkey: pins.recipient,
      version: pins.version,
    },
  });
});
test("reject payer commands, arbitrary parameters and devnet/mainnet assets before RPC", async (t) => {
  let count = 0;
  const ask = receiver(
    async () => {
      count++;
      return node;
    },
    pins,
    scratch(t),
  );
  for (const method of [
    "list_channels",
    "send_payment",
    "get_payment",
    "open_channel",
    "list_peers",
    "connect_peer",
    "node_info",
  ]) {
    await assert.rejects(ask(call(method, lookup)));
  }
  for (const change of [
    { currency: "Fibd" },
    { currency: "Fibb" },
    { amount: "0x1" },
    { amount: "0x0" },
    { amount: "0x5f5e101" },
    { amount: "0x25a02c100" },
    { udt_script: {} },
    { description: "Other" },
    { expiry: "0x1" },
    { payment_preimage: preimage },
    { hash_algorithm: "ckb_hash" },
  ]) {
    await assert.rejects(ask(call("new_invoice", { ...terms, ...change })));
  }
  await assert.rejects(
    ask(call("settle_invoice", { ...lookup, payment_preimage: payment_hash })),
  );
  assert.equal(count, 0);
});
test("identity drift and upstream errors never authorize an invoice", async (t) => {
  for (const change of [
    { chain_hash: payment_hash },
    { version: "0.10.2" },
    { pubkey: "02" + "2".repeat(64) },
  ]) {
    const ask = receiver(
      async (m) => {
        assert.equal(m, "node_info");
        return { ...node, ...change };
      },
      pins,
      scratch(t),
    );
    await assert.rejects(ask(call("new_invoice", terms)));
  }
  assert.throws(() => response({ ...missing, result: null }, "get_invoice"));
  assert.throws(() => response(missing, "cancel_invoice"));
  assert.throws(() =>
    response(
      { ...header, error: { message: "upstream unavailable" } },
      "get_invoice",
    ),
  );
  assert.throws(() =>
    response({ ...header, id: 2, result: null }, "get_invoice"),
  );
});
test("a lost create reply reconciles through a fresh bridge, with no second create or foreign cancel", async (t) => {
  let bill;
  const dir = scratch(t);
  const writes = [];
  const rpc = async (method, params) => {
    if (method === "node_info") return node;
    if (method === "get_invoice") return bill ?? response(missing, method);
    writes.push(method);
    if (method === "new_invoice") {
      bill = result();
      throw Error("lost reply");
    }
    assert.equal(params[0].payment_hash, payment_hash);
  };
  const ask = receiver(rpc, pins, dir);
  assert.equal(
    (await ask(call("get_invoice", lookup))).error.message,
    "invoice not found",
  );
  await assert.rejects(ask(call("new_invoice", terms)), /lost reply/);
  const retry = receiver(rpc, pins, dir);
  const payee = bill.invoice.data.attrs.find((a) => "payee_public_key" in a);
  payee.payee_public_key = "03" + "1".repeat(64);
  await assert.rejects(retry(call("get_invoice", lookup)));
  payee.payee_public_key = pins.recipient;
  const observed = await retry(call("get_invoice", lookup));
  assert.equal(observed.result.status, "Open");
  assert(!JSON.stringify(observed).includes(preimage));
  assert(!JSON.stringify(observed).includes("extra-data"));
  await assert.rejects(retry(call("new_invoice", terms)));
  const foreign = receiver(rpc, pins, scratch(t));
  await assert.rejects(foreign(call("cancel_invoice", lookup)));
  const settle = call("settle_invoice", {
    ...lookup,
    payment_preimage: preimage,
  });
  await assert.rejects(retry(settle));
  bill.status = "Received";
  bill.invoice.currency = "Fibd";
  await assert.rejects(retry(settle));
  bill.invoice.currency = "Fibt";
  await retry(settle);
  bill.status = "Paid";
  await assert.rejects(retry(call("cancel_invoice", lookup)));
  assert.deepEqual(writes, ["new_invoice", "settle_invoice"]);
});
test("only open or held invoices can be cancelled", async (t) => {
  let bill;
  let cancels = 0;
  const ask = receiver(
    async (method) => {
      if (method === "node_info") return node;
      if (method === "get_invoice") return bill ?? response(missing, method);
      if (method === "new_invoice") {
        bill = result();
        return bill;
      }
      assert.equal(method, "cancel_invoice");
      cancels++;
      bill.status = "Cancelled";
    },
    pins,
    scratch(t),
  );
  await ask(call("new_invoice", terms));
  await ask(call("cancel_invoice", lookup));
  await assert.rejects(ask(call("cancel_invoice", lookup)));
  assert.equal(cancels, 1);
});
test("the preflight distinguishes a funded receiver from a channel with remote balance", () => {
  const channel = {
    state: { state_name: "ChannelReady" },
    remote_balance: terms.amount,
  };
  assert.equal(canReceive([channel]), true);
  for (const change of [
    { enabled: false },
    { state: { state_name: "Closed" } },
    { remote_balance: "0x0" },
    { funding_udt_type_script: {} },
  ]) {
    assert.equal(canReceive([{ ...channel, ...change }]), false);
  }
});
