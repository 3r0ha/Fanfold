// Network selection is an operator setting, never an invoice or request field.
// Pudge get_block_hash("0x0") matches the node_info example in
// https://github.com/nervosnetwork/fiber/blob/develop/docs/public-nodes.md
export const pudgeGenesis =
  "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606";
export const mainnetGenesis =
  "0x92b197aa1fba0f63633922c61c92375c9c074a93e85963554f5499fe1450d0e5";

const selected = process.env.FANFOLD_FIBER_NETWORK ?? "devnet";
if (selected !== "devnet" && selected !== "pudge")
  throw Error("FANFOLD_FIBER_NETWORK must be devnet or pudge.");
export const isPudge = selected === "pudge";
export const invoiceCurrency = isPudge ? "Fibt" : "Fibd";
export const invoicePrefix = isPudge ? "fibt" : "fibd";
export const supportedVersion = "0.10.1";

if (isPudge) {
  if (
    process.env.FANFOLD_PARTNER_SANDBOX !== "on" ||
    process.env.FANFOLD_PAYMENTS !== "off" ||
    process.env.FANFOLD_VIEWER_PAYER !== "external"
  )
    throw Error(
      "Pudge requires the external sponsorship sandbox with general payments off.",
    );
  if (
    !process.env.FANFOLD_DEVNET_FILE ||
    process.env.FANFOLD_RECIPIENTS_FILE !== undefined
  )
    throw Error("Pudge requires one pinned receiver in FANFOLD_DEVNET_FILE.");
}
