# When a viewer request pays

A local Fanfold installation uses test CKB on a private Fiber devnet. The hosted site’s sample deal uses [public CKB testnet](payments.md#public-ckb-testnet). A **hold** reserves funds while the show runs. **Settlement** pays the recipient. The service operator controls the server and its decision to release funds. This setup offers no real deposits or withdrawals.

## What triggers payment?

The [queue](../server/queue.ts) sends a request to the host for review. Approval starts a three-minute countdown. Approval alone reserves nothing. While the stage is busy, the viewer can wait or withdraw. The original deadline stays in effect.

The [room service](../server/room.ts) fixes the payment method at approval. The viewer must confirm in time. Once the hold is in place, the host has three minutes to start.

| Payment method | What the viewer does | Evidence of a hold | Evidence of payment |
|---|---|---|---|
| Shared, the default | Confirm the hold. Fanfold’s local node sends the payment. | Receiver reports `Received`, payer reports `Inflight` | Receiver reports `Paid`, payer reports `Success` |
| External | Request an invoice and pay it from a separate node on the same devnet before the countdown ends. | Receiver reports `Received` | Receiver reports `Paid`. Fanfold has no access to the payer’s result. |

`FANFOLD_VIEWER_PAYER=external` applies to priced requests on creator pages, including sponsor spots. Only the original viewer’s individual receipt can show the open invoice. Standalone rounds and catalog orders keep the shared payer.

For each payment, the [worker](../server/pay.ts) generates a secret and puts its hash on the invoice. The receiver needs the secret to collect the funds. Fanfold supplies it only after the server records a decision to settle.

The room’s `advance` function requires **75% visibility** of the final scene. A 15-second scene needs 11.25 seconds. The introduction earns no time. A requested song also needs 11.25 seconds of advancing music. A sponsor requiring live OBS needs 11.25 seconds of reported streaming. Speech is optional for message payments. A missed threshold, timeout or early stop starts cancellation.

A paid wheel or mask also needs 75% coverage in every scene where it appears on the chosen path. For example, a 12-second mask scene needs nine seconds of a visible mask on a detected face. For a tip with a video request, check how long the donation alert was visible. The host can skip or stop the clip without affecting settlement. See [per-scene checks](payments.md#what-releases-or-settles-a-hold).

The [player](../src/frames.ts) checks visibility and image loading. The server counts adjacent reports from the same source up to 800 ms apart and counts overlapping visibility once. It trusts browser reports. These cannot prove broadcast delivery, audience size or what viewers heard.

## What happens if a reply is lost?

The queue locks the ticket and checks stage availability before reserving. Repeating confirmation returns the existing request. The [payment worker](../server/pay.ts) records its send attempt before contacting the shared payer. On restart it checks the same payment hash. It never sends that payment again. For external invoices it only contacts the receiver.

The worker records one decision, `settle` or `cancel`. The stage can reopen after ten seconds of pending settlement. The original payment remains unresolved until Fiber confirms the result. Check **My requests** before submitting another request. A new request can create another payment.

## Check the evidence

Match the amount and payment hash in the [viewer receipt](../server/queue.ts) and [round report](../server/history.ts). Missing or conflicting evidence stays unverified. See [OBS results](review.md#donations-in-obs-studio).

Run these checks from the repository root with Node.js, PostgreSQL’s `initdb` and `pg_ctl`. They use temporary databases and simulated Fiber replies.

```sh
node --test --test-concurrency=1 live/tests/{waiting,externalTicket,externalPayment,pay,slowSettlement}.test.ts
```
