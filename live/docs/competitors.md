# How streaming services handle audience requests

A viewer wants to know what will appear on screen, when a payment becomes due and where to find the result. A host needs to screen a request without interrupting the show. A sponsor needs to agree on the creative and understand what the report measures.

This comparison draws on public product guides and announcements reviewed in December 2026. We checked Fanfold against its implementation. We have no conversion figures, private dashboard access or interviews with these services’ customers.

## What MemeAlerts gets right

[MemeAlerts](https://memealerts.com/terms) lets viewers contribute material to a broadcast. Its [alert editor](https://t.me/memealerts_com/104), [roulette](https://t.me/memealerts_com/146) and [event API](https://t.me/memealerts_com/144) give creators control over presentation and timing. Three details matter especially during a live show.

| Moment | MemeAlerts | Fanfold |
| --- | --- | --- |
| Choosing a reaction | Viewers can [browse large stickers](https://t.me/memealerts_com/73) and see [channel restrictions](https://t.me/memealerts_com/107). Hosts can [explain the rules on the form](https://t.me/memealerts_com/137). | Try masks on the same face. Preview the donor name, amount and message before sending. Hiding a name leaves the message public. |
| Screening a request | Creators can [filter content](https://t.me/memealerts_com/75) and [return coins after rejection](https://t.me/memealerts_com/80). | The host reviews a creator-page request first. A rejection at this point leaves no funds on hold. The viewer can withdraw before requesting a hold. |
| Running a show | Hosts can [pause submissions](https://t.me/memealerts_com/72), [skip or replay in OBS](https://t.me/memealerts_com/151) and [delegate limited permissions](https://t.me/memealerts_com/113). | Pausing keeps the existing queue. The host can stop a clip, end a round or replay a completed message for free. Studio actions require the channel owner. |

The [owner test in MemeAlerts](https://t.me/memealerts_com/136) inspired a useful test of our own. Can a new host get a message through Inbox and into OBS without paying or going live? Follow the [OBS rehearsal](workflows.md) to try it.

## Other useful comparisons

| Task | Reference | What to try in Fanfold |
| --- | --- | --- |
| Set a minimum and suggest tips | [StreamElements tipping settings](https://support.streamelements.com/hc/en-us/articles/10474642201874-Tipping-Settings-Page-Overview) | Check quick amounts against the channel’s speech and alert thresholds. A sponsor spot has a fixed price. |
| Review media | [Streamlabs Cloudbot](https://support.streamlabs.com/hc/en-us/articles/360051406434-How-to-Use-Song-Requests-in-Cloudbot), [Media Share](https://support.streamlabs.com/hc/en-us/articles/4415971201179-How-to-Enable-Media-Share-Via-Cloudbot) and [StreamElements Media Request](https://support.streamelements.com/hc/en-us/articles/10474426856722-Media-Request-Overview-and-Guide) | Preview a clip, block its video ID and check the same clip under another URL. Music accepts built-in tracks or a direct HTTPS audio stream. |
| Limit interruptions | [Twitch reward queues and cooldowns](https://help.twitch.tv/s/article/channel-points-guide?language=en_US) | Set a wait between requests. Fanfold caps pending viewer requests at 50 per channel and eight per browser on that channel. Each browser may send up to ten per minute there. A browser limit cannot identify a person across devices. |
| Start a stream | [DonationAlerts setup](https://www.donationalerts.com/help/getting-started) | Queue a free alert, check the OBS picture and watch the mixer during speech. Check each output separately. |
| Explain privacy | [Ko-fi supporter visibility](https://help.ko-fi.com/hc/en-us/articles/360009392953-What-information-do-supporters-share-Public-private-options) | Compare a public message with a private note accompanying a sponsor banner. Inspect the preview before submitting. |
| Agree on a placement | [Twitch sponsorships](https://help.twitch.tv/s/article/sponsorship-overview?language=en_US) | Preview the banner, placement, price and duration. Decide whether to require a live OBS signal. Compare those terms with the final report. |
| Reuse an interaction | [Streamer.bot actions](https://docs.streamer.bot/guide/core/actions) | Build a scenario in Studio, rehearse a vote and a timeout, then attach a copy under **Requests → Challenge**. Developers can also use the [SDK](sdk.md) or [MCP tools](mcp.md). |

## Limits worth checking

Up to 40 paid approvals can await confirmation while another show is playing. Each has its own three-minute deadline. Approval leaves the stage available until a hold request succeeds. Accepting a free request or trial occupies the stage immediately. See [the payment rules](payments.md#what-releases-or-settles-a-hold).

Viewers can [attach a YouTube request to a tip](donations.md#ask-the-host-to-play-a-video). The host can skip or stop playback. The link opens for free and the tip depends on the donation alert’s visible time. [YouTube’s developer policies, section III.F.3](https://developers.google.com/youtube/terms/developer-policies) address playback integrity. See also the [player requirements](https://developers.google.com/youtube/terms/required-minimum-functionality).

## What still needs testing

Our review covered the roles of host, viewer, component seller, sponsor and hackathon judge. A 375-pixel-wide browser reported 14.758 seconds of a 15-second free banner rehearsal. A separate 14-second Orbit request recorded 13.620 seconds of visibility and 13.443 seconds of music playback. Its local Fiber payment settled for 1 test CKB.

These are measurements from one setup. For the next usability study, ask a host to moderate two overlapping requests, a viewer to return to a receipt on a phone, a seller to locate a confirmed sale and a sponsor to explain a cancelled placement. Record where each person needs help. Repeat use and willingness to pay remain open questions.

See the [host guide](handbook.md), [donation settings](donations.md) and [test results](review.md).
