import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import {
  invoiceCurrency,
  invoicePrefix,
  isPudge,
  supportedVersion,
} from "./fiberNetwork.ts";

export { invoiceCurrency };

export type IssueCode =
  | "node_offline"
  | "rpc_timeout"
  | "rpc_rejected"
  | "invalid_response"
  | "invoice_missing"
  | "invoice_mismatch"
  | "payment_unknown"
  | "payment_failed"
  | "archive_missing"
  | "state_conflict";

export const shannons = 100_000_000n;
const expiry = "0xe10"; // 1 hour, in seconds
export const sha = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

export function generate() {
  const raw = randomBytes(32);
  return { payment_hash: `0x${sha(raw)}`, secret: `0x${raw.toString("hex")}` };
}

const hex = z.string().regex(/^0x[0-9a-f]+$/i);
const hash = hex.length(66);
const invoiceResult = z.object({
  invoice_address: z.string().startsWith(invoicePrefix),
  invoice: z.object({
    currency: z.literal(invoiceCurrency),
    amount: hex,
    data: z.object({
      payment_hash: hash,
      timestamp: hex,
      attrs: z.array(
        z.object({
          expiry_time: hex.optional(),
          hash_algorithm: z.string().optional(),
          udt_script: z.string().optional(),
        }),
      ),
    }),
  }),
});
const paymentResult = z.object({
  payment_hash: hash,
  status: z.enum(["Created", "Inflight", "Success", "Failed"]),
});
const schemas = {
  node_info: z.object({
    pubkey: z.string(),
    chain_hash: hash,
    version: z.string(),
  }),
  list_channels: z.object({
    channels: z.array(
      z.object({
        channel_id: z.string(),
        state: z.object({ state_name: z.string() }),
        local_balance: hex,
        offered_tlc_balance: hex,
        pubkey: z.string().optional(),
        funding_udt_type_script: z.unknown().optional(),
        enabled: z.boolean().optional(),
      }),
    ),
  }),
  get_invoice: invoiceResult.extend({
    status: z.enum(["Open", "Received", "Paid", "Cancelled", "Expired"]),
  }),
  get_payment: paymentResult,
  new_invoice: invoiceResult,
  send_payment: paymentResult,
  cancel_invoice: z.unknown(),
  settle_invoice: z.unknown(),
};
type Method = keyof typeof schemas;
export type Invoice = z.output<typeof schemas.get_invoice>;
export type Payment = z.output<typeof paymentResult>;
const envelope = z.object({
  id: z.literal(1),
  jsonrpc: z.literal("2.0"),
  error: z.object({ message: z.string() }).optional(),
  result: z.unknown().optional(),
});

const port = z.coerce.number().int().min(1).max(65535);
export const ports = Object.freeze({
  1: port.parse(process.env.FIBER_PAYER_PORT ?? 18221),
  2: port.parse(
    process.env.FIBER_RECIPIENT_PORT ??
      process.env.FIBER_ARCHIVIST_PORT ??
      18222,
  ),
});
// The original receiver stays node 2. A routed receiver can vary only
// the numeric loopback port, never the RPC URL or transport.
export const receiverPort = z.int().min(1024).max(65535);
export type Receiver = 2 | Readonly<{ port: number }>;
const timeout = z.coerce
  .number()
  .int()
  .min(100)
  .max(30000)
  .parse(process.env.FIBER_RPC_TIMEOUT_MS ?? 6000);

export class FiberError extends Error {
  readonly code: IssueCode;
  constructor(code: IssueCode) {
    // RPC error data can contain request arguments. Do not retain it.
    super(code);
    this.code = code;
  }
}
class NotFound extends FiberError {
  constructor() {
    super("rpc_rejected");
  }
}

async function request(
  node: 1 | Receiver,
  method: Method,
  params: object[],
): Promise<unknown> {
  // The Pudge bridge exposes a single receiver. Block the payer here too,
  // including dry-run requests and attempts to use a routed port.
  if (
    isPudge &&
    (node !== 2 ||
      method === "send_payment" ||
      method === "get_payment" ||
      method === "list_channels")
  )
    throw new FiberError("state_conflict");
  if (
    method === "new_invoice" &&
    (params.length !== 1 ||
      !params[0] ||
      !("currency" in params[0]) ||
      params[0].currency !== invoiceCurrency)
  )
    throw new FiberError("invoice_mismatch");
  if (
    method === "send_payment" &&
    params[0] &&
    "invoice" in params[0] &&
    (typeof params[0].invoice !== "string" ||
      !params[0].invoice.startsWith(invoicePrefix))
  )
    throw new FiberError("invoice_mismatch");
  let payload: unknown;
  const signal = AbortSignal.timeout(timeout);
  try {
    const localPort =
      typeof node === "number" ? ports[node] : receiverPort.parse(node.port);
    const res = await fetch(`http://127.0.0.1:${localPort}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "error",
      signal,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (!res.ok) throw new FiberError("node_offline");
    payload = await res.json();
  } catch (e) {
    if (signal.aborted) throw new FiberError("rpc_timeout");
    if (e instanceof SyntaxError) throw new FiberError("invalid_response");
    throw new FiberError("node_offline");
  }
  const parsed = envelope.safeParse(payload);
  if (!parsed.success) throw new FiberError("invalid_response");
  if (parsed.data.error) {
    // JSON-RPC 2.0 §5. A conflicting result, even null, must never turn
    // a failed observation into a confirmed absence during reconciliation.
    if (Object.hasOwn(parsed.data, "result"))
      throw new FiberError("invalid_response");
    const message = parsed.data.error.message;
    if (
      (method === "get_invoice" && message === "invoice not found") ||
      (method === "get_payment" &&
        /^(InvalidParameter: )?Payment session not found(:|$)/.test(message))
    )
      throw new NotFound();
    throw new FiberError("rpc_rejected");
  }
  if (!("result" in parsed.data)) throw new FiberError("invalid_response");
  return parsed.data.result;
}

export async function rpc<M extends Method>(
  node: 1 | Receiver,
  method: M,
  params: object[] = [],
): Promise<z.output<(typeof schemas)[M]>> {
  // Strip unknown wire fields at the boundary, especially payment_preimage.
  const result = schemas[method].safeParse(await request(node, method, params));
  if (!result.success) throw new FiberError("invalid_response");
  return result.data as z.output<(typeof schemas)[M]>;
}

const routeQuote = z.object({
  payment_hash: hash,
  status: z.literal("Created"),
  fee: hex.max(34), // u128 in shannons
  failed_error: z.null().optional(),
  payment_preimage: z.null().optional(),
});
type NodeInfo = z.output<typeof schemas.node_info>;

// Only for the pair verified by inspectDevnet. The v0.10.1 dry-run branch
// returns before persisting a session or sending a packet (fiber/payment.rs).
export async function dryRunRoute(
  { payer, receiver }: { payer: NodeInfo; receiver: NodeInfo },
  amount: number,
): Promise<bigint> {
  if (
    payer.version !== supportedVersion ||
    receiver.version !== supportedVersion ||
    payer.chain_hash !== receiver.chain_hash ||
    payer.pubkey === receiver.pubkey ||
    !/^0[23][a-f0-9]{64}$/.test(receiver.pubkey) ||
    !Number.isInteger(amount) ||
    amount < 1 ||
    amount > 100
  )
    throw new FiberError("state_conflict");
  // No invoice, no keysend, no known preimage and no fallback to a live send.
  const payment_hash = "0x" + randomBytes(32).toString("hex");
  const result = await request(1, "send_payment", [
    {
      target_pubkey: receiver.pubkey,
      amount: "0x" + (BigInt(amount) * shannons).toString(16),
      payment_hash,
      keysend: false,
      dry_run: true,
    },
  ]);
  const quote = routeQuote.safeParse(result);
  if (!quote.success) throw new FiberError("invalid_response");
  if (quote.data.payment_hash !== payment_hash)
    throw new FiberError("state_conflict");
  return BigInt(quote.data.fee);
}

export async function invoice(payment_hash: string, receiver: Receiver = 2) {
  const bill = await rpc(receiver, "get_invoice", [{ payment_hash }]);
  if (bill.invoice.data.payment_hash !== payment_hash)
    throw new FiberError("invoice_mismatch");
  return bill;
}

export async function payment(payment_hash: string) {
  const pay = await rpc(1, "get_payment", [{ payment_hash }]);
  if (pay.payment_hash !== payment_hash) throw new FiberError("state_conflict");
  return pay;
}

async function optional<T>(promise: Promise<T>) {
  try {
    return await promise;
  } catch (e) {
    if (e instanceof NotFound) return null;
    throw e;
  }
}

export function observeInvoice(payment_hash: string, receiver: Receiver) {
  return optional(invoice(payment_hash, receiver));
}

export async function observe(payment_hash: string, receiver: Receiver = 2) {
  const [bill, pay] = await Promise.all([
    observeInvoice(payment_hash, receiver),
    optional(payment(payment_hash)),
  ]);
  return { bill, pay };
}

export function validateInvoice(
  bill: Invoice,
  paymentHash: string,
  amount: number,
): Date {
  const {
    invoice: { data, amount: actual },
  } = bill;
  const expiries = data.attrs.filter((a) => a.expiry_time);
  const seconds = expiries[0]?.expiry_time;
  const algorithms = data.attrs.filter((a) => a.hash_algorithm !== undefined);
  if (
    bill.invoice.currency !== invoiceCurrency ||
    !bill.invoice_address.startsWith(invoicePrefix) ||
    data.payment_hash !== paymentHash ||
    BigInt(actual) !== BigInt(amount) * shannons ||
    algorithms.length !== 1 ||
    algorithms[0].hash_algorithm !== "sha256" ||
    expiries.length !== 1 ||
    data.attrs.some((a) => a.udt_script !== undefined) ||
    !seconds
  )
    throw new FiberError("invoice_mismatch");
  const ms = Number(BigInt(data.timestamp) + BigInt(seconds) * 1000n);
  if (!Number.isSafeInteger(ms) || Number.isNaN(new Date(ms).valueOf()))
    throw new FiberError("invalid_response");
  return new Date(ms);
}

export const send = (invoice: string) =>
  rpc(1, "send_payment", [{ invoice, timeout: expiry }]);
export const cancel = (payment_hash: string, receiver: Receiver = 2) =>
  rpc(receiver, "cancel_invoice", [{ payment_hash }]);
export const settle = (
  payment_hash: string,
  payment_preimage: string,
  receiver: Receiver = 2,
) => rpc(receiver, "settle_invoice", [{ payment_hash, payment_preimage }]);
