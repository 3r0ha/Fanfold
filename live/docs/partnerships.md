# Sponsorship marketplace

[Find a sponsor](http://127.0.0.1:4320/#partners) · [Find a creator](http://127.0.0.1:4320/#partners/creators) · [Post a brief](http://127.0.0.1:4320/#partners/post) · [My deals](http://127.0.0.1:4320/#partners/deals)

A brief describes an ad, timing and audience. Each deal covers one 5–90 second spot. One account can play both roles.

## Try a free booking

Try a sample deal as a [streamer](http://127.0.0.1:4320/#partners/example) or [sponsor](http://127.0.0.1:4320/#partners/example/brand) without signing in. For a real test, use two browser profiles with [different accounts](http://127.0.0.1:4320/#account) on a local server. Public briefs are visible to everyone.

1. **Sponsor** — [Post a brief](http://127.0.0.1:4320/#partners/post) with your brand, campaign title and instructions, such as “Play between rounds.” Choose one 12-second spot. Set tomorrow as the deadline and 0 as the price if shown. Try “River Radio live Friday at 8” under **On-screen text**. Choose **Publish campaign**.
2. **Creator** — Enable **Sponsor** in [Donation page → Requests](http://127.0.0.1:4320/#channel) and resume paused requests. Find the [brief](http://127.0.0.1:4320/#partners). Complete the private profile if prompted. Check **What will the sponsor see?** and choose **Send application**.
3. **Sponsor** — In [My deals](http://127.0.0.1:4320/#partners/deals) choose **Sponsor → Deals → Needs me**. Review the profile and select **Accept offer → Book free spot**.
4. **Creator** — In **My deals → Creator**, open the booking and [agree on a time](#plan-the-spot). Before the deadline, choose **Prepare spot → Prepare in Host** when the stage is free. Choose **Open Host**. Check **Scheduled start** before pressing **Start show**. If you’re early, **Review deal** opens the agreement in another tab. The warning leaves you in control.
5. **Both parties** — After the spot, open the deal from **My deals** or **Back to deal** in Host. **Playback report** shows visible seconds, the difference from the agreed time and any time OBS reported streaming. The intro is separate from the ad. Use **Download report (JSON)** or **View JSON** to save the timings. The export excludes names, messages and creative. [See the two test bookings](review.md#sponsorship-checks-on-14-december-2026).

## Prepare a creator profile

1. In [My profile](http://127.0.0.1:4320/#partners/list), add your channel link, pitch, language and stream category. Choose **List my channel for direct invitations** for a public listing. Applying shares a profile copy even if unlisted.
2. Under **Booking preferences**, add formats, durations and suggested rates to **Rate card**. Set a time zone and use **Add time** for future streams. Use **Excluded categories** to block exact matches to the advertiser’s stated industry. Check the brand yourself too.
3. Use **Stream highlights → Add highlight** for up to three YouTube videos or Twitch clips. Give each a public HTTPS link and caption. Visitors choose which to open.
4. Save, then [build a media kit](http://127.0.0.1:4320/#partners/kit). For a private copy, select metrics from a current report matching your channel. Choose **Print or save PDF** to include them. Clear the metrics before sharing a copy.

## Invite creators

- **One private spot.** Pick a [listed creator](http://127.0.0.1:4320/#partners/creators), choose **Invite privately**, complete the brief and select **Send invitation**.
- **Open campaign.** Publish a brief for 1–25 creators. Choose **Find creators for this brief** or select **Compare with my brief** in the directory. Use **Shortlist → Compare** to review channels side by side in this browser. Choose **Invite to this brief**, review the terms and send a private offer.

Invitations and applications share spots. Acceptance reserves one. Under **My deals → Sponsor → My briefs**, choose **Manage brief**. **Close brief** ends negotiations and keeps bookings. **Repeat brief** (`/#partners/repeat/{id}`) opens an editable copy. Review the price and deadline, regenerate any QR banner and publish separately.

To work with a listed creator again, open a finished or cancelled deal and choose **Invite @creator to a new spot**. Review the last quoted rate and a new deadline. Only that creator receives the new invitation. The original deal and its report stay intact. A public QR banner needs replacement with artwork or text for a private invitation.

### Add a QR banner

On a public brief, choose **Create QR banner**. Enter a public HTTPS destination, headline and background. Preview the full-frame ad and select **Use this banner**. Check the [placement](handbook.md#sponsor-checklist) with the creator. Anyone with an uploaded artwork link can open it.

After publication, the code opens `/#partners/visit/{id}`. Review the brand and destination host before pressing **Visit**. Scanning alone adds nothing to **Outbound clicks**. The counter uses no tracking cookie. Repeat visits can count again. The code works until the booking deadline, even if applications close early. A late playback gives viewers ten minutes from the start to follow the link. Clicks cannot establish unique viewers or sales.

## Compare audiences

Creators describe regular viewers. Sponsors set preferences. Choose age bands, genders, regions and up to 12 interests, including custom ones. Leave unknowns blank.

One shared choice matches a field. Category and language count too. Matching interests, different languages and undisclosed ages give **1 of 2 known fields, or 50%**. With no comparable fields there is no score.

**Recommended only** also checks budget, duration, available placements, category exclusions and any independent feed requirement. **How we compare** explains the suggestions. Confirm availability and OBS readiness before booking.

## Plan the spot

1. Select **Creator** or **Sponsor** in [My deals](http://127.0.0.1:4320/#partners/deals). Filter by **Unread** and select the message count in a deal to jump to **Private messages**. **Mark as read** clears your count through the messages on screen. New arrivals stay unread. You can still read the thread when the deal ends.
2. Under **Spot time**, choose **Suggest a time** before the deadline. Pick a stream start shared by the creator or enter a custom time. The recipient can **Confirm time**, **Decline time** or suggest another. The sender can **Withdraw proposed time**. Declining or withdrawing a change keeps the previous agreement and price intact.
3. Accept the price to reserve the spot. A confirmed time alone does not reserve it. The creator’s calendar needs room for the three-second intro and the entire ad. If another booking overlaps, agree on a new time. Either party can **Cancel booking** before preparation.
4. Open **Schedule** to see confirmed bookings in your time zone or UTC. **Export calendar (.ics)** saves a snapshot for the selected role. Import a fresh file after changes and remove cancelled events from your calendar. The creator still starts playback manually.

### Build a branded show

Choose [Create a sponsored show](http://127.0.0.1:4320/#partners/shows) or open it from your brief. Pick **Tap challenge**, **Audience poll** or **Timed break**. Adjust timing, artwork and finale. Try **Test run**, then **Open in Studio → Set up round → Free**. Viewers join free. This show runs separately from booking, verification and payment.

## Run a paid spot

Ordinary public accounts get free placements. Test CKB bookings use [a private Fiber devnet](payments.md#choose-the-viewer-payer) or a separately configured [Pudge pilot](payments.md#public-ckb-testnet). An optional [supervised sandbox](payments.md#supervised-sponsorship-sandbox) limits paid bookings to approved accounts. Creators cannot withdraw test funds.

1. **Negotiate.** The recipient can accept, decline or make a **Counteroffer** on the latest price. The sender can withdraw. A paid spot costs 1–100 whole test CKB. Each deal allows 12 offers including the first. Free spots stay free.
2. **Prepare.** Once you agree on timing, the sponsor can select **I’m ready to fund**. The signal lasts up to five minutes, ends at the booking deadline and clears on a new time proposal. **Withdraw readiness** keeps the booking. This step is optional and moves no funds. Creators can open the booking from **Sponsor ready** in Host or Inbox. If several sponsors are ready, the earliest expiring signal appears first. When both sides are ready, the creator chooses **Prepare spot → Prepare in Host**. Only this starts the three-minute funding window.
3. **Fund.** With a shared payer the sponsor selects **Review hold** and confirms. With an external payer, choose **Review invoice request → Get Fiber invoice** and pay once from a node on the same devnet. Reopen the private invoice in the original browser profile. In a supervised devnet sandbox the operator handles this payment. On Pudge, including the hosted site, pay from your own Fiber testnet node. **Cancel spot** is available before requesting a hold or invoice.
4. **Play and check.** Once funded, start the ad in Host. A 12-second spot needs 9 seconds of reported visibility. If required, [live OBS](handbook.md#obs-outputs) must also cover that minimum. Otherwise an offline preview can qualify. Check **My deals → Playback reports**. **Paid** requires a matching Fiber receipt. **Agreed** already includes held and paid spots.

### Independent verification

On eligible paid banner briefs, choose **Require independent verification**. Confirm that the operator has a separate live video feed for the creator. Only bookings agreed with this condition use it. Live OBS is required.

Before preparing, funding or starting the spot, check **Operator feed** in the deal or in Host. **Frames received** means that at the last check, the reader had received a complete video frame in the previous three seconds. The directory shows which channels have a reader configured. Actual frame activity is private to the booking. If the signal stops or the check is unavailable, ask the operator to reconnect the feed. The warning leaves the controls available. No time counts toward the ad until it plays.

Each signal must reach 75% of the booked duration. For a 12-second ad, browser visibility, OBS streaming and **Banner in operator feed** each need at least 9 seconds. Any shortfall triggers cancellation. Delay, cropping or an incorrect image match can affect the outcome. The check cannot verify the feed’s origin or measure reach. See [payment checks](payments.md#sponsor-choice-and-trust-boundary).

[Simulate a missing banner](http://127.0.0.1:4320/#partners/example/checks). Switch between **Host preview** and **Operator feed**. Choose **All checks pass**, then move one slider below the mark. The example uses simulated times and never requests an invoice.

## Compare placements

Open [My deals](http://127.0.0.1:4320/#partners/deals) and select **Sponsor → My briefs → Review results**. The brief lists finished placements, including cancelled spots. Open a channel to see how much time each required check missed. **No reading** means that the report lacks usable data for that check. A zero means no qualifying time was recorded. An optional OBS reading has no effect on payment.

The confirmed total includes only matching payment receipts. A passing playback check alone cannot confirm payment. Sponsors can open **Full report and payment details** in the deal. Creators can use **Open round report** or **Open payment statement** to check the receiving side.

**Download comparison (JSON)** saves the channel handles, timings and payment outcomes. It omits invoices, hashes, messages and creative. For a listed channel, **Invite again** opens a private draft with the previous rate. Check the deadline, artwork and terms before sending.

## Connect platform statistics

Open [Channel statistics](http://127.0.0.1:4320/#partners/list/stats) from the account menu or **Donation page → Profile**. You can import before setting up a sponsorship profile.

1. Choose a platform. Review the data request and continue to the provider. For YouTube, select **Continue to Google** and use the account managing the channel.
2. Open your private report. Use **Refresh** for a new snapshot.
3. **Use channel link in profile** copies the platform and URL to your draft. Save to apply. Reports stay out of listings, offers and audience matching.

Return in the same tab within ten minutes to keep draft edits. A changed account or newer profile takes precedence.

### Preview a CSV

Under **Preview a CSV file**, select **Choose CSV** or download a sample. No provider connection is needed. Use one extracted English UTF-8 CSV up to 1 MiB and 1,000 data rows. Separate columns with commas, semicolons or tabs.

| Report | Header | Example row |
| --- | --- | --- |
| YouTube age | `Viewer age,Views (%)` | `18–24 years,62.3` |
| YouTube gender | `Viewer gender,Views (%)` | `Female,52` |
| Twitch daily average | `Date,Average Viewers` | `2026-03-20,48.5` |

YouTube percentages show shares of views. Twitch shows each day separately. Use aggregate reports only. The preview stays in this tab without upload or storage. Select **Clear preview** to remove it.

### Fanfold data policy for channel statistics

Each import requires your permission to read the selected channel once. Signing in alone never imports statistics.

| Provider | Private report, where available | Expires after |
| --- | --- | --- |
| YouTube | Subscribers at import, views over 28 days, top countries by views and age and gender shares for signed-in viewers | 7 days |
| Twitch | Followers and, if live, current viewers, category and language at import | 24 hours |
| Kick | Active subscribers where available and, if live, current viewers, category and language at import | 24 hours |

Fanfold saves the channel ID, name, link, report and timestamps for your account only. It stores no viewer identities, access tokens or refresh tokens. Each successful refresh replaces the previous report.

Choose **Delete YouTube report**, **Delete Twitch report** or **Delete Kick report** to remove a report early. Revoke access separately in [Google security settings](https://security.google.com/settings/security/permissions), [Twitch connections](https://www.twitch.tv/settings/connections) or [Kick account settings](https://help.kick.com/en/articles/14994505-managing-your-viewer-profile-and-privacy-settings-on-kick).

YouTube imports use YouTube API Services under the [YouTube Terms of Service](https://www.youtube.com/t/terms). Review the [Fanfold privacy notice](privacy.md) and your provider’s policy for [Google](https://policies.google.com/privacy), [Twitch](https://legal.twitch.com/en/legal/privacy-notice/) or [Kick](https://kick.com/privacy-policy).

### Server setup

The [OAuth guide](oauth.md) covers [Google and YouTube](oauth.md#google-and-youtube), [Twitch](oauth.md#twitch) and [Kick](oauth.md#kick). Publish operator contact details and a privacy policy. Check [YouTube](https://developers.google.com/youtube/terms/developer-policies), [Twitch](https://legal.twitch.com/en/legal/developer-agreement/) and [Kick](https://dev.kick.com/terms-of-service) developer terms and complete required reviews.

## MCP and HTTP

Ask a [connected assistant](mcp.md#sponsorship-marketplace) to find music briefs or send an invitation with `invite_creator`. Review each action in your browser.

`GET /api/partners` returns `PartnerBoard`. Send one action matching `PartnerCommandSchema` in `live/shared/partners.ts` to `POST /api/partners`. Set `actor` to the signed-in handle. Use the current revision for edits. If terms change, reload and review the latest offer.

With the default local Fiber nodes and PostgreSQL tools, run `npm run live:partners` at the repository root. The test uses a temporary database and **two real devnet holds of 1 test CKB each**. It expects one release and one settlement. Playback and OBS signals are simulated.
