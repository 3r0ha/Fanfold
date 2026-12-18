import type { Ticket } from "../shared/channel.ts";

const measurement =
  "Host or the browser overlay reports visible time. These readings cannot verify audience reach or confirm what viewers saw.";

function timestamp(iso?: string) {
  if (!iso || !Number.isFinite(Date.parse(iso))) return;
  return new Date(iso).toISOString();
}

function validDuration(value: number, seconds: number) {
  return Number.isSafeInteger(value) && value >= 0 && value <= seconds * 1000;
}

export function freeSpotResult(ticket: Ticket) {
  const { input, roomStatus, report } = ticket;
  if (
    ticket.status !== "accepted" ||
    input.kind !== "sponsor" ||
    input.amount !== 0 ||
    ticket.trial ||
    (roomStatus !== "complete" && roomStatus !== "cancelled")
  )
    return null;

  const cancelled = roomStatus === "cancelled";
  if (
    !report ||
    !Number.isSafeInteger(report.seconds) ||
    report.seconds <= 0 ||
    report.seconds !== ticket.seconds ||
    !validDuration(report.observedMs, report.seconds)
  )
    return {
      title: cancelled ? "Booking cancelled" : "Spot ended",
      data: null,
    };

  // Free rooms can finish with zero observed frames. Preserve that distinction
  // and whitelist only measurements. Notes, identifiers and creative stay local.
  const { seconds, observedMs, streamMs } = report;
  return {
    title: cancelled
      ? "Booking cancelled"
      : observedMs === 0
        ? "No visible time recorded"
        : "Spot finished",
    data: {
      placement: "free",
      status: roomStatus,
      startedAt: timestamp(report.startedAt),
      firstVisibleAt: observedMs ? timestamp(report.firstVisibleAt) : undefined,
      seconds,
      observedMs,
      ...(streamMs !== undefined &&
        validDuration(streamMs, seconds) && { streamMs }),
      measurement,
    },
  };
}
