# Donation alerts

[Run a free test](#run-a-free-test) · [Request a video](#ask-the-host-to-play-a-video) · [Design your alert](#design-your-alert) · [Send sound to OBS](#send-sound-to-obs) · [Check a receipt](#check-a-receipt) · [Replay a message](#replay-a-message)

Start with a browser and a short message. You can rehearse the whole alert without a wallet or a live broadcast. On the hosted site, requests are free. A local installation uses [test CKB on a private Fiber devnet](payments.md). The default setup shares a test payer and receiver. It offers no cash withdrawals or creator payouts.

## Run a free test

1. [Create a channel](http://127.0.0.1:4320/#account) or [sign in](http://127.0.0.1:4320/#account/login). In [Donation page](http://127.0.0.1:4320/#channel) → **Requests**, enable **Message**. Try a duration of 15 seconds. Choose **Save page**.
2. With the stage idle, open [Host](http://127.0.0.1:4320/#host). Keep **Donation audio → Host tab** selected for a browser test. Check the sample from Mira and choose **Queue free test**. For a test with your own wording, use the donation page preview instead. Write a message, choose **Review request**, then **Send a test to inbox**.
3. Open [Inbox](http://127.0.0.1:4320/#inbox) in another tab. Check the card and **Spoken text**. If speech is enabled, choose **Preview voice**. Press **Stop** or Esc to end the preview.
4. Choose **Accept request**. Return to the original Host tab, enable sound and start the show. Watch the three-second intro and the message that follows.

Tests are free at every price. An active overlay can show the test on stream. If OBS captures your browser or desktop audio, viewers can also hear a preview. Rehearse before going live.

## Ask the host to play a video

1. On the creator’s donation page, choose **Message → Add YouTube link** or go straight to **YouTube**. Paste a link or video ID. To suggest a particular moment, set **Start** and **End**. You can open the link for free before sending anything.
2. Choose your tip and add an optional message such as “Can you play the chorus at 0:45?” Check the amount again if you switched from **Message**. Send the tip and link together. To send just the message, choose **Remove YouTube link**.
3. Keep the receipt open. If the host declines, no hold is placed. After approval, [confirm the donation](handbook.md#send-a-request) within three minutes. A free request skips this step.

The host decides whether to play the clip. Your tip can still go through if they skip it or stop it early. The host’s [voice settings](#set-up-voice-and-sound) apply to your note. The attached link stays out of the spoken text. Fanfold checks how long the donation alert was visible. For a 12-second alert, the minimum is 9 seconds. If the alert falls short, Fanfold asks Fiber to release the hold. [See the payment rules](payments.md#what-releases-or-settles-a-hold).

**For hosts.** Under **Donation page → Requests → YouTube**, set **Min. tip (test CKB)** and **Alert length (s)**. Even with auto-play on, you start each viewer’s video request manually in Host.

- Choose **Show alert only** to skip playback.
- To include the clip, [enable YouTube on the video screen](handbook.md#obs-outputs), check **Play requested clip on Video screen** and choose **Show alert with clip**. The clip starts muted.
- **Stop clip on all screens** cuts the video while the alert continues. **Stop show** cancels the entire round.

## Design your alert

Open **Donation page → Alerts**. Start with the faceted heart in **Studio**, the pixel star in **Arcade**, the diamond in **Cinema** or the text-only **Caption**. Enter a sample name and message. Try a long name and a full 120-character message to see how the text fits. Switch **Preview over** between light and dark scenes to check contrast.

| To change | Use |
|---|---|
| Size and placement | Adjust **Alert width** and drag the card in the 16:9 preview. You can also use **Position** or focus the card and press the arrow keys. Enter centers it. |
| Shape and color | Under **Card**, choose **Panel**, **Ticket**, **Pill** or **Text only**. Adjust the colors, opacity, corners and border. A text stroke can keep words readable over moving footage. |
| Lettering | Set the typeface, size and weight. Long messages shrink to fit. |
| Artwork | Under **Image & motion**, pick a symbol, choose **None** or select **Upload image** for your own graphic. Adjust **Emblem size** and **Emblem motion**, then play the animation or scrub the timeline. |
| Original card | **Original** restores the default layout. Voice, sound and the separate scene background keep their own settings. |

Use **Save page** when the card looks right. **Copy link** shares the saved page. Saved custom styles and past receipts stay intact. Try all four styles in the [browser rehearsal](https://fanfold.antihype.best/#demo) without sending a request.

### Add a background from Studio

1. In [Studio](http://127.0.0.1:4320/#studio), open a scene. Use your own text and vector shapes or add a free CC0 pack from [Catalog](http://127.0.0.1:4320/#catalog).
2. In **Alerts → Image & motion → Message background**, choose the scene and up to eight layers. Use **Preview time** to check motion and delays. Extend the message duration or shorten the animation if it runs past the end.
3. Choose **Use current scene layers** or **Use selected layers**, then **Save page**. This publishes a copy behind the donor card. Use **Change background** to update the copy after editing in Studio, or **Remove background** to clear it.

Visitors can access the background data. The layer picker excludes images, hidden layers and marked purchases from other artists. Use **Image & motion** for the card’s own image. Check your rights to older or imported layers because they may lack purchase information.

## Set up voice and sound

In **Alerts → Voice & sound**, choose what viewers will hear.

- **Show amount** controls the amount on the card and in the spoken line. The viewer’s private receipt keeps the amount.
- **Read aloud** can include the donor’s name, read the message alone or stay off. Adjust **Voice volume** from 5% to 100% and **Reading speed** from 0.6× to 1.6×. Speech ends with the card. Use the suggested longer duration if a line would be cut short.
- **Arrival sound** plays during the intro. Choose a built-in cue, **None** or **Custom melody**. For a melody, pick an instrument, arrange up to eight notes or rests, then adjust tempo and volume. Custom melodies apply to messages.
- **Sample donation** lets you hear the cue and reading together. Use **Test amount** to compare amounts on either side of a threshold.

### Set rules by amount

In **Requests → Message**, set the price to zero for free messages. With payments enabled, set a minimum of 1–100 test CKB. A viewer can raise a paid offer up to 100.

In **Voice & amount rules**, set **Read aloud from** to 5 to display a 3 test CKB message silently and read a 5 test CKB message. Set it to zero to include free messages. Use **Add variant** to give larger offers a different accent and sound. For example, choose **Fanfare** at 20. The highest matching threshold wins, including over a custom melody. You can add up to four variants.

**Skip links and repeats** is on by default. It skips speech for links starting with `http://`, `https://` or `www.`, a letter or digit repeated eight times, or a word repeated five times in a row. It checks the donor’s name when the voice reads it. The approved text still appears on screen. Raising the amount cannot override the filter.

## Send sound to OBS

The default **Host tab** output plays sound in the tab that starts the show. Capture that tab once. Use the same OBS setup for messages, tips with a video request, message tests and replays.

1. In **Host → Connect OBS**, choose **Copy OBS link**. Paste it into a 1920 × 1080 Browser Source in OBS. Enable **Control audio via OBS**.
2. If Host shows **Waiting for activation**, hide and show the source once or switch scenes and return. **Active, no live signal** is enough for rehearsal.
3. Choose **Donation audio → OBS Browser Source**, then **Queue free OBS test**. Accept it in Inbox and start it in the original Host tab. Check the Browser Source track in the OBS mixer during the cue and again when Host shows **Reading in OBS**. **Play sample** only checks the browser tab.

Host stays silent for the routed alert. If the source disconnects, audio does not switch back automatically. Check the mixer and source before starting another message. Capture any YouTube audio separately. See [media output settings](handbook.md#obs-outputs) for clips, music and masks.

Use **Stop voice** in the starting tab to end speech while keeping the card visible. **Mute alert** during the intro silences the rest of that alert, including speech. **Silent in this tab** means another tab started the show.

## Check a receipt

Try the [sample viewer page](http://127.0.0.1:4320/#p/demo) or open the creator’s link. Write up to 120 characters. **Hide name** displays Anonymous. Check the card, spoken line and amount before sending. **Hear preview** plays the line on your device. Fanfold may receive the text to generate speech. Press Esc or **Stop preview** to stop.

After sending, keep the receipt open. The host has 30 minutes to review the request. You can withdraw until you request a hold or invoice. Free requests skip funding.

| Receipt status | Next step |
|---|---|
| The host accepted | You have three minutes to fund the request. With the shared payer, choose **Confirm hold**. With an external payer, request the invoice and pay it from your separate node on the same private Fiber devnet. A busy stage leaves the original timer running. |
| Placing your hold | Wait for Fiber to confirm the reservation. If the connection drops, check the same receipt before sending again. |
| Ready to play / Ready to show your tip | The host has three minutes to start. For a video request, the host decides whether to include the clip. |
| Playing now → Checking playback | The browser must report the message card visible for at least 75% of its duration. A silent card can qualify. The intro does not count. |
| Tip alert started → Confirming tip | The same visibility rule applies with or without video. Wait for Fiber to confirm the outcome. |
| Played and paid / Tip confirmed / Show finished | Fiber confirmed the test payment, or the free show ended. |
| Cancellation in progress / Round cancelled | Wait for cancellation to finish. A cancelled round collects no payment. |
| Payment unverified | Ask the creator to check the [payment statement](http://127.0.0.1:4320/#statement) before trying again. **Find payment** accepts a full payment hash. |

Reopen the receipt from **My requests** in the browser you used to send it. Only that receipt shows an open external invoice. An [MCP assistant](mcp.md#what-needs-your-approval) can request the invoice after approval. Keep the invoice out of chat and authorize payment yourself. See [how settlement works](settlement.md). **Copy request link** creates a private link for that browser.

## Auto-play approved messages

Keep the Host window visible and enable **Auto-play approved messages**. Moderate from a separate Inbox window. The countdown begins when at least half the player is visible in the active tab. Priced messages also need a confirmed hold. Direct OBS audio needs an active source.

Use **Turn off** during the three-second countdown to keep the message ready. Hiding the tab resets the countdown. Leaving Host turns auto-play off. Start tests, replays, ads, music, clips, masks and challenges manually.

An [MCP assistant](mcp.md#host-and-live-show) can prepare Host settings or queue a free test. Check the channel and action before confirming each review. For Host settings, choose **Open Host** in the same tab to apply them.

## Replay a message

On an idle stage, open **Inbox → History** and select a successfully completed viewer message. Choose **Replay free → Open Host** and start the show. The replay keeps the original card and voice settings, follows current moderation rules and carries a **Replay** label. It leaves the original receipt unchanged. Tests and cancelled shows cannot be replayed.

The viewer’s **Use this request again** opens a new form. A new paid request needs its own hold.
