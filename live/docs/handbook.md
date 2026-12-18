# Fanfold field guide

[Sponsorship marketplace](partnerships.md) · [Run the service](../README.md) · [Operator guide](operations.md)

On [Home](http://127.0.0.1:4320/#home), choose **Creators → Find sponsors** to browse [open campaigns](http://127.0.0.1:4320/#partners). Brands can choose **Sponsors → Post a brief** or [find creators](http://127.0.0.1:4320/#partners/creators) to invite. [Try a free booking](partnerships.md#try-a-free-booking) with two accounts. The guide also covers [audience matching](partnerships.md#compare-audiences) and [private platform statistics](partnerships.md#connect-platform-statistics).

**For a single request**, viewers and sponsors can use the creator’s donation page without signing up. **For streamers**, sign in to design a page and decide what goes on air. You can build a separate interactive show in Studio.

The [public service](https://fanfold.antihype.best/) runs free shows. Local links below use port 4320. For the [Docker installation](http://127.0.0.1:4330/#home), change it to 4330 and keep the path after the `#`. A link starting with `127.0.0.1` works only on the computer running Fanfold. It won't reach another device through chat. The hosted site takes test CKB on public CKB testnet in its [sample deal](https://fanfold.antihype.best/#partners/example/brand). A local installation uses a private Fiber devnet. No real money is paid to a creator.

## Try it in three minutes

**To see what happens to a tip**, open [Try a donation](https://fanfold.antihype.best/#demo). Shorten the visible time, approve the request and compare the two outcomes. This simulation creates no hold. The OBS receipts below it come from separate devnet runs.

**To rehearse without an account**, choose **Try a show** on [Home](http://127.0.0.1:4320/#home). Swipe through the templates, pick one and press **Test run**. Try a different ending before choosing **Edit in Studio**. Rehearsal creates no invoice or live round.

1. On [Home](http://127.0.0.1:4320/#home), choose **Viewers → Try a request** or **Sponsors → Try my banner** to try a sample page. Samples never enter a creator's queue.
2. For an actual request, select **Create my page**. Enter a display name, a unique handle such as `radio_club` and a password of 10–128 characters. Use a unique password and save it. There is no email reset. Handles start with a letter and use 3–24 Latin letters, digits, hyphens or underscores. The handle is stored in lowercase.
3. In [Donation page](http://127.0.0.1:4320/#channel) open **Requests → Message**. Set the minimum to **0**, choose **10 seconds**, then **Save page**. Open the saved page via **@yourhandle** in another tab. Keep the creator tab open.
4. Send “Can we see the next build?” from the saved page. In the creator tab, open [Inbox](http://127.0.0.1:4320/#inbox), review the overlay, choose **Accept request → Open Host → Start show**.
5. The three-second introduction gives way to the message. Once the scene ends, the viewer sees **Show finished**. Repeat with another message and decline it to check the rejection path. No camera, external player, OBS setup or wallet is needed for either path.

**Already edited a guest project?** Register in the same tab. If prompted, choose **Copy to Studio → Save draft** to keep a copy in the new channel. **Skip for now** leaves your guest workspace separate. If browser storage failed, use **Download a backup** before closing the prompt. Signing in to an existing account skips this prompt.

## Donation alerts

Set the price and duration under **Donation page → Requests → Message**. Choose **Design message alert** or open the **Alerts** tab directly. Try this setup for a message that leaves room for your camera.

1. Choose **Studio** for a faceted heart, **Arcade** for a pixel star, **Cinema** for a gold diamond or **Caption** for text alone. Adjust **Alert width**, then use **Card** for shape, color, opacity and border. For text over moving footage, choose **Text only** and add a **Text stroke**. Adjust the font in **Lettering**.
2. Under **Image & motion**, choose **Upload image** to replace the emblem with a PNG, JPEG or WebP up to 24 MB. Confirm permission to show it. Anyone with the image link can view it. Try **Emblem motion → Float**. For a separate background, use **Message background** to copy up to eight visible text or shape layers from Studio. Use your own artwork or CC0 layers.
3. Drag the alert in **Stream preview** or use the nine points in **Position**. On a phone, choose **Preview**. Try a long **Sample message** against **Preview over → Light** and **Dark**. For a priced offer, vary **Test CKB**. The animation plays silently. Sample details and the preview backdrop stay out of the saved page.
4. Open **Voice & sound** to choose what **Read aloud** includes. Under **Sample donation**, choose **Listen to sample**. **Save page** publishes your settings. **Original** restores the original card design and keeps your voice, sound and background layers.

**Make a signal for messages.** Under **Voice & sound → Arrival sound → Custom melody**, choose **Marimba**, select the first step and tap C, E, G, **Rest**, C6. The cursor advances after each tap. Use **Delete** to shorten the melody or **Reset** to restore the starter tune. You have up to eight steps, including rests. Adjust **Tempo** and **Volume**, press **Play**, then **Save page**. This built-in instrument needs no audio upload. You can also choose **Custom melody** for a scene's **Sound** in Studio.

**Voice & amount rules** lets you set the speech threshold and up to four color and sound variants. The highest matching amount overrides both the card accent and the custom melody. Other request types keep their usual sounds. **Preview voice** in Inbox plays locally and can reach the stream if you capture desktop audio. [Check Host or OBS output](#obs-outputs) before going live.

For hands-free starts, turn on **Auto-play approved messages** in a dedicated Host tab and review requests in another window. Keep the player visible. After approval and any required hold, the player waits three seconds before starting. This applies only to ordinary messages. Leaving Host resets the switch. **Stop voice** ends the reading alone. **Replay free** in Inbox history repeats a completed message without creating another payment.

## Send a request

Follow the creator's link ending in `#p/handle`. From Home choose **Viewers → Open a channel**, enter a handle or page link and choose **Open page**. Check the rules, time and price before sending. Creators can rename and hide options. Your display name, message and approved media may appear on stream. Use public media you have permission to share. Leave out personal contact details, private URLs and sign-in links.

| Default option | What to provide | What to expect |
|---|---|---|
| Message | One short message, up to 120 characters | The name and text appear on a graphic. A blank viewer name becomes Anonymous. |
| Music | Choose Drift, Hush or Orbit, or paste a direct public HTTPS audio stream | Try **Preview**. Internet radio works if your browser can play it. Music service pages and playlists won't play. |
| YouTube | [Attach a link to a tip](donations.md#ask-the-host-to-play-a-video) or paste an 11-character video ID. Try Start `0:45` and End `0:57` | You can open the link for free. The host can show your tip and skip the video. Your tip can still go through. |
| Face mask | Swipe the sample portrait or use the arrow keys to compare presets and custom masks | Only the creator needs a camera. A paid mask must appear on the face for 75% of its scene. |
| Challenge | Describe an action. Check **What happens to my request?** if a scenario is attached | By default **Completed** starts the final scene. **Pass** or timeout cancels. An attached scenario can include votes, tap goals or a wheel. |
| Sponsor | Enter the brand and choose on-screen text or a banner | Check the placement and fixed price in the [sponsor checklist](#sponsor-checklist). |

**Compare message amounts.** When you can raise the offer, the buttons highlight your selection. **Voice** marks the first eligible amount. Colored dots and cue names show the host's alert settings. For example, try 5 test CKB for voice and 10 for a drum if those are the channel's thresholds. Check **After approval** for the card and spoken line. A higher amount cannot override the link or repetition filter.

**Hear your message.** When a spoken line appears, choose **Hear preview**. It plays on your device for up to the card's duration. Fanfold may receive the line to generate speech. This creates no request or hold. **Stop preview**, Esc, editing the message or switching tabs stops the reading.

**Listen to a song.** **Preview** plays for up to eight seconds or the offered duration, whichever is shorter. **Stop preview** or switching tabs stops playback. Playing an outside stream connects your browser to the provider, which can see your IP address. If you paste a YouTube or YouTube Music link into Music and the channel offers video, choose **Use YouTube clip from…**. Check the start and end times in whole seconds and your tip amount before sending.

If you started with **Try a request**, select **Review request**, enter the channel handle and choose **Review on creator’s page**. Check the current price and rules. Submit separately to enter the queue.

**Keep the receipt.** Use **Copy request link** to bookmark a request in the same browser profile. The link needs the original cookies and local site data. It cannot give another person access. For a permanent record, [save the report](#sponsor-checklist) when available. **My requests** shows up to 30 recent requests on the channel, excluding creator tests. Check there after a disconnect before resubmitting.

- **Review expires in** shows how long the host has left. An unreviewed request expires after 30 minutes. Use **Withdraw request** while waiting or, for a priced request, during the confirmation countdown until you request a hold or invoice. An accepted free request goes straight to the host.
- At **The host accepted**, check the amount. Acceptance alone reserves nothing. You have three minutes to fund a priced request. If **The stage is busy** appears, retry manually when the stage clears. The original timer continues.
- With the **shared payer**, choose **Confirm hold** and wait for Fiber. With an **external payer**, request the invoice, check it on your receipt and pay from a separate node on the same private Fiber devnet before time runs out. Keep the invoice out of chat. [Check how payment is confirmed](settlement.md).
- **Ready to play** or **Ready to show your tip** means the host can start. **Playing now** means the show is running. A paid mask shows **Mask request in progress**. For a tip with a video request, **Tip alert started** refers to your on-screen message. The host decides whether to play the video. For free masks and videos, **Show started** confirms only that the scene began. **Clip stopped** means the host cut the free clip. For a vote or tap goal, **Join live round** opens just this round. Choose an option or tap when prompted. On a two-choice vote, swipe left for the first or right for the second until **Release to vote**, then let go. Voting never confirms a hold. Use **Back to my request** to check the outcome, or reopen **My requests**.
- During **Checking playback** or **Confirming tip**, wait for Fiber. **Show finished** completes a free request. For **Played and paid** or **Tip confirmed**, check for **Paid** in **My requests** and a matching [payment receipt](#sponsor-checklist). If you see **Unverified** or **Payment unverified**, ask the operator to check the payment before retrying. Cancellation can take longer to release the hold if a node is offline.

On a finished receipt, **Use this request again** fills a fresh form. Review the current offer and submit only if you want another entry. The old round and hold stay with the original receipt. **New request** opens a blank form. If you checked the receipt while drafting another request, use **Back to form** to resume it.

## Set up your page

Return with [Sign in](http://127.0.0.1:4320/#account/login) and your handle. A creator session lasts seven days. The account menu behind your initial opens **Edit donation page** and **Open viewer page**. Use **Sign out** on a shared machine. In **Donation page**, explore the five panels.

| Panel | Make it yours |
|---|---|
| Profile | Set an avatar, cover, title, introduction and house rules. Edit the message hint, send button and confirmation text. Put media rules and availability here. |
| Style | Pick a starting theme, then change layout, typeface, pattern, corner radius and colors. Use **Improve readability** if the contrast warning appears. |
| Requests | Enable actions you can deliver, order and rename them. Set a duration of 5–90 seconds and a price of 0–100 test CKB. Zero means free. Viewers can raise a positive minimum up to 100. Sponsor prices are fixed. New devnet channels start at 1 test CKB for a mask or a tip with a video request. With payments off, new channels start with all offers free. Existing pages keep their prices. |
| Alerts | [Design the on-stream message](#donation-alerts), place it in the frame and choose its voice and arrival sound. |
| Files | **Export JSON** before a redesign. **Import JSON** opens a saved configuration or an assistant's draft. **Restore saved page** returns to the saved version. Images live in this installation and the file refers to them by ID. |

Use the phone preview and try the longest labels and messages. **Save page** updates the viewer page. **Copy link** points to that saved version. If another tab saved first, export your edits before choosing **Load current page** or **Keep my draft**. Review the price and pause setting before saving again.

**Offer a Studio challenge.** Open [Studio](http://127.0.0.1:4320/#studio), select **Summit rush** and rehearse it in **Test run**. Keep it selected. Go to **Donation page → Requests → Challenge**, choose **Attach “Summit rush”**, set **Final card (s)** and **Save page**. This publishes a copy including media links. After editing in Studio, choose **Replace with** and save again to update the page. **Use host decision instead** restores the simple Completed or Pass choice.

Allow up to 22 scenes, one track per scene and no sponsor banners. The request adds a three-second introduction with the viewer’s message. Each winning path plays through its original ending, then shows the message again on the final card. A cancelled path skips it and releases the hold.

**Offer a paid spin.** In Studio, pick **Spin cycle**. Attach it as the **Challenge** above. Set a price, give it a clear label such as “Spin the wheel” and save the page. A viewer can then order the show. The wheel chooses what happens next. It never awards funds to a viewer.

**Check each effect.** In a paid show, the final card needs 75% visible time. Each wheel or mask scene you reach has its own 75% requirement. Keep the wheel visible in Host or the overlay. Start **Mask camera** before the show and keep a visible part of the mask on a detected face. For a 12-second scene that means at least 9 seconds. Leaving a scene early can cancel the hold even if the finale would have passed. See [playback checks](payments.md#what-releases-or-settles-a-hold).

**Offer sponsorships.** Under **Requests → Sponsor**, enable only positions that leave your camera, game controls and subtitles clear. Disable all four for text-only ads. Save, then use **Copy sponsor link** for `#p/handle/sponsor`. [Check both sponsorship options](#sponsor-checklist) before sharing.

### Review requests during a stream

1. In **Inbox → Search requests**, combine a name, text, media or status. Try `Mira message` and press Enter to open the first match in the current tab. In **Queue**, sort by **Oldest first**, **Newest first**, **Highest offer** or **Shortest card**. **Filters → Tests** isolates rehearsals. **Show due** finds requests expiring in five minutes and resets other filters. **Pause requests** stops new submissions while preserving the queue. Use **Reopen** to resume.
2. Review the name, text, amount, duration and overlay. Wait for banner art to load. A pending paid banner marked **Live OBS** shows a timestamped signal check. Use **OBS setup in Host** to [prepare the source](#obs-outputs), then **Recheck OBS**. You can accept before going live. Starting that spot requires **Streaming** in Host. Inspect external links before playing them. Previewing audio or video connects your browser to the provider.
3. Choose **Decline** and confirm. **Decline & next** also advances to the following request. Accepted priced requests move to **Waiting** for viewer confirmation. You can accept other requests in the meantime. The three-minute countdown continues while the stage is busy. Free requests and tests need the stage as soon as you press **Accept request**. The first viewer to successfully request a hold or invoice takes the free stage.
4. For a priced request, wait for Fiber to confirm the hold. Check the current name and request type, then select **Open Host**. Open the right outputs below and allow the chosen stream if requested. To include a viewer’s clip, check **Play requested clip on Video screen**. The default is off. Start within three minutes of readiness. For video requests, choose **Show alert only** or **Show alert with clip**. For other funded requests, choose **Approve & start show**. **Reject & release** cancels the held pledge.
5. In the starting tab, **Stop clip on all screens** cuts video while the tip alert continues. **Stop show → Confirm stop** cancels the round. In Host, Esc opens the stop confirmation during playback. Press Esc again to dismiss it.
6. Choose a finished request in **Inbox → History** and select **Open round report**. The history icon opens **Round history**. Search the last 30 finished rounds by show, sponsor, track, round ID or payment hash. Expand a match and choose **Open report** or **Export JSON** to check the path, playback and payments. Check for invoice **Paid**. Shared payments also require **Success** from the payer. For external payments, Fanfold can check only the receiver. Each pledge settles individually, so a crowd round can settle partially.

### Check payments and sales

Select your initial → [Payment statement](http://127.0.0.1:4320/#statement). Choose a reservation period. Totals cover confirmed viewer pledges, sponsorships and catalog sales for that period. Filter the list by source and status. Expand a row to check its payment hash or open **View listing** or **View round** when available. Open a channel report (`#history/UUID`) as the owner. A sponsor can reopen the specific round they backed in the browser used to place the hold.

**Have a receipt?** Choose **Find payment**, paste the full payment hash including `0x`, then press **Find**. The lookup searches all dates, sources and statuses for this channel. It leaves the filters and CSV selection below unchanged.

**Download CSV** exports all pages matching the filters. **Held** and **Pending** are outside confirmed volume. For **Unresolved**, refresh and check with the operator before retrying. The receiving devnet node is shared by default. Check each payment for its original routing. There are no withdrawals or individual payouts.

### OBS outputs

When the stage is idle, open **Host** for the channel. The monitor shows **Your alert · Free test** using the saved page. After browsing other samples, choose **My alert** to return. Enable **Requests → Message** and save the page if needed. For the camera and video windows, expand **Video, masks and music**. Replace `handle` in the links below with the creator's handle.

| Output | Setup | Check |
|---|---|---|
| Graphic overlay · `#overlay/handle` | Use **Connect OBS → Copy OBS link** and paste it into a 1920 × 1080 Browser Source above your scene. | It is transparent between scenes. The decorative Studio background is a preview aid. |
| Donation cue and voice | **Host → Donation audio** defaults to **Host tab**. Capture that tab once or select **OBS Browser Source** for direct audio. | Try a message, a message test or a free replay. Check the selected track in the OBS mixer. |
| Music and other show audio | Capture **Host** separately. Enable the effects you want in its player. | Keep the starting tab visible and unmuted. |
| Video · `#screen/handle` | Open **Video screen**, choose **Enable YouTube** and capture that window with its audio. | Keep the player visible. Click Play if needed and unmute there. Esc disables YouTube in this window. Avoid capturing a second copy from Host. |
| Camera · `#camera/handle` | Open **Mask camera**, press **Start camera**, allow camera access and capture this window. | A mask appears only in its active scene. The camera can stay on between scenes. Press Esc in that window to stop. |

**To test without OBS**, leave **Donation audio → Host tab** selected. The **Test a donation** section opens automatically. Choose **Queue free test** and follow the Inbox steps below. **Play sample** only plays a standard chime and voice in this tab, even with OBS selected. A stream capturing tab audio can pick it up.

**To play donation audio directly in OBS**, set up the graphic overlay first. You can rehearse without streaming.

1. Enable **Control audio via OBS** in the [Browser Source properties](https://obsproject.com/kb/browser-source). Turn off shutdown when hidden and refresh on scene activation.
2. In **Host → Check OBS source**, if you see **Waiting for activation**, hide and show the source once or switch to another scene and back. **Active, no live signal** is enough for a rehearsal.
3. Select **Host → Donation audio → OBS Browser Source**. In the already open **Test OBS and Host audio** section, choose **Queue free OBS test**.

**For either output**, choose **Open Inbox in a new tab** and accept Mira's test message. Return to the original Host tab, enable sound and press **Start show**. The free test can appear on stream. For OBS, check the Browser Source mixer track during the cue and again after the three-second intro when Host shows **Reading in OBS**. To test your own text, use the [interactive preview](#rehearse-a-real-request-without-a-pledge).

If you see **Voice is off for this test**, check **Alerts → Voice & sound → Read aloud**. To include free messages, set **Voice & amount rules → Read aloud from** to **0**, then **Save page**.

With **OBS Browser Source** selected, Host stays silent for that alert, even if OBS loses the source. Auto-play waits for an active source. A manual start without one can be silent. In the starting tab, **Stop voice** ends the reading and leaves the card visible. **Mute alert** during the intro silences the rest of that message, including speech. For the next message you can switch back to **Host tab**.

**For a sponsorship requiring live OBS**, start streaming in OBS and wait for **Streaming** in Host before starting the show. If OBS was already streaming when the overlay loaded, allow [read access to OBS status](https://github.com/obsproject/obs-browser#get-obs-output-status). The signal check in Inbox adds no time to the paid showing. For masks and videos, **Media windows ready** means the separate windows are ready. Check their capture in OBS.

To make a mask, open **Studio → Design → Face masks**. Use the sample portrait, **Local photo** or your camera. Drag parts into place, choose what each follows, and try **Blink** or **Mouth opens**. Choose **Apply to stage**. Leave it selected and open **Donation page → Requests → Add selected stage mask**. Give the mask a unique name and save. You can offer up to eight custom masks alongside six presets. Tracking runs on one face in the browser without microphone access. Camera frames and reference photos stay in the tab. Images you intentionally add as stickers, covers or artwork are stored on the server.

## Run a show you designed

**Studio** works independently of incoming requests. Share the **Audience link** (`#view/handle`) for live actions such as voting. The donation page is for proposing a new request.

- In **Flow**, press the plus on a line and choose **Vote**. Write a question and name each option. Under **What happens next**, choose a new scene, an ending or an existing block. **Show new scene** displays that choice for six seconds before continuing along the original path. Set **Time runs out**, then **Add to flow**. Keep all blocks reachable and at least one success ending. Paths can merge but cannot loop.
- Use **Previous count** in a **Score check** to branch on the preceding vote or rally. For a final song, video or mask on the losing path, insert a **Countdown** before **Cancel**. Cancel ends the round immediately. If an old show has media on Cancel, move the media, save the show and update any linked challenge.
- In **Design**, drag a layer near the center of the frame or another layer to see alignment guides. Toggle the magnet or hold Alt to bypass snapping. Shift locks a drag to one axis. Use the X and Y buttons to center a layer. Trim its timing on the timeline. Try a countdown or a text layer showing `{score}`.
- **Scenarios → Summit rush → Test run** rehearses without invoices. Choose **+3** beside Backflip, then **Add 12 taps → Clean landing**. Rewind to **Did they land it?** and try **Wipeout**. Save the draft for later. The scenario name opens JSON export.
- **Needle drop → Now playing → Media → Music** builds a host-curated menu. Put 2–8 tracks on one winning scene. In a funded round, one **Viewer** or **Sponsor** picks a track before confirming the hold. A free round uses the first track. This differs from a viewer's own URL on the donation page.
- **Scenarios → Clip vote** accepts 2–4 YouTube links. Set titles, votes needed and default seconds. Link timestamps take priority. After 30 seconds a tie or too few votes ends without a clip. **Spin cycle** adds a wheel. Try these in Test run first. A funded round can include either.
- In **Set up round**, check the number of paths and maximum duration. Expand a warning, choose **Edit** beside a scene and run **Test run** again. The check cannot tell whether an external stream will play. For a first show choose **Free → Create round**. Paid rounds take one **Sponsor** or up to ten **Crowd** pledges of 1–100 test CKB each. After funding, start from **Host**.

**Shortcuts.** Open [Flow](http://127.0.0.1:4320/#flow), [Media](http://127.0.0.1:4320/#media) or [Face masks](http://127.0.0.1:4320/#masks) directly. In Flow and Design use Ctrl+S or ⌘S to save a draft. Outside text fields, Ctrl+Z or ⌘Z undoes an edit. Add Shift to redo. Focus a graphic or mask part and use the arrows to nudge it. Hold Shift to move five times as far. In **Code**, Ctrl+Space suggests completions, Ctrl+F or ⌘F searches, and Ctrl+S or ⌘S applies the JSON to Studio. Save the draft separately. In [Docs](http://127.0.0.1:4320/#docs), press `/` to search and use the arrows and Enter to open a result.

## Create and sell components

Use a creator account to sell. Sign in before buying to use your library on other devices. Guests can choose **Publish a free guest sample** for a CC0 listing. Registration leaves guest listings and purchases in the guest workspace. Sign out in that browser to manage them. **Copy link** shares a listing at `#catalog/id`. Free CC0 items offer **Source JSON**. For a paid item, check **Purchases → Fiber receipt** and wait for confirmation. A single-studio license permits editing and broadcasting in your studio and excludes redistribution.

**To insert a pack**, choose a **Destination scene**. For packs with an initial delay, **Start at zero** moves the first cue to the start and preserves the gaps between layers. For **Too short**, extend the scene or pick a longer one. **Add on top** keeps existing layers and **Replace** swaps them out. A scene fits 24 layers.

1. On Home choose **Artists**, type a sticker caption and pick a palette. Press **Edit this pack** to customize layers in Studio.
2. Open **Catalog → Publish component**. Under **Source** choose the stage, one layer or an imported CC0 file. Use **Choose layers** to include part of a design. The pack contains visible text and shapes. Uploaded images and scenario logic stay outside it.
3. Check the preview and license. **Free · CC0 1.0** lets anyone redistribute layers. **Paid · Single studio** takes 1–100 test CKB. Confirm your rights, then **Publish to catalog**. With payments off you can still publish free items and use existing purchases.
4. Check **Published → Refresh sales** for confirmed sales per design or [review the statement](#check-payments-and-sales).

To pause distribution, open your design under **Published → Unlist → Confirm unlist**. The public listing disappears and new orders stop. Existing orders can finish and buyers keep licenses and receipts. Copies already shared under CC0 retain that license. **Relist → Confirm relist** restores the original link.

## Sponsor checklist

**For a marketplace booking**, open [your deals](http://127.0.0.1:4320/#partners/deals) and follow [the agreed placement](partnerships.md#run-a-paid-spot). The options below cover requests on an individual channel and sponsorships of a prepared show.

**One ad on the creator's page.** Open `#p/handle/sponsor` and check that **Sponsor** is selected. Enter a brand name up to 32 characters. For a text ad, enter up to 120 characters of **On-screen copy**, such as “River Radio live this Friday at 8”. For an image, choose **Add sponsor banner**. **Note for the host (optional)** stays on the request, outside the broadcast, speech and exported playback report. The ad shows the artwork with a small AD label.

1. Pick a PNG, JPEG or WebP up to 24 MB, confirm you have permission and choose **Upload banner**. The server stores a PNG that anyone with its link can view. Choose an available position. The whole image fits inside the indicated area without cropping.
2. Compare **Intro** and **Ad**. Use **Grid** for the placement outline, **Sample** for a portrait or **Your frame** for a screenshot of the stream. This reference stays in your tab and is cropped to 16∶9 for preview. Check **Size guide** and the dimensions on a 360 px player. Trim transparent padding if your logo looks small.
3. Check the fixed price and duration. The three-second intro is excluded. For a paid placement choose **Require a live OBS stream** or **Allow preview playback**. The latter can pay for an offline preview. After acceptance, [fund the spot from your receipt](#send-a-request). You can withdraw until you request a hold or invoice.

| Position | Area of a 16∶9 frame, width × height |
|---|---|
| Lower strip | 84% × 24% near the bottom |
| Upper strip | 84% × 24% near the top |
| Corner | 28% × 24% at bottom right |
| Full frame | 96% × 90% in the center |

If you started on **Sponsors → Try my banner**, enter the channel handle or link after previewing and choose **Review on creator’s page**. Check the creator’s price and permitted positions before sending. Moving the ad to this page leaves the request unsent.

**Back a prepared show.** The creator chooses **Studio → Set up round → Sponsor**, optionally enables **Require OBS live signal**, then selects **Create round** and shares **Sponsor link** from Host (`#sponsor/handle/UUID`). Review the winning conditions, enter a sponsor name and optionally upload a banner. Use **View banner preview** to check each winning scene. The banner replaces the sponsor name caption on a win. This uses the shared payer. Choose **Hold** for the displayed test CKB amount **before** host approval. The host chooses **Approve & start show** or **Reject & release**. Check **Fiber receipts** in the round.

**Report for a prepared show.** After it ends choose **View round report → Export JSON**. The original sponsor link stays tied to this round even after the host starts a different one. Return to [Sponsor](http://127.0.0.1:4320/#sponsor) in the same browser profile and open **My sponsor reports** for up to 30 finished shows you backed.

**Report for a standalone ad.** For a finished priced page request, reopen **My requests** and choose **Download report (JSON)** or **Print** when available. Check the channel, round, submission time, quoted and settled test CKB, and observed duration against the minimum. The JSON includes the banner position, asset ID and local image path for a banner, or the message for a text ad. A confirmed receipt includes the payment hash after the server matches the paid pledge to this request and amount. A playback reading alone cannot confirm payment.

**What counts.** The host preview or browser overlay must report visibility for at least 75% of the winning scene. For 12 seconds that means 9 seconds. Each reading needs a visible tab and at least 50% of the player area inside its window. For text spots and message donations, the player also requires 95% visibility of the sponsor credit or of each sender and message line. For a banner, the image must also have loaded and at least 95% of the displayed banner element must be inside the window at the same time. Overlapping intervals count once. Gaps over 800 ms are excluded.

**When live OBS is required**, the [active Browser Source](#obs-outputs) must also report streaming during at least 75% of the finale. For a 12-second ad, 12 seconds visible in Host and 8 seconds of reported streaming result in cancellation. Streaming time is included in active time. Never add those readings together.

A music finale separately requires advancing, unmuted audio for 75% of the scene from the starting tab. For each mask or wheel scene that played, check its reported time against that scene’s minimum. Missing any required minimum cancels the hold. The browser reports its own observations. Even a streaming signal cannot establish whether another layer covered the ad, who saw or heard it, audience reach or whether the host performed a challenge. Agree on any further evidence before the show.

## Work with an assistant

After [connecting MCP](mcp.md#connect-a-client), you can ask for help in plain language. Twenty-one tools work offline, including show rehearsals and voice previews. With Fanfold running, the assistant can also read public data, save a shared guest scenario or a page draft, and import a PNG you explicitly choose for public use. Try either prompt.

> Build a donation page for a radio show. Put Music first, hide Sponsor and set messages to free. Use a dark background with readable text. Validate the page, preview a viewer's song request and give me a draft link to review.

> Start from Moonbrew. Make a choice increase a score. Validate it and simulate both a success and a timeout. Show the two paths before saving a Studio draft.

For [browser actions](mcp.md#browser-actions), open the private review link yourself within ten minutes. Owners sign in to their channel. Viewers and sponsors use the browser profile that sent the request or backed the show. Check what will be shared or changed, then approve once or choose **Decline**. The assistant can collect the result once in the same session. Saving a private Studio draft, publishing, starting a show and requesting funding each need their own approval. In external mode, approving `fund_request` only requests an invoice. Choose **Open receipt** and authorize payment on your separate devnet node. The assistant never receives the invoice address.

To share the current Studio project, ask to preview the latest autosave in this browser. Sharing it leaves your work unchanged. To set up donation audio and auto-play, approve the settings and click **Open Host** in the same tab. This click enables local sound for auto-play. The settings last until you leave Host.

One-time reviews require the local app at `127.0.0.1` on this computer. They are unavailable in the supplied Docker setup or over a local network. Keep passwords and wallet details out of chat. See [examples for each role](mcp.md#example-request-to-an-assistant), [branch rules](expressions.md), [TypeScript SDK](sdk.md) and [API](api.md).

## If something goes wrong

| Symptom | Next step |
|---|---|
| Viewers can't open my link | Check the installation address. A local-only server supports testing in another browser on the same machine. Ask the operator about access before sharing a stream link. |
| No request arrives | Look for **Preview only**, a different channel handle, paused requests or a hidden option. Open the saved page in a second tab. |
| Price or duration changed | Choose **Review updated terms**, check the changes and confirm agreement before resubmitting. Decline obsolete requests in the queue. |
| No video | Enable the video window before starting. Check embedding permissions and try a different clip. Buffering and autoplay prompts consume scene time. |
| Music stalls | Test a built-in track, then the direct stream. Use **Retry music** in the starting tab. A stalled or muted player can miss the threshold. |
| Hold still pending | Keep the receipt and check [payment status](payments.md) with the operator. Avoid submitting duplicate requests. A missing devnet still permits free shows. |

## Rehearse a real request without a pledge

**Test before going live. An active OBS overlay can show a test.** Even with **Pause requests** on, the owner can use **Interactive preview**. Save the page first. Fill the form and choose **Review request** to inspect it without adding it to the queue. To rehearse the saved version, choose **Send a test to inbox → Open inbox**. Select **Test · Free**, accept it and use **Open Host → Start show**. The same scenario runs without an invoice. Save any further edits before testing again. Home samples cannot send a test.

Open **Inbox → Moderation** to limit repeats per browser, block words in names and messages, exclude individual YouTube videos or block an audio domain. These settings are private. The server checks the content again before approval. After you block a source, decline any matching requests still waiting. A cooldown applies to new requests. Changing it does not cancel an active show.

If a test will not enter the queue, check the saved version and moderation rules. Review existing tests first. The queue allows up to five pending tests.
