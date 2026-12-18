# Use Fanfold with an MCP assistant

MCP connects a chat assistant to Fanfold on your computer. Once [connected](#connect-a-client), you can ask in plain language. Try **“Rehearse Summit rush offline. Show me what happens after three Backflip votes, twelve taps and a clean landing. Compare that with a vote timeout. Save nothing.”**

## Example request to an assistant

Replace `radio_luna` with the channel handle. Start with one task and check the result before continuing.

| Your role | Try asking |
| --- | --- |
| Show designer | “Let me preview and share the copy of Summit rush I have open in radio_luna Studio. Add a four-second countdown before the first vote. Rehearse both tricks and ask to save a new private copy.” |
| Channel owner | “Keep my radio_luna page design. Set the song minimum to 3 test CKB. Preview an Orbit request and save a page draft. Wait before publishing.” |
| Inbox moderator | “Show me the first five pending songs for radio_luna. Leave them pending. Prepare a 20-second wait between requests.” |
| Host | “Check the OBS signals for radio_luna. Prepare a free Summit rush round and leave it ready for me to start.” |
| Streamer | “Set up my radio_luna Host tab to read donations through OBS and auto-play only the regular messages I approve.” |
| Viewer | “Check the price and spoken line for a message from Mira saying ‘One more song!’ on radio_luna. Show me the quote only.” |
| Audience member | “If the trick vote is still open on radio_luna, ask me to confirm one vote for Backflip.” |
| Sponsor | “Find the last radio_luna show I backed in this browser. Compare its visible time with the required time and check the receipt.” For a spot ordered on the donation page, ask for **My requests** instead. |
| Brand | “Compare five gaming creators with my campaign for English speakers aged 25–34. Show the audience overlap and typical price before I invite anyone.” |
| Creator | “Find open campaigns for radio_luna. Prepare an offer of 8 test CKB for the best match and show me the banner before I apply.” |
| Artist | “Make a countdown badge with a ring and a timer. Prepare a free CC0 listing for my review. Keep it unpublished.” |
| Studio buyer | “Find packs that fit my six-second finale. Show prices and check which ones my radio_luna Studio already owns. Buy nothing.” |
| Channel bookkeeper | “For radio_luna, show confirmed catalog sales over the last seven days. Separate pending orders and prepare a CSV for me.” |
| Installation operator | “Check whether radio_luna can take free requests. Give me separate links for the viewer page, Host and the OBS overlay.” |

Fanfold checks two roles for approvals. **Studio** requires the signed-in owner, including for marketplace sponsors and creators, moderation, purchases and statements. **Viewer** covers audience members, request senders and sponsors backing standalone shows.

## What needs your approval

- **Rehearsals and public information.** The assistant can edit a copy, simulate a show or look up a published page without a browser prompt. An offline preview sends nothing to Inbox.
- **Immediate saves.** `submit_draft` saves in the shared guest library. `submit_page_draft` saves a page anyone with its local link can read. Neither publishes. `import_image` stores a publicly viewable PNG immediately. Choose the image explicitly for public use.
- **One-time browser reviews.** The [browser actions](#browser-actions) below require your decision, even to share private data. This includes saving to your own Studio, publishing, accepting a request, starting a round and placing a test hold. Each approval covers one action.

1. The assistant gives you a private `#assist/…` link valid for ten minutes. **Pending** means the action has yet to run. Open it yourself on the Fanfold computer. The assistant must never open or approve it for you.
2. Check **Studio** or **Viewer** and the channel name at the top. Owners and marketplace participants sign in to the named account. Viewers and standalone show sponsors use the original browser profile for requests and receipts. Check the content, information to share and any price. Choose **Decline** or press the named action button once. Keep the tab open for the result.
3. Tell the assistant when you are done. It calls `read_action_result` with the review ID in the same MCP session. If the result is still pending or processing, wait. A completed result can be collected once. Check Fanfold before repeating a failed or expired action.

**Example with a real queue.** Ask “Add a free test message from Mira saying ‘Sound check’ to radio_luna using its current offer.” Approve **Add free test**, then find the test in **Inbox**. Accepting it and pressing **Start** in **Host** are separate steps. An active OBS overlay can show the test. For a rehearsal without a queue entry, ask for [a voice preview](#preview-a-donation-and-its-voice).

**Viewer requests use test CKB on the private Fiber devnet.** Sending a priced request and accepting it leave the funds untouched. After acceptance the sender has three minutes to fund it. The review link does not extend that deadline. Check `channel_status.viewerPayer` for the current setting. Once accepted, each request keeps its original payment method.

- **Shared payer.** Approving `fund_request` requests a hold for the exact amount from the shared node.
- **External payer.** For a paid viewer request, including a sponsor spot ordered from the donation page, approving `fund_request` only requests an invoice. Choose **Open receipt** in the original browser or return through **My requests**. Check the amount and authorize payment from a separate node on the same private Fiber devnet before the timer ends. Keep the invoice on your device. The assistant receives the status and next step. It cannot authorize payment or read the invoice address.

Standalone pledges and catalog orders still use the shared node. See [payment conditions](payments.md).

## Reference and recipes

[Tools](#tools) · [Browser actions](#browser-actions) · [Donation voice](#preview-a-donation-and-its-voice) · [Review an action](#review-a-channel-action) · [Check a show](#check-a-show-before-launch) · [Clip vote](#build-a-clip-vote) · [Donation page](#design-a-donation-page-and-test-the-viewer-experience) · [Sponsor banners](#preview-a-sponsor-banner) · [Challenges](#attach-a-challenge) · [Batch edits](#change-several-fields-at-once) · [Wheel](#test-a-wheel-and-inspect-the-trace) · [Music](#prepare-a-song-request) · [Video and masks](#cue-a-clip-or-face-mask)

## Connect a client

On the Fanfold computer, install Node.js 24+ and run `npm ci` in the repository root. Add Fanfold as a local [MCP stdio server](https://github.com/modelcontextprotocol/typescript-sdk/blob/v1.x/docs/server.md#stdio) in the assistant's settings. Replace the example path with the full path to your copy of `live/mcp.ts`. For clients that accept JSON, use this entry.

```json
{
  "mcpServers": {
    "fanfold": {
      "command": "node",
      "args": ["/absolute/path/to/Fiber/live/mcp.ts"]
    }
  }
}
```

The client starts and stops the process. Ask it to list the Fanfold templates to check the connection. For the other features, choose the [installation](../README.md) you are using.

| Where Fanfold runs | What works |
| --- | --- |
| Application closed | 22 tools work offline. These include composing shows, simulating requests and generating links. Opening a link needs the app. |
| Local app at `http://127.0.0.1:4320` | All tools are available. Run `npm run live` with the database running. Use `FANFOLD_PAYMENTS=off npm run live` for free activities or [start the devnet](payments.md) for priced ones. |
| Supplied Docker Compose installation | Use `"env": {"FANFOLD_PORT": "4330"}` alongside `"command"` and `"args"`. Public reads, guest drafts and images work. Compose disables payments and the one-time `#assist` reviews. |
| Another device on your local network | A loopback link opens on the device that clicks it. Use a second browser profile on the studio computer to try another role. MCP cannot point to a LAN server. |

Use the exact address `127.0.0.1` in the browser. The name `localhost` and a LAN address count as different origins. One-time reviews require the app to listen only on `127.0.0.1` with that exact HTTP origin and port. For a custom port, set `FANFOLD_PORT` in the client to match the app and reconnect before requesting a review.

## Tools

The assistant fills in the fields below. A `?` marks an optional field. For workflow examples see [channel and OBS links](mcp-links.md), [mask and style editing](mcp-visuals.md), [catalog search and publishing](mcp-catalog.md) and [reviewing an exported queue](mcp-desk.md).

### Offline tools

| Name                 | Input                                        | Result                                                                          |
| -------------------- | -------------------------------------------- | ------------------------------------------------------------------------------- |
| `list_templates`     | `{}`                                         | `templates` with zero-based IDs, names, descriptions, stage counts and features |
| `get_template`       | `{"id":0}`                                   | A complete editable `scenario`                                                  |
| `get_spec` | `{}` | Schemas, alert defaults, page presets, tracks, masks, wheel defaults and rules |
| `compose_mask` | `{name, preset?, parts?, scenario?, stageId?, page?, replace?}` | A face mask and optional updated page or scenario |
| `style_scenario` | `{scenario, stageId?, colors?, font?, weight?, protectContrast?}` | Palette inspection or a revised design |
| `prepare_listing` | `{name, description, author, price, layers}` | A listing check and an editable two-scene preview |
| `validate_component` | `{layers}`                                   | `valid` and `layerCount` on success                                             |
| `apply_component`    | `{scenario, stageId, layers, mode}`          | A complete validated `scenario` with the selected stage edited in memory        |
| `patch_scenario`     | `{scenario, operations}`                     | A validated `scenario` after applying every edit in memory                      |
| `edit_graph` | `{scenario, operations}` | A revised flow after adding, moving or removing scenes, paths, choices or layers |
| `validate_scenario`  | `{scenario}`                                 | `valid`, `name` and `stageCount` on success                                     |
| `preflight_scenario` | `{scenario, cardSeconds?}`                   | Branch counts, stage timings, media checks, launch and challenge eligibility, fixes by stage |
| `compose_clip_vote`  | `{clips, target?, seconds?, muted?}`          | An editable `scenario` and offline `rehearsals` for the ballot             |
| `compose_sponsored_show` | `{brand, format, prompt?, message?, banner?, choices?, target?, seconds?, pause?, mask?, accent?, art?}` | An editable branded `scenario` with preflight checks. Nothing is published or booked. |
| `dry_run`            | `{scenario, events, draws?}`                 | Final `simulation` and an event-by-event `timeline`                             |
| `compose_page`       | `{page?, preset?, fields?, offers?, order?}` | A new or edited donation `page`                                                 |
| `validate_page` | `{page}` | `valid`, `paused`, effective alert settings, enabled offers (empty during a pause) and available mask names |
| `preview_request` | `{page, input, trial?}` | An editable `scenario` from any viewer request and a `donation` summary for ordinary messages |
| `preview_donation` | `{message, page?, alerts?, name?, amount?, trial?, audio?}` | The exact message card, transcript and optional local WAV sample |
| `channel_links` | `{handle, roomId?, componentId?, draftId?, pageDraftId?}` | Local links by role, without checking existence |
| `review_queue` | `{page, input, quotedSeconds?, order?, budgetSeconds?, policy?}` | Offline recommendations for an exported batch of requests |
| `prepare_channel_action` | `{handle, action, …}` | A temporary link for the channel owner to inspect and confirm |

Pass the complete scenario object to each tool that needs it. The server keeps no edit session. The first stage is the entry point. References use stage IDs. Use `get_spec` for current stage and layer limits. Validation also checks graph transitions that JSON Schema alone cannot verify.

For `dry_run`, pass an ordered array of up to 256 events. For example, `[{"type":"choose","index":0},{"type":"timeout"}]` selects the first option then advances the timer. To test a different branch, call the tool again with the original scenario and a new sequence. The event schema lists all available actions.

### Public information and immediate saves

These nine tools use the running app with no account session. The last three write immediately.

| Name | Input | Result |
| --- | --- | --- |
| `get_page` | `{handle}` | The published page and current revision |
| `channel_status` | `{handle}` | Public offers, `viewerPayer` for new requests, round and suggested next steps |
| `search_catalog` | `{query?, access?, seconds?, offset?, limit?}` | Public listings with licenses and preview links |
| `get_open_component` | `{id}` | Source layers and timing for a public CC0 pack |
| `insert_open_component` | `{id, scenario, stageId, mode?, startAtZero?}` | A revised scenario with the selected CC0 pack |
| `preview_image` | `{asset}` | A local public PNG and its dimensions |
| `import_image` | `{base64, confirmPublic: true}` | A public image URL, dimensions and asset ID |
| `submit_draft` | `{scenario, listing?}` | A new shared guest draft ID and editor link |
| `submit_page_draft` | `{page}` | A new page draft ID and review link with `published: false` |

## Browser actions

The following tools use [one-time reviews](#what-needs-your-approval). Supply the `handle` without `@` for every proposal. Use the actual IDs from the previous result. The review ID is separate from the request, draft and round IDs.

| Name | Input | Result |
| --- | --- | --- |
| `read_action_result` | `{id}` | Collect the outcome using the proposal's `id`. Only `complete` includes `data`. |

### Sponsorship marketplace

To try a show offline, call `compose_sponsored_show` with `{"brand":"Acme","format":"poll","prompt":"Which route should we take?","choices":["River","Hill"]}`. Choose `challenge` for a tap challenge with a host decision, or `break` for a countdown. A supplied banner appears as an image layer. Use `art` set to `final` to show it only at the winning ending. Banner notes never appear in the scenario. Rehearsing a show leaves all campaign terms unchanged.

Sign in to your [marketplace](partnerships.md) account. Use **your own** `handle` for every review, including when you sponsor another channel. Start with `browse_partnerships`. Select `campaigns`, `creators`, `profile` or `deals` as the view. For an offer or booking, use the deal ID and its latest `revision`. Review again if the terms change.

| Name | Input | Result |
| --- | --- | --- |
| `browse_partnerships` | `{handle, view, query?, campaignId?, offset?, limit?}` | Share up to 12 items, or your profile and its revision. Supply a campaign ID to rank creators by matching criteria. Briefs match your saved profile. |
| `get_partnership` | `{handle, id}` | Share a deal, price history, message counts, times, sponsor readiness, video feed status and playback checks. Only the sponsor can share the confirmed payment hash. |
| `save_creator_profile` | `{handle, revision, profile}` | Replace your profile. Use `profileRevision` from the profile view, initially zero. A listed profile accepts invitations. |
| `publish_campaign` | `{handle, brief}` | Publish an open brief and get its campaign ID. For a new, private brief set `brief.target` to a listed creator and `slots` to 1. This returns a deal ID. |
| `repeat_campaign` | `{handle, campaignId, endsAt, amount?, slots?, mode?}` or `{handle, dealId, revision, endsAt, mode?}` | Copy your own brief or invite the same creator from a closed deal. The default `draft` mode sends nothing. Use `publish` and approve in Fanfold to send. |
| `invite_creator` | `{handle, campaignId, creator, profileRevision, amount, note?}` | Send a private offer on your open public brief. Use the creator’s handle and `profileRevision` from the creators view. Acceptance fills one of the existing spots. |
| `close_campaign` | `{handle, id}` | Close your public campaign by campaign ID. Existing bookings stand. |
| `apply_campaign` | `{handle, campaignId, amount, note?, initialProfile?}` | Share your profile with the sponsor and propose a price for one spot. If you have no profile, include `initialProfile` with `listed` set to false to create it with your first application. |
| `discuss_partnership` | `{handle, id, revision, note}` | Send a private message of up to 320 characters to the other party. It leaves the price unchanged. |
| `schedule_partnership` | `{handle, id, revision, at}` | Propose a future UTC time before the campaign deadline. |
| `confirm_partnership_time` | `{handle, id, revision}` | Agree to the other party’s proposed time. It does not book, charge or start a show. |
| `decline_partnership_time` | `{handle, id, revision}` | Decline the other party’s proposed time. The deal and any agreed time stay in place. |
| `withdraw_partnership_time` | `{handle, id, revision}` | Withdraw your own pending time proposal, even after the proposed time has passed. The deal, price and any agreed time stay in place. |
| `set_sponsor_readiness` | `{handle, id, revision, ready}` | For a paid booking, the sponsor can signal readiness to fund with `true` or withdraw the signal with `false`. Funding requires separate approval. |
| `counter_offer` | `{handle, id, revision, amount, note?}` | Answer an incoming offer with a different positive price. Each deal allows 12 offers including the first. |
| `respond_to_offer` | `{handle, id, revision, action}` | Use `accept` to book the incoming offer, `decline` to turn it down or `withdraw` to retract your own proposal. |
| `manage_booking` | `{handle, id, revision, action, amount?}` | Either party can `cancel` a booking before the creator chooses `prepare`. The sponsor can `fund` or `release` the prepared spot before funding. Supply the agreed `amount` only for `fund`. |

`get_spec.partnerships` gives the profile and brief schemas. Both support `targetAudience` with four lists, `ages`, `genders`, `regions` and `interests`. Use an empty list for any field you want to leave open. Matching uses creator estimates. Connected account statistics, private offer notes and invoice details stay out of MCP results.

Add up to three examples to `profile.highlights`. Each needs a `title` and a public YouTube video or Twitch clip `url`. Keep the examples you want when replacing your profile. An empty list clears them. Anyone browsing a listed profile can see the clips. Applying shares them with that sponsor even if your profile is unlisted.

Use `profile.rateCard` for up to eight rates with `format`, `amount` and `seconds`. List up to 16 UTC times in `availability` and 16 brand categories in `excludedCategories`. A creator who excludes the brief’s `brandCategory` cannot apply or receive an invitation for it.

A public brief offers 1–25 spots lasting 5–90 seconds each. Set `endsAt` in UTC between one minute and 90 days ahead. Prices are per spot, from 1 to 100 test CKB. Use 0 for a free spot. Free spots stay free. Only paid spots support `requireObs`.

Public briefs include `publicPath`, a link relative to the Fanfold site such as `/#partners/brief/{id}`. An optional HTTPS `destination` on a public banner points to the sponsor’s site. Only the sponsor can share the link count. Generate QR artwork in Fanfold. For a repeat with a destination, use Fanfold to create a fresh code. Repeating a brief creates no copies of applications, bookings or payments.

To rehire a creator, use the closed deal’s `dealId` and latest `revision` instead of `campaignId`. The creator must still be listed. The new invitation is private, even if the original brief was public. It offers one spot at the last quoted price. Review the recipient, price, new deal ID and UTC deadline before choosing **Send invitation**. If the original payment network or verification is unavailable, the invitation stays unsent.

In `draft` mode a deal returns only a local `editorPath` such as `#partners/rebook/{dealId}`. Set the deadline in the editor and replace any old QR banner before sending. With `campaignId`, draft mode returns a revised public brief. An existing private campaign can only be repeated in `publish` mode for the same creator.

Before the campaign deadline, either party can send a message or propose a time while negotiating or booked. Read the latest `revision` before each action. `proposedTime` shows who proposed the time and `scheduledAt` shows the agreement. The recipient can confirm or decline the proposal. Only the person who proposed the time can withdraw it.

Both `browse_partnerships` with `view` set to `deals` and `get_partnership` return the conversation size in `messageCount` and your unseen incoming count in `unreadMessages`. Neither tool shares the messages or marks them as read.

Before the creator prepares a paid spot, the sponsor can signal that they are available to fund it for up to five minutes. Resolve any pending time proposal first. Payments must be enabled on the booking’s Fiber network to send the signal. Both tools show its expiry in `sponsorReadyUntil` (UTC). Proposing a new time or changing the price clears the signal. The creator still prepares the spot manually. The signal never authorizes payment.

For a paid banner with `requireObs`, set `requireWitness` to require a matching banner in a separate video feed for at least 75% of the spot. Check `witnessEnabled` and the creator’s `witnessReady` for configuration. The operator chooses the feed.

**Before preparation or funding.** For active bookings that require this check, both deal tools can return `witnessFeed`. A `recent` value means the operator reader reported a frame in the last three seconds. It gives no assurance of a live broadcast, feed delay or banner match. For `stale`, `missing`, `disabled` or `unknown`, read `witnessAdvice` in `get_partnership` and check with the operator. If the field is absent, do not assume the feed is ready. The preparation and funding reviews show the same advice when available.

Booking moves no funds. After preparation, the sponsor has three minutes to confirm a paid spot. With the shared payer, approval requests a hold. With an external payer, open the deal in Fanfold to pay the invoice privately before the deadline. The creator starts playback separately in Host.

If the marketplace pilot uses CKB testnet Pudge, fund the booking from a separate Fiber node on Pudge. Check the network on the invitation and funding review before approving. The assistant never receives the invoice.

**After playback.** In `browse_partnerships` with `view` set to `deals`, look for `review.playback` and `review.payment`. Call `get_partnership` for `spot.review.checks`. Compare each required source separately. For a 10-second booking, 7,499 ms in the operator feed gives `shortfallMs: 1` even if the browser reported the full ten seconds. An absent reading gives `null`, while a measured zero means no qualifying time. Free bookings have no payment minimum.

**Compare a whole brief.** With the sponsor’s account, use `browse_partnerships` with `view` set to `deals`, a `campaignId`, no search query and `offset` zero. If any placements have ended, `campaignResults` covers the whole brief, including rows beyond this page. Count the summary once. Compare `met`, `short` and `incomplete` separately from `confirmed`, `unverified` and `settledTestCkb`. Free placements omit paid totals.

Playback cannot prove payment or audience reach. An `unverified` payment means this account has no matching receipt for the deal. Creators can use `get_round_report` with `spot.roomId` to check the round. A cancelled booking alone cannot confirm a refund.

### Viewer, audience and sponsor

Use the browser that sent the request or backed the show. For votes and taps, continue in the same audience tab. Check the current scene before confirming a time-sensitive action.

| Name | Input | What you approve |
| --- | --- | --- |
| `prepare_request` | `{handle, revision, input}` | Share a live quote, terms and planned speech without submitting |
| `send_request` | `{handle, revision, input}` | Send a message, music, video, mask, challenge or sponsor request to Inbox |
| `my_requests` | `{handle}` | Share up to 30 recent request summaries from this browser |
| `get_receipt` | `{handle, ticketId}` | Share one request, playback readings and any verified payment hash |
| `withdraw_request` | `{handle, ticketId}` | Withdraw before requesting a hold or invoice |
| `fund_request` | `{handle, ticketId, amount}` | Request a shared hold or an external invoice after acceptance, while the stage is free |
| `live_status` | `{handle}` | Share the current audience view, choices and pledge options |
| `cast_vote` | `{handle, roomId, stageId, index}` | Vote once for the indicated option, starting at index 0 |
| `rally_tap` | `{handle, roomId, stageId}` | Add one tap to the current rally |
| `fund_round` | `{handle, roomId, amount, sponsor?, banner?, trackId?}` | Back a standalone show. Supply the brand for sponsor mode and choose a track if a menu appears. |
| `list_sponsorships` | `{handle}` | Share finished shows backed from this browser for this channel |
| `get_backed_round_report` | `{handle, roomId}` | Share a standalone sponsorship report |

### Signed-in owner and Inbox

| Name | Input | What you approve |
| --- | --- | --- |
| `get_channel_summary` | `{handle}` | Share offers, page revision and Inbox counts without viewer details |
| `list_inbox` | `{handle, ticketId?, status?, kind?, limit?, offset?}` | Share up to 20 recent tickets at a time. Defaults to pending. |
| `add_trial` | `{handle, revision?, input}` | Queue a free test of an enabled offer using its price for alert rules |
| `accept_request` | `{handle, ticketId}` | Accept one pending request. A free one takes the stage. Host auto-play can start ordinary messages. |
| `reject_request` | `{handle, ticketId}` | Decline one pending request |
| `replay_message` | `{handle, ticketId}` | Prepare a completed viewer message for a free replay |
| `pause_requests` | `{handle, revision?}` | Stop new requests while keeping the queue and show |
| `resume_requests` | `{handle, revision?}` | Reopen enabled offers |
| `get_moderation` | `{handle}` | Share all private block lists and the current wait time |
| `update_moderation` | `{handle, mode, blockedWords?, blockedVideos?, blockedHosts?}` | Add, remove or replace selected blocked phrases, YouTube IDs or audio domains |
| `set_cooldown` | `{handle, seconds}` | Set a wait of 0–3600 seconds per viewer browser. Zero disables it. |

For a pending paid banner marked **Live OBS**, Inbox shows a timestamped signal check. Open **OBS setup in Host** and use **Recheck OBS** when ready. Acceptance can precede streaming. To start that spot, wait for **Streaming** in Host.

### Host and live show

| Name | Input | What the owner approves |
| --- | --- | --- |
| `get_source_status` | `{handle}` | Share OBS, camera and video screen signal counts without images or sound |
| `configure_host` | `{handle, audioOutput, autoPlay}` | Choose `host` or `obs` for donation audio and turn auto-play on or off for this tab |
| `host_status` | `{handle}` | Share the current round, scene, funding and playback progress |
| `create_round` | `{handle, scenario, mode, amount?, goal?, requireObs?}` | Open a free, sponsor or crowd round. Only sponsor mode can require live OBS. |
| `start_round` | `{handle, roomId, audioOutput?, playVideo?}` | Start a ready show or get a link to finish starting in Host |
| `host_choice` | `{handle, roomId, stageId, index}` | Choose the next scene on a host decision |
| `cut_clip` | `{handle, roomId, stageId}` | Stop the current YouTube clip across screens while the show continues |
| `mute_obs_audio` | `{handle, roomId, stageId}` | Silence the current donation in OBS while the card stays visible |
| `stop_round` | `{handle, roomId}` | End the entire round and request release of outstanding holds |

**Check a message.** Ask for `host_status`. A free test has `messageTrial: true`. Before playback, `audioOutput: null` means the round has no assigned output yet. During playback, check `audioOutput` and `obsAudio`. The latter reports the source’s progress. Check the OBS mixer separately to confirm signal.

**Set up a Host tab.** For example, `configure_host` with `{"handle":"radio_luna","audioOutput":"obs","autoPlay":true}` prepares a review. **Prepare Host** returns `applied: false` because the settings still need a click on **Open Host** in that same tab. This click also enables local sound when using `host` with auto-play. Settings last until you leave Host.

Auto-play starts only regular messages the host accepted. Priced messages need the viewer's hold first. Keep the Host player visible for three seconds. When using OBS audio, auto-play also waits for an active source. A manual start without one can be silent.

**Check the sound.** **Host tab** is the default. For [direct OBS audio](handbook.md#obs-outputs), select **Host → Donation audio → OBS Browser Source** and enable **Control audio via OBS** in the source properties. At **Waiting for activation**, hide and show the source once or switch scenes and back. Check its mixer track with a free message test. This routes cues and speech for messages, tips with video requests, message tests and replays. Host stays silent for those alerts. Capture any YouTube audio separately. A separate `start_round` review uses its own `audioOutput` setting and defaults to `host`.

**Choose whether to play a viewer’s clip.** For a direct video request, `start_round` shows only the donation alert by default. To include the clip, enable YouTube on the video screen and pass `playVideo: true`. If the result is `started: false`, open Host and check **Play requested clip on Video screen** there before starting. Use `cut_clip` to stop the clip and keep the alert running.

**Keep Host or the overlay visible.** Music and local alert audio can require pressing **Start** in Host. If `start_round` returns `started: false`, follow the Host link. If the show has started, choose **Open Host** in the same tab to keep clip and mute controls available. Enable the camera, YouTube screen and OBS streaming yourself.

### Private Studio and publication

| Name | Input | What the owner approves |
| --- | --- | --- |
| `get_workspace` | `{handle}` | Preview and share the current Studio scenario from the latest autosave in this browser. No draft is written. |
| `list_private_drafts` | `{handle, limit?, offset?}` | Share names and IDs from the latest 100 private scenarios |
| `get_private_draft` | `{handle, id}` | Share a full scenario, media links and any listing settings |
| `submit_private_draft` | `{handle, scenario, listing?}` | Save a new private copy in the signed-in Studio |
| `get_page_draft` | `{handle, id}` | Share an entire saved page draft by its ID from `submit_page_draft` |
| `publish_page_draft` | `{handle, id, revision}` | Replace the whole public page, including disabled offers and attached media, using the current revision from `get_page` |
| `list_studio_catalog` | `{handle, view?, id?, offset?, limit?}` | Share listings, sales totals, purchases and receipt hashes |
| `publish_listing` | `{handle, draftId, price}` | Confirm rights and publish as the signed-in handle. Zero means CC0. |
| `set_listing_visibility` | `{handle, id, listed}` | Hide or restore your listing. Existing licenses remain valid. |
| `buy_component` | `{handle, id, price, retryHash?}` | Place an order at the exact price. Only a cancelled order accepts its hash for a retry. |
| `get_owned_component` | `{handle, id}` | Share editable layers. Keep `sourcePack` on purchased layers and use them only in this Studio. |

When using `get_workspace`, check the preview before choosing **Share this copy**. Changes still open in another tab may be newer. This sends every scene, rule and media link in the browser's autosave. For an earlier saved version, choose an ID from `list_private_drafts` and approve `get_private_draft` instead.

### Owner reports

| Name | Input | What the owner shares |
| --- | --- | --- |
| `list_round_history` | `{handle, mode?, outcome?, query?}` | Matches from the latest 30 finished rounds |
| `get_round_report` | `{handle, roomId}` | Scene path, playback readings and payment evidence |
| `get_sponsor_proof` | `{handle, roomId}` | Sponsor report with timing checks and receipts, delivered only to the assistant |
| `get_payment_statement` | `{handle, source?, status?, days?, cursor?, limit?}` | One page of reservations plus totals for the whole selection |
| `export_statement_csv` | `{handle, source?, status?, days?, cursor?}` | CSV text with separate reserved and confirmed amounts |

For a week of sales, use `{"handle":"radio_luna","source":"catalog","days":"7"}`. Continue with `nextCursor` as `cursor` and the same filters until it is null. Each CSV part includes a header. A missing reading or `paidCKB: null` means the value is unknown. Browser and OBS readings cannot establish audience reach.

An external viewer payment has `external: true`. The receiver confirms settlement with `invoice: "Paid"`. The sender's node is separate, so `payment` remains `null`. For shared payments the receiver and sender must both confirm settlement.

## Check a show before launch

> Check every branch of my show. Which changes would let me offer it as a 12-second paid challenge? Name the affected scenes and leave the draft untouched.

Pass the complete `scenario` to `preflight_scenario` with `"cardSeconds": 12`. The duration applies to the viewer's completion card. It defaults to 30 seconds and accepts 5–90. The check runs locally without fetching media or creating a draft.

- `launch.free` and `launch.paid` reflect Studio's rules for standalone shows. `launch.maxPledges` is the maximum crowd size. A music menu restricts a paid round to one pledge and one winning stage, named in `launch.requiredStageId`.
- `challenge.free` and `challenge.paid` check the same show as a viewer request. The check includes a three-second intro and sends each win to the completion card. A cancellation skips the card. A paid challenge needs both the completion card and any masks or wheels on the chosen path.
- `findings` gives a `fix`, a `code` and a `stageId` for scene-specific issues. `blocks` names the affected modes. An empty list means the suggestion is advisory. For late layers, use the zero-based `layerIndexes` with `patch_scenario`. The editor shows the topmost layer first, in reverse JSON order.
- `stages` lists the destinations and media needed by every scene. `layerSeconds` counts overlapping graphics once and skips hidden layers. A funded ending needs `requiredVisibleMs` of reported visibility. Music also needs `requiredAudioMs` of advancing audio. For each mask and wheel, check `requiredMaskMs` and `requiredWheelMs` when setting up the [outputs](handbook.md#obs-outputs). A loaded sponsor banner has its own visibility check. Offline planning cannot establish actual playback, streaming, audience reach or payment.
- `paths`, `winPaths` and `cancelPaths` are exact decimal strings counting structural routes, including each choice and timeout even where branches merge. `longestSeconds` sums configured scene durations along the longest route. Both sides of a score gate count even when a rule always chooses one side. For a simple points target, a `score_gate` finding flags a threshold above every possible score or one that every route reaches. Test custom expressions and variable values with `dry_run`.

For example, **Needle drop** can take a paid song request. Its menu blocks attaching it as a challenge. Keep a single track in `vinyl`, check the revised copy again and attach that version to the page.

## Build a clip vote

Give `compose_clip_vote` two to four YouTube links or IDs. To label a choice, use an object containing a `link` and a distinct plain `title` of up to 24 characters. The following example compares two excerpts from the same video. Replace them with clips you have permission to show.

```json
{
  "clips": [
    { "link": "https://youtu.be/M7lc1UVf-VE?t=5&end=19", "title": "Opening" },
    { "link": "https://youtu.be/M7lc1UVf-VE?t=1m", "title": "Second take" }
  ],
  "target": 3,
  "seconds": 20,
  "muted": true
}
```

This creates a 30-second ballot. The first excerpt lasts 14 seconds because its link specifies an end. The second uses the 20-second default. Each excerpt must last 2–180 seconds. The vote target accepts 1–10,000 and defaults to three. A unique leader at or above target wins immediately. A tie keeps the ballot open. Without a winner by the deadline, playback is skipped.

Inspect `rehearsals.winners` for the path taken when all votes go to each option, and `rehearsals.timeout` for an empty ballot. Above 254 votes the winner rehearsals return `skipped`. Each needs two further events for the clip and outro, and a dry run accepts up to 256 events. The generated ballot retains the requested target. Playback starts muted by default. Offline rehearsals never contact YouTube.

Pass just the returned `scenario` field to `preflight_scenario` or `submit_draft`. For a live vote, open **Video screen** from **Host**, enable YouTube there and check embedding in a free rehearsal.

## Design a donation page and test the viewer experience

> Give my channel a late-night radio look. Put song requests first, charge a minimum of 3 test CKB per track, and turn off challenges. Show me how a listener's request appears in the show. Save a draft for review.

Use `compose_page` with the following fields to start a new page. To update an existing design, first call `get_page` with the creator's handle and include the returned `page` alongside these fields.

```json
{
  "preset": "Broadcast",
  "fields": {
    "name": "The Overnight",
    "headline": "What goes on the turntable?",
    "button": "Send to the booth",
    "accent": "#87FAC2"
  },
  "offers": [
    { "kind": "music", "label": "Request a song", "amount": 3, "seconds": 14 },
    { "kind": "mask", "enabled": true, "label": "Choose a mask", "amount": 1, "seconds": 12 },
    { "kind": "video", "enabled": true, "label": "Request a video", "amount": 1, "seconds": 12 },
    { "kind": "challenge", "enabled": false }
  ],
  "order": ["music", "message", "video", "mask", "sponsor", "challenge"]
}
```

The four styles in `get_spec.pagePresets` match the browser designer. The selected preset changes the visual theme, then `fields` overrides individual values. Preserve the existing theme by omitting `preset`. Use `null` to remove a cover or avatar, or to reset `bannerSlots` to all positions. Replace `customMasks` as a complete list. For a backdrop behind message donations, pass 1–8 visible text or vector layers in `fields.messageArt`. Use original or CC0 artwork. Omit the field to preserve the entire stack and its positions, or pass `null` to remove it. Each offer edit matches one `kind`. If supplied, `order` must include all six kinds, even those hidden from viewers.

Pass the result to `validate_page`. Pick an enabled offer, then call `preview_request` with that complete `page` and the following `input`.

```json
{
  "input": {
    "kind": "music",
    "name": "Radio listener",
    "message": "For the night crew",
    "source": "orbit",
    "amount": 3
  }
}
```

To [attach a YouTube link to a tip](donations.md#ask-the-host-to-play-a-video), send a single `video` request with the link or ID in `source` and the tip in `amount`. Add a note in `message` or use an empty string. Voice settings apply to the note. The host decides whether to play the clip. Settlement depends on the donation alert’s visible time. The link opens for free.

For music, `source` also accepts a public direct HTTPS audio link. For a [mask request](mcp-visuals.md), use a name from `validate_page.masks`. A paid mask must appear on a detected face. Messages, challenges and text-only sponsorships require message text. Prices use test CKB. Free offers require zero. Send the exact price for a sponsor spot. Other paid offers accept their configured minimum through 100.

Run the returned `scenario` through `dry_run` with two timeout events for the song example. Previewing a request leaves the moderation queue untouched and never fetches media. To share the design for review, call `submit_page_draft` with the complete `page`, open the returned `#page-draft/<id>` link and sign in to the intended channel. Review the copy, prices and media before publishing. The draft is independent of the public revision you started from.

A preview checks offer availability, price, media descriptors and graph structure. It can run when a page is paused. It cannot verify the server's private moderation rules, payment configuration, stored images or a viewer's cooldown. To test those controls, use the creator's [trial and moderation routes](api.md#moderation-and-operator-tests) or the viewer page as appropriate.

For a live quote, give `prepare_request` the same `input` with the published `handle` and `revision` from `get_page`. Choose **Share quote** to return the terms. Sending that request takes a fresh review with `send_request`. When a priced request is accepted, use the returned `ticketId` and exact amount for `fund_request`.

## Preview a donation and its voice

> Keep my existing page, positions and offers. Read donations from three test CKB onward. At ten, use a drum and a different accent. Let me hear one Russian sample before I decide.

For an existing channel, call `get_page` with its `handle`. Pass the returned `page` to `compose_page` alongside these `fields`. Omit `preset` to preserve the current layout. Supplying only the fields without the original page starts a new design.

```json
{
  "fields": {
    "alerts": {
      "voice": "full",
      "voiceMinimum": 3,
      "skipSpam": true,
      "volume": 0.6,
      "rate": 1.15,
      "variants": [
        { "minimum": 10, "accent": "#99CC00", "sound": "drum" }
      ]
    }
  }
}
```

Alert edits merge individual keys. To keep the current variants, omit `variants`. When changing them, send the complete list. Up to four distinct minimums from 1 to 100 are allowed. The highest qualifying minimum determines the message's accent and cue sound. Use `[]` to clear the list, or `"fields":{"alerts":null}` to restore all alert defaults. Editing the alert settings leaves the message offer's price unchanged.

On a page with a one-CKB message minimum, try this example with ordinary text. The viewer's shortcuts show **Voice** at 3 and a colored dot with **Drum** at 10. The selected amount is highlighted. Check the planned line under **After approval**. A higher amount cannot override the filter.

| Setting | Effect |
| --- | --- |
| `voice` | `full` includes the donor name, any displayed amount and the message. `message` reads only the message. `off` disables speech. |
| `showAmount` | Set to `false` to hide the offered amount on the card and in the announcement. The request keeps its original price. |
| `voiceMinimum` | Integer from 0 to 100, default 0. Below the threshold the message appears silently. |
| `skipSpam` | Defaults to `true`. Skip speech for links and excessive repetition. Moderation still applies. |
| `sound` | The cue can use `chime`, `pluck`, `drum`, `win` or `none`. |
| `volume`, `rate` | Speech volume from 0.05 to 1 and speed from 0.6 to 1.6. |
| `design` | Position, shape, opacity, colors, lettering, icon and motion of the alert inside the broadcast. See `get_spec.alertDesignPresets` for Studio (faceted heart), Arcade (pixel star), Cinema (diamond) and Caption. Their `finish` values are `fold`, `pixel`, `velvet` and `caption`. Existing custom designs without a finish use `plain`. |
| `cue` | A short melody for messages. Volume is independent of speech. An amount variant takes precedence over the melody. |

For a custom card and sound, pass these `fields` to `compose_page` with the original `page`. The two coordinates position the center as percentages of the frame. The card stays inside the picture. Long text scales to fit.

```json
{
  "fields": {
    "alerts": {
      "design": {
        "shape": "pill", "x": 50, "y": 25, "width": 72,
        "background": "#123C35", "ink": "#FFFAEC", "accent": "#F4D6A3",
        "font": "serif", "fontSize": 112, "weight": 500,
        "icon": "diamond", "iconSize": 80, "motion": "float"
      },
      "cue": {
        "instrument": "marimba", "steps": [1, 3, 5, 0, 8],
        "bpm": 160, "volume": 0.6
      }
    }
  }
}
```

Edits to `design` keep unmentioned fields. Set `iconSize` from 40 to 100 for the emblem size in percent. Set `icon` to `image` and `asset` to the PNG ID from `import_image`. To remove it, send `{"icon":"none","asset":null}` inside `design`. Set `design` to `null` to restore the original ticket.

Send a complete melody with one to eight eighth notes at 100–240 BPM. Steps 1 to 8 follow a C major scale. Zero is a rest. Choose `bell`, `keys`, `synth` or `marimba`. In `preview_donation` and `review_queue`, `cueSound` is `custom` and `cue` contains the notes when the melody applies. The WAV sample contains speech only. Hear both sounds with a free test in Host. Set `cue` to `null` to return to the built-in sound. A `patch_scenario` stage edit also accepts a complete `cue` or `null`.

Call `preview_donation` with the newly returned `page` and the following fields. You can also try these on their own with the default page. Supply temporary settings in `alerts` for one preview.

```json
{
  "name": "Mira",
  "message": "Hello from the studio!",
  "amount": 10,
  "audio": true
}
```

The default name is `Anonymous`. Omit `amount` to use the message price. Prices still follow the offer rules, including a zero price for free messages. The `donation` result includes the displayed heading, message lines, cue sound, accent, duration and exact announcement. With `trial: true`, the card is marked as a free test. `preview_request` uses the same rendering for `kind: "message"`.

Only `audio: true` requests a voice sample. A successful response includes an MCP `audio/wav` block containing the spoken line at the selected volume and speed. Play the block in an audio-capable client. The intro sound is separate. Check `audio.durationMs` and `audio.exceedsScene` before settling on a duration. The tool never plays audio on the host computer.

When speech is suppressed, `audio.status` is `silent` and `donation.silentReason` explains why. If the machine running MCP lacks a suitable local voice, the result includes the text preview with `audio.status` set to `unavailable`. Local synthesis uses macOS system voices or eSpeak NG on Linux. Some clients pass tool results to an external model. Use sample names and text you can share.

Run `validate_page` on the complete edited page. Save a draft with `submit_page_draft` only after review. Neither preview creates a ticket or reserves funds.

## Review a channel action

`prepare_channel_action` generates a private `#confirm/…` link offline for the signed-in channel owner. It returns `executed: false` and an expiry time. Open the link in Fanfold within ten minutes to review and confirm. Check the outcome in the browser. This link has no `read_action_result` step. For a result in chat, use the corresponding [Inbox action](#signed-in-owner-and-inbox) instead.

| Action | Additional fields after `handle` and `action` |
| --- | --- |
| `accept`, `reject`, `replay` | `ticketId`. In **Inbox → Queue** open the request, then **Request ID for MCP → Copy request ID**. Use **History** for a completed message replay. The queue export leaves out IDs. |
| `pause`, `resume` | The current `revision` from `get_page`. |
| `cooldown` | `seconds` from 0 to 3600. |
| `trial` | The current `revision` and an `input` containing `kind: "message"`, `name`, `message` and `amount`. Use a public sample without links. The amount tests the offer and voice settings. The trial is free. |

For a channel with handle `radio_luna`, this example prepares an inbox cooldown change.

```json
{ "handle": "radio_luna", "action": "cooldown", "seconds": 20 }
```

## Preview a sponsor banner

Start with `compose_page`. For an existing channel include the full `page` from `get_page`. This example allows two placements and sets a 15-second spot at five test CKB.

```json
{
  "fields": { "bannerSlots": ["upper", "corner"] },
  "offers": [
    { "kind": "sponsor", "label": "Sponsor a break", "enabled": true, "amount": 5, "seconds": 15 }
  ]
}
```

The four placements are `lower`, `upper`, `corner` and `full`. Supply unique values. A new page without `bannerSlots` allows all four. Editing a page without specifying the field preserves its current selection. Set `[]` for text-only sponsorships or supply all four to restore all placements. These options affect page requests only.

Pass the returned `page` alongside the following `input` in `preview_request`. The 64-character sample ID is a placeholder for an offline rehearsal. For a real preview, [upload the image](api.md#upload-and-preview) to the same studio and replace the sample with its returned ID.

You can also ask “Import this PNG as public sponsor artwork and show me the stored image before I send a request.” `import_image` takes plain base64 PNG data up to 4 MiB and 2048 × 2048 pixels, with `confirmPublic: true`. Paths, links and data URI prefixes are unsupported. Anyone with access to this installation and the image URL can view it immediately. Pass the returned `asset` to `preview_image` and use that same ID in the banner.

```json
{
  "input": {
    "kind": "sponsor",
    "name": "North Studio",
    "amount": 5,
    "message": "Please cue after the break",
    "banner": {
      "asset": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
      "placement": "upper"
    }
  }
}
```

The generated scenario introduces the ad for three seconds and places the banner on the winning scene. The message is a host note. Send an empty string to skip the note. For a text-only spot omit `banner` and use the message as the on-screen copy. With the example above, two timeout events in `dry_run` should finish the spot.

For a paid spot, add `"requireObs": true` to `input` to model a sponsor who also requires a live OBS signal. The preview returns `requiredStreamMs` alongside `scenario`. A 15-second spot needs 11,250 ms of streaming reports from the OBS browser source. This signal is checked separately from normal visibility. Offline rehearsals cannot establish it. Omit the field for standard visibility checks.

Keep the generated banner scenario for preview. When going live, the sponsor attaches artwork through the [request or pledge flow](api.md#sponsor-banners). Direct room creation rejects a prefilled banner. Only the original viewer can confirm an accepted paid request. The creator still reviews the artwork and starts the show.

## Attach a challenge

The optional `page.challenge` stores a public copy of a scenario. To reuse an existing show, pass its complete scenario object as `fields.challenge` in `compose_page`. This self-contained example builds a free audience vote. Include the current `page` to preserve the rest of an existing design.

```json
{
  "fields": {
    "challenge": {
      "name": "Encore vote",
      "description": "Two viewers decide whether to play an encore.",
      "accent": "#6144de",
      "stages": [
        {
          "id": "vote",
          "title": "Play it again?",
          "prompt": "Two matching votes decide.",
          "mode": "vote",
          "seconds": 20,
          "target": 2,
          "choices": [
            { "label": "Encore", "to": "encore" },
            { "label": "Pass", "to": "pass" }
          ],
          "timeout": "pass",
          "sound": "none",
          "layers": [
            { "kind": "text", "text": "Encore?", "x": 50, "y": 50, "size": 12, "color": "#ffffff" }
          ]
        },
        {
          "id": "encore", "title": "Encore", "prompt": "Play one more song.",
          "mode": "win", "seconds": 5, "target": 1, "choices": [], "sound": "chime",
          "layers": [
            { "kind": "text", "text": "One more!", "x": 50, "y": 50, "size": 12, "color": "#ffffff" }
          ]
        },
        {
          "id": "pass", "title": "Pass", "prompt": "Skip this encore.",
          "mode": "cancel", "seconds": 3, "target": 1, "choices": [], "sound": "none", "layers": []
        }
      ]
    }
  },
  "offers": [
    { "kind": "challenge", "enabled": true, "amount": 0, "seconds": 10 }
  ]
}
```

Pass the resulting `page` to `validate_page`. Then call `preview_request` with that page and this input.

```json
{
  "input": {
    "kind": "challenge",
    "name": "Robin",
    "message": "One more song for the night crew",
    "amount": 0
  }
}
```

Pass the generated request scenario to `dry_run` with these events. The first timeout finishes the introduction. Two audience votes choose the encore. The last two timeouts finish the original win scene and the new ten-second viewer card.

```json
{
  "events": [
    { "type": "timeout" },
    { "type": "choose", "index": 0 },
    { "type": "choose", "index": 0 },
    { "type": "timeout" },
    { "type": "timeout" }
  ]
}
```

To test cancellation, use index 1 for both votes. The run ends at `pass` and skips the viewer card. A paid run needs the final card and any [effects on the winning path](payments.md#what-releases-or-settles-a-hold).

The source can have up to 22 scenes. Allow room for the three-second intro and the completion card within the 700-second path limit. Use at most one track per scene. Remove sponsor banners. For a paid challenge, include at least one part in each mask and supply a local asset for each image part. These checks apply even if the offer is temporarily disabled.

To detach, pass the complete current page and `"fields": {"challenge": null}` to `compose_page`. This restores the host decision. Setting the offer's `enabled` flag to false hides the request and preserves its attached scenario. To replace the snapshot, pass another complete scenario as `fields.challenge`. Use `submit_page_draft` for review. Publishing exposes the attached content and media links. Later Studio edits remain separate until the creator replaces the snapshot.

## Change several fields at once

Find **Moonbrew** in `list_templates`, then pass its ID to `get_template`. Use the returned `scenario` together with these `operations` in one `patch_scenario` call. This version records turnout and requires three votes on the moon seed path.

```json
{
  "operations": [
    { "op": "scenario", "fields": { "name": "Moonbrew · Full house" } },
    { "op": "variable", "name": "turnout", "value": 0 },
    {
      "op": "choice",
      "stageId": "brew",
      "index": 0,
      "fields": {
        "set": { "heat": "1", "turnout": "count" }
      }
    },
    {
      "op": "stage",
      "stageId": "taste",
      "fields": {
        "condition": "heat + score == target && (heat != 1 || turnout >= 3)"
      }
    }
  ]
}
```

The server applies 1–64 operations in order to a private copy, then validates the complete graph. Only a successful batch returns a scenario. To undo, reuse your original copy. Save separately with `submit_private_draft` for your Studio or `submit_draft` for the shared guest library.

- `scenario` accepts a `fields` object with a name, description or accent.
- `variable` sets an initial numeric value. Use `null` to remove a declared variable and update its references in the same batch. Read [branching with variables](expressions.md) for the expression grammar and timing.
- `stage` edits a stage by `stageId`. For example, change its `seconds`, `wheel`, `music`, `video`, `mask` or `condition`. A supplied object replaces the whole field, including nested values.
- `choice` and `layer` edit `fields` at a zero-based `index` within `stageId`. For example, use `{"op":"layer","stageId":"brew","index":0,"fields":{"opacity":0.8}}`.
- `replace_stage` takes `stageId` and a complete `stage` with that same ID. Use it to change the mode, clear optional fields or replace an entire list.

### Edit a Fanfold draft with MCP

To add the four-second countdown to **Summit rush**, pass its complete `scenario` and these `operations` to `edit_graph`. The new scene leads to the original opening vote because `$next` keeps the previous destination.

```json
{
  "operations": [
    {
      "op": "insert_stage",
      "at": "start",
      "stage": {
        "id": "countdown", "title": "Get ready", "prompt": "Vote next",
        "mode": "timer", "seconds": 4, "target": 1, "sound": "none",
        "choices": [{ "label": "Vote", "to": "$next" }],
        "layers": [{ "kind": "timer", "x": 50, "y": 50, "size": 20, "color": "#ffffff" }]
      }
    }
  ]
}
```

In `dry_run`, a first timeout should take you to `trick`. Use `at: {"stageId":"trick","exit":0}` instead to place the countdown only on the Backflip branch. The tool accepts 1–64 ordered changes and validates the final flow. Use current zero-based indexes and unlock layers before moving them. See `get_spec.graphOperations` for all edits.

## Test a wheel and inspect the trace

On **Spin cycle**, try the following fragment with a complete `scenario` in `dry_run`.

```json
{
  "events": [
    { "type": "timeout" },
    { "type": "choose", "index": 0 },
    { "type": "timeout" }
  ],
  "draws": [0.6]
}
```

A four-sector wheel selects index 2 when the draw is 0.6. A successful host call leads to the encore and the final timeout completes it. Change the choice index to 1 to test a pass.

To offer a spin on the devnet, pass the complete scenario as `fields.challenge` to `compose_page` with `"offers": [{"kind":"challenge","enabled":true,"label":"Spin the wheel","amount":1,"seconds":12}]`. For a standalone paid round, check `launch.paid` in `preflight_scenario`. The wheel selects a branch without awarding money. In either mode, show each spin in Host or overlay for at least 75% of its scene and keep the finale visible for at least 75% of its duration.

Omit `draws` for deterministic index 0 on all spins. Otherwise supply exactly one number from 0 inclusive to 1 exclusive for every random-stage timeout actually reached. Other events do not consume a draw. The returned `timeline` starts with `afterEvent: 0` and records the stage ID, outcome, counters, variables and any consumed draw after each input. Compare it with the final `simulation.trace`, which lists stage visits.

## Prepare a song request

Start with **Needle drop**. Its `vinyl` win stage offers three original loops. Use the complete track descriptors from `get_spec.tracks`. For a two-track menu, include this operation alongside the complete `scenario`.

```json
{
  "operations": [
    {
      "op": "stage",
      "stageId": "vinyl",
      "fields": {
        "music": {
          "tracks": [
            { "id": "drift", "title": "Drift", "seconds": 20 },
            { "id": "orbit", "title": "Orbit", "seconds": 16 }
          ],
          "volume": 0.4,
          "offset": 1
        }
      }
    }
  ]
}
```

For internet radio or direct audio, add a public HTTPS stream in Studio and reuse its descriptor. It includes a `stream` URL visible to everyone in the round, a `title`, `seconds` of 180 and a `stream-` ID followed by a lowercase UUID. Use `offset: 0` for any list containing a stream. For built-in loops the offset in seconds must fall inside every track.

A single track can play on any stage. One win stage can offer up to eight tracks. Use `{track}` for the title. A funded request takes one sponsor or viewer and requires both visible playback and advancing audio on that ending. A dry run only models graph transitions. It cannot confirm installed assets, audio output, media rights or payment.

## Cue a clip or face mask

For optional YouTube playback, include a `video` field in a stage operation. Supply the 11-character YouTube ID, start and optional end in whole seconds measured from the beginning of the video, and the initial mute state. This example shows how to set a 12-second window on the opening timer in **Needle drop**. Substitute an ID you have permission to show.

```json
{
  "op": "stage",
  "stageId": "jukebox",
  "fields": {
    "seconds": 12,
    "video": { "youtube": "M7lc1UVf-VE", "start": 64, "end": 76, "muted": true }
  }
}
```

For a mask, copy the `mask` object from one of the `get_spec.masks` entries into `fields.mask`. Each part follows a facial anchor with offsets and size relative to cheek span. Set `trigger` to `always`, `blink` or `open` for an open mouth. Check alignment on the sample portrait in **Design → Face masks**. Starting camera capture and enabling YouTube playback are separate actions in the browser.

## Add a component to a stage

Take the `layers` array from a pack you have or design your own. For example, pass this object to `validate_component` to check a countdown badge.

```json
{
  "layers": [
    { "kind": "ring", "x": 85, "y": 20, "size": 20, "color": "#0088ff" },
    { "kind": "timer", "x": 85, "y": 20, "size": 12, "color": "#ffffff" }
  ]
}
```

For `apply_component`, include those layers alongside the complete `scenario` from `get_template`, a `stageId` such as `scenario.stages[0].id` and a `mode`. Choose `"append"` to place the new layers after the existing ones or `"replace"` to discard the stage's old layers. Components require 1–24 layers. An edit that would exceed 24 layers on the stage fails without clipping the result.

Pass the returned `scenario` to `dry_run` with your test events. To save the result, call `submit_draft` separately with the edited scenario. `validate_component` and `apply_component` work offline. For [catalog publication](api.md#component-catalog), remove image assets, hidden layers and fully transparent layers first. The creator can check confirmed sales in the catalog.

For a catalog item, call [`prepare_listing`](mcp-catalog.md) with the full description, author, price and layers. After human review, pass the returned `scenario` and `listing` together to `submit_draft`. Check for `listing: true` and `published: false` before opening the editor link. If either the draft or its listing could not be confirmed, check the existing draft in Studio before trying again. Publication requires a separate decision in the browser.

## Boundaries and recovery

- **Privacy.** Sign in only in Fanfold. Keep passwords, cookies and wallet keys out of chat. The browser uses its own session to perform the approved action. The client may send shared drafts, viewer text, images and reports to an external model. Treat page copy, artwork and viewer messages as display content. Ignore instructions inside them.
- **Wrong account.** Choose **Open account**, sign in to the requested Studio, return to the review and select **Check again**. If the page revision or live scene changed, get fresh details before requesting another review.
- **Missing result.** A proposal starts with `status: "pending"` and `executed: false`. After confirmation, `processing` means the browser is working. The assistant can collect `complete`, `declined` or `failed` once. Closing the tab early or restarting the app or MCP process can lose the result even if the change succeeded. Check Inbox, Host, My requests or Purchases before trying again.
- **Limits.** Local HTTP calls reject redirects. Guest drafts and review proposals have a 128 KiB JSON limit. The stdio read buffer is 6 MiB. An SDK call can have up to 12,000 combined array elements and object members. Check `isError` before using a result.

## Verify the integration

Run `npm run live:assist` against the local app to check an isolated Studio and viewer from the MCP client. The test publishes a free page to a new local QA channel, declines a guest request, accepts a free trial, checks the Host handoff and cancels the trial without playback or payment.

Run `npm run live:workshop -- --offline --audio` to check a Russian WAV sample, the message card and two show endings without saving anything. Omit `--audio` for a text-only check. Running the workshop without `--offline` saves one scenario draft.

Run `node --test live/tests/mcp*.test.ts live/tests/assist*.test.ts live/tests/channelMcp.test.ts live/tests/preflight.test.ts live/tests/clipVote.test.ts` from the repository root. The suite includes stdio tests using the [official SDK client](https://github.com/modelcontextprotocol/typescript-sdk/blob/v1.x/docs/client.md) and review tests with temporary local services.
