// Private FNN checks only. The app uses a fresh PostgreSQL cluster, an
// in-process Fastify transport and the receiver. Only the separate synthetic
// payer can send the exact 1 test CKB invoice returned by its ticket route.
import { AsyncLocalStorage } from "node:async_hooks";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import * as fiber from "./server/fiber.ts";
import type { Ticket } from "./shared/channel.ts";
import type { Action, Room } from "./shared/contract.ts";
import { requiredMs } from "./shared/playback.ts";

const ckb = "http://127.0.0.1:18114";
const payer = "http://127.0.0.1:18221";
const receiver = "http://127.0.0.1:18222";
const viewer = new AsyncLocalStorage<boolean>();
let interrupted = false;

class CheckError extends Error {}
export function check(ok: unknown, detail: string): asserts ok {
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
  const result = await response.json();
  check(
    response.ok && result.id === 1 && result.jsonrpc === "2.0" && !result.error,
    "Private CKB RPC unavailable.",
  );
  return result.result;
}

async function verifyNodes(handle: string) {
  const { bindRecipient, inspectDevnet } =
    await import("./server/recipients.ts");
  check(
    (await chain("get_blockchain_info"))?.chain === "ckb_dev",
    "Expected ckb_dev.",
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
    "No ready native CKB channel to the pinned receiver.",
  );
}

// Only the viewer may send. Authorize the exact invoice once, after checking
// the two pinned nodes, the recipient's invoice and the guest's own ticket.
function restrictRPC(limit: number) {
  const fetchLocal = globalThis.fetch;
  let approved: string | undefined;
  let sends = 0;
  let blocked = false;
  globalThis.fetch = async (url, init) => {
    const { method, params } = JSON.parse(String(init?.body));
    let allow =
      url === receiver &&
      [
        "node_info",
        "get_invoice",
        "new_invoice",
        "settle_invoice",
        "cancel_invoice",
      ].includes(method);
    if (viewer.getStore()) {
      if (url === ckb)
        allow = ["get_blockchain_info", "get_block_hash"].includes(method);
      if (url === payer) {
        allow = ["node_info", "list_channels", "get_payment"].includes(method);
        if (
          method === "send_payment" &&
          approved &&
          params[0].invoice === approved &&
          sends < limit
        ) {
          approved = undefined;
          sends++;
          allow = true;
        }
      }
    }
    if (!allow) {
      blocked = true;
      throw new CheckError("Unexpected RPC prevented.");
    }
    return fetchLocal(url, { ...init, redirect: "error" });
  };
  return {
    async fund(ticket: Ticket) {
      const invoice = ticket.externalInvoice;
      check(
        ticket.externalPayer && ticket.input.amount === 1 && invoice,
        "Expected a viewer invoice for 1 test CKB.",
      );
      await viewer.run(true, async () => {
        await verifyNodes(ticket.handle);
        const { bill, pay } = await fiber.observe(invoice.hash);
        check(
          !pay &&
            bill?.status === "Open" &&
            bill.invoice_address === invoice.address &&
            fiber.validateInvoice(bill, invoice.hash, 1).getTime() > Date.now(),
          "Could not verify an unpaid matching invoice.",
        );
        check(!interrupted, "Interrupted before transfer.");
        approved = invoice.address;
        const result = await fiber.send(invoice.address);
        check(
          result.payment_hash === invoice.hash,
          "Unexpected viewer payment hash.",
        );
      });
      return invoice.hash;
    },
    verify() {
      check(!blocked && sends === limit, "Unexpected RPCs or transfer count.");
    },
    restore() {
      globalThis.fetch = fetchLocal;
    },
  };
}

type Signal = Pick<Action, "action" | "effect" | "event" | "obs">;
type Play = {
  accepted: Ticket;
  owner: string;
  ticket: () => Promise<Ticket>;
  paid: boolean;
  beforeSend?: (open: Ticket) => Promise<void>;
  ready?: (room: Room) => void;
  started?: (room: Room) => void;
  signal: (
    room: Room,
    stage: Room["scenario"]["stages"][number],
    send: (signal: Signal) => Promise<void>,
  ) => Promise<void>;
};

function client(
  app: import("fastify").FastifyInstance,
  tickRooms: () => Promise<unknown>,
  guard: ReturnType<typeof restrictRPC>,
) {
  async function call(
    url: string,
    cookie = "",
    payload?: object,
    expected = 200,
  ) {
    const response = await app.inject({
      url: "/api/" + url,
      method: payload ? "POST" : "GET",
      headers: {
        cookie,
        ...(Buffer.isBuffer(payload) && {
          "content-type": "application/octet-stream",
        }),
      },
      payload,
    });
    check(
      response.statusCode === expected,
      url.split("/")[0] +
        (payload && "action" in payload ? " " + payload.action : "") +
        " returned " +
        response.statusCode,
    );
    return response;
  }
  async function waitFor<T>(
    inspect: () => Promise<T | undefined>,
    label: string,
    cleanup = false,
  ) {
    const until = Date.now() + 60_000;
    do {
      check(
        !interrupted || cleanup,
        "Interrupted. Releasing outstanding holds.",
      );
      await tickRooms();
      const result = await inspect();
      if (result !== undefined) return result;
      await delay(180);
    } while (Date.now() < until);
    throw new CheckError("Timed out waiting for " + label);
  }

  async function play(options: Play) {
    const { owner, accepted, ticket, paid } = options;
    const { handle } = accepted;
    const host = randomUUID();
    const overlay = randomUUID();
    const suffix = "?channel=" + handle;
    const room = async () => (await call("room" + suffix, owner)).json<Room>();
    const act = async (r: Room, event: Signal) => {
      const signal = event.action === "frame" || event.action === "effect";
      await call("action" + suffix, signal ? "" : owner, {
        actor: signal ? overlay : host,
        id: r.id,
        stageId: r.run.stageId,
        ...event,
      });
    };
    check(
      accepted.roomId && accepted.externalPayer && accepted.input.amount === 1,
      "Unexpected approval.",
    );
    const current = async () => {
      const r = await room();
      check(
        r?.id === accepted.roomId &&
          r.owner === handle &&
          r.ticket &&
          r.amount === 1 &&
          r.externalPayer &&
          r.receipts.length === 1,
        "Unexpected active room.",
      );
      return r;
    };
    try {
      const open = await waitFor(async () => {
        const t = await ticket();
        return t.externalInvoice ? t : undefined;
      }, "viewer invoice");
      check(
        open.id === accepted.id &&
          open.handle === handle &&
          open.roomId === accepted.roomId,
        "Invoice does not belong to this approved ticket.",
      );
      await options.beforeSend?.(open);
      const hash = await guard.fund(open);
      const ready = await waitFor(async () => {
        const r = await current();
        return r.status === "ready" ? r : undefined;
      }, "hold");
      const held = await viewer.run(true, () => fiber.observe(hash));
      const [receipt] = ready.receipts;
      check(
        receipt.hash === hash &&
          receipt.status === "held" &&
          receipt.external &&
          receipt.invoice === "Received" &&
          receipt.payment === null &&
          held.bill?.status === "Received" &&
          held.pay?.status === "Inflight" &&
          !(await ticket()).externalInvoice,
        "The ledger and both Fiber nodes must confirm the same hold.",
      );
      options.ready?.(ready);
      await act(ready, { action: "start" });
      if (options.started) options.started(await current());
      const final = await waitFor(async () => {
        const r = await current();
        if (r.status === "paid" || r.status === "cancelled") return r;
        if (r.status !== "playing" || r.deadline - Date.now() < 80) return;
        const stage = r.scenario.stages.find((s) => s.id === r.run.stageId);
        check(stage, "Missing stage.");

        await options.signal(r, stage, (signal) => act(r, signal));
      }, "show outcome");
      const status = paid ? "paid" : "cancelled";
      const expectedInvoice = paid ? "Paid" : "Cancelled";
      const expectedPayment = paid ? "Success" : "Failed";
      const proof = await waitFor(async () => {
        const observed = await viewer.run(true, () => fiber.observe(hash));
        return observed.bill?.status === expectedInvoice &&
          observed.pay?.status === expectedPayment
          ? observed
          : undefined;
      }, "Fiber outcome");
      const t = await ticket();
      check(
        final.status === status &&
          final.receipts[0].hash === hash &&
          final.receipts[0].invoice === expectedInvoice &&
          final.receipts[0].payment === null &&
          t.roomStatus === status &&
          !t.externalInvoice &&
          (paid ? t.receipt?.hash === hash : !t.receipt) &&
          t.report?.observedMs === final.observedMs &&
          final.observedMs >= requiredMs(t.seconds),
        "Unexpected viewer receipt or alert visibility.",
      );
      return {
        hash,
        invoiceCreatedAt: new Date(
          Number(BigInt(held.bill.invoice.data.timestamp)),
        ).toISOString(),
        ticket: t,
        final,
        held: [held.bill.status, held.pay.status],
        outcome: [proof.bill?.status, proof.pay?.status],
      };
    } catch (error) {
      await waitFor(
        async () => {
          const r = await current();
          if (r.status === "paid" || r.status === "cancelled") return true;
          if (r.status !== "settling") await act(r, { action: "stop" });
        },
        "cleanup",
        true,
      );
      throw error;
    }
  }

  return { app, call, play };
}

type Exercise = (ctx: ReturnType<typeof client>) => Promise<void>;
async function withStudio(
  db: string,
  guard: ReturnType<typeof restrictRPC>,
  exercise: Exercise,
) {
  const { sql } = await import("./server/db.ts");
  const app = Fastify();
  try {
    const [instance] =
      await sql`SELECT current_setting('data_directory') AS path, inet_server_addr() IS NULL AS local`;
    check(
      instance.local && realpathSync(instance.path) === realpathSync(db),
      "Expected an isolated PostgreSQL cluster on a private Unix socket.",
    );
    const { registerMedia } = await import("./server/media.ts");
    const { registerAccounts } = await import("./server/accounts.ts");
    const { registerRooms, tickRooms } = await import("./server/room.ts");
    const { registerQueue } = await import("./server/queue.ts");
    await registerMedia(app);
    await registerAccounts(app);
    await registerRooms(app);
    await registerQueue(app);
    await exercise(client(app, tickRooms, guard));
    guard.verify();
  } finally {
    await app.close();
    await sql.end();
  }
}

const transfers = { effects: 3, partners: 2 };
type Suite = keyof typeof transfers;
async function main(suite: Suite, exercise: Exercise) {
  check(
    process.argv.length === 2 &&
      process.env.FANFOLD_PAYMENTS !== "off" &&
      process.env.FANFOLD_DEVNET_FILE === undefined &&
      process.env.FANFOLD_RECIPIENTS_FILE === undefined &&
      fiber.ports[1] === 18221 &&
      fiber.ports[2] === 18222,
    `Use node live/check-${suite}.ts with the default pinned local devnet.`,
  );
  const guard = restrictRPC(transfers[suite]);
  // The launcher generates fresh identities in a clean checkout. Use its
  // local pins for new holds only, before recipients.ts reads configuration.
  // Existing demos without this file retain the original bundled pins.
  const pins = fileURLToPath(
    new URL("../.local/fanfold-devnet.json", import.meta.url),
  );
  if (existsSync(pins)) process.env.FANFOLD_DEVNET_FILE = pins;
  const root = mkdtempSync(`/tmp/ff-${suite}-qa-`);
  const db = root + "/db";
  const pg = (...args: string[]) =>
    execFileSync("pg_ctl", ["-D", db, ...args], { stdio: "ignore" });
  let started = false;
  try {
    await viewer.run(true, () => verifyNodes("qa-" + suite));
    execFileSync(
      "initdb",
      ["--locale=C", "--encoding=UTF8", "-U", "ff", "-A", "trust", "-D", db],
      { stdio: "ignore" },
    );
    pg("-l", root + "/pg.log", "-o", `-h '' -k ${root}`, "start");
    started = true;
    process.env.DATABASE_URL = `postgres://ff@localhost/postgres?host=${root}`;
    process.env.FANFOLD_VIEWER_PAYER = "external";
    await withStudio(db, guard, exercise);
  } finally {
    guard.restore();
    if (started) pg("-m", "fast", "stop");
    rmSync(root, { recursive: true, force: true });
  }
}

export async function runPrivateCheck(suite: Suite, exercise: Exercise) {
  const interrupt = () => {
    interrupted = true;
  };
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  try {
    await main(suite, exercise);
  } catch (error) {
    // Never echo driver errors, invoices, cookies or RPC payloads.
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
