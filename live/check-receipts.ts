// npm run live:receipts · read-only verification against the original nodes.
import evidence from "./docs/message-runs.json" with { type: "json" };
import { FiberError, observe, validateInvoice } from "./server/fiber.ts";
import { assertDevnet, bindRecipient } from "./server/recipients.ts";
import { validateMessageRuns } from "./shared/messageRuns.ts";

const originalNodes =
  "New nodes do not contain the old receipts. Use the original local Fiber devnet and its saved node data.";

export async function checkReceipts() {
  const record = validateMessageRuns(evidence);
  const receiver = await assertDevnet(bindRecipient());
  const lines = [
    `Recorded OBS observations · ${record.requiredMs} of ${record.durationMs} ms visible required`,
  ];
  for (const run of record.runs) {
    const { bill, pay } = await observe(run.hash, receiver);
    if (!bill) throw new FiberError("invoice_missing");
    if (!pay) throw new FiberError("payment_unknown");
    validateInvoice(bill, run.hash, record.amount);
    if (bill.status !== run.invoice || pay.status !== run.payment)
      throw new FiberError("invoice_mismatch");
    lines.push(
      `${run.id} · ${run.status} · visible ${run.observedMs} ms · active OBS ${run.obsMs} ms · streaming ${run.streamMs} ms · audio ${run.obsAudio}`,
      `${run.hash} · ${record.amount} test CKB · invoice ${bill.status} · payment ${pay.status}`,
    );
  }
  lines.push(
    "Both receipts match Fiber. OBS measurements come from the saved reports.",
  );
  return lines.join("\n");
}

export function receiptFailure(error: unknown) {
  if (error instanceof FiberError) {
    switch (error.code) {
      case "state_conflict":
        return (
          "Chain, node public key or payment hash mismatch. " + originalNodes
        );
      case "invoice_missing":
      case "payment_unknown":
        return "A saved invoice or payment is missing. " + originalNodes;
      case "node_offline":
      case "rpc_timeout":
        return "Check both local Fiber processes and their RPC ports.";
      case "invoice_mismatch":
        return "Invoice details or payment status differ from the saved receipts.";
      default:
        return "The local Fiber nodes did not return valid receipt data.";
    }
  }
  return "Check the recorded observations in live/docs/message-runs.json.";
}

if (import.meta.main) {
  try {
    console.info(await checkReceipts());
  } catch (error) {
    console.error("Receipts unverified. " + receiptFailure(error));
    process.exitCode = 1;
  }
}
