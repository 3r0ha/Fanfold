# Fanfold

[Interactive documentation](http://127.0.0.1:4320/#docs) · [Sponsorship marketplace](docs/partnerships.md) · [Donation setup](docs/donations.md) · [Verification guide](docs/review.md) · [Service comparison](docs/competitors.md) · [Donation flow and OBS](docs/workflows.md) · [Fiber routing and fees](docs/fiber-reference.md)

Sponsors can post a brief for up to 25 creators or invite one streamer directly. Streamers describe their audience, apply for a spot and negotiate the price. [Try a booking with two accounts](docs/partnerships.md#try-a-free-booking).

Fanfold lets streamers design a donation page, review requests in an inbox and direct interactive shows. Viewers can send a message, attach a YouTube link to a tip, request music, pick a face mask or suggest a challenge without signing up. Sponsors can send text or their own banner for a single spot or back a whole show.

**[Open the public service](https://fanfold.antihype.best/)** to try the full interface with free requests, channels and shows. General payments are off. Anyone can pay the [sample deal](https://fanfold.antihype.best/#partners/example/brand) from their own node on public CKB testnet. Paid bookings between accounts stay limited to two invited accounts. The separate [browser rehearsal](https://fanfold.antihype.best/#demo) lets you play both roles without submitting a request. Its [two saved OBS receipts](docs/message-runs.json) come from earlier checks on a private Fiber devnet.

**Local payments use test CKB.** A viewer funds a priced request after host approval. The show outcome and browser playback reports determine [whether the hold settles](docs/settlement.md). The service has no real-money checkout or individual creator payouts.

**Try a sponsorship.** Open [Home](http://127.0.0.1:4320/#home) and choose **Try a sample deal**. Start as a [streamer](http://127.0.0.1:4320/#partners/example) or [sponsor](http://127.0.0.1:4320/#partners/example/brand). Negotiate the rate and move the time slider across nine seconds to see what would happen to the hold. This example requires no account and moves no funds.

**[Compare two Fiber receipts](http://127.0.0.1:4320/#partners/receipts).** The two five-second tests used separate nodes on a private Fiber devnet and simulated playback. [Check the records or run a new pair](docs/review.md).

**Explore Studio.** Further down the home page, choose **Try a show → Test run** to rehearse a template. Choose **Edit in Studio** to change it. After editing as a guest, register in the same tab and choose **Copy to Studio → Save draft** when prompted.

| Start here | Guide |
| --- | --- |
| Brands and creators | [Campaigns and bookings](docs/partnerships.md) · [Optional platform analytics](docs/partnerships.md#connect-platform-statistics) |
| Streamers, viewers and sponsors | [Field guide](docs/handbook.md) · [Donation setup](docs/donations.md) |
| Hosting and maintenance | [Deployment, backup and recovery](docs/operations.md) · [Fiber devnet](docs/payments.md) |
| Automation and integration | [MCP tools](docs/mcp.md) · [HTTP API](docs/api.md) · [TypeScript SDK](docs/sdk.md) · [Branch rules](docs/expressions.md) |

## Run with Docker Compose

For a private installation with persistent PostgreSQL storage, use the following command from the repository root.

```sh
docker compose -f live/compose.yml up -d --build --wait
```

Open [Fanfold on port 4330](http://127.0.0.1:4330/#home) and follow [the first free request](docs/handbook.md#try-it-in-three-minutes). This installation disables payments and uses its own database. Use the [operator guide](docs/operations.md) when upgrading or backing it up.

## Prepare a Pudge sponsorship

Run `npm run live:check:pudge` after installing dependencies. The check uses synthetic invoices, temporary PostgreSQL and Compose validation. It does not start Fiber, register a wallet or request tokens. See the [node setup](tools/pudge-nodes/README.md) and [receiver setup](tools/fiber-pudge/README.md) for a separate, opt-in installation. No public testnet payment is claimed here.

## Run with a private Fiber devnet

Use macOS on Apple Silicon or Linux on x86_64. The [Linux check](docs/review.md#linux-launcher-check) covers node startup and a shared genesis hash. Install Node.js 24+, npm, Python 3, curl, tar, OpenSSL and Docker with Compose. macOS also needs unzip. On Linux, keep procfs mounted and install eSpeak NG for server speech. Start Docker and run these commands from the repository root.

```sh
npm ci
npm run live:demo
```

The launcher builds the UI, starts PostgreSQL in Docker and runs the private CKB chain and two local Fiber nodes. It checks the identities of the launched nodes before starting the API. See [devnet setup](docs/payments.md). Ctrl+C stops this instance and leaves the database volume in place. Keep the local chain, pins, and database together.

If the repository's existing devnet and PostgreSQL are already running, use `npm run live` instead. For editing, dry runs and free rounds only, the database is sufficient. Install dependencies with `npm ci`, start the database with `npm run db`, then use `FANFOLD_PAYMENTS=off npm run live` for free mode. Paid modes require the matching devnet.

Open [Home on port 4320](http://127.0.0.1:4320/#home) on the same machine. Keep the devnet service and all wallet RPC endpoints on loopback. A viewer can use a separate browser on that computer.

**External payer.** The default installation uses a shared test payer. To let viewers and sponsors pay from a separate node on the same private devnet, start the host process with `FANFOLD_VIEWER_PAYER=external`. This applies to paid marketplace bookings and priced requests on creator pages, including sponsor spots. Standalone pledges and catalog orders still use the shared node. See [viewer payment setup](docs/payments.md#choose-the-viewer-payer).

## Take a viewer request

1. Select **Create my page**. In [Donation page](http://127.0.0.1:4320/#channel), edit the profile, theme and available requests. Set a message minimum of zero for a free first test. Choose **Save page**.
2. Open **@handle** in a second tab. The saved viewer page ends in `#p/handle`. Send a message there. When the offer allows a higher amount, the buttons highlight your selection. **Voice** marks the speech threshold and colored dots show alert variants. From Home, **Viewers → Try a request** opens a sample form. Use **Open a channel** to reach a saved page.
3. In [Inbox](http://127.0.0.1:4320/#inbox), search by name, text or media. **Due in 5 min** finds requests about to expire. Choose **Accept request → Open Host**. For a priced request the viewer has three minutes to fund it. With the shared payer, choose **Confirm hold** on the receipt. With an external payer, request the invoice and pay it from the separate node before the timer ends. The approval moves to **Waiting**. The host can accept more requests in the meantime. Only one show can use the stage at once. If it is busy no hold is placed. Retry manually before time runs out. **Withdraw request** works while waiting for review or during that countdown before requesting a hold or invoice. Start the show from **Host**.
4. Bookmark the receipt via **Copy request link** in the original browser profile. It needs that profile's cookies and local data. **My requests** lists up to 30 recent requests on this channel. **Use this request again** fills a fresh form at current prices. Creators can check **Inbox → History** for decisions and **Round history → Open report** for a finished show's playback and payments at `#history/UUID`.
5. Try **Pause requests** during a break and **Reopen** to resume. The owner can still review a request in the editor preview while paused. After saving, **Send a test to inbox** creates a free test. Approving and playing it can reach an active OBS overlay. See [rehearsal and moderation](docs/handbook.md#rehearse-a-real-request-without-a-pledge).

## Try a show

1. Open [Studio](http://127.0.0.1:4320/#studio) → **Scenarios** and choose **Summit rush**. In **Flow**, press the plus on a branch, choose **Vote** and route each answer to a new scene, an ending or an existing block. Try Undo. In **Design**, drag a graphic to see alignment guides. Hold Alt to bypass snapping or Shift to stay on one axis. The scenario name opens JSON export. **Save draft** creates a local PostgreSQL snapshot.
2. Use **Test run** for a rehearsal. Pick **+3** on Backflip, then **Add 12 taps**, then **Clean landing**. Rewind to the host decision and try **Wipeout**. No invoices are created.
3. In **Set up round**, check paths, maximum duration and any warnings. Use **Edit** to jump to a flagged scene. For a devnet test choose **Sponsor** with 1 test CKB. Leave **Require OBS live signal** off for a browser-only test. Create the round. Open the round-specific **Sponsor link** (`#sponsor/handle/UUID`) from Host, inspect the winning conditions, enter a credit and optionally upload a banner. Check **View banner preview** on each winning scene. Confirm the hold. **Host** can reject and release it or approve and start. On a win, the banner replaces the sponsor caption. In Crowd mode, the audience pledges. Free mode skips funding.
4. Share **Audience link** (`#view/handle`) for votes and taps. A viewer with an interactive request can choose **Join live round** from the receipt to enter that exact round. With two options, swipe toward a choice until **Release to vote**. Voting never authorizes payment. For Summit rush, collect three votes for Backflip, reach twelve taps and confirm the landing. Keep the host player visible for the full finale. The history icon opens the last thirty finished rounds and their downloadable reports.
5. In **Host**, copy **OBS link** into a 1920 × 1080 [OBS Browser Source](https://obsproject.com/kb/browser-source) on the same machine. This transparent overlay carries graphics and approved credits. Capture music from the host tab separately.
6. To let a viewer request this show, keep it selected. In **Donation page → Requests → Challenge**, choose **Attach “Summit rush”**, set **Final card (s)** and save. This publishes a copy including media URLs. Reattach after edits. The viewer’s message opens the show and returns after a win. Cancellation skips the final card. Use up to 22 scenes, one track per scene and no sponsor banners. To offer a spin, attach **Spin cycle** and set a challenge price. The viewer funds a show. There is no payout for the sector drawn.

**For a sponsor spot on the creator page**, set **Requests → Sponsor** and use **Copy sponsor link** (`#p/handle/sponsor`). Allow any combination of Lower strip, Upper strip, Corner and Full frame. With all four disabled only text remains. Sponsors can check banner sizing on **Grid**, **Sample** or **Your frame**. A local reference frame stays in the tab. The uploaded banner goes to the server. Host notes stay off air and out of the report. The creator reviews the spot before the sponsor funds it from the receipt.

**For a paid ad tied to streaming**, the sponsor can choose **Require a live OBS stream** on the page. For a pending paid banner marked **Live OBS**, Inbox shows the last signal check. Use **OBS setup in Host** and **Recheck OBS**. You can accept before going live. For a prepared show the creator selects **Require OBS live signal** during setup. In both cases wait for **Streaming** in Host before starting. For a show you backed, open [Sponsor](http://127.0.0.1:4320/#sponsor) → **My sponsor reports** in the original browser. For a page request use **My requests**. See the [sponsor checklist](docs/handbook.md#sponsor-checklist) for cancellation rules.

**For spoken donations**, **Host tab** is the default. To send cues and speech directly to OBS, select **Host → Donation audio → OBS Browser Source** and enable **Control audio via OBS** in the source properties. At **Waiting for activation**, hide and show the source once or switch scenes and back. Run a [free test](docs/handbook.md#obs-outputs) and check the Browser Source track in the OBS mixer. This works for messages, tips with a video request, message tests and free replays. Host stays silent for those alerts. Capture video audio separately.

**Shortcuts** open [Flow](http://127.0.0.1:4320/#flow), [Media](http://127.0.0.1:4320/#media) or [Face masks](http://127.0.0.1:4320/#masks). In Flow and Design press Ctrl+S or ⌘S to save a draft. In Code the same keys apply JSON to Studio. Save the draft separately. During a show Esc in Host opens a stop confirmation. Press Esc again to dismiss.

## Direct a scene

New devnet channels start with a minimum tip of 1 test CKB for a mask or a video request. Change either minimum under **Donation page → Requests**. Set it to zero to keep that offer free. Existing channels keep their prices. When `FANFOLD_PAYMENTS=off`, all six offers start free on new channels.

- **Video requests** · A viewer can [attach a YouTube link to a donation](docs/donations.md#ask-the-host-to-play-a-video). After you accept, the viewer confirms the hold. Keep the donation alert visible for at least 75% of its duration. Choose **Show alert only** to skip playback. To include the clip, check **Play requested clip on Video screen** and choose **Show alert with clip**.
- **YouTube playback** · To show a clip in OBS, open **Video screen** from Host, choose **Enable YouTube** and capture the window. Keep it visible. Viewer clips start muted. If embedding is blocked, the scene clock keeps running. To include a clip in your own scenario, open **Design → Media → YouTube clip** in Studio and choose **Add clip → Play clip**.
- **Song requests** · In **Needle drop**, select **Now playing → Media → Music → Add track**. Use an original loop or a direct public HTTPS stream. Internet radio works if the browser can play it. Music service pages and playlists are unsupported. Viewers can supply a stream on the creator's page and **Preview** up to eight seconds. Playing external audio contacts its provider. People in the round can see the approved URL. Use only material you have permission to broadcast.
- **Funding a song** · Offer 2–8 tracks on one winning stage. Choose **Viewer** or **Sponsor** for one person to pick before placing a hold. Free rounds use the first track. In **Host**, review the request, approve the external source if needed and start. Keep this tab visible for the entire 14-second finale. Switching to another external URL requires fresh permission.
- **Masks** · Open **Design → Face masks**. Use the sample portrait to position parts, set a blink or open-mouth trigger and apply to one or all scenes. Open **Mask camera** from Host, press **Start camera** and capture that window separately. The camera can stay live between scenes. Press Esc to stop. One face is tracked locally without a microphone. Camera frames and reference photos stay in the tab. Graphics added as image layers or mask parts are stored as PNGs in the local database. Scenario JSON references those images by ID.
- **Branching** · Try the **Spin cycle** wheel or the **Boss relay** and **Moonbrew** challenges. In **Test run**, rewind and inspect how a choice changes [variables](docs/expressions.md). In **Code**, select a graphic to jump to its JSON and choose **Apply to flow** to commit valid edits. The [TypeScript SDK](docs/sdk.md) can generate a complete scenario outside Studio.

## Create and reuse components

Selling in **Catalog** requires a creator account. Sign in before buying to keep your library with the channel across devices. Guest samples are free CC0. Registration leaves guest ownership and purchases in the guest workspace. **Copy link** shares a listing at `#catalog/id`. Paid components require one license per studio. Free CC0 items offer **Source JSON**. Check **Purchases → Fiber receipt** for a paid unlock. A single-studio license permits editing and broadcasting in your studio and excludes redistribution. A shared scenario can expose its layers. Choose a **Destination scene** before inserting. **Start at zero** removes any initial delay while preserving the gaps between layers.

Try **Artists → Edit this pack** on Home for a [first component](docs/handbook.md#create-and-sell-components). Use **Publish component** to share visible text and shape layers or a compatible imported pack. Confirm you have the rights. Images and scenario logic stay out of the pack. Check **Published → Refresh sales** for confirmed sales per design. **Unlist** hides a design and stops new orders. Pending orders can finish and buyers keep licenses and receipts. **Relist** restores the original link.

**For a channel's [Payment statement](http://127.0.0.1:4320/#statement)**, select your account initial. Check confirmed devnet volume from viewers, sponsors and components. Filter by reservation period, source and status. Expand a row to inspect the payment hash. **Download CSV** exports all pages matching the filters.

## Use an assistant with MCP

[Connect an assistant](docs/mcp.md#connect-a-client) on the Fanfold computer. Try “Rehearse Summit rush with a clean landing and a wipeout. Save nothing.” The [MCP guide](docs/mcp.md) lists the available tools and includes [examples by role](docs/mcp.md#example-request-to-an-assistant). Twenty-one tools work offline. With Fanfold running, the assistant can also read public data, save shared guest drafts and page drafts, and import a PNG you choose for public use.

For [browser actions](docs/mcp.md#browser-actions), open the private review link yourself within ten minutes. Check the channel, details and any test CKB amount. Each approval covers one action, such as sharing the latest Studio autosave, choosing audio and auto-play for one Host tab or starting a show. The assistant collects the result once with `read_action_result`. These reviews require the local app at `127.0.0.1`. The supplied Docker Compose setup supports public data, shared drafts and images on port 4330 and leaves one-time reviews and payments disabled.

## Verification

| Command | Scope |
|---|---|
| `npm run live:build` | TypeScript and Vite bundle |
| `npm run live:lint` | Biome errors |
| `npm run live:test` | Engine, editor, accounts, moderation, MCP, rooms, catalog and payment tests. Database tests require local PostgreSQL utilities. |
| `npm run live:assist` | Tests the local MCP client and approval flow on a disposable channel |
| `npm run live:obs` | Checks a 1 test CKB message with a real OBS Browser Source and two local devnet nodes |
| `npm run live:receipts` | Passed. Read-only check of both saved OBS payments against the original Fiber nodes. A fresh devnet lacks those records. |
| `npm run live:effects` | Passed on the private devnet with a separate payer. Uses three 1 test CKB holds and simulated display signals. A missing mask releases one hold. A completed spin and a video tip with the clip skipped settle the other two. |
| `npm run live:external` | Passed. Settled a 1 test CKB hold with an external payer. |
| `npm run live:external -- --cancel` | Passed. Cancelled a separate 1 test CKB hold with an external payer. |
| `npm run live:route` | Checks the local Fiber route and estimates fees for 1 test CKB without a transfer. For another amount and recipient use `-- --amount 5 --channel radio`. |
| `npm run live:workshop` | Runs the stdio client, creates a Hot seat variation and saves a local draft after testing both endings |
| `npm run --silent live:example` | Builds and rehearses Midnight frequency, then prints scenario JSON without saving |
| `npm run live:verify` | Uses the running local devnet. Four one-CKB holds, one payout and three cancellations. Close overlay tabs first. The script sends synthetic playback signals. |
| `npm run live:sponsor` | Tests two one-CKB holds with scripted OBS and visibility signals. Checks one cancellation, one settlement and both sponsor reports. |
| `npm run live:market` | Purchases Tea break for 2 test CKB as a fresh profile and checks source access and duplicate requests |

Both external checks used a separate Fiber payer process on the same private devnet, real node responses and a temporary PostgreSQL cluster. Each run initiates one test payment. Neither exercises the UI or OBS. Repeating them requires the running devnet, a funded channel and PostgreSQL’s `initdb` and `pg_ctl`. See [the recorded outcomes](docs/review.md#external-payer-checks).

The [sample reports](docs/rounds.json) are local evidence from 13 December 2026. Summit rush used the browser player. Local delivery check used scripted events.

## Trust boundaries

Creator accounts separate saved pages, request queues, Studio drafts, rounds, history and catalog libraries by channel. Sign in before working with private drafts. The guest workspace for scenarios is shared on the installation. Keep review links private. An uploaded image is viewable by anyone with its link.

The payment method is fixed when the host accepts a viewer request. The operator can [assign a channel its own devnet receiver](docs/payments.md) or use the shared default. No real funds are involved. A funded win requires browser visibility reports for at least 75% of the final scene. The host preview or browser overlay must have at least 50% of its player area in view. For text spots and message donations, the player also requires 95% visibility of the sponsor credit or of each sender and message line. For banners, the image must load and at least 95% of the banner element must also be in view. The intro is excluded. Music finals separately require 75% advancing, unmuted audio from the starting tab. Overlapping intervals count once and gaps over 800 ms are excluded.

If live OBS is required, the active Browser Source must also report streaming for at least 75% of the final scene. Streaming time is a subset of active time. The source reports its own state. This cannot verify the final composition, audience reach or the host's decision.

A missed threshold, a different ending from the requested song or rejection before settlement triggers cancellation. Each invoice settles individually. **My requests** displays **Paid** with a matched payment receipt. If it says **Unverified**, check the payment before retrying. Use **Download report (JSON)** or **Print** on the finished priced request when available.

For every mask or wheel scene reached in a funded show, the corresponding output must report the effect for at least 75% of that scene. Keep the face and mask visible in **Mask camera** and the wheel visible in **Host** or its overlay. [Check the per-scene conditions](docs/payments.md#what-releases-or-settles-a-hold) before going live. External playback connects the browser to the media provider.

The public service runs free shows. Before enabling real payments, address wallet support, account recovery, moderation at scale, media rights and delivery evidence agreed with sponsors. Keep the private devnet isolated. The [creator pilot](docs/pilot.md) is planned.
