import { z } from "zod";
import { cueHasSound } from "./alertCue.ts";
import { bannerTiming } from "../src/sponsorReport.ts";
import { operation, type Approval, type CallApi } from "./assistOperation.ts";
import { BannerSchema, placements } from "./banner.ts";
import { Handle } from "./channel.ts";
import {
  isDonation,
  type Action,
  type Funding,
  type Room,
} from "./contract.ts";
import { requestStage } from "./music.ts";
import {
  effectFacts,
  effectTerms,
  measuredEffects,
  possibleEffects,
} from "./effectReport.ts";
import { requiredMs } from "./playback.ts";
import { preflight } from "./preflight.ts";
import { ScenarioSchema, StageSchema, TrackSchema } from "./scenario.ts";

type Facts = NonNullable<Approval["facts"]>;
type Target = { handle: string; roomId: string; stageId?: string };
const channel = z.strictObject({ handle: Handle });
const target = channel.extend({ roomId: z.uuid().toLowerCase() });
const atStage = target.extend({ stageId: StageSchema.shape.id });
const choice = atStage.extend({
  index: z
    .int()
    .min(0)
    .max(4)
    .describe("Zero-based choice index from the current stage."),
});
const host = { label: "Open Host", href: "#host" };
const viewerId = z.uuid().toLowerCase();

// Use the same tab identity as Room.tsx. Never accept a participant ID from MCP.
const viewerKey = "fanfold.viewer";
function viewer() {
  try {
    return viewerId.safeParse(sessionStorage.getItem(viewerKey)).data;
  } catch {
    return undefined;
  }
}

function actor() {
  const saved = viewer();
  if (saved) return saved;
  const id = crypto.randomUUID();
  try {
    sessionStorage.setItem(viewerKey, id);
  } catch {
    throw Error("Allow session storage in this tab to join the show.");
  }
  return id;
}

function current(room: Room) {
  const stage = room.scenario.stages.find((s) => s.id === room.run.stageId);
  if (!stage) throw Error("The current scene is unavailable.");
  return stage;
}

function query(handle: string, audience: boolean) {
  return `?channel=${encodeURIComponent(handle)}${audience ? "&audience=1" : ""}`;
}

async function load(api: CallApi, handle: string, audience: boolean) {
  const room = await api<Room | null>("room" + query(handle, audience));
  if (
    !room ||
    (audience && (room.ticket || room.replay) && room.status !== "playing")
  )
    return null;
  if (room.owner !== handle)
    throw Error("The channel changed. Check the show again.");
  return { ...room, owner: handle };
}

async function active(
  api: CallApi,
  input: Target,
  audience: boolean,
  status?: Room["status"],
) {
  const room = await load(api, input.handle, audience);
  if (!room || room.id !== input.roomId)
    throw Error("This round is no longer on stage.");
  if (
    status
      ? room.status !== status
      : !["ready", "playing", "funding"].includes(room.status)
  )
    throw Error(
      "This action is unavailable while the round is " + room.status + ".",
    );
  if (
    (input.stageId && input.stageId !== room.run.stageId) ||
    (status && Date.now() >= room.deadline)
  )
    throw Error("This scene has ended. Check the show again.");
  return room;
}

function funding({
  mode,
  amount,
  goal,
  requireObs,
  scenario,
}: Funding & Pick<Room, "scenario">): Facts {
  if (mode === "free") return [["Funding", "Free round"]];
  return [
    ["Funding", mode === "sponsor" ? "Sponsor" : "Crowd"],
    ["Goal", `${goal} × ${amount} test CKB = ${goal * amount} test CKB`],
    [
      "Settlement",
      "75% of the winning scene must be visible" +
        (requireObs ? " with a live OBS signal." : ".") +
        (scenario.stages.some((s) => s.video)
          ? " YouTube playback is free and does not determine payment."
          : "") +
        effectTerms(possibleEffects(scenario))
          .map((term) => " " + term)
          .join(""),
    ],
  ];
}

async function payments(api: CallApi) {
  if ((await api<{ payments: boolean }>("config")).payments !== true)
    throw Error("Test payments are disabled in this studio.");
}

function facts(room: Room, audience = false): Facts {
  const stage = current(room);
  const rows: Facts = [
    ["Scenario", room.scenario.name],
    ["Scene", `${stage.title} · ${stage.mode} · ${stage.seconds}s`],
    ["Round", `${room.status} · ${room.id}`],
  ];
  if (!audience || !room.hideAmount) rows.push(...funding(room));
  rows.push(...effectFacts(measuredEffects(room.effects) ?? []));
  if (!audience && room.messageTrial) rows.push(["Message", "Free test"]);
  if (!audience && room.obsAudio) rows.push(["OBS audio", room.obsAudio]);
  if (!audience || room.ownSponsorship || room.status === "playing") {
    if (room.sponsor && !room.ticket) rows.push(["Sponsor", room.sponsor]);
    if (room.banner)
      rows.push(
        ["Banner", placements[room.banner.placement].label],
        ["Visibility", bannerTiming],
      );
  }
  return rows;
}

// Never return the raw room. It contains participant IDs, invoice details,
// track URLs and (for random stages) the result before the reveal.
function snapshot(room: Room, audience: boolean) {
  const stage = current(room);
  const effects = measuredEffects(room.effects);
  const menu = requestStage(room.scenario);
  const totals = stage.choices.map(() => 0);
  if (stage.mode === "vote")
    for (const index of Object.values(room.run.votes)) totals[index]++;
  return {
    handle: room.owner,
    roomId: room.id,
    scenario: room.scenario.name,
    status: room.status,
    mode: room.mode,
    ticket: !!room.ticket,
    replay: !!room.replay,
    requireObs: !!room.requireObs,
    ...((!audience || !room.hideAmount) && {
      amount: room.amount,
      goal: room.goal,
    }),
    // Audience ticket responses redact receipts even when a pledge is held.
    ...(room.mode !== "free" &&
      !(audience && room.ticket) && {
        reserved: room.receipts.length,
        held: room.receipts.filter((p) => p.status === "held").length,
        paid: room.receipts.filter((p) => p.status === "paid").length,
      }),
    ...(menu?.music &&
      room.mode !== "free" && {
        requiredStageId: menu.id,
        tracks: menu.music.tracks.map(({ id, title }) => ({ id, title })),
        trackId: room.trackId,
      }),
    ...(isDonation(room) && {
      ...(!audience && { messageTrial: !!room.messageTrial }),
      audioOutput:
        room.audioOutput ?? (room.status === "playing" ? "host" : null),
      obsAudio: room.obsAudio,
    }),
    stageId: stage.id,
    stage: stage.title,
    stageMode: stage.mode,
    deadline: room.deadline,
    score: room.run.score,
    outcome: room.run.outcome,
    ...(["host", "vote", "rally"].includes(stage.mode) && {
      prompt: stage.prompt,
      count: room.run.count,
      target: stage.target,
      choices: stage.choices.map(({ label, to }, index) => ({
        index,
        label,
        to,
        ...(stage.mode === "vote" && { votes: totals[index] }),
      })),
    }),
    ...(!audience && room.alertKind && { alertKind: room.alertKind }),
    ...(stage.video && { videoStopped: !!room.videoStopped }),
    ...(effects && { effects }),
    ...(stage.mode === "win" && {
      visibleMs: room.observedMs,
      obsMs: room.obsMs,
      musicMs: room.audioMs,
      streamingMs: room.streamMs,
      ...(room.mode !== "free" && { requiredMs: requiredMs(stage.seconds) }),
    }),
  };
}

function statusTool(audience: boolean) {
  return operation(channel, {
    role: audience ? "guest" : "owner",
    description: audience
      ? "Read the audience view of a channel, including roomId, stageId, choice indexes, vote totals and pledge options."
      : "Read the creator’s current round, including ready requests, roomId, stageId, funding and playback progress.",
    async review({ handle }, api) {
      const room = await load(api, handle, audience);
      const result = room
        ? snapshot(room, audience)
        : { handle, status: "idle" };
      return {
        title: audience ? "Share audience status" : "Share Host status",
        detail: room
          ? "Share the current scene, choices, scores, available funding details and playback progress with the assistant."
          : "Share that there is no round in this view.",
        facts: room ? facts(room, audience) : [],
        confirm: "Share status",
        run: async () => result,
      };
    },
  });
}

type Command = Pick<
  Action,
  "sponsor" | "trackId" | "banner" | "audioOutput" | "playVideo"
> & {
  action: Exclude<Action["action"], "frame" | "effect">;
  event?: Extract<Action["event"], { type: "choose" | "tap" }>;
};
function send(
  api: CallApi,
  room: Room & { owner: string },
  audience: boolean,
  command: Command,
) {
  const {
    id,
    owner,
    run: { stageId },
    deadline,
  } = room;
  return async () => {
    if (command.action !== "stop" && Date.now() >= deadline)
      throw Error("This scene has ended. Check the show again.");
    if (command.action === "start" && room.requireObs) await liveSignal(api);
    const updated = await api<Room | null>("action" + query(owner, audience), {
      id,
      stageId,
      actor: actor(),
      ...command,
    });
    // Audience projection hides a request immediately after a terminal choice.
    if (updated && (updated.id !== id || updated.owner !== owner))
      throw Error(
        "The response belongs to a different round. Check the show again.",
      );
    return updated
      ? snapshot(updated, audience)
      : { roomId: id, status: "off_air" };
  };
}

async function liveSignal(api: CallApi) {
  const source = await api<{ streaming: number }>("sources");
  if (!(source.streaming > 0))
    throw Error(
      "Start streaming from the active OBS source before starting this sponsor round.",
    );
}

function choose(audience: boolean) {
  return operation(choice, {
    role: audience ? "guest" : "owner",
    description: audience
      ? "Cast one audience vote from this tab on a live vote stage. Use live_status for the zero-based index."
      : "Make a choice on the current host stage. Use host_status for the zero-based index.",
    async review(input, api) {
      const room = await active(api, input, audience, "playing");
      const stage = current(room);
      const selected = stage.choices[input.index];
      if (stage.mode !== (audience ? "vote" : "host") || !selected)
        throw Error("That choice is unavailable in this scene.");
      const saved = viewer();
      if (audience && saved && Object.hasOwn(room.run.votes, saved))
        throw Error("This tab already voted in this scene.");
      const destination = room.scenario.stages.find(
        (s) => s.id === selected.to,
      );
      return {
        title: audience ? "Cast one vote" : "Choose the next scene",
        detail: stage.prompt,
        facts: [
          ...facts(room, audience),
          ["Choice", selected.label],
          [
            "Destination",
            destination
              ? `${destination.title} · ${destination.mode}`
              : selected.to,
          ],
          ...(selected.points
            ? [["Points", String(selected.points)] as [string, string]]
            : []),
        ],
        confirm: audience ? "Vote" : "Choose scene",
        run: send(api, room, audience, {
          action: "event",
          event: { type: "choose", index: input.index },
        }),
      };
    },
  });
}

const create = channel.extend({
  scenario: ScenarioSchema,
  mode: z.enum(["free", "sponsor", "crowd"]),
  amount: z
    .int()
    .min(0)
    .max(100)
    .optional()
    .describe("Test CKB per pledge. Required for sponsor and crowd."),
  goal: z
    .int()
    .min(0)
    .max(10)
    .optional()
    .describe("Number of pledges. Required for crowd. Sponsor takes one."),
  requireObs: z
    .boolean()
    .optional()
    .describe("Require live OBS coverage for a sponsor round."),
});
const fund = target.extend({
  amount: z
    .int()
    .min(1)
    .max(100)
    .describe("Exact test CKB per pledge shown by live_status."),
  sponsor: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[^<>\p{Cc}\u202A-\u202E\u2066-\u2069]+$/u)
    .optional(),
  banner: BannerSchema.optional(),
  trackId: TrackSchema.shape.id.optional(),
});
type Report = Pick<Room, "id" | "status"> & {
  name: string;
  channel: string | null;
};

export const liveOps = {
  live_status: statusTool(true),
  host_status: statusTool(false),
  create_round: operation(create, {
    role: "owner",
    description:
      "Open a validated scenario as a free, sponsor or crowd round without starting playback or reserving funds.",
    async review(input, api) {
      const {
        mode,
        scenario,
        amount = 0,
        goal = mode === "sponsor" ? 1 : 0,
        requireObs = false,
      } = input;
      if (new TextEncoder().encode(JSON.stringify(input)).length > 100 * 1024)
        throw Error("Keep the round under 100 KB.");
      const paid = mode !== "free";
      if (paid ? !amount || !goal : amount || goal)
        throw Error("Set the pledge amount and goal for a funded round only.");
      if (
        (requireObs && mode !== "sponsor") ||
        (mode === "sponsor" && goal !== 1)
      )
        throw Error(
          "A sponsor round takes one pledge. Only sponsors can require OBS.",
        );
      const check = preflight(scenario);
      const blocked = check.findings.find((f) =>
        f.blocks.includes(paid ? "paid" : "free"),
      );
      if (blocked) throw Error(blocked.fix);
      if (goal > check.launch.maxPledges)
        throw Error("A music request takes one pledge.");
      if (paid) await payments(api);
      const onStage = await load(api, input.handle, false);
      // An approved ticket awaiting its first pledge does not occupy the stage.
      if (
        onStage &&
        !["cancelled", "complete", "paid"].includes(onStage.status) &&
        !(
          onStage.ticket &&
          onStage.status === "funding" &&
          !onStage.receipts.length
        )
      )
        throw Error("Finish or stop the current round before opening another.");
      const body = {
        mode,
        scenario,
        amount,
        goal,
        ...(requireObs && { requireObs }),
      };
      return {
        title: "Create a round",
        detail: paid
          ? "Open funding for three minutes. Each backer confirms a separate hold on the shared Fiber devnet wallet. You approve playback later."
          : "Open a free round. Start it within three minutes.",
        facts: [
          ["Scenario", scenario.name],
          ["Description", scenario.description],
          [
            "Length",
            `${scenario.stages.length} scenes · up to ${check.longestSeconds}s`,
          ],
          ...funding(body),
        ],
        previewScenario: structuredClone(scenario),
        confirm: "Create round",
        next: host,
        async run() {
          const created = await api<Room>("rooms", body);
          if (created.owner !== input.handle)
            throw Error(
              "The signed-in channel changed. Check Host before trying again.",
            );
          return snapshot(created, false);
        },
      };
    },
  }),
  start_round: operation(
    target.extend({
      audioOutput: z.enum(["host", "obs"]).optional(),
      playVideo: z.boolean().optional(),
    }),
    {
      role: "owner",
      description:
        "Approve a ready round and start it. A viewer’s video request shows the alert alone unless you set playVideo to true. Enable the Video screen separately. OBS audio supports donations, trials and replays. Music and local alert audio need a gesture in Host.",
      async review(input, api) {
        const room = await active(api, input, false, "ready");
        const output = input.audioOutput ?? "host";
        const clip =
          room.alertKind === "video"
            ? room.scenario.stages.find((s) => s.video)?.video
            : undefined;
        if (input.playVideo !== undefined && !clip)
          throw Error("Choose playback only for a viewer’s video request.");
        if (output === "obs" && !isDonation(room))
          throw Error(
            "OBS audio is available only for donation messages, tests and replays.",
          );
        if (
          room.receipts.length !== room.goal ||
          room.receipts.some((p) => p.status !== "held")
        )
          throw Error("Wait for every pledge to be held.");
        const music = room.scenario.stages.some((s) => s.music);
        const local =
          output === "host" &&
          (room.ticket || room.replay) &&
          room.scenario.stages.some((s) => s.speak || cueHasSound(s));
        const rows = facts(room);
        if (clip)
          rows.push([
            "YouTube",
            input.playVideo
              ? "Play " + clip.youtube + " on Video screen"
              : "Alert only",
          ]);
        if (music || local) {
          const detail = music
            ? "Open Host, review the music source and press Start there to enable playback."
            : "Open Host and press Start there to enable sound in that tab.";
          return {
            title: "Finish starting in Host",
            detail: detail + " This confirmation leaves the round ready.",
            facts: rows,
            confirm: "Show Host link",
            next: host,
            run: async () => ({
              roomId: room.id,
              started: false,
              next: host,
              detail,
            }),
          };
        }
        if (room.requireObs) await liveSignal(api);
        if (output === "obs") {
          const sources = await api<{ active: number; streaming: number }>(
            "sources",
          );
          rows.push([
            "Audio",
            sources.active || sources.streaming
              ? "OBS browser source"
              : "No active OBS source detected. The message may play silently.",
          ]);
          const line = room.scenario.stages.find(
            (s) => s.speak && s.announcement,
          )?.announcement;
          if (line) rows.push(["Spoken on air", line.text]);
        }
        return {
          title: "Approve and start the show",
          detail:
            "Playback starts immediately. Keep Host or the overlay visible. Enable cameras and video screens separately.",
          facts: rows,
          previewScenario: structuredClone(room.scenario),
          image: room.banner && "/api/media/" + room.banner.asset,
          confirm: "Start show",
          next: host,
          run: send(api, room, false, {
            action: "start",
            audioOutput: output,
            ...(input.playVideo && { playVideo: true }),
          }),
        };
      },
    },
  ),
  stop_round: operation(target, {
    role: "owner",
    description:
      "Cancel the entire funding, ready or playing round and release outstanding holds.",
    async review(input, api) {
      const room = await active(api, input, false);
      return {
        title: "Stop this round",
        detail:
          room.mode === "free"
            ? "This ends the entire show."
            : "This ends the entire show and requests release of every hold.",
        facts: facts(room),
        confirm: "Stop round",
        run: send(api, room, false, { action: "stop" }),
      };
    },
  }),
  cut_clip: operation(atStage, {
    role: "owner",
    description:
      "Stop the current YouTube clip on all screens from the tab that started the round. The Fanfold scene continues.",
    async review(input, api) {
      const room = await active(api, input, false, "playing");
      const stage = current(room);
      const video = stage.video;
      if (
        !video ||
        room.videoStopped ||
        (video.end &&
          Date.now() >=
            room.deadline - (stage.seconds - video.end + video.start) * 1000)
      )
        throw Error("There is no active clip in this scene.");
      if (!viewer()) throw Error("Use the tab that started this show.");
      return {
        title: "Stop the clip",
        detail: "Stop this clip on all screens. The round continues.",
        facts: [...facts(room), ["YouTube clip", video.youtube]],
        confirm: "Stop clip",
        run: send(api, room, false, { action: "cut" }),
      };
    },
  }),
  mute_obs_audio: operation(atStage, {
    role: "owner",
    description:
      "Mute the current donation’s OBS audio from the tab that started it. The show continues.",
    async review(input, api) {
      const room = await active(api, input, false, "playing");
      const stage = current(room);
      if (
        room.audioOutput !== "obs" ||
        (room.obsAudio && !["preparing", "started"].includes(room.obsAudio)) ||
        (!cueHasSound(stage) && !(stage.speak && stage.announcement))
      )
        throw Error("This scene has no OBS audio to mute.");
      if (!viewer()) throw Error("Use the tab that started this message.");
      return {
        title: "Mute OBS audio",
        detail:
          "Silence this message in the OBS browser source. The card stays on screen.",
        facts: facts(room),
        confirm: "Mute message",
        run: send(api, room, false, { action: "mute" }),
      };
    },
  }),
  host_choice: choose(false),
  cast_vote: choose(true),
  rally_tap: operation(atStage, {
    role: "guest",
    description:
      "Contribute one confirmed audience tap to the current rally stage.",
    async review(input, api) {
      const room = await active(api, input, true, "playing");
      const stage = current(room);
      if (stage.mode !== "rally")
        throw Error("This scene does not accept taps.");
      return {
        title: "Add one tap",
        detail: stage.prompt,
        facts: [
          ...facts(room, true),
          ["Rally", `${room.run.count} of ${stage.target} taps`],
        ],
        confirm: "Tap once",
        run: send(api, room, true, { action: "event", event: { type: "tap" } }),
      };
    },
  }),
  fund_round: operation(fund, {
    role: "guest",
    description:
      "Reserve one shared devnet pledge for an open crowd or sponsor round. Sponsor needs a name and may add a studio banner. Choose trackId for a track menu. Excludes inbox requests.",
    async review(input, api) {
      const room = await active(api, input, true, "funding");
      if (room.ticket || room.mode === "free")
        throw Error("Use the original request page to confirm a request.");
      const { sponsor, banner, trackId } = input;
      if (input.amount !== room.amount)
        throw Error("Check the exact pledge amount in live_status.");
      if (room.mode === "sponsor" ? !sponsor : sponsor || banner)
        throw Error(
          "Only sponsor rounds accept a sponsor name and optional banner.",
        );
      const saved = viewer();
      if (
        room.receipts.length >= room.goal ||
        room.ownSponsorship ||
        (saved && room.receipts.some((r) => r.key === room.id + ":" + saved))
      )
        throw Error("A pledge is already reserved or the round is full.");
      const menu = requestStage(room.scenario);
      const track = menu?.music?.tracks.find((t) => t.id === trackId);
      if (menu ? !track : trackId)
        throw Error("Choose a track only from this round’s track menu.");
      await payments(api);
      const rows = facts(room, true);
      rows.push([
        "Your pledge",
        `${room.amount} test CKB · shared Fiber devnet wallet`,
      ]);
      if (sponsor) rows.push(["Sponsor name", sponsor]);
      const previewScenario = structuredClone(room.scenario);
      if (banner) {
        rows.push(
          ["Banner", placements[banner.placement].label + " · shown on a win"],
          ["Visibility", bannerTiming],
        );
        for (const stage of previewScenario.stages)
          if (stage.mode === "win") stage.banner = { ...banner };
      }
      if (menu && track)
        rows.push(
          ["Requested track", track.title],
          ["Required ending", menu.title],
        );
      if (room.scenario.stages.some((s) => s.mode === "win" && s.music))
        rows.push([
          "Music",
          "Music endings also require 75% audible playback.",
        ]);
      return {
        title: sponsor ? "Sponsor this round" : "Back this round",
        detail:
          "Reserve one test pledge. The host can reject it. Fiber settles only after a qualifying win and releases the hold otherwise.",
        facts: rows,
        image: banner && "/api/media/" + banner.asset,
        previewScenario,
        confirm: `Hold ${room.amount} test CKB`,
        next: {
          label: "Open round",
          href: `#${sponsor ? "sponsor" : "view"}/${input.handle}/${room.id}`,
        },
        run: send(api, room, true, {
          action: "fund",
          sponsor,
          banner,
          trackId,
        }),
      };
    },
  }),
  list_sponsorships: operation(channel, {
    role: "guest",
    description:
      "List completed sponsorships for this channel among this browser’s 30 latest reports. Use get_backed_round_report with handle and roomId for details.",
    async review({ handle }, api) {
      const sponsorships = (await api<Report[]>("sponsorships"))
        .filter((r) => r.channel === handle)
        .slice(0, 30)
        .map(({ id: roomId, name, status }) => ({
          roomId,
          name,
          status,
          channel: handle,
        }));
      return {
        title: "Share sponsor reports",
        detail:
          "Share the names, round IDs and outcomes of this channel’s finished shows backed from this browser.",
        facts: [["Reports", String(sponsorships.length)]],
        confirm: "Share reports",
        run: async () => ({ sponsorships }),
      };
    },
  }),
};
