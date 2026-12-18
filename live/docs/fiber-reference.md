# Checking a Fiber payment

A local installation uses test CKB on a private devnet with [Fiber Network Node 0.10.1](https://github.com/nervosnetwork/fiber/tree/v0.10.1). By default, one node funds viewer requests. In [external mode](payments.md#choose-the-viewer-payer), the viewer uses a separate node on the same private devnet. A channel can use a dedicated local recipient. The hosted site uses [public CKB testnet](payments.md#public-ckb-testnet) instead. Fanfold offers no withdrawals.

## Check a route before a show

From the project root, run the first command for the default recipient and 1 test CKB. The second checks a channel’s configured route for a different amount. Both start from the shared payer. An external sender must check their own route.

```sh
npm run live:route
npm run live:route -- --amount 5 --channel radio
```

The check accepts whole amounts from 1 to 100 test CKB. It verifies the local nodes and asks the payer to build a route using [`send_payment` with `dry_run: true`](https://github.com/nervosnetwork/fiber/blob/v0.10.1/crates/fiber-lib/src/fiber/payment.rs#L2662-L2671). No invoice, hold or transfer is created. If a node rejects the check, verify the devnet configuration and outgoing capacity before trying again.

On the private devnet, our check found a route for **1 test CKB** and estimated a fee of **0 shannons**, for a total of **1 test CKB**. Capacity and fees can change. One CKB equals 100,000,000 shannons. A missing fee makes the estimate unavailable.

## Read a viewer receipt

For a 5 test CKB message on a creator page, follow the same request in **My requests** in the original browser.

| Receipt state | What it means | What to do |
| --- | --- | --- |
| The host accepted | Nothing is reserved yet. The three-minute timer has started. | While the stage is free, confirm a shared hold or request an external invoice and pay it before the deadline. |
| Ready to play | The receiver reports `Received`. In shared mode the payer must also report `Inflight`. The 5 test CKB are reserved. | Wait for the host to start. |
| Checking playback or payment | The show ended and Fanfold is checking the result with Fiber. | Reopen this receipt if the connection drops. Avoid sending a second request. |
| Played and paid | The amount and payment hash match. The receiver reports `Paid`. In shared mode the payer must also report `Success`. | Compare the hash with the creator’s payment statement. |
| Cancellation in progress | Fanfold requested a release and is waiting for confirmation. | Check the final receipt before trying again. |

Fanfold decides whether the show met its [playback conditions](payments.md#what-releases-or-settles-a-hold). For an ordinary message, the card must be visible for at least 75% of the finale. Speech has a separate status. Music and placements requiring a live OBS signal have additional checks. Standalone sponsorships have a different approval sequence.

## Why both nodes matter

The [Nervos hold invoice example](https://github.com/nervosnetwork/fiber-docs/blob/6cf155b8f86a8a84251c2459008ab5f1984d5d18/components/tutorials/fiber-hold-invoice.tsx#L944-L969) separates settlement from verification. Its [multi-hop example](https://github.com/nervosnetwork/fiber-docs/blob/6cf155b8f86a8a84251c2459008ab5f1984d5d18/components/tutorials/multi-hop-payment.ts#L49-L102) follows the same attempt across both nodes. [Channel balances can lag](https://github.com/nervosnetwork/fiber-docs/blob/6cf155b8f86a8a84251c2459008ab5f1984d5d18/components/tutorials/fiber-payment-balance.ts#L3-L18), so a balance change alone cannot verify a receipt.

Fanfold records a shared payment attempt before sending. When a reply is lost, the worker checks the same payment hash. The [Fiber cancellation test](https://github.com/nervosnetwork/fiber/tree/v0.10.1/tests/bruno/e2e/hold-invoice-cancel-failure) illustrates why the payer can take time to report failure after a received invoice is cancelled.

## Open engineering questions

- **Fees.** A future statement could show the [payer’s final fee](https://github.com/nervosnetwork/fiber/blob/v0.10.1/crates/fiber-json-types/src/payment.rs#L78-L92) separately from the creator’s amount. Compare the quote and payment with the same [fee limits](https://github.com/nervosnetwork/fiber/blob/v0.10.1/crates/fiber-lib/src/fiber/payment.rs#L439-L446).
- **Recovery under load.** [FiberNuts](https://github.com/code3ks/fibernuts/blob/7f333fca43e05a12a89c9551572c82c9f5320e00/mint/cdk-fiber/src/lib.rs#L277-L315) provides an example of spacing retries around deadlines. Test simultaneous outages before changing the worker schedule.
- **Personal wallets.** A [browser node](https://www.fiber.world/docs/build/sdk/wasm-node) would need a way to verify the payer’s result after a tab closes. Check [node lifecycle tests](https://github.com/nervosnetwork/fiber/blob/v0.10.1/fiber-js/README.md#L38-L47) and the [TypeScript SDK invoice fields](https://github.com/nervosnetwork/fiber-docs/blob/6cf155b8f86a8a84251c2459008ab5f1984d5d18/content/docs/build/sdk/js.mdx#L219-L250) before adopting it. A hold invoice must keep the preimage private until settlement.

The [MCP guide](mcp.md#browser-actions) lists the actions requiring browser approval. An assistant can request a receipt or a statement after confirmation. External payments show only the [receiver’s evidence](settlement.md). Open invoices stay in Fanfold’s browser interface. The route check above runs in the operator’s terminal.
