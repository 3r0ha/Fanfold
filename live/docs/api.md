# Fanfold HTTP API

Use the origin that serves Fanfold. The default development origin is `http://127.0.0.1:4320`. All paths below include the `/api` prefix. The browser routes such as `#p/river` are links for people.

**The default payment network is a private Fiber devnet.** One unit in an API amount means one test CKB. The default installation shares a payer and recipient across channels. An operator can [assign a channel its own devnet recipient](payments.md#dedicated-devnet-recipients). [External payments](payments.md#choose-the-viewer-payer) let viewers fund priced creator-page requests from a separate node on the same devnet. Standalone pledges and catalog orders use the shared payer. Creators cannot withdraw funds.

[Connection](#connection-and-identity) · [First request](#first-integration) · [Accounts](#creator-accounts-and-pages) · [Alerts and voice](#alerts-and-voice) · [Challenges](#attach-a-show-to-challenges) · [Requests](#viewer-requests-and-moderation) · [Bookings](#partnership-bookings) · [Banners](#sponsor-banners) · [Live rooms](#live-rooms) · [OBS](#obs-source-diagnostics) · [History](#round-reports) · [Statement](#creator-payment-statement) · [Drafts and components](#drafts-media-and-components) · [Errors](#errors-and-recovery) · [Private rules](#moderation-and-operator-tests)

## Connection and identity

- Send JSON with `Content-Type: application/json` on POST, including `{}` for an empty action. The image endpoint takes raw PNG bytes. Send only documented fields.
- The server checks Host and Origin. A same-origin browser supplies both. Other clients must set the exact configured Origin on POST. Keep the port and scheme consistent. Send any cookies back to the same origin.
- Responses are JSON except for images, synthesized WAV audio and HTTP 204 responses with no body. Times ending in `Ms` are milliseconds. Room deadlines use Unix time in milliseconds. Creation dates are ISO 8601 strings.
- JSON bodies have a default limit of 128 KiB. Registration, login and voice synthesis accept 2 KiB. Request submission accepts 12 KiB.
- `GET /api/health` returns `{"ok":true}` on success. `GET /api/config` returns `payments` (boolean) and `viewerPayer` (`"shared"` or `"external"`). Hide paid actions when `payments` is false. When enabled, availability still depends on the nodes and channel. Use the accepted ticket to check the payer for an existing request.

| Identity           | How it works                                                                                                         | Scope                                                                                            |
| ------------------ | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Creator            | Register or sign in. The HttpOnly `ff_creator` session lasts seven days.                                             | Manage the signed-in channel's page, inbox, drafts and live controls.                            |
| Viewer             | Load the creator's page first. Keep the HttpOnly `fanfold_guest` cookie for up to 30 days.                           | Check, withdraw or confirm the same browser's requests. No account needed.                       |
| Standalone sponsor | The first successful sponsor pledge binds the round to this browser's `fanfold_guest` cookie, issuing one if absent. | Reopen this browser's sponsorships and their finished reports, including across channels.        |
| Participant        | Create a UUID once per participating tab for `actor`.                                                                | Distinguishes votes, pledges and the starting player. Creator permissions come from the session. |
| Catalog studio     | Signed-in requests use the account. Guest JSON requests require a stable UUID in `X-Studio-Id`.                      | Local catalog attribution and purchase history. Keep it separate from a viewer's actor ID.       |

Creator and viewer cookies can coexist. An inbox entry alone gives the creator no right to confirm a viewer's pledge. Avoid private information in display names, sponsor copy, stream links and graphics. Approved media and text can appear on air.

### Links to share

Use the app origin followed by a hash route. Replace `river` with the creator's handle.

| Route                   | Destination                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `#p/river`              | Viewer request page. The original browser can also revisit its own tickets here.                                                                  |
| `#p/river/sponsor`      | Same page with the sponsor offer selected when available                                                                                          |
| `#sponsor/river`        | Sponsor view of a live room created directly in Studio                                                                                            |
| `#view/river`           | Audience view that follows the channel's current show                                                                                             |
| `#view/river/ROOM_UUID` | Audience view pinned to one show. Use the accepted ticket's `roomId`, never its ticket ID. The link stops following when another room takes over. |
| `#catalog/PACK_UUID`    | Share a component listing. Access to the editable source still depends on ownership.                                                              |

Use `#overlay/river`, `#screen/river` and `#camera/river` for graphics, video and camera output respectively. The last two require opt-in on the playback device. A link does not grant creator access.

The creator can open `#statement` and `#history/ROOM_UUID` after signing in. A sponsor who backed a standalone round can reopen its exact history link through **My sponsor reports** in the original browser. For a request placed on a creator page, use **My requests** or bookmark `#p/river/receipt-TAG`. The app resolves this 32-character hexadecimal tag in local storage and the server still checks the guest cookie. A bookmark cannot transfer access to another browser.

## First integration

This helper runs in same-origin browser application code for JSON endpoints. It reports HTTP errors before interpreting a response as a result. For [voice clips](#alerts-and-voice) and images, read binary data instead.

```js
async function api(path, body) {
  const options =
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        };
  const response = await fetch("/api/" + path, {
    ...options,
    credentials: "same-origin",
    cache: "no-store",
  });
  if (response.status === 204) return;
  const data = await response.json();
  if (!response.ok) {
    throw Object.assign(new Error(data.message ?? data.error), {
      status: response.status,
    });
  }
  return data;
}
```

For this free example, choose an existing channel that explicitly offers masks for zero test CKB. The viewer fetches the page and verifies the price before confirming. This example uses `river` and the built-in **Pit lane** mask. Call the POST only when the viewer submits the form.

```js
const channel = await api("channel/river");
const offer = channel.page.offers.find((o) => o.kind === "mask");
if (channel.page.paused || !offer?.enabled || offer.amount !== 0) {
  throw Error("Free masks are unavailable");
}
const request = {
  id: crypto.randomUUID(),
  revision: channel.revision,
  input: {
    kind: "mask",
    name: "Alex",
    message: "For the encore",
    source: "Pit lane",
    amount: 0,
  },
};
const submitted = await api("channel/river/request", request);
const latest = await api("tickets/" + submitted.id);
```

The creator signs in separately, opens the inbox and reviews the request. Pass the selected ticket's ID to the accept endpoint. On success use **Host** to start the show with the desired output window open. The viewer can poll the ticket until the show ends. If a submission response was lost, retry the same request object from the original browser, including its UUID. A new UUID creates another request.

## Creator accounts and pages

A `Channel` contains `{handle, page, revision}`. Handles are normalized to lowercase, 3–24 characters, starting with a letter and containing ASCII letters, digits, underscores or dashes. The handle `demo` is reserved. Names are 1–32 characters. Passwords are 10–128 characters and cannot be all whitespace. Use the registration or sign-in form and keep passwords out of logs.

| Method and path              | Request body                | Result                                                                                                                                      |
| ---------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/account`           | —                           | Current Channel or `null`                                                                                                                   |
| `POST /api/account/register` | `{handle, name, password}`  | Creates the channel, starts a session and returns Channel at revision 1                                                                     |
| `POST /api/account/login`    | `{handle, password}`        | Starts a session and returns Channel                                                                                                        |
| `POST /api/account/logout`   | `{}`                        | Ends this session and returns `{"ok":true}`                                                                                                 |
| `GET /api/channel/:handle`   | —                           | Public Channel and a guest cookie when needed                                                                                               |
| `POST /api/account/page`     | `{handle?, page, revision}` | Owner only. Include the expected handle to guard against a change of account. Replaces the page and returns Channel with the next revision. |

Send a complete page. Read the current revision, change the relevant fields, then save. A 409 means another edit may have landed. Fetch the latest page and let the creator review the differences before trying again.

```js
const current = await api("account");
if (!current) throw Error("Sign in first");
const saved = await api("account/page", {
  handle: current.handle,
  revision: current.revision,
  page: { ...current.page, headline: "Choose the encore" },
});
```

The [page schema](../shared/channel.ts) defines the following fields. Plain text excludes markup delimiters, control characters and directional overrides. Empty strings are allowed for `bio` and `rules`.

| Group        | Fields and limits                                                                                                                                                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Copy         | `name` 32, `headline` 72, `bio` 240, `button` 32, `thanks` 150, `placeholder` 100, `rules` 200                                                                                                                               |
| Colors       | `background`, `surface`, `ink`, `accent` in `#RRGGBB` format                                                                                                                                                                 |
| Layout       | `layout` is `split`, `stack` or `poster`. `radius` is an integer 0–38. `pattern` is `none`, `waves`, `dots` or `lines`.                                                                                                      |
| Type         | `font` is `archivo`, `round`, `serif`, `mono` or `condensed`.                                                                                                                                                                |
| Images       | Optional `avatar` and `cover` hold image IDs from the local media library.                                                                                                                                                   |
| Availability | Optional boolean `paused` stops new submissions. Existing tickets remain available for review.                                                                                                                               |
| Alerts       | Optional `alerts` configures cue sounds, amount display, spoken messages and colors by offer amount. See [alerts and voice](#alerts-and-voice).                                                                              |
| Offers       | Ordered array `offers` contains each of the six kinds exactly once, including disabled ones. Each entry has `{kind, label, amount, seconds, enabled}`. Labels allow 24 characters. Durations are whole seconds from 5 to 90. |
| Masks        | `customMasks` holds up to eight `{name, mask}` entries. Names allow 28 characters and must be unique across all presets, ignoring case. Publish 1–12 parts per mask. Each image part needs a local asset.                    |
| Challenges   | Optional `challenge` contains the complete public scenario snapshot. Omit it for a host decision.                                                                                                                            |
| Sponsorships | Optional `bannerSlots` lists unique values from `lower`, `upper`, `corner`, `full`. Omit for all placements or use `[]` for text only. This setting applies to sponsor requests on this page.                                |

On a new devnet channel, `video` and `mask` each start at 1 test CKB. When `FANFOLD_PAYMENTS=off`, registration sets all six offers to zero. A restart leaves existing prices intact. To switch an offer to free, save its `amount` as `0`.

### Alerts and voice

Set `page.alerts` when saving the complete page. Omitting it uses the [standard settings](../shared/alerts.ts). If you send the object, include all five fields below.

| Field        | Accepted values                                                                                            | Default |
| ------------ | ---------------------------------------------------------------------------------------------------------- | ------- |
| `voice`      | `full` reads the name, visible amount and message. `message` reads only the text. `off` skips speech.      | `full`  |
| `showAmount` | Boolean. Show a positive test CKB offer on the viewer card and include it in full speech.                  | `true`  |
| `sound`      | Cue sound for viewer requests. Choose `none`, `chime`, `pluck`, `drum` or `win`. Sponsor cues use `pluck`. | `chime` |
| `volume`     | Speech volume from 0.05 to 1.                                                                              | 0.9     |
| `rate`       | Speech rate from 0.6 to 1.6.                                                                               | 1.04    |

Optional fields for `message` requests include the following settings.

- `design` controls the [alert layout](../shared/alertDesign.ts). The default is **Studio**. Use `get_spec.alertDesignPresets` in [MCP](mcp.md#preview-a-donation-and-its-voice) for complete design objects. A stored custom design with no `finish` retains its plain layout.
- `cue` supplies a [custom melody](../shared/alertCue.ts). The applicable amount variant can override the arrival sound.
- `voiceMinimum` sets the lowest offer that can be read aloud, an integer from 0 to 100 test CKB. It defaults to 0. Below the threshold the card and cue still work.
- `skipSpam` defaults to `true`. Skip speech for common web links or excessive repetition in the message, and in the name when using `full`. The text stays on the card. Use moderation to decide which messages can appear.
- `variants` lists up to four overrides with a unique integer `minimum` from 1 to 100, a six-digit `#RRGGBB` accent and a cue `sound`. The highest minimum at or below the offered amount wins regardless of list order. Below every minimum the usual alert style and cue apply.

For example, the following `page.alerts` plays a drum at 10 test CKB and switches to the win cue at 25. An offer below 5 plays the chime and displays the card without speech.

```json
{
  "voice": "full",
  "showAmount": true,
  "sound": "chime",
  "volume": 0.9,
  "rate": 1.04,
  "voiceMinimum": 5,
  "skipSpam": true,
  "variants": [
    { "minimum": 10, "accent": "#A1DBBC", "sound": "drum" },
    { "minimum": 25, "accent": "#F8C48C", "sound": "win" }
  ]
}
```

A `message` or a `video` request with a note can generate spoken viewer text. Speech uses the note and skips the attached video URL. The [display stage](../shared/buildRequest.ts) can carry `speak: true` and `announcement: {text, volume, rate}`. Trials use the quoted amount for the preview and omit it from the card and speech. An announced amount is the viewer's offer. Use the receipt to confirm payment. Banner notes never enter the speech text.

**Local voice fallback.** The [player](../src/speech.ts) prefers a local browser voice matching the language of the announcement. If none is available or speech fails before starting, it can request a clip with `POST /api/voice`. A stage with just `speak: true` and no `announcement` uses browser speech only. Playback stops at the end of the stage.

Send a JSON object with exactly `text` (1–220 plain text characters) and `rate` (number from 0.6 to 1.6). Apply volume during playback. Use a single line of text. The server normalizes Unicode, replaces square brackets with spaces and trims whitespace. An empty result is invalid.

```json
{
  "text": "Mira. Good luck on the next round!",
  "rate": 1.04
}
```

Read a successful response with `response.arrayBuffer()`. The response is a mono `audio/wav` clip with 16-bit PCM at 22,050 Hz. The [server](../server/voice.ts) selects Russian for text containing Cyrillic and English otherwise. It uses `say` on macOS or `espeak-ng` on Linux. The macOS renderer removes its temporary file after processing. The endpoint does not retain text or recordings. Viewer requests have their own storage and moderation lifecycle. Generating a clip creates no request, playback credit or payment.

An invalid body returns 400. Each server process can render two clips concurrently. A busy renderer returns 429. If local speech is unavailable, the endpoint returns 503. Keep the text visible and skip late audio when the stage has changed.

### Attach a show to challenges

Set `page.challenge` to a validated scenario, for example the object returned by `GET /api/draft/:id`. Enable the `challenge` offer and save the complete page. The public page includes this snapshot and its media URLs. Editing the original draft leaves the snapshot unchanged. To replace it, save a new copy. To detach it, remove the property from the next full page. Only the [MCP editing tool](mcp.md#attach-a-challenge) uses `null` to request removal.

The [challenge router](../shared/challenge.ts) adds a three-second introduction and a viewer completion card. A source win plays for its original duration, then advances to that card. A cancel path skips it. The offer’s `seconds` controls the card. Paid delivery requires its visibility threshold plus the [effect checks](#effect-readings) for the path taken. Without a linked show the host can mark the challenge completed or pass.

- Use at most 22 source stages. The longest path including both added stages must fit within 700 seconds.
- Remove all sponsor banners and limit each scene to one track. For a priced challenge, provide at least one part for each mask and a local asset for each image part.
- Check all image references in this studio before saving. Changing a linked show while a ticket waits can require a fresh submission.

## Viewer requests and moderation

| Method and path                     | Caller          | Body and result                                                                                                                       |
| ----------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/channel/:handle/request` | Viewer          | `{id, revision, input}` returns Ticket. Supply a UUID v4 and the page revision the viewer saw.                                        |
| `GET /api/channel/:handle/requests` | Original viewer | Up to 30 of this browser's non-trial tickets for the specified channel. Active tickets come first, newest within each group. |
| `GET /api/tickets/:id`              | Original viewer | Current Ticket, including any [open external invoice](#waiting-for-confirmation)                                                                                     |
| `POST /api/tickets/:id/withdraw`    | Original viewer | `{}` withdraws a pending ticket or an eligible accepted ticket before requesting a hold or invoice                                          |
| `POST /api/tickets/:id/fund`        | Original viewer | `{}` requests a shared hold or an external invoice. Returns Ticket without the invoice address.                                                                   |
| `GET /api/inbox`                    | Owner           | Up to 100 tickets. Pending and active tickets precede history and delayed settlements. Newest first within each group.        |
| `POST /api/inbox/:id/accept`        | Owner           | `{}` approves the request and returns Ticket with `roomId`. Only free requests and trials occupy the stage immediately.               |
| `POST /api/inbox/:id/reject`        | Owner           | `{}` rejects a pending request and returns Ticket                                                                                     |

The input is `{kind, name, message, amount, source?, banner?, requireObs?}`. Send `message` even when empty. Use a display name up to 32 characters and a message up to 120. For an offer priced at zero, send exactly zero. Send the exact advertised price for a sponsor spot. Other paid offers accept an integer from their minimum through 100. Only a paid sponsor request accepts `requireObs: true`. Omit that field to use standard playback conditions. An explicit `false` in a ticket input fails validation.

| Kind        | Message                                                                      | Source                                                                                                                                       |
| ----------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `message`   | Required                                                                     | Omit                                                                                                                                         |
| `music`     | Optional                                                                     | `drift`, `orbit`, `hush` or a direct public HTTPS audio stream playable in the host's browser. Web pages for music services are unsupported. |
| `video`     | Optional                                                                     | YouTube ID or HTTPS link with optional timestamps. Include the tip in `amount` on this same request. The link opens for free.                            |
| `mask`      | Optional                                                                     | Exact [preset](../shared/masks.ts) or custom mask name. A paid mask also needs [camera evidence](#effect-readings).                                                                           |
| `challenge` | Required                                                                     | Omit. The page supplies the show or defaults to a host decision.                                                                             |
| `sponsor`   | Required on-screen copy for text spots. Optional host note for banner spots. | Omit `source`. Use the brand for `name` and supply optional `banner` separately.                                                             |

A [Ticket](../shared/channel.ts) includes `id`, `handle`, `input`, `seconds`, `created` and `status`. Follow `roomStatus` after approval. Consult `reason` for cancellations and expiry.

1. New tickets are `pending`. No funds move. Each channel accepts 50 pending requests, up to eight pending per browser and ten new submissions per browser per minute. Pending tickets expire after 30 minutes and appear as `rejected` with a reason.
2. The owner rejects or accepts after review. Acceptance checks current moderation rules, price, duration and selected content. Changing a challenge, mask, banner or a message’s public amount, reading or background can require a fresh request. Free requests and trials need an open stage. The creator can approve paid requests while another show is running.
3. An `accepted` request has a `roomId`. A free room starts in `ready`. A paid room starts in `funding`, with its own three-minute `deadline` in Unix milliseconds. Show the remaining time, final artwork, duration and test amount. On explicit viewer confirmation send `{}` to the ticket's `fund` endpoint. `fundingRequested: true` acknowledges that step. For `externalPayer: true`, the viewer must still [pay the invoice](#waiting-for-confirmation). Wait for `ready` before starting.
4. The owner starts playback. If `interactive` is true the show includes a vote or rally. Offer a pinned audience link to every request type while `roomStatus` is `playing`. For a video request, the host can show the donation alert alone. Stopping a clip sets `videoStopped: true` while the alert continues. A completed room cannot establish that a video played.
5. The final room state is `paid`, `complete` or `cancelled`. A finished room's ticket includes `report` with `seconds`, `observedMs` and optional `audioMs`, `obsMs`, `streamMs` and [`effects`](#effect-readings). The two [OBS measurements](#obs-source-diagnostics) can be missing on older records. These browser signals cannot establish audience size, stream delivery, camera tracking or what a viewer heard.

### Donation controls

A page can include `messageArt` with up to eight visible text or vector layers. This artwork is public. Recheck the layer timing against the message duration. Source references to paid third-party layers, images and hidden layers cannot be included. Voice settings, amount visibility and background graphics belong to the approved version of the alert.


The signed-in owner can post `{handle, before, seconds}` to `POST /api/account/cooldown`. Both values are integers from 0 to 3600. The server compares the current cooldown to `before` under the same queue lock as moderation updates, returns 409 if it changed and otherwise preserves the current filters. A successful response contains the updated policy.

Use `POST /api/inbox/replay` with `{id}` containing the original ticket UUID. A paid or completed non-trial message opens a new free room with `replay: true`, subject to current moderation and stage availability. It returns `{roomId}`. Retrying while that replay is on stage returns the same room. The original ticket and payment remain unchanged.

A normal message room has `ticket: true` and `donation: true`. When a direct video request starts, the room and the viewer’s receipt record the host’s `videoChoice` as `alert-only` or `with-clip`. This is a choice, not proof of playback. Older receipts can omit it. Direct viewer video and mask requests set `alertKind` to `video` or `mask`, respectively. Message tests use `messageTrial: true` and free repeats use `replay: true`. Only a regular approved message can auto-play after three seconds in a visible Host player. A paid message still needs the viewer's hold. The owner can prepare audio and auto-play through [MCP](mcp.md#host-and-live-show) and apply them with **Open Host** in that tab.

The [viewer form](../src/donationAmounts.ts) highlights a selected amount shortcut. It can mark the first eligible voice amount and show the color and cue for a pricing variant. A blocked announcement stays silent at every amount. These hints leave the offer minimum and payment rules unchanged.

### Waiting for confirmation

Up to **40 approved paid requests per channel** can wait for confirmation independently of the 50 pending submissions. Each approval fixes the scenario, amount, payer mode and deadline without creating a pledge or taking the stage. When all 40 places are taken, an additional paid approval returns HTTP 400 and the ticket stays pending.

The first successful funding request takes the stage, including while an external invoice awaits payment. If another show occupies it, `POST /api/tickets/:id/fund` returns **409** with a stage-busy message. No hold was placed for that attempt. The approval and original countdown remain in effect. Refresh `GET /api/tickets/:id`. Let the viewer retry manually with the same ticket before its deadline if it is still awaiting confirmation. Never automatically reserve when the stage clears. A closed confirmation window also returns 409. The worker cancels expired rooms even while another show is on stage.

**External invoices.** For an accepted paid ticket with `externalPayer: true`, `POST /api/tickets/:id/fund` only requests an invoice. This includes sponsor spots ordered on the creator page. Poll `GET /api/tickets/:id` with the original viewer’s cookie. While the invoice is open, this response can include `externalInvoice` with `address` and `hash` strings. The viewer checks the amount and pays from a separate node on the same private Fiber devnet before the original deadline. A missing invoice alone cannot establish payment. Check `roomStatus` and the final receipt.

Keep the invoice on the viewer’s device. The address is absent from ticket lists, action responses, creator inboxes and [MCP results](mcp.md#what-needs-your-approval). Never send it to the assistant or put it in a link.

**Withdrawal.** The original viewer can withdraw a pending request. After acceptance, withdrawal requires a paid room still in `funding`, an unexpired deadline, no funding request and no pledge record. A pending payment already closes this window. A successful withdrawal closes the waiting room if one exists, clears `roomId` and returns `status` equal to `withdrawn`. If funding wins the race, refresh after HTTP 409. Free accepted requests and trials cannot use this route.

**Private receipt.** Read the original viewer's ticket or per-channel request history for `receipt` with `{hash, amount, status: "paid"}`. The server includes it only for a confirmed, non-trial payment matching this room's pledge, hash and quoted amount. This field is omitted from the creator inbox. Creator round reports have their own receipt list. Store the payment hash as a string and label the amount in test CKB.

The [downloadable ticket report](../src/sponsorReport.ts) includes the measured `browserPlayback` and its `threshold` checks. For a required OBS signal consult `threshold.streamMet`. A paid room without a matched receipt exports `status: "unverified"` and `settledTestCkb: null`. A cancellation exports zero. A banner report includes the image reference and placement. The host note stays private.

Submission, withdrawal, acceptance, rejection and funding support retries of the same decision. Changing a submitted payload while reusing its ID causes a conflict. After a network interruption, read the ticket before offering another action.

## Partnership bookings

Use the [booking guide](partnerships.md) for the sponsor and creator screens. The [command schema](../shared/partners.ts) defines allowed fields. Partnership commands use the signed-in **handle** as `actor`. Room actions use a separate participant UUID.

| Method and path | Result |
|---|---|
| `GET /api/partners` | Listings and the signed-in account’s deals. Reading a deal preserves unread counts. Private notes stay between the participants. |
| `POST /api/partners` | One action with `actor`. For an existing deal, send its `id` and latest `revision`. After a 409, fetch the board again and review the current terms. |
| `POST /api/partners/deals/{id}/read` | Send `actor` and `through`, the total length of the message list you saw (1–80). Advances only your read position. A later message stays unread. This does not change the deal revision. |
| `GET /api/partners/host` | Private queue summary with `handle`, `pending`, `now` and optional `next` containing the earliest expiring ready deal’s `id` and `until`. Both times are Unix milliseconds. |
| `GET /api/partners/deals/{id}/receipt` | Sponsor’s ticket for a prepared deal. Reopen an external invoice from its original browser. |
| `GET /api/partners/visits/{id}` | QR landing page data for a campaign. POST `{}` to the same path only on explicit outbound navigation. |

For private bookings that require independent video, `GET /api/partners` can include `deal.witnessFeed` while booked, funding, ready or playing. Values are `recent` (a sampled frame within three seconds), `stale`, `missing`, `disabled` and `unknown`. Treat a missing field or expired response as unavailable. This advisory value never counts toward settlement. The channel’s `witnessReady` flag describes configuration only.

Use a fresh UUID for each new brief. Send `expectedNetwork` with a paid `publish` command to detect a switch between `devnet` and `pudge`. The server chooses the network. The optional [Pudge configuration](payments.md#public-ckb-testnet) applies only to invited sponsorships.

For `discuss`, include `note`. For `schedule`, use a future UTC `at` before the campaign deadline. Only the recipient can send `confirmTime` or `declineTime`. The sender can use `withdrawTime` even after the proposed time passes. The confirmed time reserves a creator’s calendar once the price is accepted. Reservations include the three-second intro and the entire spot. Adjacent reservations are valid.

On a booked paid deal, the sponsor can send `readiness` with `ready` set to true or false. A signal lasts at most five minutes. A new time proposal clears it. Pass the observed `sponsorReadyUntil` value as `expectedReadyUntil` on `prepare` to reject a stale signal. Only the creator can prepare. Funding requires separate sponsor approval.

## Sponsor banners

The sponsor can require an additional [live OBS signal](#obs-source-diagnostics) for either a text spot or artwork. Agree on the condition before reserving funds. It requires streaming reports covering at least 75% of the winning scene, in addition to the ordinary visibility and applicable music checks. The host preview cannot satisfy this extra condition.

The [banner object](../shared/banner.ts) has exactly two fields. `asset` is a local PNG image ID of 64 lowercase hexadecimal characters. `placement` selects a box on a 16∶9 canvas. The complete image fits inside the box without cropping.

| Placement | Left | Top | Width | Height |
| --------- | ---: | --: | ----: | -----: |
| `lower`   |   8% | 72% |   84% |    24% |
| `upper`   |   8% |  6% |   84% |    24% |
| `corner`  |  69% | 72% |   28% |    24% |
| `full`    |   2% |  6% |   96% |    90% |

### Upload and preview

In the sponsor form, select **Add sponsor banner**, choose a PNG, JPEG or WebP up to 24 MiB, confirm permission to display the artwork and select **Upload banner**. The browser converts it to a PNG that meets the [upload limits](#images). Choose a placement and check the preview. Replace or remove the banner before submitting if needed. Anyone with the image URL can view it. Removing it from the form leaves the stored image in the library.

An API client uploads the normalized PNG bytes directly. Call this helper with a PNG Blob after the sponsor approves the upload. The call stores the image only.

```js
async function uploadBanner(png, placement) {
  const response = await fetch("/api/media/image", {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: png,
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.message ?? data.error);
  return { asset: data.id, placement };
}
```

### Option A · Request through a creator page

Open `#p/river/sponsor`. Check the current offer and `page.bannerSlots`, then send the following shape to `POST /api/channel/river/request`. Replace the sample asset with the upload result, use a fresh UUID v4 and supply the actual page revision and confirmed amount. This example opts into the live signal. For ordinary placement omit `input.requireObs`.

```json
{
  "id": "d789a359-79fb-4b50-8b12-ebcb978e6f4a",
  "revision": 1,
  "input": {
    "kind": "sponsor",
    "name": "North Studio",
    "message": "Please cue after the break",
    "amount": 5,
    "requireObs": true,
    "banner": {
      "asset": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
      "placement": "upper"
    }
  }
}
```

For a banner request, `message` is a note to the host. The generated show uses an ad-break introduction followed by the artwork. For a text-only spot omit `banner` and provide the final on-screen copy in `message`.

The creator accepts the exact submission in the inbox. For a paid request the original viewer reviews the approved banner and confirms funding. Send just `{}` to `POST /api/tickets/:id/fund`. If `externalPayer` is true, the viewer must also [pay the invoice](#waiting-for-confirmation) before the deadline. The server checks the approved name, banner, placement, OBS condition and amount against the reserved room. A change requires a new request. For a free spot the creator can start once the room is ready.

### Option B · Back an existing sponsor round

The host opens a room with `mode` equal to `sponsor` and `goal` equal to 1. `POST /api/rooms` rejects scenarios with a prefilled banner. Use `#sponsor/river` to preview the art on each winning scene. The sponsor confirms the room's amount before sending a single `fund` action to `POST /api/action?channel=river`. Use the current room and stage IDs and the sponsor tab's actor UUID. Include `trackId` too if the room offers a music menu.

Here the **host** sets `requireObs: true` at the top level of `POST /api/rooms` when creating a sponsor round. Show the sponsor the room's current condition before asking for a hold. The `fund` action cannot set or change it.

```json
{
  "id": "f57e555b-7141-4a05-acf5-26a6eace3a87",
  "stageId": "cue",
  "actor": "06fad669-0422-4948-af9d-04f3c30a60df",
  "action": "fund",
  "sponsor": "North Studio",
  "banner": {
    "asset": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    "placement": "lower"
  }
}
```

Only a direct sponsor pledge accepts these sponsor fields. The server verifies the PNG before reserving funds, binds the banner to each winning stage and rejects a different name or image on retry. For a name caption omit `banner`. Creator page placement restrictions apply only to Option A.

Keep the guest cookie returned by the first successful reservation. A repeat pledge must come from the same browser. On `GET /api/room` the backing browser sees `ownSponsorship: true`. Before an account-owned standalone round starts, the creator and that browser can inspect the proposed sponsor and artwork. Other browsers receive an empty sponsor and no artwork. Starting approves the placement. Rejecting releases the hold. After the round, use [sponsor reports](#round-reports). For approved tickets follow Option A.

The Fanfold player reports winning frames only while the tab is visible and at least half the stage is in view. For text spots, the player requires 95% visibility of the sponsor credit. For messages, video requests and masks, the same check applies to each line of the alert, including the sender. Banner frames also require a loaded image with at least 95% of its area in view. The paid visibility threshold still applies across the full duration of the winning scene.

## Live rooms

For ticket rooms and replays, public reads return null outside active playback. Append `&audience=1` to a channel read to see the same projection even if signed in as the creator. Public responses omit the receipt list contents and report zero for a hidden amount with `hideAmount: true`. The studio owner retains access to the full details. The viewer’s own ticket remains accessible through the original browser. An accepted ticket can report `stageBusy: true` while a different show has the stage. Poll the ticket for availability and keep funding manual. After ten seconds of settlement the old room can finish in the background.


A room is one run of a scenario. Each channel has one stage. A standalone round occupies it from creation through settlement. [Paid tickets awaiting confirmation](#waiting-for-confirmation) can coexist with that round. Read a particular ticket through its own endpoint, even if a different room is visible on the channel.

| Method and path                  | Behavior                                                                                                                                                                                                                                             |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/rooms`                | Opens a room for the signed-in creator, or the shared demo when signed out. Supply `{scenario, mode, amount, goal, requireObs?}`. Only `sponsor` supports enabling the extra OBS condition. Returns Room. Accepting a ticket already opens its room. |
| `GET /api/room?channel=river`    | Returns the room occupying the stage. If idle, returns the newest outstanding approval, then the most recently closed room as fallback, or `null` if none exists. Audience and output windows can read it.                                           |
| `POST /api/action?channel=river` | Applies one action to this channel's current room and returns the resulting Room.                                                                                                                                                                    |
| `GET /api/history`               | Up to 30 finished [round reports](#round-reports) in the current studio, newest by creation order. Signed-out requests use the shared demo, excluding sponsorships bound to other browsers.                                                          |
| `GET /api/sponsorships`          | Up to 30 finished standalone rounds backed by this browser across channels. Returns `{id, name, status, channel}` entries, newest by creation order. The guest studio has `channel: null`. A missing guest cookie yields `[]`.                       |
| `GET /api/history/:id`           | A finished studio report or the standalone round this browser sponsored, even outside the last 30. Invalid UUIDs return 400. A missing, unfinished or out-of-scope round returns 404.                                                                |

Use `?channel=HANDLE` on `GET /api/room` and `POST /api/action` for account-owned rooms. **Omitting this query selects the shared demo even with a creator session.** History and sponsorship endpoints determine access from cookies. Owner controls require the matching creator session.

### Create a free show

The following is a complete JSON body for `POST /api/rooms`. Use the same `scenario` field in a draft. The first stage cues the final scene after three seconds.

```json
{
  "mode": "free",
  "amount": 0,
  "goal": 0,
  "scenario": {
    "name": "Encore",
    "description": "Introduce the encore",
    "accent": "#6144de",
    "stages": [
      {
        "id": "cue",
        "title": "Count in",
        "prompt": "Starting soon",
        "mode": "timer",
        "seconds": 3,
        "target": 1,
        "choices": [{ "label": "Play", "to": "final" }],
        "sound": "none",
        "layers": []
      },
      {
        "id": "final",
        "title": "Encore",
        "prompt": "One more song",
        "mode": "win",
        "seconds": 10,
        "target": 1,
        "choices": [],
        "sound": "none",
        "layers": [
          {
            "kind": "text",
            "text": "Encore",
            "color": "#ffffff",
            "x": 50,
            "y": 50,
            "size": 12
          }
        ]
      }
    ]
  }
}
```

| Mode      | Amount and goal                         | Initial status |
| --------- | --------------------------------------- | -------------- |
| `free`    | Use zero for both.                      | `ready`        |
| `crowd`   | 1–100 test CKB per pledge, 1–10 pledges | `funding`      |
| `sponsor` | 1–100 test CKB, one pledge              | `funding`      |

A paid multiple-track music menu requires one backer. Funded rounds may include random choices, masks and optional YouTube clips. The server draws a paid opening wheel when the show starts. A spin directs the show and never pays a prize.

### Read and control a room

The [Room contract](../shared/contract.ts) includes `id`, `scenario`, funding fields, `sponsor`, `status`, `run`, `deadline`, `reason`, `receipts` and `observedMs`. Optional fields include [`effects`](#effect-readings), `owner`, boolean `ticket`, `alertKind`, `ownSponsorship`, `banner`, `draw`, `trackId`, `audioMs`, `requireObs`, `obsMs`, `streamMs` and `videoStopped`. Use `run.stageId` to identify the current stage. The run carries the visited stage IDs in `trace`, plus `score`, `count`, optional `vars` and an `outcome` of `active`, `win` or `cancel`. Payment reconciliation can continue after a win.

Poll the current room to observe timers and other viewers' actions. Keep a single request in flight per polling loop, slow down on errors and cancel polling when leaving the view. Pin every command to the room and stage the user actually saw. If an action fails because a scene changed, refresh before offering another decision.

Each action body requires `{id, stageId, actor, action}`. For example, a viewer voting for the second option sends the following shape, substituting the current room ID, current stage ID and their own actor UUID.

```json
{
  "id": "f57e555b-7141-4a05-acf5-26a6eace3a87",
  "stageId": "vote",
  "actor": "06fad669-0422-4948-af9d-04f3c30a60df",
  "action": "event",
  "event": { "type": "choose", "index": 1 }
}
```

| Action  | Caller and extra fields                                                                                                                                                                                                                                                                                             |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fund`  | Backer of a regular room in `funding`. Include `sponsor` of 1–40 characters and optional [banner](#sponsor-banners) in sponsor mode. Include an offered `trackId` for a track menu. For a moderated ticket use `POST /api/tickets/:id/fund` from the submitting browser instead.                                    |
| `start` | Host of a `ready` room. Use the tab that will play music and ensure audio is enabled first. Optional `audioOutput` defaults to `host`. `obs` routes cues and speech for messages, direct video requests, message tests and replays. For a direct video request, include `playVideo: true` to play the clip on an enabled video screen. By default only the alert runs. |
| `mute` | Starting host tab during an OBS donation. Mutes the alert for the rest of the round while the card and timer continue. |
| `event` | Use `event: {"type":"choose","index":0}` for the first choice on a vote or host decision. Host decisions require the owner. Use `event: {"type":"tap"}` for a rally. One vote counts per actor per stage. Every valid tap counts, so avoid automatic retries.                                                       |
| `cut`   | Starting host tab during a video stage. Stops the current video across outputs. Other stage logic continues.                                                                                                                                                                                                   |
| `stop`  | Host cancels an open round before settlement. The room ID must match. A stage transition does not prevent a stop.                                                                                                                                                                                                   |
| `effect` | Active output during a funded mask or random scene. Send `effect: "mask"` or `effect: "wheel"`. Keep these samples separate from `frame`, with no position or OBS fields. |
| `frame` | Playback client during the winning stage. The starting host tab can include advancing playback `positionMs` for audible music. Only an overlay with its own actor can include `obs` equal to `active` or `streaming`. Combining `obs` with `positionMs` is invalid. Use Fanfold's player to report actual playback. |

The server advances timeouts. Funding and readiness each have a three-minute deadline. After start, the show has at most 700 seconds. Free success ends in `complete`. Paid pledges progress from `pending` to `held` before the host starts. Once a decision is made the room can enter `settling`. A full payout ends in `paid`. If only some invoices settle, inspect `reason` and individual receipts on `complete`. A stopped, timed-out or failed show can end in `cancelled`.

Paid endings require browser-reported visibility for at least 75% of the winning stage. For both ordinary browser playback and OBS, the server pairs consecutive samples with the **same actor UUID** no more than 800 ms apart. A first sample starts an interval. Samples from two different actors cannot close one another's intervals. The server combines overlapping intervals across sources and counts each millisecond only once per metric. Music separately requires advancing audio for at least 75% from the starting tab. A requested track must play in the selected winning scene. See [Fiber payment behavior](payments.md) for node verification and recovery.

### Effect readings

Each funded scene reached with a mask or a wheel contributes one entry per effect to `Room.effects`. A finished ticket can include the same array in `report.effects`. Each entry has `{stageId, kind, requiredMs, observedMs}`. A 12-second wheel with 9,000 observed milliseconds just meets its minimum. An entry with zero observed time means that no qualifying interval was recorded. Older reports may omit this field.

The player sends `{id, stageId, actor, action: "effect", effect: "wheel"}` to `POST /api/action` while the wheel is visible in Host or the overlay. Mask camera uses `effect: "mask"` for visible, face-tracked mask frames. The server pairs and merges samples per effect. It checks each minimum at scene exit, including an early transition. If a stage has both effects, each needs 75% of the configured duration. Missing a required interval cancels the hold. These reports come from browsers. They cannot establish broadcast delivery.

A tip with a video request uses `observedMs` for the donation alert. YouTube playback is optional and contributes no time. Skipping or cutting the clip leaves the alert timer running.

### OBS source diagnostics

The [source monitor](../src/ObsSetup.tsx) helps a creator check setup before starting a show. It receives short-lived reports from the OBS browser source, mask camera and video window. These diagnostics never add time to a round.

For a pending paid banner with `requireObs: true`, Inbox shows a timestamped check and a **Recheck OBS** button. Acceptance can precede the broadcast. The Host player requires **Streaming** before it enables start for a live-OBS sponsorship.

| Method and path     | Behavior                                                                                                                                                                                                                                                                                             |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/sources` | The output window sends `{channel?, id, state}` without a creator cookie. Omit the handle for the shared demo. Use a UUID for this source instance. Valid states are `standby`, `active`, `streaming`, `camera` and `screen`. Maximum body size is 512 bytes. Success returns HTTP 204 with no body. |
| `GET /api/sources`  | Returns counts `{standby, active, streaming, camera?, screen?}` for the signed-in creator or the shared demo if signed out. A source contributes to exactly one state. Missing `camera` or `screen` counts mean zero.                                                                                |

Each update replaces the previous state for the same channel and source ID. An eligible source normally sends a pulse about once per second. Counts exclude pulses aged **3,500 ms or more**. The [server](../server/sources.ts) keeps up to 1,024 current entries in process memory. A restart clears them. Counts are local to the serving process.

The [mask camera](../src/Sources.tsx) reports `camera` while connected, visible and producing frames within the last second. The video window reports `screen` while enabled, connected, visible and at least 200 × 200 pixels. These media checks indicate readiness. They cannot establish face tracking, clip playback or successful capture by OBS.

For settlement, the [room](../server/room.ts) measures qualifying `frame` actions separately. `obsMs` counts active OBS source time, **including** live streaming time. `streamMs` counts only intervals where both adjacent samples from the same source report streaming. Gaps over 800 ms earn no time. Overlapping intervals count once per metric, even with multiple sources. Never add `streamMs` to `obsMs`. Only `streamMs` can satisfy the extra 75% threshold in a paid room with `requireObs: true`.

The [client](../src/obs.ts) reads source events and OBS status. Tests [simulate source events](../tests/obs.test.ts) and [exercise the settlement logic](../tests/playback.test.ts). A real OBS broadcast has yet to be verified. Treat both pulses and frame reports as client observations. They cannot establish final composition, delivery to a streaming platform or audience reach.

### Donation audio in OBS

Select [OBS Browser Source](handbook.md#obs-outputs) before starting a message to use `audioOutput: "obs"`. The [overlay](../src/obsAudio.ts) coordinates the cue and reading through `POST /api/obs-audio?channel=handle`. Its body is `{id, stageId, actor, state}` with a 512-byte limit. It returns `{accepted}`. Only one active source should play each cue. The Host tab stays silent even if that source disconnects.

The room's `obsAudio` can be `preparing`, `started`, `ended`, `stopped`, `error` or `muted`. The starting Host tab can mute a message. Audio status neither increases `audioMs` nor satisfies the live streaming requirement. Check the Browser Source track in the OBS mixer to verify the output.

### Round reports

Use `GET /api/sponsorships` to list completed standalone sponsorships for the original backing browser. For each entry, open `GET /api/history/:id` with that browser's guest cookie. This grants access to the exact sponsored round only. The creator's full history and statement remain private. A ticket made through a channel page has its own receipt under `GET /api/tickets/:id` and stays out of this list.

Both [history endpoints](../server/history.ts) return the same report shape. Each record has `id`, `name`, `mode`, `amount`, `goal`, `sponsor`, `reason`, `status`, `requireObs` and stage titles in `trace`. The start time `startedAt` is an ISO 8601 UTC timestamp or `null` if the show never started. Metrics `winMs`, `observedMs`, `obsMs`, `streamMs`, `trackTitle` and `audioMs` can be null when unavailable. Preserve the distinction between missing data and a measured zero.

For the backing browser, `sponsoredChannel` is the channel handle or the empty string for a guest studio. Other readers receive `null`. The optional creative is returned in `banner` as `{asset, placement}` or `null`. If a placement never started, only its signed-in creator can see the proposed name and artwork in the report.

Each receipt includes `{amount, hash, status, invoice, payment, confirmed, external?}`. Confirmation requires a matching record for the round, amount and hash and a `Paid` invoice. A shared payment also needs `payment: "Success"`. With `external: true`, only the receiver can be checked and `payment` remains `null`. Use `outcome` for the reconciled result and keep `status` for the original room state.

| Outcome                   | Meaning of `paidCKB`                                                                                      |
| ------------------------- | --------------------------------------------------------------------------------------------------------- |
| `paid`                    | Total of all confirmed pledges                                                                            |
| `partial`                 | Confirmed portion of a group round whose remaining pledges were cancelled                                 |
| `complete` or `cancelled` | Zero for a free completion or cancellation                                                                |
| `unverified`              | `null`. The stored result cannot be reconciled. Check the receipts before treating any amount as settled. |

### Creator payment statement

`GET /api/statement` requires a creator session. The [statement](../shared/statement.ts) includes the creator's viewer and sponsor pledges and sales of their packs. A free show creates no reservation. Sign in to the intended channel and check the response's `handle`. Unknown query fields or invalid filters return 400.

| Query    | Options                                                          | Default    |
| -------- | ---------------------------------------------------------------- | ---------- |
| `source` | `all`, `crowd`, `sponsor`, `catalog`                             | `all`      |
| `status` | `all`, `paid`, `cancelled`, `pending`, `held`, `error`           | `all`      |
| `days`   | `all`, `7`, `30`, `90` rolling 24-hour periods since reservation | `all`      |
| `limit`  | 1–100 entries                                                    | 25         |
| `cursor` | Exact `nextCursor` from the last response                        | First page |

For example, `GET /api/statement?source=sponsor&status=paid&days=30&limit=10` returns the ten most recent matching sponsor payments plus totals across the entire selection.

- `dedicatedRecipient` on the statement describes the operator's **current** routing for this handle. A value of `true` means a dedicated devnet recipient is configured. The flag defaults to `false`. It does not certify node availability or payment success.
- `entries` are ordered newest first by reservation time, then descending hash. Each has `created` (UTC), `source`, `title`, `reference`, `inHistory`, `status`, `amount`, `hash`, `invoice`, `payment` and its own `dedicatedRecipient` flag. A catalog reference identifies the pack. Other references identify rooms. For `inHistory: true`, fetch `GET /api/history/:id` with that reference.
- Read `entries[i].dedicatedRecipient` for the **individual reservation**. Treat an absent flag as `false` on older records. For example, after a channel starts using a dedicated node the top-level flag is `true` while earlier shared reservations remain `false`. A later switch between two dedicated nodes leaves both flags `true`. The statement exposes neither recipient public keys nor RPC addresses.
- `external: true` on an entry identifies a viewer payment from a separate node. For a confirmed external payment, `invoice` is `"Paid"` and `payment` is `null`. The CSV labels this **Receiver only** under **Confirmation source**. This field is independent of recipient routing.
- `totals` groups `{count, amount}` by status. `confirmed` groups only paid reservations by source. Both reflect all matching records across recipient configurations. A cancelled purchase and its successful retry have separate rows. Amounts represent test CKB turnover with no withdrawal facility.
- `nextCursor` is the last returned hash if more entries exist, otherwise `null`. Keep the filters unchanged between pages. A cursor gives a position in live data. Refresh from the first page if totals change during an export.

## Drafts, media and components

### Drafts

| Method and path           | Body and result                                                                                          |
| ------------------------- | -------------------------------------------------------------------------------------------------------- |
| `GET /api/drafts`         | Latest 100 scenario summaries `{id, created, source, name, listing}` scoped to the current creator or shared demo. The listing flag identifies catalog proposals. |
| `POST /api/draft`         | `{source, scenario, listing?, handle?}` with source `studio` or `mcp`. A supplied handle must match the signed-in owner. Returns `{id}` or `{id, listing: true}` for a [proposed listing](mcp-catalog.md#review-the-saved-offer-in-studio) matching the first scene’s artwork and timing. |
| `GET /api/draft/:id`      | Scenario object. With `?review=1`, returns `{scenario, listing?}` for the Studio review at `#edit/ID`. No publication occurs.                                  |
| `POST /api/page-draft`    | `{page}` returns a new `{id}` for review.                                                                |
| `GET /api/page-draft/:id` | Page object. Open `#page-draft/ID` and review it before saving to the signed-in creator's channel.       |

Signed-in readers can fetch their own scenarios and unsigned MCP submissions by ID. Signed-out readers share the demo library. Draft creation does not launch a room or publish a donation page. Keep review links private. A page draft can be read by ID. To publish changes the owner must save the full page with the current revision. See [MCP editing](mcp.md) and [TypeScript SDK](sdk.md).

For [browser-approved MCP actions](mcp.md#browser-actions), the local app holds proposals and results temporarily in memory. These reviews require the exact loopback origin. The owner can share the latest browser autosave through `get_workspace` without creating a database entry. Use `submit_private_draft` to save a new scenario under that account. The separate `submit_draft` tool writes to the shared guest library.

The [scenario schema and validator](../shared/scenario.ts) enforce 2–24 stages with unique IDs. Enter at the first stage. All stages must be reachable and at least one must be a win. Cycles are rejected. Each stage lasts 2–180 seconds and can contain up to 24 layers. The longest path must fit within 700 seconds.

| Stage mode      | Choices | Routing                                                                                                              |
| --------------- | ------- | -------------------------------------------------------------------------------------------------------------------- |
| `vote`          | 2–5     | Unique leader at or above target wins. A tie can continue until another vote or the required `timeout` destination.  |
| `rally`         | 1       | Target tap count or required `timeout`                                                                               |
| `host`          | 1–5     | Host decision or required `timeout`                                                                                  |
| `timer`         | 1       | First choice when time runs out                                                                                      |
| `score`         | 2       | First choice if the score reaches target or a supplied [condition](expressions.md) is true. Otherwise second choice. |
| `random`        | 2–5     | Server draw on entry, result applied at stage end. Optional wheel.                                                   |
| `win`, `cancel` | 0       | Terminal stage                                                                                                       |

Set `speak: true` to read the stage prompt. For a separate spoken line, add `announcement` with `text`, `volume` and `rate` as described under [alerts and voice](#alerts-and-voice). Speech is independent of music playback and does not increase `audioMs`.

For a video stage supply `video` with `youtube` as the 11-character ID, `start` in whole seconds, optional absolute `end` and boolean `muted`. The [link parser](../shared/video.ts) converts viewer URLs to these fields. Playback stops at the earlier of clip end and stage end. For audio use `music` with `tracks`, `volume` and `offset`. A direct HTTPS stream requires an ID of the form `stream-UUID`, a title, duration in seconds, a `stream` URL and zero offset. Only one win stage may offer multiple tracks. Use [built-in track descriptors](../shared/music.ts) and [stream rules](../shared/streams.ts).

### Images

- `POST /api/media/image` accepts a raw PNG of up to 4 MiB and 2048 × 2048 pixels with `Content-Type: application/octet-stream`. Returns `{id, width, height}` after decoding and re-encoding the image.
- `GET /api/media/:id` returns the PNG. The ID is the lowercase 64-digit SHA-256 hex digest of the stored bytes. Keep image references and database backups together. Scenario exports contain IDs only.

Use image IDs in layer, mask and banner `asset` fields or page `avatar` and `cover`. Only upload graphics intended for display. Music and video use streaming sources.

### Component catalog

Catalog listings contain `{id, name, author, description, price, layerCount, minimumSeconds, alignedSeconds, listed, mine, owned, receipt}`. `receipt` may be null. The signed-in creator owns their listings and purchases. Public SVG previews of listed packs need no identity.

The publishing form offers free samples to guests. Sign in with test payments enabled to offer a paid license. The HTTP API also supports existing guest studios through their local `X-Studio-Id` UUID. Guest publications, purchases and sales stay separate from the creator account and its statement.

Check [scene timing](../shared/catalog.ts) before offering a purchase. `minimumSeconds` is the shortest whole-second scene that fits the original timing. `alignedSeconds` is the minimum after moving the first cue to zero and preserving the relative gaps. Both values are at least two seconds. A layer without a fixed duration gets at least half a second on screen. For example, a single two-second layer starting at seven seconds needs a nine-second scene, or two seconds after **Start at zero**. Alignment applies to the imported copy. These fields are calculated by the server, so omit them when publishing.

On the creator's own paid listings only, `sales` contains `{count, amount}`. These are aggregate confirmed sales and total test CKB volume. Each included order must be current, match the listing price and have `status` equal to `paid`, `invoice` equal to `Paid` and `payment` equal to `Success`. A new paid listing can have zero sales. Free packs and other creators' listings omit this field. The totals do not establish withdrawable creator earnings.

Supply the author field when publishing. For signed-in creators, the server replaces it with the channel handle prefixed by `@`. Guest author names cannot start with `@`. Remove every hidden and fully transparent layer before publishing. Uploaded images stay in the local media library and cannot be published in a pack.

| Method and path                    | Body and result                                                                                                                                                                                    |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/catalog`                 | Listings ordered newest first, including unlisted packs belonging to this studio or linked to its current orders                                                                                   |
| `POST /api/catalog`                | `{name, author, description, price, layers}`. Names allow 48 characters, authors 40 and descriptions 160. Supply 1–24 layers and a price of 0–100 test CKB. Returns the new listing with HTTP 201. |
| `POST /api/catalog/:id/visibility` | Creator only. Send `{"listed":false}` to unlist or `{"listed":true}` to restore. Returns the updated listing.                                                                                      |
| `GET /api/catalog/:id/preview.svg` | Static public SVG for a listed pack. For a private library preview use `?library=1` with the studio identity.                                                                                      |
| `POST /api/catalog/:id/buy`        | `{}` starts or resumes an order and returns the listing. Poll the catalog until `owned` is true or the receipt reaches a terminal status.                                                          |
| `GET /api/catalog/:id/source`      | Returns `{name, author, description, price, layers}` for an owned or free pack. Locked sources return 403.                                                                                         |

A paid order unlocks after both payment endpoints confirm success. After a confirmed cancellation, a new attempt requires explicit buyer approval and `{"retryHash":"…"}` with that cancelled receipt's exact hash. Preserve the same catalog identity while polling.

Unlisting hides the pack and its public preview, including previously shared links. New buyers receive 404. Existing orders can finish and confirmed buyers retain source access. A buyer with an outstanding or cancelled order can still see its receipt and library preview. Starting a new attempt after cancellation returns 409 until the creator relists. Unlisting preserves the pack ID, price, layers and sales history.

## Errors and recovery

Successful JSON requests usually return HTTP 200. Check the HTTP status before reading fields. Most failures include `error` and `message`. Some return only `error`.

| HTTP status | What to do                                                                                                                                                                                                                    |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400         | Correct the invalid field or reload the current stage. Check for an occupied stage before accepting a free request or starting a standalone round. Further paid approvals pause at 40 outstanding confirmations.              |
| 401         | Sign in again or correct the account details.                                                                                                                                                                                 |
| 403         | Check the exact origin, content type, permissions or component ownership.                                                                                                                                                     |
| 404         | Check the ID, handle and original viewer browser.                                                                                                                                                                             |
| 409         | Refresh the page or ticket. For a busy stage follow the [manual retry rules](#waiting-for-confirmation). Other causes include a closed confirmation window, changed price or duration, another decision or a handle conflict. |
| 413         | Reduce the payload or resize the image.                                                                                                                                                                                       |
| 429         | Pause and retry later. Registration and login share a rate limit. Respect the channel's pending queue limit. Voice rendering can also be busy.                                                                                |
| 500–503     | Check server health, PostgreSQL and any required Fiber nodes. Refresh state before repeating an operation. Image processing can be busy. For a voice request, check the local speech engine.                                  |

After an ambiguous write, check the resulting resource first. A blind retry can duplicate a draft, listing or tap. Use [the operations guide](operations.md) for startup, backups and recovery.

## Moderation and operator tests

All three endpoints require a creator session. A supplied handle must match the signed-in channel. Include the expected handle when saving the donation page to avoid cross-tab editing mistakes.

| Method and path                | Request                         | Result                                                                   |
| ------------------------------ | ------------------------------- | ------------------------------------------------------------------------ |
| `GET /api/account/moderation`  | None                            | Private policy of the current channel                                    |
| `POST /api/account/moderation` | `{handle, policy}`              | Validated policy with normalized entries                                 |
| `POST /api/account/trial`      | `{handle, id, revision, input}` | A trial ticket shown in the owner inbox. Reuse the same UUIDv4 on retry. |

A policy contains `blockedWords` (up to 100 phrases, 64 characters each), `blockedVideos` (up to 100 YouTube URLs or IDs), `blockedHosts` (up to 50 audio domains, including their subdomains) and `cooldown` (0–3600 seconds per viewer browser and channel). The server checks content on submission and on approval. Viewers do not receive private rules. A cooldown can return HTTP 429.

For a trial, send the same nominal offer amount as a public request. A ticket with `trial: true` creates a free round with no invoice even if its quoted amount is positive. Owner testing is available while the public page is paused or test payments are disabled. Up to five trials may wait for review. Track them in the inbox. The host must accept and start a trial before it appears on the active OBS source. Trials stay out of viewer history.
