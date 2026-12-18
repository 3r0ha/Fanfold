import type { Deal } from "../shared/partners.ts";

const minute = 60_000;

export function localMinute(ms: number) {
  const date = new Date(ms);
  return new Date(ms - date.getTimezoneOffset() * minute)
    .toISOString()
    .slice(0, 16);
}

// A datetime-local field has no offset. Around a clock change, one wall
// time may represent two different instants, or no instant at all.
export function localChoices(value: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return [];
  const wall = Date.parse(value + "Z");
  if (!Number.isFinite(wall)) return [];
  const day = 24 * 60 * minute;
  const offsets = [wall - day, wall, wall + day].map((ms) =>
    new Date(ms).getTimezoneOffset(),
  );
  return [...new Set(offsets)]
    .map((offset) => wall + offset * minute)
    .filter((ms) => localMinute(ms) === value)
    .sort((a, b) => a - b)
    .map((ms) => new Date(ms).toISOString());
}

export function timeIssue(
  at: string,
  now: number,
  endsAt: string,
  deal: Pick<Deal, "scheduledAt" | "proposedTime">,
) {
  const ms = Date.parse(at);
  if (!Number.isFinite(ms)) return "Choose a valid date and time.";
  if (ms <= now) return "Choose a future time.";
  if (ms >= Date.parse(endsAt)) return "Choose a time before the deadline.";
  if (deal.scheduledAt && ms === Date.parse(deal.scheduledAt))
    return "That time is already agreed.";
  if (deal.proposedTime && ms === Date.parse(deal.proposedTime.at))
    return "That time is already proposed.";
  return "";
}

// Use the original UTC instants for the picker. Two identical local start
// times on a clock-change day may represent different streams.
export function streamTimes(
  availability: string[],
  now: number,
  endsAt: string,
  deal: Pick<Deal, "scheduledAt" | "proposedTime">,
) {
  return [...new Set(availability)]
    .filter((iso) => !timeIssue(iso, now, endsAt, deal))
    .sort((a, b) => Date.parse(a) - Date.parse(b));
}
