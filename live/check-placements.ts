// node live/check-placements.ts [--nodes]
// Offline by default. The optional lookup only reads the original devnet.
import evidence from "./docs/fiber-placements.json" with { type: "json" };
import pins from "./shared/devnet.json" with { type: "json" };
import { validatePlacementRuns } from "./shared/placementRuns.ts";

async function checkNodes(record: ReturnType<typeof validatePlacementRuns>) {
  if (
    (process.env.FANFOLD_FIBER_NETWORK ?? "devnet") !== "devnet" ||
    process.env.FANFOLD_DEVNET_FILE !== undefined ||
    process.env.FANFOLD_RECIPIENTS_FILE !== undefined
  )
    throw Error("Use the original local devnet with the bundled node pins.");
  const fiber = await import("./server/fiber.ts");
  if (fiber.ports[1] !== 18221 || fiber.ports[2] !== 18222)
    throw Error("Expected local Fiber ports 18221 and 18222.");
  const { bindRecipient, inspectDevnet } =
    await import("./server/recipients.ts");
  const { payer, receiver } = await inspectDevnet(bindRecipient());
  if (payer.version !== pins.version || receiver.version !== pins.version)
    throw new fiber.FiberError("state_conflict");
  for (const run of record.runs) {
    const { bill, pay } = await fiber.observe(run.hash);
    if (!bill) throw new fiber.FiberError("invoice_missing");
    if (!pay) throw new fiber.FiberError("payment_unknown");
    fiber.validateInvoice(bill, run.hash, record.amount);
    if (
      BigInt(bill.invoice.data.timestamp) !==
        BigInt(Date.parse(run.createdAt)) ||
      bill.status !== run.invoice ||
      pay.status !== run.payment
    )
      throw new fiber.FiberError("invoice_mismatch");
  }
}

export async function checkPlacements(withNodes = false) {
  const record = validatePlacementRuns(evidence);
  if (withNodes) await checkNodes(record);
  return [
    withNodes
      ? "The original Fiber nodes confirm both payment hashes, amounts, invoice times and final statuses."
      : "Offline check passed. The saved readings and payment records are consistent. No nodes queried.",
    record.simulation,
    `Each check requires ${record.requiredMs} of ${record.durationMs} ms. Each hold is ${record.amount} test CKB.`,
    ...record.runs.map(
      (r) =>
        `${r.hash} · browser ${r.observedMs} ms · OBS ${r.streamMs} ms · banner ${r.witnessMs} ms · ${r.invoice} / ${r.payment}`,
    ),
  ].join("\n");
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--nodes")) {
    console.error("Usage: node live/check-placements.ts [--nodes]");
    process.exitCode = 1;
  } else {
    try {
      console.info(await checkPlacements(args[0] === "--nodes"));
    } catch (error) {
      console.error(
        error instanceof Error && error.name !== "ZodError"
          ? error.message
          : "Check the placement data in live/docs/fiber-placements.json.",
      );
      if (args[0] === "--nodes")
        console.error(
          "A fresh devnet cannot verify historical records. Use the original local nodes or omit --nodes for an offline check.",
        );
      process.exitCode = 1;
    }
  }
}
