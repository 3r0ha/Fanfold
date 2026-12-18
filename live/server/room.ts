import { requiredMs } from "../shared/playback.ts";
import { effectIssue } from "../shared/effectRules.ts";
import { existingGuest, guestHash } from "./guest.ts";
import { Handle, stageBusyNotice, type Ticket } from "../shared/channel.ts";
import { current as account } from "./accounts.ts";
import { randomInt, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { TransactionSql } from "postgres";
import { z } from "zod";
import { sql } from "./db.ts";
import {
  isDonation,
  type Action,
  type EffectKind,
  type Room,
} from "../shared/contract.ts";
import { BannerSchema, type Banner } from "../shared/banner.ts";
import { requestStage } from "../shared/music.ts";
import { cueHasSound } from "../shared/alertCue.ts";
import { verifyMedia } from "./media.ts";
import {
  EventSchema,
  cancelMediaHint,
  hasCancelMedia,
  initial,
  step,
  validateScenario,
  type Event,
  type Scenario,
  type Stage,
} from "../shared/scenario.ts";
import { isPudge } from "./fiberNetwork.ts";
import { decide, initPay, receipts, reserve, tickPay } from "./pay.ts";
import { partnerPayments, sandboxEnabled } from "./partnerSandbox.ts";

const selectOwner = z.object({
  channel: Handle.optional(),
  audience: z.literal("1").optional(),
});
const waitMs = 180_000;
const maxFrameGap = 800;
const maxFrameSources = 16;
const request = z.strictObject({
  scenario: z.unknown(),
  mode: z.enum(["free", "sponsor", "crowd"]),
  amount: z.int().min(0).max(100),
  goal: z.int().min(0).max(10),
  requireObs: z.boolean().optional(),
});
const source = z.strictObject({
  id: z.uuid(),
  actor: z.uuid().toLowerCase(),
  stageId: z.string().min(1).max(24),
});
const roomCommand = source.extend({
  action: z.enum(["cut", "fund", "start", "stop", "event", "frame", "mute"]),
  audioOutput: z.enum(["host", "obs"]).optional(),
  playVideo: z.boolean().optional(),
  event: EventSchema.optional(),
  trackId: z.string().min(1).max(64).optional(),
  banner: BannerSchema.optional(),
  positionMs: z.number().nonnegative().optional(),
  obs: z.enum(["active", "streaming"]).optional(),
  sponsor: z
    .string()
    .trim()
    .max(40)
    .regex(/^[^<>\p{Cc}\u202A-\u202E\u2066-\u2069]*$/u)
    .optional(),
});
const action = z.union([
  roomCommand,
  source.extend({
    action: z.literal("effect"),
    effect: z.enum(["mask", "wheel"]),
  }),
]);
const obsAudio = source.extend({
  state: z.enum(["claim", "started", "ended", "stopped", "error"]),
});

function invalid(message: string): never {
  throw Object.assign(new Error(message), { statusCode: 400 });
}

function sameBanner(a?: Banner, b?: Banner) {
  return a?.asset === b?.asset && a?.placement === b?.placement;
}

// Keep the checked image available through the same commit that reserves
// the pledge. An approved ticket can wait several minutes before funding.
async function checkBanner(tx: TransactionSql, banner: Banner) {
  const [image] = await tx`SELECT 1 FROM ff_media
    WHERE id=${banner.asset} AND mime='image/png' FOR SHARE`;
  if (!image) invalid("Choose a banner image available in this studio.");
}

// Choose the sector once on entry. Its midpoint cannot round into a
// neighbouring sector when the result travels through JSON and PostgreSQL.
function draw(stage: Scenario["stages"][number]) {
  const n = stage.choices.length;
  return (randomInt(n) + 0.5) / n;
}

function create(body: unknown, sandboxSpot = false): Room {
  const parsed = request.safeParse(body);
  if (!parsed.success) invalid("Check the funding mode, amount and goal.");
  const { mode, amount, goal, requireObs } = parsed.data;
  if (requireObs && mode !== "sponsor")
    invalid("Only a sponsor round can require OBS streaming.");
  if (
    mode !== "free" &&
    process.env.FANFOLD_PAYMENTS === "off" &&
    !(mode === "sponsor" && sandboxSpot)
  )
    invalid("Fiber payments are disabled on this server.");
  if (mode !== "free" && !amount) invalid("Choose 1–100 test CKB per pledge.");
  if (mode === "crowd" && !goal) invalid("Choose 1–10 pledges.");
  if (mode === "sponsor" && goal !== 1)
    invalid("A sponsor round requires one pledge.");
  let scenario: Scenario;
  try {
    scenario = validateScenario(parsed.data.scenario);
  } catch (error) {
    if (error instanceof z.ZodError) invalid(error.issues[0].message);
    invalid(error instanceof Error ? error.message : "Invalid scenario.");
  }
  if (scenario.stages.some(hasCancelMedia)) invalid(cancelMediaHint);
  if (mode !== "free")
    for (const stage of scenario.stages) {
      const issue = effectIssue(stage);
      if (issue) invalid(issue);
    }
  if (mode !== "free" && goal !== 1 && requestStage(scenario))
    invalid("A music request requires one backer to choose the track.");
  const first = scenario.stages[0];
  return {
    id: randomUUID(),
    scenario,
    sponsor: "",
    mode,
    amount: mode === "free" ? 0 : amount,
    goal: mode === "free" ? 0 : goal,
    status: mode === "free" ? "ready" : "funding",
    run: initial(scenario),
    deadline: Date.now() + waitMs,
    receipts: [],
    reason: "",
    observedMs: 0,
    obsMs: 0,
    streamMs: 0,
    ...(requireObs && { requireObs }),
    ...(mode === "free" && first.mode === "random" && { draw: draw(first) }),
    ...(first.mode === "win" && first.music && { audioMs: 0 }),
  };
}

type Interval = [from: number, to: number];
type ObsClock = {
  sources: Record<string, { at: number; streaming: boolean }>;
  active: Interval[];
  streaming: Interval[];
};
type EffectClock = {
  sources: Record<string, { at: number }>;
  visible: Interval[];
  lastAt: number;
};
type Snapshot = {
  room: Room;
  sandboxSponsor?: string;
  replayOf?: string;
  approvedSponsor?: string;
  sponsorBrowser?: string;
  lastFrame: number;
  frameClock?: {
    sources: Record<string, { at: number }>;
    visible: Interval[];
  };
  playbackActor?: string;
  obsAudioActor?: string;
  lastAudio?: { at: number; position: number };
  obsClock?: ObsClock;
  effectClocks?: Partial<Record<EffectKind, EffectClock>>;
  witnessClock?: { at: number; matched: boolean };
  startedAt?: number;
  firstVisibleAt?: number;
  settlingAt?: number;
  closedAt?: number;
  playUntil: number;
};
const finished = (r: Room) =>
  ["paid", "complete", "cancelled"].includes(r.status);
function stage(r: Room) {
  const current = r.scenario.stages.find((s) => s.id === r.run.stageId);
  if (!current) throw Error("The current stage is missing.");
  return current;
}
const funded = (r: Room) =>
  r.receipts.length === r.goal && r.receipts.every((p) => p.status === "held");

// An approval fixes the scenario, amount and viewer deadline. Only a
// confirmed ticket takes the stage. A standalone round is always exclusive.
const maxWaiting = 40;
const awaitingViewer = (r: Room) =>
  r.ticket && r.status === "funding" && !r.receipts.length;
const occupied = (r: Room) => !finished(r) && !awaitingViewer(r);
const ownerKey = sql`COALESCE(state #>> '{room,owner}','')`;
const unfinished = sql`state #>> '{room,status}' NOT IN ('paid','complete','cancelled')`;
const waiting = sql`(state #>> '{room,status}' = 'funding'
  AND state #> '{room,ticket}' IS NOT DISTINCT FROM 'true'::jsonb
  AND state #> '{room,receipts}' = '[]'::jsonb)`;
// Keep normal Fiber receipts on the stage briefly. After this grace period
// the original room remains pending and is reconciled independently by ID.
const settlementGraceMs = 10_000;
export const onStage = () => sql`(state #>> '{room,status}' <> 'settling'
  OR state->>'settlingAt' IS NULL
  OR (state->>'settlingAt')::bigint > ${Date.now() - settlementGraceMs})`;
// The receipt may advertise availability. Only the locked check at funding
// time authorizes a hold, using precisely the same definition of occupancy.
export const stageOccupied = (owner: string | typeof ownerKey) =>
  sql`EXISTS (SELECT 1 FROM ff_rooms WHERE ${ownerKey}=${owner}
    AND ${unfinished} AND NOT ${waiting} AND ${onStage()})`;
// Prefer the occupied stage, then the newest outstanding approval. A paid
// request may finish after a younger free one, so use completion order last.
const stageOrder = sql`(CASE WHEN NOT (${unfinished}) THEN 2 WHEN ${waiting} THEN 1 ELSE 0 END),
  ((state->>'closedAt')::bigint) DESC NULLS LAST, seq DESC`;
const stageQuery = (owner: string) =>
  sql`WHERE ${ownerKey}=${owner} AND ${onStage()}
    AND (${unfinished} OR COALESCE((state->>'closedAt')::bigint,0) >= COALESCE((
      SELECT max((state->>'settlingAt')::bigint) + ${settlementGraceMs} FROM ff_rooms
      WHERE ${ownerKey}=${owner} AND ${unfinished} AND state #>> '{room,status}'='settling'
    ),0))
    ORDER BY ${stageOrder} LIMIT 1`;

// Serialize writers across server processes, including the first INSERT when
// the channel has no row yet. Payment decisions and room changes commit together.
async function channel(
  owner: string,
  fn: (tx: TransactionSql, state: Snapshot | null) => Promise<Snapshot | null>,
  roomId?: string,
) {
  return sql.begin((tx) => inChannel(tx, owner, fn, roomId));
}
async function inChannel(
  tx: TransactionSql,
  owner: string,
  fn: (tx: TransactionSql, state: Snapshot | null) => Promise<Snapshot | null>,
  roomId?: string,
) {
  await tx`SELECT pg_advisory_xact_lock(486255,hashtext(${owner}))`;
  const query = roomId
    ? tx`WHERE id=${roomId} AND ${ownerKey}=${owner}`
    : stageQuery(owner);
  const [row] = await tx<
    { state: Snapshot }[]
  >`SELECT state FROM ff_rooms ${query}`;
  const current = row?.state ?? null;
  const before = JSON.stringify(current);
  const next = await fn(tx, current);
  // Persist the start only once, including snapshots from before this field
  // existed. A worker restart or a changed receipt must not reset the grace.
  if (next?.room.status === "settling") next.settlingAt ??= Date.now();
  if (next && JSON.stringify(next) !== before) {
    // A delayed receipt must never displace a newer show on the host screen.
    if (finished(next.room)) {
      const now = Date.now();
      next.closedAt =
        next.settlingAt === undefined
          ? now
          : Math.min(now, next.settlingAt + settlementGraceMs - 1);
    }
    await tx`INSERT INTO ff_rooms(id,state) VALUES(${next.room.id},${tx.json(next)})
        ON CONFLICT (id) DO UPDATE SET state = excluded.state
        WHERE ff_rooms.state IS DISTINCT FROM excluded.state`;
  }
  return next?.room ?? null;
}

// Only the trusted local video reader calls these functions. Client frame
// reports never carry a match, timestamp or amount of independently seen time.
const witnessTime = sql`floor(extract(epoch FROM clock_timestamp()) * 1000)::float8`;

function liveBanner(state: Snapshot, at: number) {
  const r = state.room;
  if (
    !r.ticket ||
    r.mode !== "sponsor" ||
    !r.requireWitness ||
    !r.requireObs ||
    !r.banner ||
    !funded(r) ||
    r.status !== "playing" ||
    r.run.outcome !== "active" ||
    at >= state.playUntil ||
    at >= r.deadline
  )
    return null;
  const current = stage(r);
  if (
    current.mode !== "win" ||
    !sameBanner(current.banner, r.banner) ||
    at < r.deadline - current.seconds * 1000
  )
    return null;
  return r.banner;
}

export async function witnessTarget(owner: string) {
  const rows = await sql<{ state: Snapshot; at: number }[]>`
    SELECT state, ${witnessTime} AS at FROM ff_rooms
    WHERE ${ownerKey}=${owner} AND ${unfinished} AND state #>> '{room,status}' = 'playing'
      AND state #> '{room,requireWitness}' = 'true'::jsonb LIMIT 2`;
  if (rows.length !== 1) return null;
  const [row] = rows;
  const banner = liveBanner(row.state, row.at);
  if (!banner) return null;
  const { id, deadline } = row.state.room;
  return { roomId: id, ...banner, deadline };
}

// One call per new frame, including negative matches. Assign a database time
// before waiting for the channel lock. Re-check the active spot under the
// same lock as start, stop and settlement. No frame data is stored.
export async function observeBanner(
  roomId: string,
  asset: string,
  match: boolean,
): Promise<void> {
  const received = performance.now();
  await sql.begin(async (tx) => {
    const [sample] = await tx<{ owner: string; at: number }[]>`
      SELECT ${ownerKey} AS owner, ${witnessTime} AS at FROM ff_rooms
      WHERE id=${roomId} AND state #> '{room,requireWitness}' = 'true'::jsonb`;
    if (!sample) return;
    await inChannel(
      tx,
      sample.owner,
      async (db, state) => {
        if (!state || state.room.id !== roomId) return state;
        const { at } = sample;
        const banner = liveBanner(state, at);
        if (!banner) return state;
        const [{ now }] = await db<
          { now: number }[]
        >`SELECT ${witnessTime} AS now`;
        if (!liveBanner(state, now)) return state;
        const previous = state.witnessClock;
        const matched =
          match === true &&
          asset === banner.asset &&
          now >= at &&
          now - at <= maxFrameGap &&
          performance.now() - received <= maxFrameGap;
        // The timestamp also deduplicates concurrent samples. A miss breaks
        // the interval even if it races a positive result in the same tick.
        if (previous && at <= previous.at) {
          if (!matched) previous.matched = false;
          return state;
        }
        if (matched && previous?.matched && at - previous.at <= maxFrameGap)
          state.room.witnessMs =
            (state.room.witnessMs ?? 0) + (at - previous.at);
        state.witnessClock = { at, matched };
        return state;
      },
      roomId,
    );
  });
}

// Paid approvals may wait alongside an existing show. Free requests and
// rehearsals go directly to Ready, so they still need the stage immediately.
export async function openTicketRoom(
  tx: TransactionSql,
  scenario: Scenario,
  ticket: Ticket,
  showAmount = true,
  sponsor?: string,
): Promise<Room> {
  const amount = ticket.trial ? 0 : ticket.input.amount;
  const mode = !amount
    ? "free"
    : ticket.input.kind === "sponsor"
      ? "sponsor"
      : "crowd";
  const sandboxSpot =
    mode === "sponsor" &&
    sponsor !== undefined &&
    sandboxEnabled() &&
    partnerPayments(sponsor, ticket.handle);
  const room = create(
    { scenario, amount, mode, goal: amount ? 1 : 0 },
    sandboxSpot,
  );
  if (sandboxSpot && amount > 0 && isPudge) room.fiberNetwork = "pudge";
  room.owner = ticket.handle;
  room.ticket = true;
  // Pin the funding source at approval. Restarting with a different default
  // must never turn an external request into a shared-node transfer.
  if (amount > 0 && process.env.FANFOLD_VIEWER_PAYER === "external")
    room.externalPayer = true;
  if (ticket.input.kind === "message") {
    if (ticket.trial) room.messageTrial = true;
    else room.donation = true;
  }
  if (!showAmount) room.hideAmount = true;
  const { banner, kind, name } = ticket.input;
  if (kind === "video" || kind === "mask") room.alertKind = kind;
  if (ticket.input.requireObs) {
    if (kind !== "sponsor")
      invalid("Only a sponsor request can require OBS streaming.");
    room.requireObs = true;
  }
  if (ticket.input.requireWitness) {
    if (mode !== "sponsor" || !room.requireObs || !banner)
      invalid("Independent verification needs a paid banner and live OBS.");
    room.requireWitness = true;
    room.witnessMs = 0;
  }
  if (
    (banner && kind !== "sponsor") ||
    room.scenario.stages.some(
      (s) => s.mode === "win" && !sameBanner(s.banner, banner),
    )
  )
    invalid("The banner must match the approved sponsor request.");
  if (banner) room.banner = banner;
  if (kind === "sponsor" && mode === "free") room.sponsor = name;
  if (ticket.trial)
    room.scenario.name = `Test · ${room.scenario.name}`.slice(0, 48);
  await verifyMedia(room.scenario, tx);
  await inChannel(tx, ticket.handle, async (db, state) => {
    if (amount) {
      const [limit] =
        await db`SELECT 1 FROM ff_rooms WHERE ${ownerKey}=${ticket.handle}
        AND ${unfinished} AND ${waiting} OFFSET ${maxWaiting - 1} LIMIT 1`;
      if (limit)
        invalid("40 requests are awaiting confirmation. Try again shortly.");
    } else if (state && occupied(state.room))
      invalid("Finish the current show before accepting another request.");
    room.deadline = Date.now() + waitMs;
    return {
      room,
      lastFrame: 0,
      playUntil: 0,
      ...(mode === "sponsor" && { approvedSponsor: name }),
      ...(sandboxSpot && { sandboxSponsor: sponsor }),
    };
  });
  return room;
}

// Use only the approved scene. A replay has its own lifecycle, no ticket
// and no pledges. Keep the link to the original room out of the public API.
export async function openReplayRoom(
  tx: TransactionSql,
  owner: string,
  sourceId: string,
): Promise<Room> {
  const replay = await inChannel(tx, owner, async (db, state) => {
    if (state && occupied(state.room)) {
      if (state.replayOf === sourceId) return state;
      throw Object.assign(
        Error("Finish or stop the current show before replaying."),
        {
          statusCode: 409,
        },
      );
    }
    const [original] = await db<{ scenario: Scenario }[]>`
      SELECT state #> '{room,scenario}' AS scenario FROM ff_rooms
      WHERE id=${sourceId} AND ${ownerKey}=${owner}
        AND state #> '{room,ticket}' = 'true'::jsonb
        AND state #>> '{room,status}' IN ('paid','complete')
        AND state #>> '{room,run,outcome}'='win'`;
    if (!original)
      throw Object.assign(Error("Only completed messages can be replayed."), {
        statusCode: 409,
      });
    const { scenario } = original;
    scenario.name =
      `Replay · ${scenario.name.replace(/^Message · /, "")}`.slice(0, 48);
    for (const stage of scenario.stages) {
      stage.title = `Replay · ${stage.title}`.slice(0, 52);
      // The tab sits above the circular end of the card. Leave the original
      // name, amount and their typography untouched, even for long names.
      // The creator's backdrop can have its own lines and text. The
      // foreground ribbon is the last line followed by the sender credit.
      const ribbon = stage.layers.findLastIndex((l) => l.kind === "line");
      const fill = stage.layers[ribbon]?.color;
      const ink = stage.layers[ribbon + 1]?.color;
      // Adjustable alerts may occupy either edge and have no ribbon. The
      // final fitted line belongs to the message, even over custom artwork.
      const lastLine = stage.layers.findLast((l) => l.kind === "text");
      const custom = lastLine?.fit ? lastLine : undefined;
      if (!custom && fill && ink && stage.layers.length <= 21) {
        stage.layers.push(
          { kind: "box", x: 14, y: 49, size: 8, color: fill },
          { kind: "box", x: 20, y: 49, size: 8, color: fill },
          {
            kind: "text",
            x: 17,
            y: 49,
            size: 2.85,
            color: ink,
            text: "Replay",
            weight: 800,
            stroke: 0,
          },
        );
      } else {
        stage.layers.push({
          kind: "text",
          x: custom?.x ?? 17,
          y: custom ? (custom.y > 55 ? 7 : 93) : 47,
          size: 2.85,
          color: "#ffffff",
          outline: "#171623",
          text: "Replay",
          weight: 800,
          stroke: 14,
        });
      }
    }
    const room = create({ scenario, mode: "free", amount: 0, goal: 0 });
    room.owner = owner;
    room.replay = true;
    await verifyMedia(room.scenario, db);
    return { room, replayOf: sourceId, lastFrame: 0, playUntil: 0 };
  });
  if (!replay) invalid("The replay is unavailable.");
  return replay;
}

export async function fundTicketRoom(
  tx: TransactionSql,
  ticket: Ticket,
): Promise<Room> {
  const room = await inChannel(
    tx,
    ticket.handle,
    async (db, state) => {
      if (
        !state?.room.ticket ||
        !ticket.roomId ||
        state.room.id !== ticket.roomId ||
        state.room.owner !== ticket.handle ||
        state.room.amount !== ticket.input.amount
      )
        invalid("This request is no longer on stage.");
      const current = state.room;
      if (
        (current.mode === "sponsor") !== (ticket.input.kind === "sponsor") ||
        !!current.requireObs !== !!ticket.input.requireObs ||
        !!current.requireWitness !== !!ticket.input.requireWitness ||
        (state.approvedSponsor !== undefined &&
          state.approvedSponsor !== ticket.input.name) ||
        !sameBanner(current.banner, ticket.input.banner) ||
        current.scenario.stages.some(
          (s) => s.mode === "win" && !sameBanner(s.banner, current.banner),
        )
      )
        invalid("The sponsor request changed after approval.");
      if (current.receipts.length) return state;
      if (!awaitingViewer(current) || Date.now() >= current.deadline)
        throw Object.assign(Error("The confirmation window has closed."), {
          statusCode: 409,
        });
      // This check and reserve() run under the same channel lock. If a
      // different viewer won the race, leave this approval untouched.
      const [{ busy }] =
        await db`SELECT ${stageOccupied(ticket.handle)} AS busy`;
      if (busy)
        throw Object.assign(Error(stageBusyNotice), { statusCode: 409 });
      await apply(db, state, {
        action: "fund",
        id: current.id,
        stageId: current.run.stageId,
        actor: randomUUID(),
        ...(current.mode === "sponsor" && { sponsor: ticket.input.name }),
      });
      return state;
    },
    ticket.roomId,
  );
  if (!room) invalid("The request has ended.");
  return room;
}

// The caller holds the same ticket row lock as /fund. The channel lock also
// serializes withdrawal with host actions, timeouts and the next reservation.
export async function withdrawTicketRoom(tx: TransactionSql, ticket: Ticket) {
  await inChannel(
    tx,
    ticket.handle,
    async (db, state) => {
      const room = state?.room;
      if (
        ticket.trial ||
        ticket.fundingRequested ||
        !room?.ticket ||
        room.id !== ticket.roomId ||
        room.owner !== ticket.handle ||
        room.mode === "free" ||
        room.amount !== ticket.input.amount ||
        room.status !== "funding" ||
        room.receipts.length ||
        (await receipts(room.id, db)).length ||
        Date.now() >= room.deadline
      ) {
        throw Object.assign(Error("This request can no longer be withdrawn."), {
          statusCode: 409,
        });
      }
      await cancel(
        db,
        room,
        "The viewer withdrew before confirming the pledge.",
      );
      return state;
    },
    ticket.roomId,
  );
}

async function cancel(tx: TransactionSql, r: Room, reason: string) {
  if (r.obsAudio === "preparing" || r.obsAudio === "started")
    r.obsAudio = "stopped";
  r.reason = reason;
  r.run.outcome = "cancel";
  if (stage(r).mode !== "cancel") r.deadline = 0;
  for (const p of r.receipts) await decide(p.key, "cancel", tx);
  r.status = r.receipts.every((p) => p.status === "cancelled")
    ? "cancelled"
    : "settling";
}

function effectKinds(current: Stage) {
  const kinds: EffectKind[] = [];
  if (current.mask) kinds.push("mask");
  if (current.mode === "random") kinds.push("wheel");
  return kinds;
}

// Scenarios cannot revisit a stage. Record only the path actually played,
// including explicit zeroes if an expected output never reported a frame.
function enterEffects(state: Snapshot, current: Stage) {
  delete state.effectClocks;
  const r = state.room;
  if (r.mode === "free") return;
  for (const kind of effectKinds(current)) {
    r.effects ??= [];
    r.effects.push({
      stageId: current.id,
      kind,
      requiredMs: requiredMs(current.seconds),
      observedMs: 0,
    });
  }
}

async function advance(
  tx: TransactionSql,
  state: Snapshot,
  event: Event,
  actor: string,
  now: number,
) {
  const r = state.room;
  const previous = stage(r);
  const roll = previous.mode === "random" ? (r.draw ?? draw(previous)) : 0;
  const next = step(r.scenario, r.run, event, actor, roll);
  // An individual tap or vote need not finish its scene. Check the effect
  // before entering another scene, including a timed win with no transition.
  if (
    r.mode !== "free" &&
    (previous.id !== next.stageId || next.outcome !== "active")
  ) {
    for (const kind of effectKinds(previous)) {
      const reading = r.effects?.find(
        (e) => e.stageId === previous.id && e.kind === kind,
      );
      if (!reading || reading.observedMs < requiredMs(previous.seconds))
        return cancel(
          tx,
          r,
          `The ${kind} was visible for less than 75% of “${previous.title}”.`,
        );
    }
  }
  r.run = next;
  const current = stage(r);
  if (previous.id !== current.id) {
    enterEffects(state, current);
    delete r.videoStopped;
    if (r.obsAudio !== "muted") delete r.obsAudio;
    r.deadline = now + current.seconds * 1000;
    if (current.mode === "random") r.draw = draw(current);
    else delete r.draw;
    if (current.mode === "win" && current.music) r.audioMs = 0;
  }
  if (r.run.outcome === "cancel") return cancel(tx, r, current.prompt);
  if (r.run.outcome !== "win") return;
  // A claim without a playback acknowledgment expired with its scene.
  if (r.obsAudio === "preparing") r.obsAudio = "error";
  if (r.obsAudio === "started") r.obsAudio = "stopped";
  if (r.mode === "free") {
    r.status = "complete";
    return;
  }
  const requested = requestStage(r.scenario);
  if (requested && (requested.id !== current.id || !r.trackId))
    return cancel(tx, r, "The winning scene did not play the requested track.");
  if (r.requireObs && (r.streamMs ?? 0) < requiredMs(current.seconds))
    return cancel(
      tx,
      r,
      "The active OBS source reported live streaming for less than 75% of the winning scene.",
    );
  if (
    r.requireWitness &&
    (!r.requireObs ||
      !r.banner ||
      !sameBanner(r.banner, current.banner) ||
      (r.witnessMs ?? 0) < requiredMs(current.seconds))
  )
    return cancel(
      tx,
      r,
      "The independent video check could not confirm the banner for 75% of the spot.",
    );
  if (r.observedMs < requiredMs(current.seconds))
    return cancel(
      tx,
      r,
      "The winning scene was visible for less than 75% of its duration.",
    );
  if (current.music && (r.audioMs ?? 0) < requiredMs(current.seconds))
    return cancel(
      tx,
      r,
      "Music playback covered less than 75% of the winning scene.",
    );
  try {
    // A hold can expire between reading the receipts and recording the last
    // decision. Undo the whole batch before releasing any remaining holds.
    await tx.savepoint(async (batch) => {
      for (const p of r.receipts) await decide(p.key, "settle", batch);
    });
  } catch (error) {
    if (
      !(error instanceof Error) ||
      error.message !== "Fanfold payment decision unavailable"
    )
      throw error;
    return cancel(tx, r, "A pledge expired before settlement.");
  }
  r.status = "settling";
}

// Only adjacent samples from the starting tab establish audio playback.
// The position clock excludes decode delays and muted frames. Independent
// visual frames from OBS can neither increase nor reset this clock.
function observeAudio(
  state: Snapshot,
  a: Action,
  now: number,
  elapsed: number,
) {
  if (a.actor !== state.playbackActor) return;
  const previous = state.lastAudio;
  const position =
    a.positionMs === undefined ? undefined : Math.floor(a.positionMs);
  if (position === undefined || position > elapsed + 150) {
    delete state.lastAudio;
    return;
  }
  if (previous) {
    const wall = now - previous.at;
    const played = position - previous.position;
    // Allow browser scheduling jitter, never credit seeking or buffering.
    if (wall > 0 && wall <= maxFrameGap && played > 0 && played <= wall + 150)
      state.room.audioMs = (state.room.audioMs ?? 0) + Math.min(wall, played);
  }
  state.lastAudio = {
    at: now,
    position: Math.max(previous?.position ?? 0, position),
  };
}

// A late sample can bridge two shorter intervals from other sources. Keep
// just the disjoint intervals a future sample could overlap, in time order.
// The channel lock and monotone server timestamps let us merge from the end.
function addInterval(intervals: Interval[], from: number, now: number) {
  while (intervals.length && intervals[0][1] <= now - maxFrameGap)
    intervals.shift();
  let added = now - from;
  while (intervals.length && intervals[intervals.length - 1][1] >= from) {
    const [start, end] = intervals.pop()!;
    added -= end - Math.max(start, from);
    from = Math.min(start, from);
  }
  intervals.push([from, now]);
  return added;
}

// Count adjacent samples of a single source, never the gap between sources.
function recordSource<T extends { at: number }>(
  sources: Record<string, T>,
  actor: string,
  sample: T,
) {
  for (const [id, previous] of Object.entries(sources))
    if (sample.at - previous.at > maxFrameGap) delete sources[id];
  const previous = sources[actor];
  if (!previous && Object.keys(sources).length >= maxFrameSources) return;
  sources[actor] = sample;
  if (previous && sample.at > previous.at) return previous;
}

function observeFrame(state: Snapshot, a: Action, now: number) {
  // Older snapshots only recorded lastFrame. Keep their earned milliseconds
  // but start fresh source intervals because the last actor is unknown.
  state.frameClock ??= { sources: {}, visible: [] };
  const { sources, visible } = state.frameClock;
  const previous = recordSource(sources, a.actor, { at: now });
  if (!previous) return;
  // Only a pair of reports earns time. A slower source can subsequently
  // extend coverage backwards. Leave older un-timestamped coverage unknown.
  if (
    state.room.observedMs === 0 ||
    (state.firstVisibleAt !== undefined && previous.at < state.firstVisibleAt)
  )
    state.firstVisibleAt = previous.at;
  state.room.observedMs += addInterval(visible, previous.at, now);
}

// Each output earns its own visible time. A second window can cover a
// missed interval, but cannot double-count time or bridge another actor's gap.
function observeEffect(state: Snapshot, a: Action, now: number) {
  const kind = a.effect;
  if (!kind) invalid("Choose the effect shown on this screen.");
  const reading = state.room.effects?.find(
    (e) => e.stageId === a.stageId && e.kind === kind,
  );
  if (!reading) invalid("This stage is not measuring that effect.");
  state.effectClocks ??= {};
  state.effectClocks[kind] ??= {
    sources: {},
    visible: [],
    lastAt: 0,
  };
  const clock = state.effectClocks[kind];
  if (now < clock.lastAt) return;
  clock.lastAt = now;
  const previous = recordSource(clock.sources, a.actor, { at: now });
  if (previous)
    reading.observedMs += addInterval(clock.visible, previous.at, now);
}

// These are client reports, not authenticated broadcast or audience evidence.
function observeObs(state: Snapshot, a: Action, now: number) {
  if (!a.obs) {
    if (state.obsClock) delete state.obsClock.sources[a.actor];
    return;
  }
  state.obsClock ??= { sources: {}, active: [], streaming: [] };
  const { sources, active, streaming: live } = state.obsClock;
  const streaming = a.obs === "streaming";
  const previous = recordSource(sources, a.actor, { at: now, streaming });
  if (previous) {
    const room = state.room;
    room.obsMs = (room.obsMs ?? 0) + addInterval(active, previous.at, now);
    if (streaming && previous.streaming)
      room.streamMs =
        (room.streamMs ?? 0) + addInterval(live, previous.at, now);
  }
}

async function apply(
  tx: TransactionSql,
  state: Snapshot,
  a: Action,
  receivedAt = Date.now(),
) {
  const r = state.room;
  if (a.audioOutput !== undefined && a.action !== "start")
    invalid("Choose the donation audio output when starting the show.");
  if (
    a.playVideo !== undefined &&
    (a.action !== "start" || r.alertKind !== "video")
  )
    invalid("Choose playback when starting a viewer's video request.");
  if (
    a.obs &&
    (a.action !== "frame" ||
      a.positionMs !== undefined ||
      a.actor === state.playbackActor)
  )
    invalid("Only an overlay frame can report OBS activity.");
  if (
    (a.sponsor !== undefined || a.banner) &&
    (a.action !== "fund" || r.mode !== "sponsor")
  )
    invalid("Sponsor details are only accepted with a sponsor pledge.");
  if (a.banner && r.ticket)
    invalid("Only the approved banner can appear in this request.");
  if (r.id !== a.id || finished(r) || r.status === "settling")
    invalid("This round is closed.");
  if (r.mode !== "free") r.receipts = await receipts(r.id, tx);
  // A stage change while the host presses Stop must not defeat cancellation.
  if (a.action === "stop") return cancel(tx, r, "The host stopped the round.");
  if (sandboxBlocked(state))
    invalid("This placement is unavailable. Stop the round to cancel.");
  const now = Date.now();
  if (a.stageId !== r.run.stageId || now >= r.deadline)
    invalid("This stage has ended.");
  if (a.action === "fund") {
    if (r.status !== "funding") invalid("Funding is closed.");
    const key = `${r.id}:${r.mode === "sponsor" ? "sponsor" : a.actor}`;
    const requested = requestStage(r.scenario);
    if (requested) {
      if (
        !a.trackId ||
        !requested.music?.tracks.some((track) => track.id === a.trackId)
      )
        invalid("Choose one of the tracks on the host's list.");
      if (r.trackId && a.trackId !== r.trackId)
        invalid("The track is already reserved.");
      r.trackId = a.trackId;
    } else if (a.trackId) invalid("This round does not accept music requests.");
    if (r.receipts.some((p) => p.key === key)) {
      if (
        r.mode === "sponsor" &&
        (a.sponsor !== r.sponsor ||
          (!r.ticket && !sameBanner(r.banner, a.banner)))
      )
        invalid("This sponsor spot is already reserved.");
      return;
    }
    if (r.receipts.length >= r.goal) invalid("All pledges are reserved.");
    if (r.mode === "sponsor") {
      if (!a.sponsor) invalid("Enter a sponsor name.");
      const banner = r.ticket ? r.banner : a.banner;
      if (banner) {
        await checkBanner(tx, banner);
        if (Date.now() >= r.deadline) invalid("Funding is closed.");
        r.banner = banner;
        for (const stage of r.scenario.stages)
          if (stage.mode === "win") stage.banner = banner;
      }
      r.sponsor = a.sponsor;
    }
    await reserve(
      key,
      r.amount,
      tx,
      r.owner,
      !!r.ticket && !!r.externalPayer,
      state.sandboxSponsor,
    );
    r.receipts = await receipts(r.id, tx);
    return;
  }
  if (!funded(r)) invalid("Wait for all pledges to be held.");
  if (a.action === "start") {
    if (r.status !== "ready") invalid("This round is not ready.");
    if (a.audioOutput === "obs" && !isDonation(r))
      invalid("OBS audio is available only for approved messages.");
    if (a.audioOutput) r.audioOutput = a.audioOutput;
    // The host can accept the donation without sending a viewer-supplied
    // link to an armed Video screen. Keep the original in the private inbox.
    if (r.alertKind === "video") {
      r.videoChoice = a.playVideo ? "with-clip" : "alert-only";
      if (!a.playVideo)
        for (const scene of r.scenario.stages) delete scene.video;
    }
    r.status = "playing";
    const first = stage(r);
    if (first.mode === "random") r.draw ??= draw(first);
    enterEffects(state, first);
    r.deadline = now + first.seconds * 1000;
    state.startedAt = now;
    state.playUntil = now + 700_000;
    state.playbackActor = a.actor;
    return;
  }
  if (r.status !== "playing" || now >= state.playUntil)
    invalid("This round is not playing.");
  if (a.action === "mute") {
    if (r.audioOutput !== "obs" || a.actor !== state.playbackActor)
      invalid("Mute OBS audio from the tab that started this message.");
    r.obsAudio = "muted";
    return;
  }
  if (a.action === "cut") {
    if (!stage(r).video || a.actor !== state.playbackActor)
      invalid("Stop the clip from the tab that started this show.");
    r.videoStopped = true;
    return;
  }
  if (a.action === "frame" || a.action === "effect") {
    const current = stage(r);
    if (a.action === "frame" && current.mode !== "win")
      invalid("The winning scene is not playing.");
    // Measure server arrivals, never the time spent waiting for the channel
    // lock or the database. Discard out-of-order and stale samples.
    const elapsed = receivedAt - (r.deadline - current.seconds * 1000);
    if (elapsed < 0 || receivedAt > now || now - receivedAt > maxFrameGap)
      return;
    if (a.action === "effect") return observeEffect(state, a, receivedAt);
    if (receivedAt < state.lastFrame) return;
    state.lastFrame = receivedAt;
    if (current.music) observeAudio(state, a, receivedAt, elapsed);
    observeObs(state, a, receivedAt);
    observeFrame(state, a, receivedAt);
    return;
  }
  if (a.event?.type !== "choose" && a.event?.type !== "tap")
    invalid("Choose an option or tap.");
  const current = stage(r);
  if (
    a.event.type === "tap"
      ? current.mode !== "rally"
      : !["host", "vote"].includes(current.mode) ||
        !current.choices[a.event.index]
  )
    invalid("That input is unavailable in this stage.");
  await advance(tx, state, a.event, a.actor, now);
}

// A restart must not promote a pending viewer/shared-node room into a sandbox
// payment, or take an approved sandbox booking out of its original scope.
function sandboxBlocked({ room: r, sandboxSponsor }: Snapshot) {
  if (r.mode === "free") return false;
  if ((r.fiberNetwork === "pudge") !== isPudge) return true;
  if (!sandboxEnabled()) return sandboxSponsor !== undefined;
  return !(
    r.ticket &&
    r.externalPayer &&
    r.mode === "sponsor" &&
    r.owner &&
    sandboxSponsor &&
    partnerPayments(sandboxSponsor, r.owner)
  );
}

async function refresh(tx: TransactionSql, state: Snapshot) {
  const r = state.room;
  if (r.mode !== "free") r.receipts = await receipts(r.id, tx);
  const now = Date.now();
  if (r.status === "settling") {
    if (
      !r.receipts.every((p) => p.status === "paid" || p.status === "cancelled")
    )
      return;
    const paid = r.receipts.filter((p) => p.status === "paid").length;
    if (paid === 0) {
      r.status = "cancelled";
      r.reason ||= "The holds expired before Fiber could settle.";
    } else if (paid === r.goal) {
      r.status = "paid";
    } else {
      // The decisions are atomic in PostgreSQL, separate invoices on Fiber.
      r.status = "complete";
      r.reason = `Fiber settled ${paid} of ${r.goal} pledges. The other holds were cancelled.`;
    }
    return;
  }
  if (
    r.receipts.some((p) => p.status === "cancelled" || p.status === "error") ||
    (r.status !== "funding" && !funded(r))
  )
    return cancel(tx, r, "A pledge could not be held.");
  if (r.status === "funding" || r.status === "ready") {
    if (now >= r.deadline)
      return cancel(
        tx,
        r,
        r.status === "ready"
          ? "The round was not started in time."
          : "Funding timed out.",
      );
    if (r.status === "funding" && funded(r) && !sandboxBlocked(state)) {
      r.status = "ready";
      r.deadline = now + waitMs;
    }
    return;
  }
  if (now >= state.playUntil && r.deadline > state.playUntil)
    return cancel(tx, r, "The round exceeded its time limit.");
  if (sandboxBlocked(state))
    return cancel(tx, r, "This placement is no longer authorized.");
  if (now >= r.deadline)
    await advance(tx, state, { type: "timeout" }, "server", now);
}

let pumping: Promise<void> | undefined;
let nextPoll = 0;
export async function tickRooms() {
  // Refresh by ID, even after another show takes the stage. Recheck the
  // current state under the channel lock in case an approval changed since
  // this poll. Each transaction can make progress independently.
  const running = await sql<{ owner: string; id: string }[]>`
   SELECT ${ownerKey} AS owner, id FROM ff_rooms
   WHERE ${unfinished} AND (NOT ${waiting} OR (state #>> '{room,deadline}')::bigint <= ${Date.now()})
   ORDER BY (state #>> '{room,status}' = 'settling'), seq`;
  const updates = await Promise.allSettled(
    running.map(({ owner, id }) =>
      sql.begin((tx) =>
        inChannel(
          tx,
          owner,
          async (db, state) => {
            if (state && !finished(state.room)) await refresh(db, state);
            return state;
          },
          id,
        ),
      ),
    ),
  );
  for (const result of updates)
    if (result.status === "rejected")
      console.error("Channel refresh failed", result.reason?.name);
  const active = updates.some(
    (result) =>
      result.status === "fulfilled" &&
      result.value &&
      !finished(result.value) &&
      result.value.receipts.length > 0,
  );
  if (
    (process.env.FANFOLD_PAYMENTS !== "off" || sandboxEnabled()) &&
    !pumping &&
    (active || Date.now() >= nextPoll)
  ) {
    nextPoll = Date.now() + 1000;
    pumping = tickPay()
      .catch(() =>
        console.warn("Fanfold payment reconciliation failed. Retrying."),
      )
      .finally(() => {
        pumping = undefined;
      });
  }
}

// Do not expose a donor's review frame, unconfirmed request or payment
// receipt outside the studio. Project only after the transaction commits.
function broadcast(room: Room | null, owner: boolean) {
  if (!room || owner || (!room.ticket && !room.replay)) return room;
  if (room.status !== "playing") return null;
  const { externalPayer: _payer, ...publicRoom } = room;
  return {
    ...publicRoom,
    amount: room.hideAmount ? 0 : room.amount,
    receipts: [],
  };
}

export async function registerRooms(app: FastifyInstance) {
  await initPay();
  app.addHook("onClose", async () => {
    await pumping;
  });
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(486255)`;
    await tx`CREATE TABLE IF NOT EXISTS ff_rooms (
      seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      id uuid NOT NULL UNIQUE,
      state jsonb NOT NULL
    )`;
    await tx`CREATE INDEX IF NOT EXISTS ff_channel_rounds ON ff_rooms((COALESCE(state #>> '{room,owner}','')),seq DESC)`;
    await tx`CREATE INDEX IF NOT EXISTS ff_active_rounds ON ff_rooms(seq) WHERE state #>> '{room,status}' NOT IN ('paid','complete','cancelled')`;
    await tx`CREATE INDEX IF NOT EXISTS ff_stage_order ON ff_rooms((${ownerKey}),${stageOrder})`;
  });
  await sql`CREATE INDEX IF NOT EXISTS ff_sponsor_reports ON ff_rooms((state->>'sponsorBrowser'),seq DESC) WHERE state ? 'sponsorBrowser'`;
  app.get("/api/sponsorships", async (req) => {
    const browser = existingGuest(req);
    if (!browser) return [];
    return sql`SELECT id, state #>> '{room,scenario,name}' AS name, state #>> '{room,status}' AS status,
        state #>> '{room,owner}' AS channel
      FROM ff_rooms WHERE state ? 'sponsorBrowser' AND state->>'sponsorBrowser'=${browser}
      AND state #>> '{room,status}' IN ('cancelled','paid','complete')
      ORDER BY seq DESC LIMIT 30`;
  });
  app.get("/api/room", async (req, reply) => {
    const { channel: owner = "", audience } = selectOwner.parse(req.query);

    const [result] = await sql<
      { room: Room; started: boolean; browser: string | null }[]
    >`SELECT state->'room' AS room, (state->>'playUntil')::bigint > 0 AS started, state->>'sponsorBrowser' AS browser
       FROM ff_rooms ${stageQuery(owner)}`;
    const room = result?.room;
    if (room?.ticket || room?.replay) {
      const privateView =
        !audience && !!owner && (await account(req))?.handle === owner;
      return reply.type("application/json").send(broadcast(room, privateView));
    }
    if (room && result.browser && result.browser === existingGuest(req))
      room.ownSponsorship = true;
    // Ticket content was approved in the inbox. In a standalone channel
    // the owner first approves a sponsor spot by starting the show.
    if (
      owner &&
      room?.sponsor &&
      !room.ticket &&
      !room.ownSponsorship &&
      !result.started &&
      (await account(req))?.handle !== owner
    ) {
      room.sponsor = "";
      delete room.banner;
      for (const stage of room.scenario.stages) delete stage.banner;
    }
    return reply.type("application/json").send(room ?? null);
  });
  app.post("/api/rooms", async (req) => {
    const room = create(req.body);
    if (room.scenario.stages.some((s) => s.banner))
      invalid("Attach the banner when placing a sponsor pledge.");
    const user = await account(req);
    if (user) room.owner = user.handle;
    await verifyMedia(room.scenario);
    return channel(room.owner ?? "", async (_tx, state) => {
      if (state && occupied(state.room))
        invalid("Finish or stop the current round first.");
      return { room, lastFrame: 0, playUntil: 0 };
    });
  });
  // Only one browser source can start a given cue, even across OBS reloads.
  // These are self-reports. They never contribute to playback or payment time.
  app.post("/api/obs-audio", { bodyLimit: 512 }, async (req) => {
    const { channel: owner } = selectOwner.parse(req.query);
    const parsed = obsAudio.safeParse(req.body);
    if (!owner || !parsed.success) invalid("Check the OBS audio report.");
    const report = parsed.data;
    let accepted = false;
    await channel(owner, async (_tx, state) => {
      if (!state) return null;
      const r = state.room;
      if (
        r.id !== report.id ||
        r.run.stageId !== report.stageId ||
        r.status !== "playing" ||
        r.audioOutput !== "obs" ||
        r.obsAudio === "muted" ||
        report.actor === state.playbackActor ||
        Date.now() >= r.deadline
      )
        return null;
      if (report.state === "claim") {
        // A slow response can be lost after this transaction commits. Only
        // the original attempt may recover while it is still preparing.
        if (
          r.obsAudio === "preparing" &&
          state.obsAudioActor === report.actor
        ) {
          accepted = true;
          return state;
        }
        const current = stage(r);
        if (
          r.obsAudio ||
          (!cueHasSound(current) && !(current.speak && current.announcement))
        )
          return null;
        state.obsAudioActor = report.actor;
        r.obsAudio = "preparing";
      } else {
        if (
          report.actor !== state.obsAudioActor ||
          (r.obsAudio !== "preparing" && r.obsAudio !== "started")
        )
          return null;
        r.obsAudio = report.state;
      }
      accepted = true;
      return state;
    });
    return { accepted };
  });
  app.post("/api/action", async (req, reply) => {
    const receivedAt = Date.now();
    const parsed = action.safeParse(req.body);
    if (!parsed.success)
      invalid("Check the action, participant ID and sponsor name.");
    const owner = selectOwner.parse(req.query).channel ?? "";
    const command = parsed.data.action;
    const report = command === "frame" || command === "effect";
    const creator =
      owner && !report && command !== "fund" ? await account(req) : null;
    // A frame already identifies the playing round. Keep the owner lock
    // and validate the stage under it without ranking the channel history.
    const updated = await channel(
      owner,
      async (tx, state) => {
        if (!state) invalid("There is no current round.");
        if (state.room.ticket && command === "fund")
          invalid("Confirm this request on the original viewer page.");
        if (
          owner &&
          !report &&
          command !== "fund" &&
          !(command === "event" && stage(state.room).mode !== "host")
        ) {
          if (creator?.handle !== owner)
            throw Object.assign(
              Error("Sign in as the creator to control this channel."),
              { statusCode: 403 },
            );
        }
        const sponsoring =
          command === "fund" &&
          state.room.mode === "sponsor" &&
          !state.room.ticket;
        if (
          sponsoring &&
          state.sponsorBrowser &&
          state.sponsorBrowser !== existingGuest(req)
        )
          invalid("Another sponsor reserved this show.");
        await apply(tx, state, parsed.data, receivedAt);
        if (sponsoring && !state.sponsorBrowser)
          state.sponsorBrowser = guestHash(req, reply);
        return state;
      },
      report ? parsed.data.id : undefined,
    );
    if (report && req.headers.prefer === "return=minimal")
      return reply.code(204).send();
    const audience = selectOwner.parse(req.query).audience;
    return reply
      .type("application/json")
      .send(broadcast(updated, !audience && creator?.handle === owner));
  });
}
