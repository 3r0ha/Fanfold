# Fanfold

**[Live site](https://fanfold.antihype.best/)** · **[Watch the demo · 2:11](https://drive.google.com/file/d/1tlGXHkKpB3e_ZRWwqUKp6gogcuko73xC/view?usp=sharing)** · **[Try a deal](https://fanfold.antihype.best/#partners/example/brand)** · [Fiber payment records](live/docs/testnet-payments.json) · [Documentation](https://fanfold.antihype.best/#docs)

Fanfold is a marketplace for livestream sponsorships. A streamer can apply for a campaign, even if they’ve never had a sponsor. A brand can compare channels by audience, invite up to 25 streamers to one brief and negotiate a rate and time with each of them. The streamer approves the banner and starts it in OBS. Both sides get the same playback report.

Each paid spot has its own Fiber hold. If a brand books ten channels and one streamer switches scenes too early, that hold can be cancelled while the other nine settle.

[![Watch Fanfold in action. A sponsor books a banner on Max’s music stream.](live/docs/fanfold-demo.jpg)](https://drive.google.com/file/d/1tlGXHkKpB3e_ZRWwqUKp6gogcuko73xC/view?usp=sharing)

## Try both sides without an account

1. Open the [sponsor example](https://fanfold.antihype.best/#partners/example/brand). Offer Max 5 test CKB for a 12-second banner. Switch roles to counter at 6 and accept the counteroffer as the sponsor.
2. Keep the OBS and video checks on. Choose **Simulate a Fiber hold** and **Run the sample spot**.
3. Compare **Host preview** with **Operator feed**. The streamer sees the banner, but it’s missing from the second feed. The hold would cancel. Select **All checks pass** to see the settlement case. Each check needs at least 9 of the 12 seconds.

The example uses a fictional campaign and simulated playback. To run an actual placement with two accounts, [post a brief](https://fanfold.antihype.best/#partners/post) or [invite a streamer](https://fanfold.antihype.best/#partners/creators) and follow the [free booking guide](live/docs/partnerships.md#try-a-free-booking).

## Check a Fiber payment

At **1:24** in the [video](https://drive.google.com/file/d/1tlGXHkKpB3e_ZRWwqUKp6gogcuko73xC/view?usp=sharing), the demo moves from a local devnet to **public CKB Testnet (Pudge)**. The playback choices are still simulated. The invoices and payments run on real Fiber nodes.

To repeat the test, choose **Pay 6 test CKB from my Fiber node** in step 2. [Pay the `fibt` invoice](live/docs/payments.md#pay-the-sample-deal-from-your-own-node) once from a funded testnet node with a route to the receiver. Wait for the hold, run the spot and confirm the outcome. Compare the same payment hash on both nodes.

| Stage | Fanfold receiver | Sponsor’s node |
| --- | --- | --- |
| Funds reserved before playback | `Received` | `Inflight` |
| Spot passes and Fanfold releases the preimage | `Paid` | `Success` |
| Spot falls short and Fanfold cancels the invoice | `Cancelled` | `Failed` |

On 17 December 2026, a separate sponsor node routed three 6 test CKB holds through `bottle` and `bracer`. Two settled and one was cancelled. [Recorded results](live/docs/review.md) and [payment hashes](live/docs/testnet-payments.json) document the off-chain outcomes. The Pudge explorer shows the channel funding transactions for the [sender](https://pudge.explorer.nervos.org/transaction/0xc2837bc6e6b9266057a565010ca9b6848339e7b05b2be1701ebb28ac348d3966) and [receiver](https://pudge.explorer.nervos.org/transaction/0x94e2104cb6ad82d223b588ef9ea609310b1f136759465cebb142f765e848c53f).

**Pilot limits.** Public bookings are free. Anyone with a suitable testnet node can pay the sample invoice. Paid bookings between accounts are restricted to an invited pair. Fanfold operates the receiver and decides settlement. Test funds stay there. Direct creator payouts are planned. Playback checks measure screen time and cannot establish audience size.

## Run locally

For a free booking with PostgreSQL, run this from the repository root with Docker Compose, then open [localhost:4330](http://127.0.0.1:4330/#home).

```sh
docker compose -f live/compose.yml up -d --build --wait
```

For a private Fiber devnet, use Node.js 24+, Python 3 and Docker Compose on Apple silicon or Linux x86-64. Follow the [setup guide](live/README.md) to fund the first channel.

```sh
npm ci
npm run live:demo
```

Run `npm test` for the application tests and `npm run live:check:pudge` for offline checks of the public testnet setup. [Verification guide](live/docs/review.md) · [Settlement rules](live/docs/settlement.md) · [Receiver setup](live/tools/pudge-public/README.md)

## Beyond the booking

Streamers can build segments in Studio, take [viewer requests](live/docs/donations.md), reuse components from the catalog and edit shows through [MCP](live/docs/mcp.md). [Try the viewer flow](https://fanfold.antihype.best/#demo).

[Market research](live/docs/sponsorship-research.md) · [Pilot plan](live/docs/pilot.md) · [HTTP API](live/docs/api.md) · [Component SDK](live/docs/sdk.md)
