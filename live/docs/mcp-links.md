# Find the right page during a show

> I run studio_83. Can a viewer send a voiced message right now? Tell me what to check before I start. Give me the donation link and the OBS overlay separately.

Use a registered creator handle without the `@`. Replace `studio_83` below with the channel you want to check. The sample handle `demo` has no channel or inbox.

## Check the live channel

Call `channel_status` with `{"handle":"studio_83"}` while the local app is running. It reads the public page, the current round and whether test payments are enabled. It never signs in, sends requests, approves content or moves funds.

- **Can viewers send a message?** Look for `message` in `offers`. Each offer has a duration in seconds and a quoted amount in test CKB. Zero means free. A paused page returns an empty list. When test payments are disabled, only free offers appear. Moderation and queue limits still apply.
- **Will it be read aloud?** Check `messageSettings` for the voice mode, minimum amount, spam filter and amount visibility. Use `preview_donation` with the actual page and sample text to check a particular message. For an approved round, `speechPlanned` means at least one scene has speech enabled. The audience may take a different path through the show.
- **Can I start?** A `null` round means there is no public round. When `round.readyToStart` is true, use `round.checks` and open Host in the browser signed in as the creator. Confirm any required OBS signal, camera, media playback and sound there. During playback keep the original Host tab visible. The snapshot cannot confirm sound, OBS output or audience reach.
- **What do I do next?** Each of `next.host`, `next.viewer` and `next.sponsor` includes a label and a local URL. An approved request belongs to its sender. Return to **My requests** in that browser to check it. A standalone sponsor round uses the sponsor link instead.

The result describes one moment. The page revision and the active round can change independently. Call the tool again after a countdown ends. The public snapshot omits messages, raw votes, credentials and payment receipts.

## Get local links

Call `channel_links` with `{"handle":"studio_83"}`. This works offline and builds addresses without checking that the channel or documents exist. The links use your configured loopback port and open on the computer running Fanfold. Sharing a loopback address with a remote viewer would open that viewer's own computer.

| Goal                                                | Field under `links`                                                     |
| --------------------------------------------------- | ----------------------------------------------------------------------- |
| Send a donation or watch the current show           | `viewer.donate` or `viewer.live`                                        |
| Propose a banner or review a standalone round       | `sponsor.request` or `sponsor.live`                                     |
| Moderate requests, edit the channel or run the show | `host.inbox`, `host.page`, `host.controls`                              |
| Add a browser source to OBS                         | `obs.overlay`, `obs.camera`, `obs.screen`                               |
| Sign in or review payments                          | `account.signIn`, `account.statement`                                   |
| Edit a scenario, mask, media or component           | `workshop.flow`, `workshop.masks`, `workshop.media`, `workshop.catalog` |

Optional UUIDs add more destinations. Pass the `roomId` from `round.id` for `viewer.round`, `sponsor.round` and `host.report`. These links stay attached to the selected round when the channel moves on. Use `componentId` for `workshop.component`, `draftId` for `workshop.draft` and `pageDraftId` for `host.pageDraft`. Keep draft links private.

Host and account pages use the browser's signed-in channel. Check the handle before editing. A link does not grant access to the creator's inbox, reports or purchases.
