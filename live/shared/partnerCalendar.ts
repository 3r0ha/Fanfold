import { agenda, type DeskRow } from "./partnerDesk.ts";
import { PARTNER_CUE_SECONDS } from "./partners.ts";

const crlf = "\r\n";
const utf8 = new TextEncoder();

// RFC 5545 §3.1 counts octets, including the space on continuation lines.
// Iterating by Unicode code point keeps a multibyte character on one line.
function fold(line: string) {
  let output = "";
  let width = 0;
  for (const char of line) {
    const bytes = char.charCodeAt(0) < 128 ? 1 : utf8.encode(char).length;
    if (width + bytes > 75) {
      output += crlf + " ";
      width = 1;
    }
    output += char;
    width += bytes;
  }
  return output;
}

function text(value: string) {
  return value
    .replace(/[\\;,]/g, "\\$&")
    .replace(/\r\n?|\n|\u2028|\u2029/g, "\\n")
    .replace(/\p{Cc}/gu, " ");
}

function utc(time: number) {
  return new Date(time).toISOString().replace(/[-:]|\.\d{3}/g, "");
}

// Snapshot of the confirmed agenda. No attendees, invitations, private
// messages, offer history or payment instructions leave the deal page.
export function partnerCalendar(rows: DeskRow[], origin: string): string {
  const site = URL.parse(origin);
  if (!site || !["http:", "https:"].includes(site.protocol)) return "";
  const planned = agenda(rows);
  if (!planned.length) return "";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Fanfold//Partnerships//EN",
    "CALSCALE:GREGORIAN",
  ];
  for (const { deal, campaign, scheduled } of planned) {
    const id = encodeURIComponent(deal.id);
    const url = `${site.origin}/#partners/deal/${id}`;
    const duration = PARTNER_CUE_SECONDS + campaign.seconds;
    const description = [
      `${campaign.brand} · ${PARTNER_CUE_SECONDS}s intro followed by a ${campaign.seconds}s ad.`,
      "The creator starts the spot manually in Fanfold Host.",
      url,
    ];
    lines.push(
      "BEGIN:VEVENT",
      `UID:fanfold-${id}@${site.hostname}`,
      `SEQUENCE:${deal.revision}`,
      `DTSTAMP:${utc(Date.parse(deal.updatedAt))}`,
      `DTSTART:${utc(scheduled)}`,
      `DTEND:${utc(scheduled + duration * 1000)}`,
      "STATUS:CONFIRMED",
      "CLASS:PRIVATE",
      `SUMMARY:${text(campaign.title)} · @${text(deal.creator)}`,
      `DESCRIPTION:${text(description.join("\n"))}`,
      `URL:${url}`,
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join(crlf) + crlf;
}
