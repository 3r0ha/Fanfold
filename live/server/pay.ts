import { z } from "zod";
import { isPudge } from "./fiberNetwork.ts";
import type { Sql, TransactionSql } from "postgres";
import { sql } from "./db.ts";
import { partnerPayments, sandboxAccounts } from "./partnerSandbox.ts";
import * as fiber from "./fiber.ts";
import {
  assertDevnet,
  assertExternalReceiver,
  bindRecipient,
  type Binding,
} from "./recipients.ts";

type Decision = "settle" | "cancel";
export type Receipt = {
  key: string;
  amount: number;
  hash: string;
  status: "pending" | "held" | "paid" | "cancelled" | "error";
  invoice: string | null;
  payment: string | null;
  external?: true;
};
type Job = Omit<Receipt, "external"> &
  Binding & {
    decision: Decision | null;
    external: boolean;
    invoice_address: string | null;
    dispatched: boolean;
    expired: boolean;
  };
type Dispatch = Pick<Job, "key" | "hash" | "route_pin"> & { address: string };
const activeNetwork = isPudge ? "pudge" : "devnet";
const participant = z.union([z.uuid(), z.literal("sponsor")]);
function checkKey(key: string) {
  const parts = key.split(":");
  if (
    parts.length !== 2 ||
    !z.uuid().safeParse(parts[0]).success ||
    !participant.safeParse(parts[1]).success
  )
    throw Error("Invalid Fanfold payment key");
}

async function migratePayer(tx: TransactionSql) {
  const checks = await tx<{ name: string; expression: string }[]>`
    SELECT conname AS name, pg_get_expr(conbin,conrelid) AS expression
    FROM pg_constraint WHERE conrelid='ff_payments'::regclass AND contype='c'`;
  if (checks.some((c) => c.name === "ff_paid_evidence")) return;
  // Match just the old unnamed paid check. PostgreSQL may have assigned
  // a different numeric suffix after earlier migrations.
  const legacy = [
    "((status <> 'paid'::text) OR",
    "((NOT (decision IS DISTINCT FROM 'settle'::text)) AND",
    "(NOT (invoice IS DISTINCT FROM 'Paid'::text)) AND",
    "(NOT (payment IS DISTINCT FROM 'Success'::text))))",
  ].join(" ");
  for (const { name, expression } of checks)
    if (expression === legacy)
      await tx`ALTER TABLE ff_payments DROP CONSTRAINT ${tx(name)}`;
  await tx`ALTER TABLE ff_payments
    ADD COLUMN IF NOT EXISTS external boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS invoice_address text,
    ADD CONSTRAINT ff_paid_evidence CHECK(status <> 'paid' OR
      (decision IS NOT DISTINCT FROM 'settle'
      AND invoice IS NOT DISTINCT FROM 'Paid'
      AND CASE WHEN external THEN payment IS NULL
          ELSE payment IS NOT DISTINCT FROM 'Success' END)),
    ADD CONSTRAINT ff_payer_source CHECK(NOT external OR (payment IS NULL AND NOT dispatched)),
    ADD CONSTRAINT ff_invoice_visibility CHECK(invoice_address IS NULL OR
      (external AND invoice IS NOT DISTINCT FROM 'Open' AND status='pending' AND decision IS NULL))`;
  await tx`CREATE OR REPLACE FUNCTION ff_lock_payer() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'Cannot change payment source' USING ERRCODE = '23514';
    END $$`;
  await tx`CREATE TRIGGER ff_lock_payer BEFORE UPDATE OF external ON ff_payments
    FOR EACH ROW WHEN (OLD.external IS DISTINCT FROM NEW.external)
    EXECUTE FUNCTION ff_lock_payer()`;
}

export async function initPay(): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(486254)`;
    await tx`CREATE TABLE IF NOT EXISTS ff_payments (
    key text PRIMARY KEY, amount integer NOT NULL CHECK(amount BETWEEN 1 AND 100),
    hash text UNIQUE NOT NULL, preimage text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    deadline timestamptz NOT NULL DEFAULT clock_timestamp()+interval '20 minutes',
    due timestamptz NOT NULL DEFAULT clock_timestamp(),
    dispatched boolean NOT NULL DEFAULT false,
    decision text CHECK(decision IN ('settle','cancel')),
    invoice text, payment text,
    errors integer NOT NULL DEFAULT 0, issue text,
    status text NOT NULL DEFAULT 'pending'
      CHECK(status IN ('pending','held','paid','cancelled','error')),
    CHECK((status IN ('paid','cancelled')) = (preimage IS NULL))
  )`;
    await migratePayer(tx);
    const [columns] = await tx`SELECT count(*)::int AS present FROM pg_attribute
      WHERE attrelid='ff_payments'::regclass AND NOT attisdropped
      AND attname IN ('beneficiary','recipient_pubkey','route_pin')`;
    if (columns.present < 3) {
      await tx`ALTER TABLE ff_payments
        ADD COLUMN IF NOT EXISTS beneficiary text,
        ADD COLUMN IF NOT EXISTS recipient_pubkey text,
        ADD COLUMN IF NOT EXISTS route_pin text`;
      // Earlier versions supported only the shared receiver. Pin unresolved
      // legacy reservations once at upgrade, never on a subsequent restart.
      await tx`UPDATE ff_payments SET route_pin=${bindRecipient().route_pin}
        WHERE status NOT IN ('paid','cancelled') AND route_pin IS NULL
          AND NOT external AND beneficiary IS NULL AND recipient_pubkey IS NULL`;
    }
    // Historical reservations have no sandbox sponsor. They must never be
    // picked up by the restricted worker, even on a reused database.
    await tx`ALTER TABLE ff_payments ADD COLUMN IF NOT EXISTS sandbox_sponsor text
      CHECK(sandbox_sponsor IS NULL OR (external AND beneficiary IS NOT NULL
        AND beneficiary<>sandbox_sponsor AND right(key,8)=':sponsor'))`;
    // All reservations made before the network column used local Fibd.
    await tx`ALTER TABLE ff_payments ADD COLUMN IF NOT EXISTS network text NOT NULL DEFAULT 'devnet'
      CHECK(network='devnet' OR (network='pudge' AND external AND sandbox_sponsor IS NOT NULL))`;
    await tx`CREATE OR REPLACE TRIGGER ff_lock_network BEFORE UPDATE OF network ON ff_payments
      FOR EACH ROW WHEN (OLD.network IS DISTINCT FROM NEW.network) EXECUTE FUNCTION ff_lock_payer()`;
    await tx`CREATE INDEX IF NOT EXISTS ff_due ON ff_payments(due)
    WHERE status NOT IN ('paid','cancelled')`;
  });
}

export async function reserve(
  key: string,
  amount: number,
  tx: TransactionSql | Sql = sql,
  owner?: string,
  external = false,
  sandboxSponsor?: string,
): Promise<void> {
  checkKey(key);
  if (typeof external !== "boolean") throw Error("Invalid payment source");
  if (!Number.isInteger(amount) || amount < 1 || amount > 100)
    throw Error("Invalid test CKB amount");
  if (process.env.FANFOLD_PAYMENTS === "off" || sandboxSponsor !== undefined) {
    const unavailable = () =>
      Object.assign(Error("This payment is unavailable."), { statusCode: 409 });
    if (
      !sandboxAccounts() ||
      !external ||
      !owner ||
      !sandboxSponsor ||
      !partnerPayments(sandboxSponsor, owner) ||
      !key.endsWith(":sponsor")
    )
      throw unavailable();
    // The sponsor handle comes from the approved booking, never from the
    // brand displayed in the creative or a viewer-supplied request.
    const [approved] = await tx`SELECT 1 FROM ff_tickets t
      JOIN ff_partner_deals d ON d.id=t.id AND d.ticket=t.id
      JOIN ff_partner_campaigns c ON c.id=d.campaign
      WHERE t.room_id=${key.split(":")[0]} AND t.status='accepted' AND NOT t.trial
        AND t.handle=${owner} AND t.guest_hash=${`partner:${sandboxSponsor}`}
        AND t.input->>'kind'='sponsor' AND (t.input->>'amount')::int=${amount}
        AND d.creator=t.handle AND d.status='started' AND c.sponsor=${sandboxSponsor}`;
    if (!approved) throw unavailable();
  }
  const { beneficiary, recipient_pubkey, route_pin } = bindRecipient(
    owner,
    external,
  );
  const { payment_hash, secret } = fiber.generate();
  const created = await tx`INSERT INTO ff_payments(
     key,amount,hash,preimage,beneficiary,recipient_pubkey,route_pin,external,sandbox_sponsor,network
   ) VALUES(${key},${amount},${payment_hash},${secret},${beneficiary},${recipient_pubkey},${route_pin},${external},${sandboxSponsor ?? null},${activeNetwork})
   ON CONFLICT(key) DO NOTHING RETURNING key`;
  if (created.length) return;
  const [row] =
    await tx`SELECT amount,beneficiary,external,sandbox_sponsor,network FROM ff_payments WHERE key=${key}`;
  if (row?.amount !== amount)
    throw Error("This reservation already has another amount");
  if (row.beneficiary !== beneficiary)
    throw Error("This reservation already has another beneficiary");
  if (
    row.network !== activeNetwork ||
    row.external !== external ||
    row.sandbox_sponsor !== (sandboxSponsor ?? null)
  )
    throw Error("This reservation already has another payment source");
}

// The public sample deal on Pudge. A visitor pays from their own Fiber node.
// The two pilot accounts stand in for the brand and the creator, so the row
// keeps every sandbox invariant except the booking, which is fictional.
export async function reserveSample(
  key: string,
  amount: number,
  tx: TransactionSql | Sql = sql,
): Promise<string> {
  checkKey(key);
  const accounts = sandboxAccounts();
  if (!isPudge || !accounts || !key.endsWith(":sponsor"))
    throw Object.assign(Error("Sample payments are unavailable."), {
      statusCode: 409,
    });
  if (!Number.isInteger(amount) || amount < 1 || amount > 10)
    throw Error("Invalid test CKB amount");
  const [sponsor, creator] = accounts;
  const { beneficiary, recipient_pubkey, route_pin } = bindRecipient(
    creator,
    true,
  );
  const { payment_hash, secret } = fiber.generate();
  await tx`INSERT INTO ff_payments(
     key,amount,hash,preimage,beneficiary,recipient_pubkey,route_pin,external,sandbox_sponsor,network,deadline
   ) VALUES(${key},${amount},${payment_hash},${secret},${beneficiary},${recipient_pubkey},${route_pin},true,${sponsor},'pudge',
     clock_timestamp()+interval '15 minutes')`;
  return payment_hash;
}

export type SampleReceipt = {
  amount: number;
  hash: string;
  status: Receipt["status"];
  invoice: string | null;
  decision: Decision | null;
  address: string | null;
  deadline: number;
};
export async function sampleReceipt(
  key: string,
  tx: TransactionSql | Sql = sql,
): Promise<SampleReceipt | undefined> {
  checkKey(key);
  const [row] = await tx<
    (Omit<SampleReceipt, "deadline"> & { deadline: Date })[]
  >`SELECT amount,hash,status,invoice,decision,deadline,
     CASE WHEN decision IS NULL AND status='pending' AND invoice='Open' AND issue IS NULL
       AND deadline>clock_timestamp() THEN invoice_address END AS address
   FROM ff_payments WHERE key=${key} AND network='pudge' AND external`;
  return row && { ...row, deadline: row.deadline.getTime() };
}

// Keep payment decisions and reconciliation in the same scope. Cancellation
// remains available locally even after the operator removes an account.
function paymentScope(accounts: string[] | null) {
  return accounts
    ? sql`network=${activeNetwork} AND external AND NOT dispatched AND payment IS NULL
          AND sandbox_sponsor IN ${sql(accounts)} AND beneficiary IN ${sql(accounts)}`
    : sql`network='devnet' AND sandbox_sponsor IS NULL`;
}

export const decisionUnavailable = "Fanfold payment decision unavailable";

export async function decide(
  key: string,
  decision: Decision,
  tx: TransactionSql | Sql = sql,
): Promise<void> {
  checkKey(key);
  const changed =
    await tx`UPDATE ff_payments SET decision=${decision},due=clock_timestamp(),invoice_address=NULL
   WHERE key=${key} AND decision IS NULL AND status NOT IN ('paid','cancelled')
     AND (${decision}='cancel' OR (${paymentScope(sandboxAccounts())} AND invoice='Received' AND deadline>clock_timestamp()
       AND CASE WHEN external THEN payment IS NULL AND status='held' ELSE payment='Inflight' END))
   RETURNING key`;
  if (changed.length) return;
  const [existing] =
    await tx`SELECT decision FROM ff_payments WHERE key=${key}`;
  if (existing?.decision !== decision) throw Error(decisionUnavailable);
}

export async function receipts(
  prefix: string,
  tx: TransactionSql | Sql = sql,
): Promise<Receipt[]> {
  const round = prefix.endsWith(":") ? prefix.slice(0, -1) : prefix;
  z.uuid().parse(round);
  const rows = await tx<
    (Omit<Receipt, "external"> & { external: boolean })[]
  >`SELECT key,amount,hash,status,invoice,payment,external FROM ff_payments
   WHERE starts_with(key,${`${round}:`}) ORDER BY created_at,key`;
  return rows.map(({ external, ...receipt }) =>
    external ? { ...receipt, external: true } : receipt,
  );
}

// Only unresolved reservations may switch to cancellation. Never reverse
// an outcome committed by the round while an RPC acknowledgement was lost.
async function retry(tx: TransactionSql, key: string, issue: string) {
  const disputed = [
    "state_conflict",
    "invoice_mismatch",
    "invoice_missing",
    "invalid_response",
  ].includes(issue);
  await tx`UPDATE ff_payments SET errors=errors+1,issue=${issue},invoice_address=NULL,
   status=CASE WHEN errors>=2 THEN 'error'
    WHEN external AND decision IS NULL AND ${disputed} THEN 'pending'
    ELSE status END,
   decision=CASE WHEN decision IS NULL AND ((errors>=2 AND NOT external)
     OR deadline<=clock_timestamp() OR ${issue}='payment_failed') THEN 'cancel' ELSE decision END,
   due=clock_timestamp()+make_interval(secs=>least(10,1<<least(4,errors)))
   WHERE key=${key} AND status NOT IN ('paid','cancelled')`;
}
async function inspect(
  tx: TransactionSql,
  job: Job,
): Promise<Dispatch | undefined> {
  const { key, hash } = job;
  const receiver = job.external
    ? await assertExternalReceiver(job)
    : await assertDevnet(job);
  const { bill: existing, pay } = job.external
    ? { bill: await fiber.observeInvoice(hash, receiver), pay: null }
    : await fiber.observe(hash, receiver);
  let bill = existing;
  if (!bill) {
    if (job.dispatched || job.invoice || pay)
      throw new fiber.FiberError("invoice_missing");
    if (job.decision === "cancel") {
      // An unsent reservation with neither an invoice nor a payment can
      // be released without creating anything on either node.
      await tx`UPDATE ff_payments SET status='cancelled',preimage=NULL,issue=NULL WHERE key=${key}`;
      return;
    }
    const created = await fiber.rpc(receiver, "new_invoice", [
      {
        payment_hash: hash,
        amount: `0x${(BigInt(job.amount) * fiber.shannons).toString(16)}`,
        description: "Fanfold",
        hash_algorithm: "sha256",
        currency: fiber.invoiceCurrency,
        expiry: "0xe10",
      },
    ]);
    bill = await fiber.invoice(hash, receiver);
    if (
      created.invoice.data.payment_hash !== hash ||
      created.invoice_address !== bill.invoice_address ||
      BigInt(created.invoice.amount) !== BigInt(bill.invoice.amount)
    )
      throw new fiber.FiberError("invoice_mismatch");
  }
  const expiry = fiber.validateInvoice(bill, hash, job.amount);
  const invoice = bill.status,
    payment = pay?.status ?? null;
  if (
    job.external &&
    ((job.invoice === "Received" &&
      invoice === "Open" &&
      job.decision !== "cancel") ||
      (job.invoice_address !== null &&
        job.invoice_address !== bill.invoice_address))
  )
    throw new fiber.FiberError("state_conflict");
  if (job.payment && !payment) throw new fiber.FiberError("payment_unknown");
  const active = invoice === "Open" || invoice === "Received";
  const paid = invoice === "Paid" && (job.external || payment === "Success");
  const closed = !active && invoice !== "Paid";
  const cancelled = closed && (payment === null || payment === "Failed");
  const held =
    invoice === "Received" && (job.external || payment === "Inflight");
  if (
    ((invoice === "Paid" || payment === "Success") &&
      job.decision !== "settle") ||
    (invoice === "Paid" && payment === "Failed") ||
    (closed && payment === "Success")
  )
    throw new fiber.FiberError("state_conflict");
  const dispatch =
    !job.external &&
    !job.decision &&
    invoice === "Open" &&
    !payment &&
    !job.dispatched;
  const address =
    job.external && !job.decision && invoice === "Open"
      ? bill.invoice_address
      : null;
  const status = paid
    ? "paid"
    : cancelled
      ? "cancelled"
      : held
        ? "held"
        : "pending";
  await tx`UPDATE ff_payments SET invoice=${invoice},payment=${payment},status=${status},
    invoice_address=CASE WHEN least(deadline,${expiry})>clock_timestamp() THEN ${address}::text ELSE NULL END,
    deadline=least(deadline,${expiry}),dispatched=dispatched OR ${dispatch},
    decision=CASE WHEN ${cancelled} THEN coalesce(decision,'cancel') ELSE decision END,
    preimage=CASE WHEN ${paid || cancelled} THEN NULL ELSE preimage END
    WHERE key=${key}`;
  if (active && job.decision === "cancel") {
    await fiber.cancel(hash, receiver);
  } else if (held && job.decision === "settle") {
    const [row] = await tx<
      { preimage: string }[]
    >`SELECT preimage FROM ff_payments WHERE key=${key} AND decision='settle'`;
    if (
      !row?.preimage ||
      `0x${fiber.sha(Buffer.from(row.preimage.slice(2), "hex"))}` !== hash
    )
      throw new fiber.FiberError("state_conflict");
    await fiber.settle(hash, row.preimage, receiver);
  } else if (active && payment === "Failed") {
    throw new fiber.FiberError("payment_failed");
  } else if (!job.external && !cancelled && !dispatch && !payment) {
    throw new fiber.FiberError("payment_unknown");
  }
  await tx`UPDATE ff_payments SET issue=NULL,errors=0,
   due=clock_timestamp()+CASE WHEN ${held && !job.decision} THEN interval '2 seconds'
     WHEN ${address !== null} THEN interval '1 second'
     ELSE interval '200 milliseconds' END
   WHERE key=${key}`;
  if (dispatch)
    return {
      key,
      hash,
      route_pin: job.route_pin,
      address: bill.invoice_address,
    };
}

// Commit the send marker before the first outbound request. A crash in the
// gap is ambiguous. Reconciliation can only observe or cancel that hash.
async function sendOnce(command: Dispatch) {
  await sql.begin(async (tx) => {
    const [reservation] = await tx<
      Binding[]
    >`SELECT beneficiary,recipient_pubkey,route_pin FROM ff_payments WHERE key=${command.key}
   AND hash=${command.hash} AND NOT external AND sandbox_sponsor IS NULL AND dispatched AND decision IS NULL AND deadline>clock_timestamp()
   AND route_pin IS NOT DISTINCT FROM ${command.route_pin}
   AND invoice='Open' AND payment IS NULL FOR UPDATE`;
    if (!reservation) return;
    try {
      await assertDevnet(reservation);
      const sent = await fiber.send(command.address);
      if (sent.payment_hash !== command.hash)
        throw new fiber.FiberError("state_conflict");
    } catch (e) {
      if (!(e instanceof fiber.FiberError)) throw e;
      await retry(tx, command.key, e.code);
    }
  });
}

async function processOne(accounts: string[] | null) {
  const command = await sql.begin(async (tx) => {
    const [job] = await tx<
      Job[]
    >`SELECT key,hash,amount,decision,dispatched,invoice,payment,status,external,invoice_address,
     beneficiary,recipient_pubkey,route_pin,
     deadline<=clock_timestamp() AS expired FROM ff_payments
     WHERE status NOT IN ('paid','cancelled') AND due<=clock_timestamp() AND ${paymentScope(accounts)}
     ORDER BY due,key LIMIT 1 FOR UPDATE SKIP LOCKED`;
    if (!job) return;
    if (job.expired && !job.decision) {
      await tx`UPDATE ff_payments SET decision='cancel',invoice_address=NULL WHERE key=${job.key}`;
      job.decision = "cancel";
    }
    try {
      return await inspect(tx, job);
    } catch (e) {
      if (!(e instanceof fiber.FiberError)) throw e;
      await retry(tx, job.key, e.code);
    }
  });
  if (command) await sendOnce(command);
}

export async function tickPay(): Promise<void> {
  const accounts = sandboxAccounts();
  if (!accounts && process.env.FANFOLD_PAYMENTS === "off") return;
  await Promise.all([
    processOne(accounts),
    processOne(accounts),
    processOne(accounts),
  ]);
}
