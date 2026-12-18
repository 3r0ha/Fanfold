// node --env-file-if-exists=.local/db.env live/check-route.ts [--amount 1] [--channel radio]
import { parseArgs } from "node:util";
import { dryRunRoute, FiberError, shannons } from "./server/fiber.ts";
import { Handle } from "./shared/channel.ts";

const usage = "node live/check-route.ts [--amount 1..100] [--channel handle]";

export function routeOptions(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      amount: { type: "string", default: "1" },
      channel: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return null;
  if (!/^(?:[1-9]\d?|100)$/.test(values.amount)) throw Error(usage);
  const handle =
    values.channel === undefined
      ? undefined
      : Handle.parse(values.channel.replace(/^@/, ""));
  if (handle === "demo") throw Error(usage);
  return { amount: Number(values.amount), handle };
}

function ckb(value: bigint) {
  const fraction = (value % shannons)
    .toString()
    .padStart(8, "0")
    .replace(/0+$/, "");
  return (value / shannons).toString() + (fraction ? "." + fraction : "");
}

export async function checkRoute(amount = 1, handle?: string) {
  if (process.env.FANFOLD_PAYMENTS === "off") throw Error("disabled");
  const { bindRecipient, inspectDevnet } =
    await import("./server/recipients.ts");
  const binding = bindRecipient(handle);
  const pair = await inspectDevnet(binding);
  if (pair.payer.version !== "0.10.1" || pair.receiver.version !== "0.10.1")
    throw Error("version");
  const fee = await dryRunRoute(pair, amount);
  const route = binding.recipient_pubkey ? "dedicated" : "shared";
  return [
    "Local Fiber devnet · route found for " +
      (handle ? "@" + handle : "the default recipient"),
    `Using the ${route} node ${pair.receiver.pubkey}.`,
    `Amount ${amount} test CKB · estimated fee ${ckb(fee)} test CKB (${fee} ${fee === 1n ? "shannon" : "shannons"})`,
    `Estimated total ${ckb(BigInt(amount) * shannons + fee)} test CKB.`,
    "Dry run only. No funds reserved. The route and fee can change before payment.",
  ].join("\n");
}

export function routeFailure(error: unknown) {
  if (error instanceof FiberError) {
    switch (error.code) {
      case "rpc_timeout":
      case "node_offline":
        return "A local node did not respond. Check both Fiber processes and RPC ports.";
      case "rpc_rejected":
        return "A node rejected the check. Check channel readiness and outgoing capacity for this amount.";
      case "invalid_response":
        return "Unexpected node response. The route and fee could not be verified.";
      case "state_conflict":
        return "The node identities, chain or response hash did not match. Check the configured devnet.";
    }
  }
  if (error instanceof Error && error.message === "version")
    return "This rehearsal requires Fiber 0.10.1 on both local nodes.";
  if (error instanceof Error && error.message === "disabled")
    return "Test payments are disabled in this environment.";
  return "Could not verify the local devnet. Check the devnet and recipient configuration files.";
}

async function main() {
  let options: ReturnType<typeof routeOptions>;
  try {
    options = routeOptions(process.argv.slice(2));
  } catch {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  if (!options) return console.info(usage);
  try {
    console.info(await checkRoute(options.amount, options.handle));
  } catch (error) {
    console.error("Route unverified. " + routeFailure(error));
    process.exitCode = 1;
  }
}

if (import.meta.main) await main();
