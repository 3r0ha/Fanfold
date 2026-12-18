import { useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  ChevronDown,
  Download,
  Plus,
} from "lucide-react";
import { partnerCalendar } from "../shared/partnerCalendar.ts";
import {
  agenda,
  deskBalance,
  deskRows,
  matchesFilter,
  type DeskFilter,
  type DeskRole,
  type DeskRow,
} from "../shared/partnerDesk.ts";
import {
  partnerPrice,
  priceOf,
  type Campaign,
  type Deal,
} from "../shared/partners.ts";
import { matchAudience } from "../shared/audience.ts";
import { briefAudience } from "./briefApplication.ts";
import {
  DirectoryHeading,
  Match,
  open,
  routeFor,
  vacancy,
  type BoardProps,
} from "./PartnerComponents";
import { PlaybackReport } from "./Sponsor";
import { spotReview } from "../shared/spotReview.ts";
import { ReviewedSpot, playbackLabels } from "./SpotChecks";
import "./partner-desk.css";

type View = "deals" | "plan" | "briefs";
const filters: Record<DeskFilter, string> = {
  all: "All deals",
  needs: "Needs me",
  unread: "Unread",
  active: "In progress",
  reports: "Playback reports",
  closed: "Closed",
};
const local = new Intl.DateTimeFormat().resolvedOptions().timeZone;
const timeFormat = (timeZone: string, seconds = false) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    second: seconds ? "2-digit" : undefined,
    timeZoneName: "shortOffset",
  });
const clock = (timeZone: string) => ({
  date: new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
  }),
  time: timeFormat(timeZone),
  exact: timeFormat(timeZone, true),
});
type Clock = ReturnType<typeof clock>;
const localClock = clock(local);
const utcClock = clock("UTC");

function When({
  at,
  zone,
  short,
  seconds,
}: {
  at: number;
  zone: Clock;
  short?: boolean;
  seconds?: boolean;
}) {
  const iso = new Date(at).toISOString();
  return (
    <time dateTime={iso} title={iso}>
      {!short && `${zone.date.format(at)} · `}
      {(seconds ? zone.exact : zone.time).format(at)}
    </time>
  );
}

function Balance({ rows }: { rows: DeskRow[] }) {
  const groups = groupRows(
    rows.filter((r) => priceOf(r.deal).amount > 0),
    (row) => (row.campaign.fiberNetwork === "pudge" ? "Pudge" : "Devnet"),
  );
  return (
    <>
      {Array.from(groups, ([label, entries]) => {
        const { agreed, held, paid } = deskBalance(entries);
        if (!agreed) return null;
        return (
          <dl
            key={label}
            className="pdk-balance"
            aria-label={label + " test payments"}
          >
            <div>
              <dt>{label} · Agreed</dt>
              <dd>{agreed} test CKB</dd>
            </div>
            <div>
              <dt>On hold</dt>
              <dd>{held} test CKB</dd>
            </div>
            <div>
              <dt>Paid</dt>
              <dd>{paid} test CKB</dd>
            </div>
          </dl>
        );
      })}
    </>
  );
}

function Report({ row }: { row: DeskRow }) {
  const [expanded, setExpanded] = useState(false);
  const ticket = row.deal.ticket;
  if (!row.report || !ticket?.report) return null;
  const review = spotReview(row.deal, row.campaign);
  if (!review) return null;
  const { seconds, observedMs, streamMs } = ticket.report;
  const download =
    row.role === "sponsor" &&
    ticket.input.amount > 0 &&
    !ticket.trial &&
    (ticket.roomStatus === "paid" || ticket.roomStatus === "cancelled");
  return (
    <details
      className="pdk-report"
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary>
        {review.playback === "free"
          ? `Playback report · ${observedMs / 1000}s of ${seconds}s visible`
          : playbackLabels[review.playback]}
      </summary>
      {expanded &&
        (review.playback !== "free" ? (
          <>
            <ReviewedSpot review={review} />
            {download && <PlaybackReport ticket={ticket} />}
          </>
        ) : (
          <p>
            The browser reported {observedMs / 1000}s of visible time.
            {streamMs !== undefined &&
              ` OBS reported ${streamMs / 1000}s of streaming.`}{" "}
            These readings can’t confirm audience reach.
          </p>
        ))}
    </details>
  );
}

function Timing({
  row,
  zone,
  plan,
}: {
  row: DeskRow;
  zone: Clock;
  plan?: boolean;
}) {
  const played = row.deal.ticket?.report?.startedAt;
  if (row.closed && played && Number.isFinite(Date.parse(played)))
    return (
      <span>
        Started <When at={Date.parse(played)} zone={zone} seconds />
      </span>
    );
  if (row.closed)
    return (
      <span>
        Updated <When at={Date.parse(row.deal.updatedAt)} zone={zone} />
      </span>
    );
  return (
    <>
      {row.scheduled !== undefined && (
        <span>
          {!plan && row.deal.status === "negotiating" && "Agreed time · "}
          {!plan &&
            row.deal.status !== "negotiating" &&
            row.label !== "Scheduled" &&
            "Scheduled "}
          <When
            at={row.scheduled}
            zone={zone}
            short={plan}
            seconds={row.scheduled % 60000 !== 0}
          />
        </span>
      )}
      {row.proposed !== undefined && (
        <span>
          Proposed{" "}
          <When
            at={row.proposed}
            zone={zone}
            seconds={row.proposed % 60000 !== 0}
          />
        </span>
      )}
      {row.deadline !== undefined && (
        <span>
          {row.deal.status === "started"
            ? "Fund by"
            : row.deal.status === "booked"
              ? "Prepare by"
              : "Book by"}{" "}
          <When at={row.deadline} zone={zone} />
        </span>
      )}
    </>
  );
}

type RowsProps = {
  rows: DeskRow[];
  zone: Clock;
  plan?: boolean;
  comparison?: boolean;
};

function groupRows<T extends DeskRow>(rows: T[], key: (row: T) => string) {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const list = grouped.get(id);
    if (list) list.push(row);
    else grouped.set(id, [row]);
  }
  return grouped;
}

function Rows({ rows, zone, plan, comparison }: RowsProps) {
  return (
    <ul className="pdk-rows">
      {rows.map((row) => {
        const { deal, campaign, role } = row;
        const sponsor = role === "sponsor";
        const privateOffer = campaign.target
          ? "Private invitation"
          : deal.offers[0].by === deal.sponsor
            ? "Invitation"
            : "Application";
        return (
          <li key={deal.id}>
            <a
              className="pdk-row"
              href={routeFor(deal)}
              data-urgent={row.urgent}
            >
              <div className="pdk-identity">
                <strong>
                  <bdi>
                    {sponsor ? deal.creatorProfile.name : campaign.title}
                  </bdi>
                </strong>
                {sponsor && !comparison && <bdi>{campaign.title}</bdi>}
                <span>
                  @{sponsor ? deal.creator : deal.sponsor} · {privateOffer} ·{" "}
                  {campaign.seconds}s
                </span>
                {!!deal.unreadMessages && (
                  <span className="pdk-unread">
                    {deal.unreadMessages} unread{" "}
                    {deal.unreadMessages === 1 ? "message" : "messages"}
                  </span>
                )}
                {comparison && sponsor && (
                  <Match fit={matchAudience(campaign, deal.creatorProfile)} />
                )}
              </div>
              <div className="pdk-progress">
                <strong data-action={row.needsMe}>
                  {row.label}
                  {row.readyUntil !== undefined && (
                    <>
                      {" "}
                      until{" "}
                      <When at={row.readyUntil} zone={zone} short seconds />
                    </>
                  )}
                </strong>
                <Timing row={row} zone={zone} plan={plan} />
              </div>
              <strong className="pdk-price">
                {partnerPrice(priceOf(deal).amount)}
                {campaign.fiberNetwork === "pudge" && " · Pudge"}
              </strong>
              <ArrowRight size={17} aria-hidden />
            </a>
            <Report row={row} />
          </li>
        );
      })}
    </ul>
  );
}

export function Deals({ board, now, deals }: BoardProps & { deals: Deal[] }) {
  return (
    <Rows rows={deskRows(board, now, deals)} zone={localClock} comparison />
  );
}

function CalendarExport({ rows }: { rows: DeskRow[] }) {
  const [failed, setFailed] = useState(false);
  function download() {
    try {
      const calendar = partnerCalendar(rows, window.location.origin);
      if (!calendar) return setFailed(true);
      const file = new Blob([calendar], {
        type: "text/calendar;charset=utf-8",
      });
      const url = URL.createObjectURL(file);
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
      const link = document.createElement("a");
      link.href = url;
      link.download = `fanfold-${rows[0].role}-schedule.ics`;
      link.click();
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  return (
    <div className="pdk-calendar">
      <button type="button" className="pm-quiet" onClick={download}>
        <Download size={16} aria-hidden /> Export calendar (.ics)
      </button>
      {failed ? (
        <p role="alert">
          Couldn’t save your schedule. Check your browser’s download settings
          and try again.
        </p>
      ) : (
        <p>
          If a booking moves, export again and import the new file into your
          calendar.
        </p>
      )}
    </div>
  );
}

function Schedule({ rows, zone }: RowsProps) {
  const planned = agenda(rows);
  const days = groupRows(planned, (row) => zone.date.format(row.scheduled));
  const pending = rows.filter(
    (row) =>
      !row.closed &&
      row.deal.status === "booked" &&
      row.scheduled === undefined,
  );
  return (
    <>
      {planned.length ? (
        <CalendarExport rows={planned} />
      ) : (
        <p className="pdk-empty">
          No confirmed times. Open a booking to agree on a time with the other
          party.
        </p>
      )}
      {Array.from(days, ([day, list]) => (
        <section key={day}>
          <h2 className="pdk-day">
            <CalendarDays size={18} aria-hidden />
            {day}
          </h2>
          <Rows rows={list} zone={zone} plan />
        </section>
      ))}
      {!!pending.length && (
        <section>
          <h2 className="pdk-day">Time to agree</h2>
          <Rows rows={pending} zone={zone} />
        </section>
      )}
    </>
  );
}

function Briefs({
  board,
  campaigns,
  now,
  rows,
  zone,
}: RowsProps & BoardProps & { campaigns: Campaign[] }) {
  const [onlyOpen, showOpen] = useState(false);
  const byCampaign = groupRows(rows, (row) => row.campaign.id);
  const shown = campaigns
    .filter((c) => !onlyOpen || open(c, now))
    .sort(
      (a, b) =>
        Number(open(b, now)) - Number(open(a, now)) ||
        (open(a, now)
          ? Date.parse(a.endsAt) - Date.parse(b.endsAt)
          : Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    );
  return (
    <>
      <label className="pdk-open">
        <input
          type="checkbox"
          checked={onlyOpen}
          onChange={(e) => showOpen(e.target.checked)}
        />
        Only briefs with open spots
      </label>
      {!shown.length && (
        <p className="pdk-empty">
          {onlyOpen
            ? "No briefs have open spots."
            : "Your briefs and private invitations will appear here."}
        </p>
      )}
      {shown.map((c) => {
        const list = byCampaign.get(c.id) ?? [];
        const reports = list.filter((row) => row.report).length;
        const pending = list.filter((row) => row.needsMe).length;
        return (
          <section className="pdk-campaign" key={c.id}>
            <header>
              <div>
                <h2>
                  <a href={`#partners/brief/${c.id}`}>
                    <bdi>{c.title}</bdi>
                  </a>
                </h2>
                <p>
                  <bdi>{c.brand}</bdi> ·{" "}
                  {c.target
                    ? `Private invitation to @${c.target}`
                    : briefAudience(c, board) === "pilot"
                      ? "Pilot brief"
                      : briefAudience(c, board) === "participants"
                        ? "Participants only"
                        : "Public brief"}{" "}
                  · {vacancy(c, now)}
                </p>
                <p>
                  {c.slots - c.remaining} of {c.slots} booked · Deadline{" "}
                  <When at={Date.parse(c.endsAt)} zone={zone} />
                </p>
                {c.destination && c.clicks !== undefined && (
                  <p>
                    {c.clicks} campaign link{" "}
                    {c.clicks === 1 ? "click" : "clicks"}. Unique reach is
                    unknown.
                  </p>
                )}
              </div>
              <a className="pm-quiet" href={`#partners/brief/${c.id}`}>
                {reports ? "Review results" : "Manage brief"}{" "}
                <ArrowRight size={15} aria-hidden />
              </a>
            </header>
            <Balance rows={list} />
            {!list.length ? (
              <p>No offers yet.</p>
            ) : (
              <details className="pdk-group">
                <summary>
                  {list.length} {list.length === 1 ? "deal" : "deals"}
                  {pending > 0 && <strong>{pending} to review</strong>}
                  {reports > 0 && (
                    <span>
                      {reports} {reports === 1 ? "report" : "reports"}
                    </span>
                  )}
                  <ChevronDown size={18} aria-hidden />
                </summary>
                <Rows rows={list} zone={zone} comparison />
              </details>
            )}
          </section>
        );
      })}
    </>
  );
}

export function Inbox({ board, now }: BoardProps) {
  const all = deskRows(board, now);
  const own = board.campaigns.filter((c) => c.sponsor === board.actor);
  const [role, setRole] = useState<DeskRole>(
    () => all[0]?.role ?? (own.length ? "sponsor" : "creator"),
  );
  const [view, setView] = useState<View>(() =>
    own.length && !all.length ? "briefs" : "deals",
  );
  const [filter, setFilter] = useState<DeskFilter>("all");
  const [utc, showUTC] = useState(false);
  const sponsor = role === "sponsor";
  const zone = utc ? utcClock : localClock;
  const rows = all.filter((row) => row.role === role);
  const filtered = rows.filter((row) => matchesFilter(row, filter));
  const switchRole = (next: DeskRole) => {
    if (role === next) return;
    setRole(next);
    setFilter("all");
    setView(
      next === "sponsor" && own.length && !all.some((r) => r.role === next)
        ? "briefs"
        : "deals",
    );
  };
  return (
    <div className="pdk">
      <DirectoryHeading title="My deals">
        {sponsor ? (
          <>
            <a className="pm-link" href="#partners/creators">
              Find creators
            </a>
            <a className="pm-primary" href="#partners/post">
              <Plus size={17} aria-hidden /> Post a brief
            </a>
          </>
        ) : (
          <>
            <a className="pm-link" href="#partners/list">
              {board.profile ? "Edit my profile" : "List my channel"}
            </a>
            <a className="pm-primary" href="#partners">
              Open briefs <ArrowRight size={17} aria-hidden />
            </a>
          </>
        )}
      </DirectoryHeading>
      <div className="pdk-top">
        <fieldset className="pdk-roles" aria-label="View my deals as">
          {(["creator", "sponsor"] as const).map((id) => {
            const replies = all.filter(
              (row) => row.role === id && row.needsMe,
            ).length;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={id === role}
                onClick={() => switchRole(id)}
              >
                {id === "creator" ? "Creator" : "Sponsor"}
                {replies > 0 && <span>{replies} to review</span>}
              </button>
            );
          })}
        </fieldset>
        <Balance rows={rows} />
      </div>
      {rows.some(
        (row) =>
          priceOf(row.deal).amount &&
          (row.deal.status === "booked" || row.deal.status === "started"),
      ) && (
        <p className="pdk-note">
          Agreed includes amounts on hold and paid. Paid spots have a matching
          Fiber receipt.
        </p>
      )}
      <div className="pdk-bar">
        <fieldset aria-label="Partnership view">
          <button
            type="button"
            aria-pressed={view === "deals"}
            onClick={() => setView("deals")}
          >
            Deals
          </button>
          <button
            type="button"
            aria-pressed={view === "plan"}
            onClick={() => setView("plan")}
          >
            Schedule
          </button>
          {sponsor && (
            <button
              type="button"
              aria-pressed={view === "briefs"}
              onClick={() => setView("briefs")}
            >
              My briefs ({own.length})
            </button>
          )}
        </fieldset>
        <div className="pdk-tools">
          {view === "deals" && rows.length > 0 && (
            <select
              aria-label="Filter deals"
              value={filter}
              onChange={(e) => setFilter(e.target.value as DeskFilter)}
            >
              {Object.entries(filters).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          )}
          {(rows.length > 0 || (sponsor && own.length > 0)) &&
            local !== "UTC" && (
              <select
                aria-label="Time zone"
                value={utc ? "UTC" : "local"}
                onChange={(e) => showUTC(e.target.value === "UTC")}
              >
                <option value="local">{local.replaceAll("_", " ")}</option>
                <option value="UTC">UTC</option>
              </select>
            )}
        </div>
      </div>
      {view === "plan" ? (
        <Schedule rows={rows} zone={zone} />
      ) : view === "briefs" ? (
        <Briefs
          board={board}
          rows={rows}
          campaigns={own}
          now={now}
          zone={zone}
        />
      ) : filtered.length ? (
        <Rows rows={filtered} zone={zone} />
      ) : (
        <div className="pdk-empty">
          {rows.length ? (
            <>
              <p>
                {filter === "needs"
                  ? "You’re caught up. No deals need your attention."
                  : filter === "unread"
                    ? "You’ve read all your messages."
                    : filter === "reports"
                      ? "No playback reports yet. Reports appear after a spot runs."
                      : "No deals match this filter."}
              </p>
              <button
                type="button"
                className="pm-link"
                onClick={() => setFilter("all")}
              >
                Show all deals
              </button>
            </>
          ) : sponsor ? (
            <p>
              Invite a creator directly or post a brief. Offers from creators
              will appear here.
            </p>
          ) : (
            <>
              <p>
                Apply to a brief or list your channel to receive invitations
                from sponsors.
              </p>
              <a className="pm-link" href="#partners/list/stats">
                Import channel statistics
              </a>
            </>
          )}
        </div>
      )}
    </div>
  );
}
