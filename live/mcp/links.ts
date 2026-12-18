import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { alertSettings } from "../shared/alerts.ts";
import { Handle, PageSchema } from "../shared/channel.ts";
import { StageSchema } from "../shared/scenario.ts";
import { readJson, type McpHelpers } from "./helpers.ts";

const uuid = z.uuid().toLowerCase();
const channelHandle = Handle.refine(
  (handle) => handle !== "demo",
  "The demo is a sample page. Enter a creator handle.",
);
const input = z.strictObject({
  handle: channelHandle,
  roomId: uuid.optional(),
  componentId: uuid.optional(),
  draftId: uuid.optional(),
  pageDraftId: uuid.optional(),
});

function destinations(origin: string, ids: z.infer<typeof input>) {
  const { handle, roomId, componentId, draftId, pageDraftId } = ids;
  const url = (route: string) => `${origin}/#${route}`;
  return {
    viewer: {
      donate: url(`p/${handle}`),
      live: url(`view/${handle}`),
      ...(roomId && { round: url(`view/${handle}/${roomId}`) }),
    },
    sponsor: {
      request: url(`p/${handle}/sponsor`),
      live: url(`sponsor/${handle}`),
      ...(roomId && { round: url(`sponsor/${handle}/${roomId}`) }),
    },
    host: {
      controls: url("host"),
      page: url("channel"),
      inbox: url("inbox"),
      history: url("history"),
      ...(roomId && { report: url(`history/${roomId}`) }),
      ...(pageDraftId && { pageDraft: url(`page-draft/${pageDraftId}`) }),
    },
    obs: {
      overlay: url(`overlay/${handle}`),
      camera: url(`camera/${handle}`),
      screen: url(`screen/${handle}`),
      guide: url("docs/start/obs-outputs"),
    },
    account: {
      create: url("account"),
      signIn: url("account/login"),
      statement: url("statement"),
    },
    workshop: {
      studio: url("studio"),
      flow: url("flow"),
      masks: url("masks"),
      media: url("media"),
      catalog: url("catalog"),
      guide: url("docs/mcp"),
      ...(componentId && { component: url(`catalog/${componentId}`) }),
      ...(draftId && { draft: url(`edit/${draftId}`) }),
    },
  };
}

// Extract only information needed to identify the next step. Viewer text,
// announcements, votes, media, advertiser material and receipts stay out.
const channel = z.object({
  handle: channelHandle,
  revision: z.int().positive(),
  page: PageSchema,
});
const room = z.object({
  id: uuid,
  owner: channelHandle,
  mode: z.enum(["free", "sponsor", "crowd"]),
  status: z.enum([
    "funding",
    "ready",
    "playing",
    "settling",
    "paid",
    "complete",
    "cancelled",
  ]),
  requireObs: z.boolean().optional(),
  ticket: z.boolean().optional(),
  deadline: z.int().nonnegative(),
  goal: z.int().min(0).max(10),
  receipts: z
    .array(
      z.object({
        status: z.enum(["pending", "held", "paid", "cancelled", "error"]),
      }),
    )
    .max(10),
  run: z.object({ stageId: StageSchema.shape.id }),
  scenario: z.object({
    stages: z
      .array(
        z.object({
          id: StageSchema.shape.id,
          mode: StageSchema.shape.mode,
          video: StageSchema.shape.video,
          mask: StageSchema.shape.mask,
          music: StageSchema.shape.music,
          speak: StageSchema.shape.speak,
        }),
      )
      .min(2)
      .max(24),
  }),
});
const config = z.object({
  payments: z.boolean(),
  viewerPayer: z.enum(["shared", "external"]).default("shared"),
});
type PublicRoom = z.infer<typeof room>;
type Links = ReturnType<typeof destinations>;

function describeRound(round: PublicRoom | null, now: number) {
  if (!round) return null;
  const { id, status, mode, scenario, goal, receipts } = round;
  const current = scenario.stages.find((s) => s.id === round.run.stageId);
  if (!current) throw Error("Missing stage.");
  const timed = ["ready", "playing", "funding"].includes(status);
  const remainingMs = timed ? Math.max(0, round.deadline - now) : 0;
  const checks = [];
  if (round.requireObs) checks.push("Check OBS is streaming in Host.");
  if (scenario.stages.some((s) => s.mask))
    checks.push("Check the camera source.");
  if (scenario.stages.some((s) => s.video))
    checks.push("Check the video screen.");
  if (scenario.stages.some((s) => s.music || s.speak))
    checks.push("Check sound in the Host tab and its audio capture.");
  return {
    id,
    status,
    mode,
    request: !!round.ticket,
    stage: current.mode,
    speechPlanned: scenario.stages.some((stage) => stage.speak),
    ...(timed && { remainingMs }),
    ...(mode !== "free" && {
      pledges: {
        goal,
        held: receipts.filter((r) => r.status === "held").length,
        pending: receipts.filter((r) => r.status === "pending").length,
      },
    }),
    readyToStart: status === "ready" && remainingMs > 0,
    ...(status === "ready" && { checks }),
  };
}

function nextSteps(
  links: Links,
  round: ReturnType<typeof describeRound>,
  canRequest: boolean,
  canSponsor: boolean,
) {
  const action = (label: string, url: string) => ({ label, url });
  const host = links.host;
  const viewer = links.viewer;
  const sponsor = links.sponsor;
  const next = {
    host: action("Review the inbox.", host.inbox),
    viewer: canRequest
      ? action("Choose a request.", viewer.donate)
      : action("Watch for the next show.", viewer.live),
    sponsor: canSponsor
      ? action("Preview a sponsor placement.", sponsor.request)
      : action("Check for a sponsor round.", sponsor.live),
  };
  if (!round) {
    if (!canRequest)
      next.host = action(
        "Check whether requests are paused or all offers are unavailable.",
        host.page,
      );
    return next;
  }
  if (!viewer.round || !sponsor.round || !host.report)
    throw Error("Missing round link.");
  if (round.remainingMs === 0) {
    next.host = action(
      "The timer ended. Refresh Host to check the latest state.",
      host.controls,
    );
    return next;
  }
  function originalBrowser() {
    const original = action(
      "If you sent this request, open My requests in the original browser.",
      viewer.donate,
    );
    if (round?.mode === "sponsor") next.sponsor = original;
    else next.viewer = original;
  }
  if (round.status === "funding") {
    if (round.request) {
      next.host = action(
        round.pledges?.pending
          ? "Wait for Fiber to confirm this hold."
          : "Wait for the sender. Review other requests in the meantime.",
        host.inbox,
      );
      originalBrowser();
    } else {
      next.host = action(
        "Check the outstanding pledges in Host.",
        host.controls,
      );
      if (round.mode === "sponsor") {
        next.sponsor = action("Review this sponsor round.", sponsor.round);
      } else next.viewer = action("Review this audience round.", viewer.round);
    }
  } else if (round.readyToStart || round.status === "playing") {
    next.host = action(
      round.readyToStart
        ? "Review the preview and start the show in Host."
        : round.stage === "host"
          ? "Choose an outcome in Host."
          : "Keep the original Host tab visible during playback.",
      host.controls,
    );
    const watch =
      round.status === "playing" && ["vote", "rally"].includes(round.stage);
    next.viewer = action(
      watch ? "Join the audience interaction." : "Watch this round.",
      viewer.round,
    );
    if (round.mode === "sponsor" && !round.request)
      next.sponsor = action("Follow this sponsor round.", sponsor.round);
  } else if (round.status === "settling") {
    if (round.request) originalBrowser();
    next.host = action("Wait for Fiber to finish this round.", host.controls);
  } else {
    next.host = action("Check the finished round in history.", host.report);
    if (round.request) originalBrowser();
    else if (round.mode === "sponsor")
      next.sponsor = action(
        "Open the report in the browser that reserved the spot.",
        host.report,
      );
  }
  return next;
}

export function registerLinks(server: McpServer, helpers: McpHelpers) {
  const { origin, result, readOnly, error } = helpers;
  server.registerTool(
    "channel_links",
    {
      description:
        "Build local links by role for a creator handle. Optional UUIDs pin a round, catalog item or draft. Offline, does not verify existence. Host controls use the browser's signed-in channel.",
      inputSchema: input,
      annotations: readOnly,
    },
    (ids) =>
      result({
        handle: ids.handle,
        links: destinations(origin, ids),
        scope:
          "Local links only. Sign in as the creator for Host and account actions.",
      }),
  );

  server.registerTool(
    "channel_status",
    {
      description:
        "Read a public channel, available offers, payer for new viewer requests and current round. External payer means the sender pays an invoice from a separate node on the same private Fiber devnet. Standalone pledges and catalog orders use the shared payer. Cannot confirm OBS, audio, private requests or account state.",
      inputSchema: input.pick({ handle: true }),
      annotations: readOnly,
    },
    async ({ handle }, context) => {
      const signal = AbortSignal.any([
        context.signal,
        AbortSignal.timeout(4000),
      ]);
      async function get(path: string, limit: number) {
        const response = await fetch(`${origin}/api/${path}`, {
          credentials: "omit",
          redirect: "error",
          signal,
        });
        if (!response.ok) {
          await response.body?.cancel();
          throw Error("Public data unavailable.");
        }
        return readJson(response, limit);
      }
      try {
        const [creator, current, options] = await Promise.all([
          get(`channel/${handle}`, 128 * 1024).then((data) =>
            channel.parse(data),
          ),
          get(`room?channel=${handle}`, 256 * 1024).then((data) =>
            room.nullable().parse(data),
          ),
          get("config", 4096).then((data) => config.parse(data)),
        ]);
        if (creator.handle !== handle || (current && current.owner !== handle))
          return error("The app returned a different channel.");
        const paused = !!creator.page.paused;
        const offers = creator.page.offers
          .filter(
            (offer) =>
              !paused && offer.enabled && (options.payments || !offer.amount),
          )
          .map(({ kind, amount, seconds }) => ({ kind, amount, seconds }));
        const {
          voice,
          voiceMinimum = 0,
          skipSpam = true,
          showAmount,
        } = alertSettings(creator.page);
        const round = describeRound(current, Date.now());
        const links = destinations(origin, { handle, roomId: round?.id });
        return result({
          handle,
          revision: creator.revision,
          paused,
          testPayments: options.payments,
          viewerPayer: options.viewerPayer,
          offers,
          messageSettings: { voice, voiceMinimum, skipSpam, showAmount },
          round,
          next: nextSteps(
            links,
            round,
            offers.length > 0,
            offers.some(({ kind }) => kind === "sponsor"),
          ),
          scope:
            "Public snapshot only. Verify the signed-in channel, OBS and sound in Host.",
        });
      } catch {
        return error(
          "Could not read the public channel. Check the creator handle and local Fanfold app.",
        );
      }
    },
  );
}
