import { ArrowUpRight } from "lucide-react";
import { useEffect, useState } from "react";
import type { Role, Room } from "../shared/contract.ts";
import { earlyStart, loadHostDeal, spotHost } from "./hostDeal.ts";
import { FeedNotice } from "./FeedNotice";

type Booking = Awaited<ReturnType<typeof loadHostDeal>>;

// Keep this on ControlRoom, above the controls that remount for each scene.
export function useHostSpot(
  room: Room,
  role: Role,
  handle: string | undefined,
  now: number,
) {
  const owner = spotHost(room, role, handle);
  const roomId = room.id;
  const before = room.status === "ready" || room.status === "funding";
  const monitor = before && !!room.requireWitness;
  const [booking, setBooking] = useState<Booking>();
  const [unavailable, setUnavailable] = useState<string>();
  useEffect(() => {
    if (!owner) return;
    const controller = new AbortController();
    let running = false;
    async function refresh() {
      if (!owner || running || controller.signal.aborted) return;
      running = true;
      try {
        const result = await loadHostDeal(owner, roomId, controller.signal);
        if (!controller.signal.aborted) {
          setBooking(result);
          setUnavailable(undefined);
        }
      } catch {
        // Keep the schedule during a transient outage. The feed reading
        // expires independently and can never block manual playback.
        if (!controller.signal.aborted) setUnavailable(roomId);
      } finally {
        running = false;
      }
    }
    void refresh();
    const poll = () => {
      if (!document.hidden) void refresh();
    };
    const timer = monitor ? window.setInterval(poll, 1800) : undefined;
    if (monitor) document.addEventListener("visibilitychange", poll);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [owner, roomId, monitor]);

  if (!owner || room.status === "playing") return;
  if (booking?.owner !== owner || booking.roomId !== roomId) {
    if (room.status === "ready" && unavailable === roomId)
      return (
        <>
          {monitor && <FeedNotice feed={undefined} />}
          <p role="status" className="ff-room-note">
            Couldn’t load the schedule. Confirm the start time with your sponsor
            before playing the spot.
          </p>
        </>
      );
    return monitor ? <FeedNotice feed={undefined} /> : undefined;
  }
  const { scheduledAt, offset, id } = booking;
  const at = scheduledAt && before ? Date.parse(scheduledAt) : undefined;
  const early = earlyStart(scheduledAt, room.status, now + offset);
  return (
    <>
      {monitor && (
        <FeedNotice
          feed={booking.witnessFeed}
          requestedAt={booking.requestedAt}
        />
      )}
      {at !== undefined && (
        <div className="ff-room-slot">
          <strong>Scheduled start</strong>{" "}
          <time dateTime={scheduledAt} title={scheduledAt}>
            {new Date(at).toLocaleString("en-GB", {
              day: "numeric",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
              second: at % 60000 ? "2-digit" : undefined,
              timeZoneName: "longOffset",
            })}
          </time>
          {early && (
            <p className="ff-room-note">
              Starting now would be <strong>{early}</strong>. Check with your
              sponsor first.
            </p>
          )}
        </div>
      )}
      <a
        className="btn"
        href={`#partners/deal/${encodeURIComponent(id)}`}
        target="_blank"
        rel="noopener"
      >
        {before ? "Review deal" : "Back to deal"}{" "}
        <ArrowUpRight size={16} aria-hidden />
      </a>
    </>
  );
}
