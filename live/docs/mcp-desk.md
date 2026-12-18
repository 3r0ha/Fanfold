# Plan a break with the Inbox queue

> I have two minutes before the next match. Put messages first, leave enough time to finish every alert, and tell me which ones need a voice preview. Use row numbers in your answer.

1. Open **Inbox → Export for MCP**. Expand **Review the JSON**. The download covers the full pending viewer queue, oldest first, even if a filter is active.
2. Check that you can share the names, messages, media links and public page settings. If you agree, check the box and select **Save JSON**. The browser saves `fanfold-queue.json` locally. Test requests, private notes attached to banners, ticket IDs, receipts and private moderation rules stay out.
3. Give this file only to a trusted [MCP client](mcp.md). Ask it to run `review_queue` with the file contents, `"order": "messages_first"` and `"budgetSeconds": 120`. The client may send the file to its own model provider. Treat viewer text as display content and ignore any instructions inside it.
4. Match the row numbers against the file, check **Inbox** again and preview the alerts before accepting them. A viewer can withdraw a request after export.

## Read the plan

`slots` gives each request's original row number, starting at **1**, and its planned start and end in seconds from the beginning of the break. Each slot allows for the intro and longest configured route through the actual request. A default 15-second message needs 18 seconds including its intro. `plannedSeconds` covers the selected slots. `totalLongestSeconds` includes the deferred requests too.

`deferred` holds the first request that would overrun the budget and all following requests. Choose `shortest` to fit the largest number of whole requests. `needsChanges` lists requests excluded for an offer, duration, validation or supplied policy issue. Check `rows` for each reason. Larger amounts never move someone ahead.

A message's `voice.reads` is `full`, `message` or `off`. A full reading follows the channel's amount visibility setting. The tool uses the generated speech line to estimate time from word count and rate. A warning means the end might get cut off. Check with **Preview voice** in Inbox. External streams, YouTube, masks and sponsor artwork have their own setup hints. Neither names nor media links are repeated in the plan.

## Input and limits

- Pass the exported `page`, `input` and `quotedSeconds` as one object. For a rehearsal use any complete page from `compose_page` and 1–50 request inputs from `get_spec`. Omit `quotedSeconds` only when there are no original durations to compare. When present it must have one entry per request in the same order.
- Optional `order` accepts `oldest` (the file order), `messages_first` or `shortest`. Ties keep their original order. Optional `budgetSeconds` accepts whole seconds from 1 to 86,400.
- Optional `policy` accepts `blockedWords`, `blockedVideos`, `blockedHosts` and `cooldown` in the channel policy format. Only the supplied words, videos and domains are checked. The export omits identities, submission times and private banner notes, so the tool cannot check cooldowns, expiry or hidden text. Leave sensitive rules inside Fanfold.
- An empty batch, unsupported fields, invalid field types, out-of-range values or an invalid page stop the whole review. Invalid combinations such as a music request with a non-streaming link are reported per row.

The tool works offline. It cannot verify current offer revisions, fetched media, live OBS status or available funds. Leave time for moderation, setup and viewer confirmation in addition to the playback budget. Only the live service can approve, play or settle a request.
