# What we verified in Fanfold

[Fanfold](https://fanfold.antihype.best/) runs free requests and shows. Its sample deal takes real holds on the public CKB testnet, paid from the visitor’s own Fiber node. Two invited accounts can test paid bookings.

[Run a free test](donations.md#run-a-free-test) · [Check a payment](payments.md#reconcile-a-result) · [Compare workflows](workflows.md) · [Explore MCP](mcp.md)

## Public testnet payments on 17 December 2026

A separate computer ran its own Fiber node with a public channel to the Nervos relay `bottle`. Fanfold’s receiver on the hosted server has a public channel to `bracer`. Each payment went sender → bottle → bracer → receiver. The fee was 0.2% of the amount, two 0.1% hops. Later that day the receiver also opened a channel to `bottle`, so a payment from a node on `bottle` now needs one relay hop.

| Run | Amount | Outcome chosen | Receiver invoice | Sender payment |
| --- | ---: | --- | --- | --- |
| RPC check before the app | 1 test CKB | Settle | Paid | Success |
| Sample deal in a browser | 6 test CKB | Settle | Paid | Success |
| Sample deal, filmed | 6 test CKB | Settle | Paid | Success |
| Sample deal, filmed | 6 test CKB | Cancel | Cancelled | Failed |

While each spot ran, the receiver reported `Received` and the sender reported `Inflight`. Fanfold kept the preimage until the visitor chose the outcome. Playback in the sample is simulated. Hashes and both node keys are in `testnet-payments.json` in the source. The channel funding transactions are on the Pudge explorer: [receiver](https://pudge.explorer.nervos.org/transaction/0x94e2104cb6ad82d223b588ef9ea609310b1f136759465cebb142f765e848c53f) and [sender](https://pudge.explorer.nervos.org/transaction/0xc2837bc6e6b9266057a565010ca9b6848339e7b05b2be1701ebb28ac348d3966). Anyone with a testnet node can repeat this on [the sample deal](https://fanfold.antihype.best/#partners/example/brand).

## Two private devnet payments on 17 December 2026

[Compare the receipts](http://127.0.0.1:4320/#partners/receipts) from a private devnet. Each five-second booking required 3,750 ms on **each** clock. We generated browser events, OBS signals and video frames. Two separate Fiber nodes held 1 test CKB per booking. Before the decision, the receiver reported Received and the payer reported Inflight.

| Browser | OBS live | Banner in video | Final invoice | Final payment |
| --- | --- | --- | --- | --- |
| 4,815 ms | 4,815 ms | 0 ms | Cancelled | Failed |
| 4,748 ms | 4,748 ms | 4,746 ms | Paid | Success |

The first payment failed because Fanfold deliberately cancelled its invoice. On the second run it supplied the preimage to the receiver. Both nodes confirmed the final states. The operator controls the video input and settlement. Neither run measured a live audience or paid a personal wallet.

### Reproduce the checks

From the repository root with Node.js 24+ and dependencies installed, run `node live/check-placements.ts`. This checks the saved times, amounts and state combinations offline. The hashes alone cannot prove payment on a public explorer.

Only the original nodes can recheck those invoices with `node live/check-placements.ts --nodes`. We used that command to compare both hashes, amounts, timestamps and final states.

To create **new** invoices, start a funded private devnet with `npm run live:demo` and wait for an open channel. In another terminal, with PostgreSQL tools `initdb` and `pg_ctl` on your PATH, run `FANFOLD_CHECK_WITNESS=on npm run --silent live:partners`. This spends 1 private test CKB plus any routing fee on the successful run. It uses a temporary database and prints new hashes and timings. The expected outcomes are one cancellation and one settlement.

## Video checks and campaign reports on 15 December 2026

On an isolated PostgreSQL instance, the operator reader consumed synthetic RGB24 frames. Both participants saw the signal change from missing to recent to stale. Partial frames did not refresh it. The API omitted current frame activity for guests, other accounts and ended deals. A locked status table returned an unknown signal while the booking remained readable.

In the [interactive example](http://127.0.0.1:4320/#partners/example/checks), the simulated hold qualified at 9 seconds of banner matches and failed at 8.75 seconds. A separate browser fixture compared three finished placements. One passed, one was 1 ms short, and one lacked a usable reading and matching receipt. Only the matching receipt contributed to the confirmed amount. These checks used synthetic data without a broadcast or a new Fiber payment.

## Sponsorship checks on 14 December 2026

### Free bookings in Host

We tested two routes with temporary accounts and a local database. In the first, the streamer used the browser and the sponsor used the API. In the second, both parties used the browser from the invitation through the report.

| Route | Booked | Visible in Host | Started early by |
|---|---:|---:|---:|
| Streamer applied to a public brief | 12 s | 11.766 s | 19 min |
| Sponsor invited a listed channel | 5 s | 4.750 s | 17 min 26 s |

Both sides saw the same times. After the first run, we added a warning about early starts. In the second, the streamer saw it and deliberately started early to check the report. The two JSON exports for that booking matched exactly. Open **See playback reports and Fiber receipts** on the [home page](http://127.0.0.1:4320/#home) for both examples.

The browser measured each banner after a three-second intro. There was no OBS broadcast or payment. These tests cover software behavior. [The pilot with five real pairs](pilot.md) is still planned.

### Separate payment checks on a private devnet

Before the switch to testnet, on the hosted service, two test accounts negotiated a five-second spot from 2 to 1 test CKB. The operator approved one invoice on a separate private devnet node. After the hold, a test client sent simulated visibility signals. The server counted 4,752 ms. The receiver reported a paid invoice and the booking showed 1 test CKB settled. The test profile stayed unlisted and the brief was closed.

In a separate local check, a second video input had to match the banner. With 4,888 ms of simulated display and OBS signals but no matching frames, Fiber cancelled the hold. A second attempt matched for 4,810 ms and settled 1 test CKB. The input was synthetic. Neither check involved a broadcast or measured audience reach.

**Public testnet status.** Before 17 December the Pudge configuration had offline coverage only, for the invoice format, receiver identity, funding permissions and separation of old reservations. The first section lists the live testnet payments since then. No transfer to a creator’s personal wallet is claimed.

## Linux launcher check

In a clean Debian Bookworm container on Linux x86_64, CKB 0.210.0 and two Fiber 0.10.1 nodes started and agreed on the genesis hash. This check covered node startup only. It did not open a channel, start the web service or test payments on Linux.

## One donation in two tabs

In a two-tab walkthrough on macOS with PostgreSQL and a shared test payer, the viewer offered 5 test CKB under the name Mira. Before submitting, the viewer saw the card and the line prepared for speech. The creator listened to the preview and approved the request in a second tab. The viewer then confirmed the hold. A 15-second message needs 11.25 seconds of visible playback to qualify for payment.

| Check | Result |
|---|---|
| Host audio | The computer’s audio output carried the cue, donor name, amount and both sentences of the message. |
| Connection loss | The server counted 3.63 seconds. The viewer saw **Round cancelled**. |
| Next attempt | The server counted 14.81 seconds. The creator saw **Settled on devnet** and the viewer saw **Played and paid** for 5 test CKB. |
| Free replay | **Replay free** opened a separate round marked **Replay**. **Stop voice** ended speech while the card stayed visible. The viewer kept the original receipt. |
| Anonymous auto-play | Turning auto-play off during the countdown kept the message ready. Turning it back on started the show. The card displayed **Anonymous** for 14.74 seconds of confirmed playback. |
| Channel statement | Three holds yielded two confirmed payments of 5 and 1 test CKB and one cancellation of 5 test CKB. The replay added no hold. |

These figures belong to the two-tab test. The OBS checks below used a separate channel.

## Donations in OBS Studio

We used a 1920 × 1080 Browser Source in a separate OBS scene collection. OBS supplied the playback reports. We left recording and streaming off.

### Two saved receipts

The two runs shown in the [rehearsal](https://fanfold.antihype.best/#demo) each reserved 1 test CKB through the shared payer. The message needed 22.5 seconds of visible playback in a 30-second slot. Neither run was broadcast.

| OBS visibility | Receiver invoice | Shared payer | Result |
|---|---|---|---|
| 22.273 s | `Cancelled` | `Failed` | The message fell 227 ms short. The hold was released. |
| 29.749 s | `Paid` | `Success` | The 1 test CKB payment settled. |

`npm run live:receipts` passed. This read-only check matched each saved payment hash, invoice amount and final statuses against the original Fiber nodes. A fresh devnet cannot reproduce these historical lookups. The visibility measurements come from the saved OBS reports.

### Other OBS checks

| Run | What happened |
|---|---|
| Under load | OBS reported 21.892 seconds out of 30. That fell short of the 22.5-second threshold and the hold was cancelled. |
| After adjusting frame reporting | The next two cards met the visibility requirement. Speech synthesis timed out on both, but the payments settled. |
| After preparing speech at approval | Two consecutive runs reported 29.032 and 27.490 seconds of visible playback. Speech finished on both. The OBS mixer showed a signal on the repeat. Both 1 test CKB payments reached invoice **Paid** and payment **Success**. |

For ordinary messages, the payment condition is visible time on the main card. The three-second intro does not count. A card can qualify even if the host stops speech or the audio device fails. An active meter confirms a signal at the mixer. It cannot establish what an audience heard.

To repeat the check on a private devnet, run `npm run live:obs`. Follow the printed instructions in an isolated scene collection. Each run uses a 1 test CKB request and can settle a test payment. For a rehearsal without a hold, use [Host’s free test](donations.md#send-sound-to-obs).

## External payer checks

Both checks passed with real Fiber nodes on the same private devnet. Each used a temporary PostgreSQL cluster and a separate Fiber payer process. The viewer client initiated a single payment of 1 test CKB per run. The ledger contacted only the receiver. Neither check ran the browser UI or OBS.

| Command | Receiver invoice | Viewer’s payment | Result |
|---|---|---|---|
| `npm run live:external` | `Paid` | `Success` | Settled |
| `npm run live:external -- --cancel` | `Cancelled` | `Failed` | Released |

The viewer client checked its own payment status. In external mode, the ledger records `payment: null` and uses the receiver’s invoice to confirm [settlement](settlement.md). These checks exercised the ledger decisions directly. They provide no evidence about playback.

### Viewer requests on Fiber

`npm run live:effects` used an isolated database, a separate viewer payer and two private Fiber nodes. Each request reserved 1 test CKB. The test sent synthetic visibility signals through the same HTTP handlers used by Host. No camera, browser player or OBS instance participated in this check.

| Viewer request | Signals sent | Receiver / payer |
|---|---|---|
| Mask | 4.904 s of alert, no mask on a face | Cancelled / Failed |
| Spin cycle | 6.916 s of wheel, challenge completed, 4.857 s of alert | Paid / Success |
| Tip with a YouTube link | Host received the link, skipped the video and showed 4.859 s of alert | Paid / Success |

The alert minimum was 3.75 seconds. The wheel needed 5.25 seconds. The mask needed 3.75 seconds on a face in addition to the alert. The video itself had no playback requirement.

## Creator, viewer and sponsor workflows

After the OBS runs we added a check for the visibility of the text itself. In a separate browser test, a custom message and a text ad both produced frame reports when fully visible. With only the top 52% of each player visible and the text clipped out, both counters stayed at zero. This check used the rendering and measurement code without sending reports to a live channel or settling an invoice.

- **Creator.** The host can preview the spoken line and check its estimated length. Other priced requests can be approved while a viewer decides. If payment checks run past the ten-second grace period, the stage can reopen while the server continues checking.
- **Viewer.** The receipt keeps the amount even when the creator hides it on screen. Pending and cancelled messages stay off the public feed. During playback the receipt links to the current show.
- **Component artist.** The creator can copy eligible Studio layers into the message background. The editor tracks new paid purchases and excludes marked layers from public reuse. Authors still need to check rights on older or manually imported work.
- **Sponsor.** A sponsor can try a banner over a still, choose its position and require a live OBS signal. The report separates visible time, active source time and streaming time. Two tests with simulated signals produced **Cancelled / Failed** without sufficient streaming time and **Paid / Success** when the requirement was met. The operator can repeat these tests with `npm run live:sponsor` on a funded private devnet.
- **Assistant.** The local MCP client prepared a viewer quote without submitting a request. Separate approvals covered submission, moderation and access to private Studio data. A free trial reached the Host handoff and stayed ready for a manual start. Cancelling it left the statement empty. See [integration checks](mcp.md#verify-the-integration).

## Limits of this review

Apart from the public testnet runs, the browser and OBS checks used a shared test payer. Dedicated channel routing was tested with simulated node responses. The tests did not include a public broadcast, camera tracking, audience measurement, real deposits or withdrawals.

The [creator pilot](pilot.md) is planned. We have no participant results yet on first-time setup, repeat use or willingness to pay. For the workflow comparisons, see [other services](competitors.md).
