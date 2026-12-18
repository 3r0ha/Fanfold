# Following a donation into OBS

Start with a free message to check your setup. A paid test on the local Fiber network adds a separate check of the reservation and receipt.

## Rehearse a message without payment

1. Enable messages on the published donation page. In **Host**, check the sample card and spoken line against the channel settings.
2. Choose **Host tab** to play audio in the browser or **OBS Browser Source** to route it through OBS. For the second option, paste the overlay link into a 1920 × 1080 [Browser Source](https://obsproject.com/kb/browser-source) and enable **Control audio via OBS**. If Host shows **Waiting for activation**, hide the source and show it again.
3. Use **Play sample** for a quick check of the Host tab. For the full workflow, select **Queue free test** or **Queue free OBS test**. Open Inbox in another tab, accept Mira’s message, then return to the original Host tab and press **Start**.
4. Check the name and message on screen. Watch the selected mixer track for both the arrival sound and the reading. A free test can appear on stream, so use a separate scene collection with streaming and recording off.

The [donation guide](donations.md) covers artwork, speech and amount thresholds. On the viewer page, **Hear preview** lets a viewer check the spoken line before submitting a message when speech is available.

## How other services handle the same decisions

| Decision | Reference | In Fanfold |
| --- | --- | --- |
| How much to send | [StreamElements](https://support.streamelements.com/hc/en-us/articles/10474642201874-Tipping-Settings-Page-Overview) offers suggested amounts. [DonationAlerts](https://www.donationalerts.com/help/getting-started) has a speech threshold. [Streamlabs](https://support.streamlabs.com/hc/en-us/articles/50635852871579-Quick-Guide-Setting-up-Streamlabs-Alerts) supports conditional alerts. | Quick amounts reflect the minimum and alert rules. A paid request on a creator page gives the viewer three minutes after approval to confirm a hold. |
| Which request goes on air | [Streamlabs Media Share](https://support.streamlabs.com/hc/en-us/articles/4415971201179-How-to-Enable-Media-Share-Via-Cloudbot) separates review from playback. [DonationAlerts](https://www.donationalerts.com/help/standalone-activity-feed) and [MemeAlerts](https://t.me/memealerts_com/151) offer OBS playback controls. | Inbox supports preview, blocking, pausing and free message replays. Host controls playback and speech. |
| How to check audio | [MemeAlerts](https://t.me/memealerts_com/136) provides a free owner test. [StreamElements](https://support.streamelements.com/hc/en-us/articles/10474479415442-SE-Live-Troubleshooting) explains OBS audio routing. | Test the full chain through one active source. A streaming indicator alone tells you nothing about audio levels. |
| What the creator can share | [MemeAlerts](https://t.me/memealerts_com/146) supports roulette, [StreamElements](https://docs.streamelements.com/overlays/first-custom-widget) supports custom widgets and [Streamlabs](https://streamlabs.com/themes) works with designers. | A creator can attach a scenario to a challenge. Catalog packs share artwork layers only. |
| What a sponsor can verify | [StreamElements Sponsorships](https://support.streamelements.com/hc/en-us/articles/24598935316242-SE-Sponsorship-Overview) tracks campaign tasks and payouts. | The sponsor approves a specific placement. A paid finale needs 75% visible playback. A live OBS requirement adds a separate 75% streaming threshold. |

## What the real OBS test showed

We tested OBS Studio 32.2.2 on macOS with an isolated scene collection, streaming and recording off. The source displayed a 30-second message for 1 test CKB. The visibility threshold was 22.5 seconds.

| Run | Visible time | Outcome |
| --- | --- | --- |
| Initial run under load | 21.892 s | The hold was cancelled. |
| After the frame timing fix | 29.784 s and 28.390 s | Both payments settled. Speech synthesis timed out. |
| After starting speech preparation at approval | 29.032 s and 27.490 s | Both payments settled and the source reported completed audio. The mixer showed a signal on the repeat run. |

**Ordinary message payments depend on visible playback.** A reading can fail even when the payment settles. A mixer signal cannot establish what a viewer heard. These runs did not test a live sponsor broadcast or measure audience reach.

## Repeat the paid devnet check

With the local app and both devnet nodes running, use `npm run live:obs` from the repository root. This creates a separate QA channel. Add the printed URL to a Browser Source as above. Once active, press Enter in the terminal to start one test. Watch the text and mixer. The command checks timing, audio completion, both sides of the test payment and the receipt. Each additional run can settle another 1 test CKB.

See [payment rules](payments.md#what-releases-or-settles-a-hold), [route checks](fiber-reference.md) and the [service comparison](competitors.md).

### Custom alert in OBS Studio 32.2.2

Run `npm run live:obs -- --custom --repeat` on the local devnet. Each press of Enter at the prompt runs one message for 1 test CKB. The check uses the current Arcade ticket with its pixel star and a marimba melody at the start. The ticket is 65% of the source width, centred at 29% of its height. On a larger OBS canvas, use **Transform → Fit to screen** if the source should span the frame.

The [saved runs](message-runs.json) used an earlier Arcade design with monospace text and a spinning star. OBS showed Mira’s message and the Browser mixer responded. The first run recorded 22.273 seconds of visibility over 30 seconds. The reservation was cancelled because that was below the required 22.5 seconds. The repeat recorded 29.749 seconds, audio ended and both Fiber nodes confirmed settlement. Neither run used a stream or recording. This verifies the browser source only.
