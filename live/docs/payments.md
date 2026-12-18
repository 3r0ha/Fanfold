# Fanfold test payments

Ordinary public accounts use free placements. The hosted site runs on the public CKB testnet (Pudge). Anyone can pay its sample deal from their own Fiber node. Paid bookings between accounts stay limited to the operator’s invited pair. A local installation defaults to a private devnet with a shared payer and recipient. Creators cannot withdraw funds.

The worker uses PostgreSQL and loopback RPC. The default payer and recipient listen on ports 18221 and 18222. The worker checks the selected recipient and, for shared payments, the payer against the configured public keys and devnet chain hash. The default pair comes from [the recorded local devnet](../shared/devnet.json). A local devnet accepts only `fibd` invoices. Pudge accepts only `fibt`.

## Choose the viewer payer

By default, the shared node funds approved requests when the viewer confirms a hold. Set `FANFOLD_VIEWER_PAYER=external` in the host process to let viewers pay from a separate node on the same private Fiber devnet. This applies to priced requests on creator pages and [marketplace bookings](partnerships.md#run-a-paid-spot). Standalone rounds and catalog orders keep the shared payer. Fanfold records the payer mode when the host accepts a request or prepares a booked spot.

With an external payer, request the invoice while the stage is free. Open **My requests** for a page request or **My deals → Sponsor** for a booking in the original browser profile. Pay once from the separate node before the three-minute countdown ends. [MCP](mcp.md#what-needs-your-approval) can request the invoice after approval. Its address stays on the receipt. See [how to verify settlement](settlement.md).

## Supervised sponsorship sandbox

An operator can run a separate HTTPS installation with an isolated private devnet. This option is off by default. Both the sponsor and creator must be distinct registered accounts on the operator’s allowlist. Other accounts retain free access. General payments remain off.

1. Agree on a price and arrange a time with the operator. When everyone is ready, the creator chooses **Prepare spot → Prepare in Host**. Booking a spot alone moves no funds.
2. Within three minutes the sponsor selects **Review invoice request → Get Fiber invoice** in the deal. Keep the invoice private. The operator checks it and authorizes one payment on a separate node within the same three minutes. The browser has no access to the sending node.
3. Wait for the hold before starting playback. If payment status is unclear, check the original receipt with the operator before taking further action. Fanfold can check the receiver’s invoice. Only the operator can check the sender.

This uses `FANFOLD_PARTNER_SANDBOX=on`, `FANFOLD_PAYMENTS=off`, `FANFOLD_VIEWER_PAYER=external` and registered handles in `FANFOLD_SANDBOX_ACCOUNTS`. For the isolated installation see `live/tools/fiber-sandbox/README.md`.

## Public CKB testnet

The Pudge option covers paid sponsorships between invited accounts. It uses a separate Fiber node for payment and a dedicated receiver. The [Pudge faucet](https://faucet.nervos.org/) funds a CKB testnet address. A [Fiber channel](https://github.com/nervosnetwork/fiber/blob/v0.10.1/docs/public-nodes.md) also needs enough spendable balance in the direction of the payment.

1. Check that the booking says **Pudge**. Arrange the test with the creator before preparing the spot.
2. Open the invoice from the original sponsor browser. Expect an address beginning with `fibt`. Check the recipient, amount and route on your external testnet node before paying once. A private devnet invoice begins with `fibd` and belongs to a different network.
3. Wait for a hold before showing the ad. The receipt confirms what the operator’s receiving node reports. Check the sender separately with the same payment hash. The receiver does not forward funds to the creator’s wallet.

The network is fixed when the brief is posted. A change of installation cannot move a booking to a different network. Keep the original nodes available until all holds are resolved. Statements separate Pudge and private devnet totals. The operator setup lives in `live/tools/fiber-pudge/README.md`. The hosted site has run in this mode since 17 December 2026. Its receiver has public channels to the Nervos testnet relays `bracer` and `bottle` and is described in `live/tools/pudge-public/README.md`.

### Pay the sample deal from your own node

[The sample deal](https://fanfold.antihype.best/#partners/example/brand) needs no account. You need a Fiber node on CKB Testnet with a ready channel to a public node such as `bottle` or `bracer`. The [public nodes guide](https://github.com/nervosnetwork/fiber/blob/v0.10.1/docs/public-nodes.md) shows how to open one.

Without a channel yet, start Fiber Network Node 0.10.1 with the testnet configuration and fund its address from the [Pudge faucet](https://faucet.nervos.org/). Then make these RPC calls on your node. We used the same calls on 17 December; the channel was ready within minutes.

```
connect_peer   {"address": "/dns4/bottle.fiber.channel/tcp/8119/p2p/QmXen3eUHhywmutEzydCsW4hXBoeVmdET2FJvMX69XJ1Eo"}
open_channel   {"pubkey": "02b6d4e3ab86a2ca2fad6fae0ecb2e1e559e0b911939872a90abdda6d20302be71", "funding_amount": "0xba43b7400", "public": true}
list_channels  {}    # repeat until the state is ChannelReady
```

`0xba43b7400` is 500 CKB, the smallest channel the relays accept.

1. Play the deal until it is booked, then choose **Pay … test CKB from my Fiber node**. Fanfold creates a hold invoice for 5–7 test CKB on its receiver and shows an address beginning with `fibt`. It expires in 15 minutes.
2. Call `send_payment` with that invoice on your node. **Pay with one RPC call** on the page gives a ready `curl` command. Your node reports `Inflight`. The page shows **Fiber is holding … test CKB** once the receiver reports `Received`.
3. Run the sample spot and choose the outcome. You play the operator here. **Settle … test CKB on Fiber** makes Fanfold release the preimage, and your node reports `Success`. **Cancel the hold on Fiber** cancels the invoice, and your node reports `Failed` with the amount back in your channel.

Playback in this example is simulated. Settled test CKB stay on the pilot’s receiver. Each browser can open four sample payments an hour. One network address can have three unpaid invoices at a time and eight an hour. Recorded examples are in `testnet-payments.json` in the source. The channel funding transactions are on the Pudge explorer: [receiver](https://pudge.explorer.nervos.org/transaction/0x94e2104cb6ad82d223b588ef9ea609310b1f136759465cebb142f765e848c53f) and [sender](https://pudge.explorer.nervos.org/transaction/0xc2837bc6e6b9266057a565010ca9b6848339e7b05b2be1701ebb28ac348d3966).

## Check the route before a show

In the project directory, run `npm run live:route` to estimate the fee for 1 test CKB. Use `npm run live:route -- --amount 5 --channel radio` to check a different amount and recipient. The command checks the route from the shared payer to the configured recipient and uses [Fiber v0.10.1’s route simulation](https://github.com/nervosnetwork/fiber/blob/v0.10.1/crates/fiber-lib/src/fiber/payment.rs#L2662-L2671). It creates no invoice or hold. A quote is a snapshot. Liquidity and fees can change before payment. An external sender needs to check the route from their own node.

## What releases or settles a hold

**Creator page.** Up to 40 paid approvals can await confirmation at once, including while another show runs. Each approval starts an independent three-minute countdown without creating a hold. Once the stage is free, the host can use it for a free show or rehearsal while the approvals wait. Accepting a free request or trial occupies the stage immediately.

The first viewer to successfully request a hold or invoice takes the stage. An external invoice can occupy the stage while it awaits payment. If it is busy, the viewer receives a [409 response](api.md#waiting-for-confirmation) and no hold is placed for that attempt. The original approval and deadline stay in effect. Refresh the ticket and retry manually before time runs out. The system never charges a waiting viewer automatically when the stage clears. If settlement takes more than 10 seconds, the stage becomes available while reconciliation continues in the background. The original receipt stays unresolved until Fiber confirms the outcome.

**Marketplace booking.** Accepting the latest offer reserves a spot. A confirmed calendar time never starts playback. The creator prepares the approved ad before the brief deadline, opening a three-minute funding window. The sponsor can cancel before requesting the hold or invoice. An unsuccessful or cancelled run returns the spot to the campaign. New offers still require an open brief.

**Standalone sponsorship.** A show created in Studio takes the stage immediately. The sponsor confirms the hold first and the host can then approve or reject the placement. Funding has a three-minute deadline. Once all pledges are held and the room reaches `ready`, the host has three minutes to start.

The [room service](../server/room.ts) checks effects as each funded scene ends and checks the final card when the show reaches a winning ending. Each required measurement must reach **75% of its own scene’s duration**. A 15-second scene needs 11,250 ms per required measurement. Intro time never contributes to final visibility. A missed start deadline, a stop before settlement, a cancellation path, a missed requested track or a failed threshold triggers cancellation.

| Measurement                        | When required                                                | What counts                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `observedMs`                       | Every paid show                                              | Visible playback in Host or the overlay. The player checks that at least half the frame is in view. For text spots, the player requires 95% visibility of the sponsor credit. For messages, video requests and masks, the same check applies to each line of the alert, including the sender. For artwork it also checks image loading and at least 95% visibility of the banner element. |
| `effects[].observedMs` for `mask`  | Each scene reached with a mask                               | Mask camera reports the effect drawn on a detected face. Camera readiness alone earns no time.                                                                                                                                                                                                                                                                                            |
| `effects[].observedMs` for `wheel` | Each random scene reached                                    | Host or its overlay reports the visible wheel. The sector selects a branch without a prize or payout to the viewer.                                                                                                                                                                                                                                                                       |
| `audioMs`                          | A winning scene with music                                   | Advancing, unmuted playback in the tab that started the show. The selected track must play in its designated finale.                                                                                                                                                                                                                                                                      |
| `streamMs`                         | A paid sponsor spot or round with `requireObs: true`         | The active OBS Browser Source reports streaming during visible playback. A Host preview by itself cannot meet this condition.                                                                                                                                                                                                                                                             |
| `witnessMs`                        | A paid marketplace banner booked with `requireWitness: true` | The operator’s separate video feed shows the agreed artwork in the expected position. Live OBS is also required.                                                                                                                                                                                                                                                                          |

A four-second spin followed by a 12-second viewer card needs at least three seconds of wheel time and nine seconds of card time. If the spin also uses a mask, the mask needs three seconds independently. Skipped branches add no requirements. An early transition can cancel payment. Check [effect readings](api.md#effect-readings) for each stage.

**Tips with a video request.** The viewer sends [one donation with a YouTube link](donations.md#ask-the-host-to-play-a-video). After the host accepts, the viewer confirms the hold. Fanfold uses the donation alert’s visible time to decide whether to settle. The host can skip or stop the clip without cancelling the tip. Anyone can open the link for free. See [YouTube’s playback integrity rules, III.F.3](https://developers.google.com/youtube/terms/developer-policies).

For ordinary browser playback and OBS, the server credits only adjacent reports from the same actor UUID, at most 800 ms apart. Reports from different sources cannot fill one another's gaps. Overlapping intervals across sources count once per metric. Both ends of an OBS streaming interval must report streaming. The separate `obsMs` reading includes active time both on and off stream. For example, 15 seconds of source activity and 10 seconds of streaming fail the live requirement on a 15-second spot. A free trial has no invoice.

### Sponsor choice and trust boundary

On a creator page the sponsor can choose **Require a live OBS stream** when submitting the paid spot. For a standalone round the host chooses **Require OBS live signal** in **Set up a round → Sponsor** before sharing the sponsor link. The condition cannot be changed when confirming the hold. See [both request formats](api.md#sponsor-banners).

Host checks the [diagnostic feed](api.md#obs-source-diagnostics) before enabling the start button for a live-signal placement. A source pulse expires after 3,500 ms. Camera and video window reports help the host prepare those outputs. No pulse contributes to playback time. The server checks reported frame intervals when deciding whether to settle.

Browser visibility and OBS streaming are client reports. They cannot establish whether another layer covered the ad or whether a platform distributed it. [Source events](../tests/obs.test.ts) and [frame timing](../tests/playback.test.ts) are simulated in tests.

For [independent verification](partnerships.md#independent-verification), the operator must configure a separate feed for the creator. Only paid marketplace banners booked with this condition use it. During the ad, the operator’s reader compares video samples with the booked artwork. Each clock must reach 75% separately. For a 12-second banner, 12 seconds visible, 11 seconds streaming and 8 seconds detected in the operator feed trigger cancellation. The minimum is 9 seconds for each clock.

There is no grace period for late video. A delayed feed or a missed match can cancel a genuine showing. A false match is possible too. The check relies on the operator’s feed selection and cannot establish the feed’s origin, audience reach or sales. QR clicks have no effect on payment. Operator setup is in `live/tools/witness.md`.

## Reconcile a result

For a marketplace spot, open [My deals](http://127.0.0.1:4320/#partners/deals), choose **Creator** or **Sponsor** and filter by **Playback reports**. A sponsor can download a report for a settled or cancelled paid spot with playback data. Compare the payment hash and amount with the receipt. **Agreed** already includes held and paid amounts. The operator feed reading, when required, is separate from the browser readings.

1. A requester can open **My requests** in the original browser. A private paid receipt matches the room, amount and payment hash. The downloaded report includes timing and the agreed thresholds. If a room says it was paid but the matching receipt is missing, treat the amount as unverified.
2. A standalone sponsor can open **My sponsor reports** in the browser that placed the hold. `GET /api/sponsorships` uses that browser's guest cookie to find the latest 30 finished sponsorships across channels. Keep the cookie to reopen an individual report. The round ID alone grants no private access.
3. The creator or the original standalone sponsor can open `#history/ROOM_UUID` for the [round report](api.md#round-reports). Check `outcome` and `paidCKB`. A group round may settle only some pledges. For `unverified`, the total is `null`.
4. The creator can use **Creator account → Payment statement** or `#statement` to [filter reservations](api.md#creator-payment-statement) by source, status and time since reservation. Compare payment hashes. The statement header identifies the node type for new reservations. Each row and the **Recipient node** column in the CSV refer to the original reservation. **Confirmation source** shows whether the check used the receiver alone or both nodes. The confirmed total combines matching test CKB payments across node types.

Component purchases have their own holds. To publish a paid pack in the app, sign in while test payments are enabled. Before buying, check the [minimum scene length](api.md#component-catalog) with the original timing or **Start at zero**. The [catalog worker](../server/catalog.ts) settles a matching held order without any show or playback requirement. Once a pack is unlisted, existing orders can still complete and paid owners keep access. New purchases and retries after a cancellation must wait for relisting.

## Running with a fresh local devnet

A new local devnet can generate different node keys. After independently verifying that you control both nodes and they run on your private development chain, create `.local/fanfold-devnet.json`. Copy the public fields from each node's `node_info`. Both nodes must report the same `chain_hash`. Use the following shape, replacing the placeholders.

```json
{
  "network": "local Fiber devnet",
  "chain": "<chain_hash>",
  "payer": "<first node pubkey>",
  "recipient": "<second node pubkey>"
}
```

Set `FANFOLD_DEVNET_FILE=.local/fanfold-devnet.json` in the server environment and restart the server. Never include wallet secrets. Use a fresh database for a different chain. Keep the original chain and node data until existing payments have completed.

## Dedicated devnet recipients

This option is for an operator who already runs extra Fiber nodes on the same local chain. The current two-node installation uses only the shared recipient. [Tests of separate recipients](../tests/routing.test.ts) simulate the node RPCs. An assignment alone does not create a node, fund a channel or give a creator control of a wallet.

Keep the base pair and chain in `FANFOLD_DEVNET_FILE` or use the recorded defaults. For additional nodes, set `FANFOLD_RECIPIENTS_FILE=.local/fanfold-recipients.json` in the host process. Replace the placeholder with the verified public key for the node serving the channel. Restart the server after changing the file.

```json
{
  "network": "local Fiber devnet",
  "recipients": [
    {
      "handle": "radio",
      "pubkey": "<compressed public key>",
      "port": 18223
    }
  ]
}
```

- Use the exact lowercase account handle matching `^[a-z][a-z0-9_-]{2,23}$`. The guest handle `demo` is reserved. The file accepts only the fields shown and an optional boolean `retired` on each recipient.
- Each public key begins with `02` or `03` and has 64 more lowercase hexadecimal digits. Each port is an integer from 1024 to 65535 on `127.0.0.1`. Keys and ports must be unique across the base pair and all additional nodes, including retired entries. Use at most one active entry per handle. An invalid [mapping](../server/recipients.ts) prevents startup.
- The server chooses the recipient when it records a new pledge or a pack order. A pledge uses the room owner. A pack order uses the publishing account. Without an active entry the new reservation uses the shared recipient. A fresh purchase after cancellation gets a new reservation. Repeating an existing reservation keeps its original recipient.

**Changing recipients.** Keep the old node available. Add `"retired": true` to its entry and add the replacement as the active entry for the same handle. To return to shared routing, retire the old entry without adding a replacement. Restart the server and check the [payment statement](api.md#creator-payment-statement). Wait until all prior reservations on the old node have reached `paid` or `cancelled` before removing it. The statement distinguishes shared and dedicated nodes. It cannot distinguish two dedicated nodes. Retain the operator's mapping history until reconciliation is complete.

**Recovery.** Each reservation keeps its chain, payer mode, recipient and channel. Moving the same node to another loopback port is supported. A missing dedicated route or mismatched identity causes `state_conflict`. Restore the original identities, channel and correct local port, then restart. The worker cannot redirect an existing reservation to a different recipient. Older rows created before this feature use the shared node, so keep the original pair available until those rows finish.

## Guarantees and limits

A round and participant pair can reserve one integer amount from 1 to 100 test CKB. The worker stores an independent random preimage per pledge. For shared payments, it records the attempt before sending and checks both nodes after an ambiguous response. It never sends the same payment twice. A crash before transmission can therefore cause a missed pledge. For an external invoice, the worker contacts only the receiver. The separate payer controls the send. In the supervised sandbox that payer belongs to the operator.

The application decides the result. The receiver reports `Received` for a hold and `Paid` for a settled invoice. The shared payer must also report `Inflight` and then `Success`. For an external payer, Fanfold verifies the receiver’s invoice and has no access to the sender’s payment status. Uncommitted pledges are scheduled for cancellation after 20 minutes, three consecutive errors, or a confirmed payment failure. If either node is unavailable, release can take longer. Completed rows discard their preimages. The database and the operator are trusted while holds are active.
