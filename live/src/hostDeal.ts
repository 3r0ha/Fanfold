import type { Role, Room } from "../shared/contract.ts";
import type { Deal, PartnerBoard } from "../shared/partners.ts";
import { receiptClockOffset } from "./receiptProgress.ts";
import { spotTiming } from "./spotTiming.ts";

type SpotRoom = Pick<
  Room,
  | "owner"
  | "ticket"
  | "mode"
  | "sponsor"
  | "replay"
  | "alertKind"
  | "donation"
  | "messageTrial"
>;

export function spotHost(room: SpotRoom, role: Role, handle?: string) {
  if (
    role !== "host" ||
    !handle ||
    handle === "demo" ||
    handle !== room.owner ||
    !room.ticket ||
    room.replay ||
    room.alertKind ||
    room.donation ||
    room.messageTrial
  )
    return;
  // Free spots carry a sponsor name. Paid spots may still be awaiting a hold.
  if (room.mode === "sponsor" || (room.mode === "free" && room.sponsor))
    return handle;
}

type SpotBoard = Pick<PartnerBoard, "actor"> & {
  deals: Pick<
    Deal,
    "id" | "creator" | "status" | "ticket" | "scheduledAt" | "witnessFeed"
  >[];
};

export function matchingSpot(board: SpotBoard, owner: string, roomId: string) {
  if (board.actor !== owner || !roomId) return;
  const deal = board.deals.find(
    ({ id, creator, status, ticket }) =>
      creator === owner &&
      status === "started" &&
      ticket?.roomId === roomId &&
      ticket.id === id &&
      ticket.handle === owner &&
      ticket.input.kind === "sponsor" &&
      !ticket.trial,
  );
  if (!deal) return;
  const at = Date.parse(deal.scheduledAt ?? "");
  return {
    id: deal.id,
    scheduledAt: Number.isFinite(at) ? deal.scheduledAt : undefined,
    ...(deal.ticket?.input.requireWitness && {
      witnessFeed: deal.witnessFeed ?? "unknown",
    }),
  };
}

export function earlyStart(
  at: string | undefined,
  status: Room["status"],
  now: number,
) {
  // Match the sponsor receipt, which rounds the actual start to a second.
  if (status === "ready" && at && Date.parse(at) - now >= 500)
    return spotTiming(at, new Date(now).toISOString());
}

export async function loadHostDeal(
  owner: string,
  roomId: string,
  signal: AbortSignal,
) {
  if (signal.aborted) return;
  // Spots without an operator feed have no poll. Retry the read once so a
  // transient failure doesn't silently remove the early-start warning.
  try {
    return await readHostDeal(owner, roomId, signal);
  } catch {
    if (signal.aborted) return;
    return readHostDeal(owner, roomId, signal);
  }
}

async function readHostDeal(
  owner: string,
  roomId: string,
  signal: AbortSignal,
) {
  const requestedAt = Date.now();
  const response = await fetch("/api/partners", {
    credentials: "same-origin",
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
  });
  if (response.status === 408 || response.status >= 500)
    throw new Error("Couldn’t load the spot schedule.");
  if (!response.ok) return;
  const offset = receiptClockOffset(response.headers.get("date"), Date.now());
  const board: PartnerBoard = await response.json();
  const spot = matchingSpot(board, owner, roomId);
  if (!spot || signal.aborted) return;
  return {
    ...spot,
    owner,
    roomId,
    offset,
    ...(spot.witnessFeed && { requestedAt }),
  };
}
