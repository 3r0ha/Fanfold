// Calendar events start with the intro. Compare the room's actual start,
// never the first frame of the ad or the time the booking was created.
export function spotTiming(scheduledAt?: string, startedAt?: string) {
  if (!scheduledAt || !startedAt) return;
  const delta = Date.parse(startedAt) - Date.parse(scheduledAt);
  if (!Number.isFinite(delta)) return;
  const seconds = Math.round(Math.abs(delta) / 1000);
  if (!seconds) return "On time";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds / 3600) % 24;
  const minutes = Math.floor(seconds / 60) % 60;
  const duration = [
    days && days + "d",
    hours && hours + "h",
    minutes && minutes + "m",
    seconds % 60 && (seconds % 60) + "s",
  ]
    .filter(Boolean)
    .join(" ");
  return duration + (delta < 0 ? " early" : " late");
}
