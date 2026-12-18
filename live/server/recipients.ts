import { readFileSync } from "node:fs";
import { z } from "zod";
import recorded from "../shared/devnet.json" with { type: "json" };
import * as fiber from "./fiber.ts";
import { Handle } from "../shared/channel.ts";
import {
  isPudge,
  mainnetGenesis,
  pudgeGenesis,
  supportedVersion,
} from "./fiberNetwork.ts";

// Configuration comes only from operator files at process startup. A bad
// file must stop startup without echoing its contents in a parser error.
function readConfig<T>(
  name: string,
  schema: z.ZodType<T>,
  fallback: unknown,
): T {
  const file = process.env[name];
  try {
    return schema.parse(
      file === undefined ? fallback : JSON.parse(readFileSync(file, "utf8")),
    );
  } catch {
    throw Error(`Invalid or unreadable ${name}`);
  }
}

const network = z.literal(isPudge ? "CKB testnet Pudge" : "local Fiber devnet");
const nodeKey = z.string().regex(/^0[23][a-f0-9]{64}$/);
const pins = readConfig(
  "FANFOLD_DEVNET_FILE",
  z
    .object({
      network,
      chain: isPudge
        ? z.literal(pudgeGenesis)
        : z
            .string()
            .regex(/^0x[a-f0-9]{64}$/)
            .refine(
              (value) => value !== pudgeGenesis && value !== mainnetGenesis,
            ),
      version: isPudge ? z.literal(supportedVersion) : z.string().optional(),
      payer: isPudge ? nodeKey.optional() : nodeKey,
      recipient: nodeKey,
    })
    .refine((data) => data.payer !== data.recipient),
  recorded,
);
const ownerHandle = z
  .string()
  .refine(
    (value) => value !== "demo" && Handle.safeParse(value).data === value,
  );
const route = z.strictObject({
  handle: ownerHandle,
  pubkey: nodeKey,
  port: fiber.receiverPort,
  retired: z.boolean().optional(),
});
const { recipients } = readConfig(
  "FANFOLD_RECIPIENTS_FILE",
  z.strictObject({ network, recipients: z.array(route) }),
  { network: pins.network, recipients: [] },
);

const active = new Map<string, string>();
const known = new Map<string, z.output<typeof route>>();
const ports = new Set(Object.values(fiber.ports));
if (ports.size !== 2)
  throw Error("Fiber payer and recipient must use separate ports");
for (const receiver of recipients) {
  const { handle, port, pubkey, retired } = receiver;
  if (
    ports.has(port) ||
    pubkey === pins.payer ||
    pubkey === pins.recipient ||
    known.has(pubkey) ||
    (!retired && active.has(handle))
  )
    throw Error("Conflicting routes in FANFOLD_RECIPIENTS_FILE");
  if (!retired) active.set(handle, pubkey);
  known.set(pubkey, receiver);
  ports.add(port);
}

export function hasDedicatedRecipient(handle: string): boolean {
  return active.has(handle);
}

export type Binding = {
  beneficiary: string | null;
  recipient_pubkey: string | null;
  route_pin: string | null;
};

// Pin the receiver and payer mode. Shared reservations retain the original
// payer key. External reservations have no payer under this service's control.
function pin(owner: string | null, recipient: string | null, external = false) {
  return fiber.sha(
    Buffer.from(
      JSON.stringify([
        pins.chain,
        external ? "external" : pins.payer,
        recipient === null,
        recipient ?? pins.recipient,
        owner,
      ]),
    ),
  );
}

export function bindRecipient(owner?: string, external = false): Binding {
  const beneficiary = owner === undefined ? null : ownerHandle.parse(owner);
  const recipient_pubkey = beneficiary
    ? (active.get(beneficiary) ?? null)
    : null;
  return {
    beneficiary,
    recipient_pubkey,
    route_pin: pin(beneficiary, recipient_pubkey, external),
  };
}

// Reconciliation uses only the saved key. A retired route can finish its
// outstanding reservations, a missing route cannot switch to any other node.
function pinnedNode(
  { beneficiary, recipient_pubkey, route_pin }: Binding,
  external: boolean,
) {
  if (route_pin !== pin(beneficiary, recipient_pubkey, external))
    throw new fiber.FiberError("state_conflict");
  let node: fiber.Receiver = 2;
  if (recipient_pubkey !== null) {
    const saved = known.get(recipient_pubkey);
    if (!saved || saved.handle !== beneficiary)
      throw new fiber.FiberError("state_conflict");
    node = { port: saved.port };
  }
  return node;
}

// A viewer pays from a separate node. Only the pinned receiver is ours.
export async function assertExternalReceiver(
  binding: Binding,
): Promise<fiber.Receiver> {
  const node = pinnedNode(binding, true);
  const receiver = await fiber.rpc(node, "node_info");
  if (
    receiver.version !== supportedVersion ||
    receiver.chain_hash !== pins.chain ||
    receiver.pubkey !== (binding.recipient_pubkey ?? pins.recipient)
  )
    throw new fiber.FiberError("state_conflict");
  return node;
}

export async function inspectDevnet(binding: Binding) {
  if (isPudge) throw new fiber.FiberError("state_conflict");
  const node = pinnedNode(binding, false);
  const [payer, receiver] = await Promise.all([
    fiber.rpc(1, "node_info"),
    fiber.rpc(node, "node_info"),
  ]);
  if (
    payer.chain_hash !== pins.chain ||
    receiver.chain_hash !== pins.chain ||
    payer.pubkey !== pins.payer ||
    receiver.pubkey !== (binding.recipient_pubkey ?? pins.recipient)
  )
    throw new fiber.FiberError("state_conflict");
  return { node, payer, receiver };
}

export async function assertDevnet(binding: Binding): Promise<fiber.Receiver> {
  return (await inspectDevnet(binding)).node;
}
