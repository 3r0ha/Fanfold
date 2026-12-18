import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import type { Channel } from "../shared/channel.ts";
import {
  partnerPrice,
  type PartnerBoard,
  type PartnerResult,
  type PartnerCommand,
  type Deal,
  type Campaign,
  type Creator,
} from "../shared/partners.ts";
import { placements } from "../shared/banner.ts";
import type { AudienceMatch } from "../shared/audience.ts";

export type BoardProps = { board: PartnerBoard; now: number };
export type ActionProps = BoardProps & {
  channel: Channel;
  busy: boolean;
  submit: (command: PartnerCommand) => Promise<PartnerResult>;
};
const date = new Intl.DateTimeFormat("en-GB", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
export const deadline = (brief: Campaign) => (
  <time dateTime={brief.endsAt} title={brief.endsAt}>
    {date.format(new Date(brief.endsAt))}
  </time>
);
export const open = (c: Campaign, now: number) =>
  !c.closed && Date.parse(c.endsAt) > now && c.remaining > 0;
export const vacancy = (c: Campaign, now: number) =>
  c.closed
    ? "Closed"
    : Date.parse(c.endsAt) <= now
      ? "Ended"
      : !c.remaining
        ? "Fully booked"
        : c.slots === 1
          ? "1 spot"
          : c.remaining + " of " + c.slots + " spots open";
export const routeFor = (d: Deal) => "#partners/deal/" + d.id;
export function login(path: string) {
  return (
    <div className="pm-actions">
      <a className="pm-primary" href={"#account/" + path}>
        Create account <ArrowRight size={16} />
      </a>
      <a href={"#account/login/" + path} className="pm-link">
        Sign in
      </a>
    </div>
  );
}

export function DirectoryHeading({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <header className="pm-heading">
      <h1>{title}</h1>
      <div className="pm-actions">{children}</div>
    </header>
  );
}
export function Match({ fit }: { fit?: AudienceMatch }) {
  if (!fit) return null;
  const { unknown, matches, misses } = fit;
  if (!unknown.length && !matches.length && !misses.length) return null;
  return (
    <div className="pm-fit">
      {matches.length > 0 && (
        <span>
          <b>Matches</b> {matches.join(", ")}
        </span>
      )}
      {misses.length > 0 && (
        <span>
          <b>Differs</b> {misses.join(", ")}
        </span>
      )}
      {unknown.length > 0 && (
        <span>
          <b>Unknown</b> {unknown.join(", ")}
        </span>
      )}
    </div>
  );
}
export function Rate({ value }: { value: Campaign | Creator }) {
  return (
    <span className="pm-rate">
      <strong>{partnerPrice(value.amount)}</strong>
      <span>
        {value.seconds}s{" "}
        {"brand" in value
          ? value.banner
            ? placements[value.banner.placement].label.toLowerCase()
            : "text spot"
          : "per spot"}
      </span>
    </span>
  );
}
