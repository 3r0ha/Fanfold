// node live/check-external.ts [--cancel]
// Exercises the real ledger and both running local FNNs. Only the separate
// viewer client can call the payer. No browser, OBS or Fanfold app is started.
import { AsyncLocalStorage } from "node:async_hooks";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import * as fiber from "./server/fiber.ts";
import { bindRecipient, inspectDevnet } from "./server/recipients.ts";

const amount = 1;
const handle = "qa-external-" + randomUUID().slice(0, 8);
const ckb = "http://127.0.0.1:18114";
const payer = "http://127.0.0.1:" + fiber.ports[1];
const recipient = "http://127.0.0.1:" + fiber.ports[2];
let interrupted = false;

class CheckError extends Error {}
function check(ok: unknown, detail: string): asserts ok {
  if (!ok) throw new CheckError(detail);
}

async function chain(method: string, params: string[] = []) {
  const response = await fetch(ckb, {
    method: "POST",
    headers: { "content-type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(6000),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  check(response.ok, "Private CKB RPC unavailable.");
  const packet = await response.json();
  check(
    packet.id === 1 && packet.jsonrpc === "2.0" && !packet.error,
    "Cannot verify the private CKB chain.",
  );
  return packet.result;
}

async function verifyNodes() {
  check(
    (await chain("get_blockchain_info"))?.chain === "ckb_dev",
    "Expected the private ckb_dev chain.",
  );
  const genesis = await chain("get_block_hash", ["0x0"]);
  const pair = await inspectDevnet(bindRecipient(handle));
  check(
    pair.node === 2 &&
      pair.payer.version === "0.10.1" &&
      pair.receiver.version === "0.10.1" &&
      pair.receiver.chain_hash === genesis,
    "Expected both pinned Fiber 0.10.1 nodes on the private chain.",
  );
  const { channels } = await fiber.rpc(1, "list_channels", [{}]);
  check(
    channels.some(
      (c) =>
        c.pubkey === pair.receiver.pubkey &&
        c.state.state_name === "ChannelReady" &&
        c.enabled !== false &&
        !c.funding_udt_type_script &&
        BigInt(c.local_balance) - BigInt(c.offered_tlc_balance) >=
          fiber.shannons,
    ),
    "No ready native CKB channel to the pinned receiver for this test.",
  );
}

// Preserve actual node responses. The allow-list is enforced before the
// transport, including asynchronous work and a lost transfer acknowledgement.
function audit() {
  const viewer = new AsyncLocalStorage<boolean>();
  const transport = globalThis.fetch;
  const allowed = new Set([
    "node_info",
    "get_invoice",
    "new_invoice",
    "settle_invoice",
    "cancel_invoice",
  ]);
  let attempts = 0;
  let serverReceiverCalls = 0;
  let serverPayerCalls = 0;
  let blocked = 0;
  globalThis.fetch = async (url, init) => {
    const { method } = JSON.parse(String(init?.body));
    let permitted = false;
    if (viewer.getStore()) {
      if (url === ckb)
        permitted = ["get_blockchain_info", "get_block_hash"].includes(method);
      if (url === recipient)
        permitted = ["node_info", "get_invoice"].includes(method);
      if (url === payer) {
        permitted = ["node_info", "list_channels", "get_payment"].includes(
          method,
        );
        if (method === "send_payment") permitted = ++attempts === 1;
      }
    } else {
      if (url === payer) serverPayerCalls++;
      if (url === recipient) serverReceiverCalls++;
      permitted = url === recipient && allowed.has(method);
    }
    if (!permitted) {
      blocked++;
      throw new CheckError("Unexpected RPC prevented.");
    }
    return transport(url, init);
  };
  return {
    client: <T>(run: () => Promise<T>) => viewer.run(true, run),
    verify() {
      check(
        blocked === 0 &&
          attempts === 1 &&
          serverReceiverCalls > 0 &&
          serverPayerCalls === 0,
        "Expected a single viewer send and receiver-only ledger RPCs.",
      );
      return {
        viewerSends: attempts,
        serverPayerCalls,
        serverReceiverCalls,
      };
    },
    restore() {
      globalThis.fetch = transport;
    },
  };
}

async function exercise(db: string, cancel: boolean) {
  const { sql } = await import("./server/db.ts");
  const guard = audit();
  try {
    const [instance] =
      await sql`SELECT current_setting('data_directory') AS path,
      inet_server_addr() IS NULL AS local`;
    check(
      instance.local && realpathSync(instance.path) === realpathSync(db),
      "Expected an isolated PostgreSQL cluster on a private Unix socket.",
    );
    const { initPay, reserve, receipts, tickPay, decide } =
      await import("./server/pay.ts");
    await initPay();
    const round = randomUUID();
    const key = round + ":" + randomUUID();
    await reserve(key, amount, sql, handle, true);
    async function waitFor(target: "held" | "paid" | "cancelled") {
      const by = Date.now() + 45000;
      do {
        await tickPay();
        const [receipt] = await receipts(round);
        check(
          receipt?.external &&
            receipt.payment === null &&
            receipt.amount === amount &&
            receipt.key === key &&
            !("invoice_address" in receipt) &&
            !("preimage" in receipt),
          "Unexpected ledger receipt.",
        );
        if (receipt.status === target) return receipt;
        check(
          receipt.status !== "paid" && receipt.status !== "cancelled",
          "Unexpected final outcome.",
        );
        await delay(250);
      } while (Date.now() < by);
      throw new CheckError("The ledger did not reach " + target + " in time.");
    }
    let committed = false;
    try {
      await tickPay();
      const [row] = await sql`SELECT invoice_address,hash FROM ff_payments
        WHERE key=${key} AND external AND NOT dispatched AND invoice='Open'
          AND status='pending' AND issue IS NULL AND decision IS NULL
          AND payment IS NULL AND deadline>clock_timestamp()`;
      check(
        row?.invoice_address,
        "No open external invoice on the isolated ledger.",
      );
      const hash: string = row.hash;
      await guard.client(async () => {
        await verifyNodes();
        const { bill, pay } = await fiber.observe(hash);
        check(
          !pay &&
            bill?.status === "Open" &&
            bill.invoice_address === row.invoice_address &&
            fiber.validateInvoice(bill, hash, amount).getTime() > Date.now(),
          "The viewer could not verify an unpaid, matching 1 test CKB invoice.",
        );
        check(!interrupted, "Interrupted before the viewer transfer.");
        const sent = await fiber.send(bill.invoice_address);
        check(sent.payment_hash === hash, "Viewer send returned another hash.");
      });
      const held = await waitFor("held");
      const reserved = await guard.client(() => fiber.observe(hash));
      check(
        held.hash === hash &&
          held.invoice === "Received" &&
          reserved.bill?.status === "Received" &&
          reserved.pay?.status === "Inflight",
        "Both nodes must confirm the hold before a decision.",
      );
      const decision = cancel ? "cancel" : "settle";
      check(!interrupted, "Interrupted. Cancellation requested.");
      await decide(key, decision);
      committed = true;
      const result = await waitFor(cancel ? "cancelled" : "paid");
      const final = await guard.client(async () => {
        const by = Date.now() + 30000;
        do {
          const { bill, pay } = await fiber.observe(hash);
          if (
            bill &&
            pay &&
            bill.status === (cancel ? "Cancelled" : "Paid") &&
            pay.status === (cancel ? "Failed" : "Success")
          ) {
            fiber.validateInvoice(bill, hash, amount);
            return { invoice: bill.status, viewer: pay.status };
          }
          await delay(400);
        } while (Date.now() < by);
        throw new CheckError(
          "The two nodes did not confirm the requested outcome.",
        );
      });
      const [clean] = await sql`SELECT 1 FROM ff_payments
        WHERE key=${key} AND hash=${hash} AND external AND NOT dispatched
          AND payment IS NULL AND decision=${decision}
          AND preimage IS NULL AND invoice_address IS NULL`;
      check(
        clean && result.invoice === final.invoice && result.hash === hash,
        "Ledger evidence does not match the two nodes.",
      );
      return {
        network: "local Fiber devnet",
        amountTestCKB: amount,
        hash,
        held: { invoice: held.invoice, viewer: reserved.pay.status },
        decision,
        status: result.status,
        final,
        ledgerPayment: result.payment,
        ...guard.verify(),
      };
    } catch (error) {
      if (!committed) {
        await decide(key, "cancel");
        await waitFor("cancelled");
      }
      throw error;
    }
  } finally {
    guard.restore();
    await sql.end();
  }
}

async function main() {
  const args = process.argv.slice(2);
  check(
    args.length === 0 || (args.length === 1 && args[0] === "--cancel"),
    "Usage: node live/check-external.ts [--cancel]",
  );
  check(process.env.FANFOLD_PAYMENTS !== "off", "Test payments disabled.");
  await verifyNodes();
  const root = mkdtempSync("/tmp/ff-external-qa-");
  const db = root + "/db";
  const pg = (...args: string[]) =>
    execFileSync("pg_ctl", ["-D", db, ...args], { stdio: "ignore" });
  let started = false;
  try {
    execFileSync(
      "initdb",
      ["--locale=C", "--encoding=UTF8", "-U", "ff", "-A", "trust", "-D", db],
      { stdio: "ignore" },
    );
    pg("-l", root + "/pg.log", "-o", `-h '' -k ${root}`, "start");
    started = true;
    process.env.DATABASE_URL = `postgres://ff@localhost/postgres?host=${root}`;
    return await exercise(db, args[0] === "--cancel");
  } finally {
    if (started) pg("-m", "fast", "stop");
    rmSync(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  // Allow the ledger to release an outstanding hold and stop the temporary
  // cluster on interruption. Never reverse an already committed decision.
  const interrupt = () => {
    interrupted = true;
  };
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  try {
    console.info(JSON.stringify(await main(), null, 2));
  } catch (error) {
    // Never print a driver exception, command payload, invoice or preimage.
    console.error(
      error instanceof CheckError
        ? error.message
        : error instanceof fiber.FiberError
          ? "Fiber check failed · " + error.code
          : "Check failed. Verify the pinned devnet and local PostgreSQL tools.",
    );
    process.exitCode = 1;
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
  }
}
