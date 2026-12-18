import {
  useState,
  useEffect,
  useRef,
  useId,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Bookmark, ChevronDown, X } from "lucide-react";
import {
  type Creator,
  type Campaign,
  partnerPrice,
} from "../shared/partners.ts";
import { placements } from "../shared/banner.ts";
import {
  Match,
  routeFor,
  type BoardProps,
  type ActionProps,
} from "./PartnerComponents";
import { InviteForm } from "./CreatorInvites";
import {
  compareTerms,
  openings,
  readShortlist,
  rememberComparison,
  saveShortlist,
  shortlistKey,
  type Comparison,
} from "./partnerSelection.ts";
import "./creator-shortlist.css";

function load(actor: string | null) {
  return { actor, handles: readShortlist(actor), saved: true };
}
export function useShortlist(actor: string | null) {
  const [list, setList] = useState(() => load(actor));
  if (list.actor !== actor) setList(load(actor));
  useEffect(() => {
    function refresh(event: StorageEvent) {
      if (!event.key || event.key === shortlistKey(actor)) setList(load(actor));
    }
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [actor]);
  function toggle(handle: string) {
    const handles = list.handles.includes(handle)
      ? list.handles.filter((item) => item !== handle)
      : [...list.handles, handle];
    setList({ actor, handles, saved: saveShortlist(actor, handles) });
  }
  return { ...list, toggle };
}

type List = ReturnType<typeof useShortlist>;
export function SaveCreator({ list, handle }: { list: List; handle: string }) {
  if (list.actor === handle) return null;
  const saved = list.handles.includes(handle);
  return (
    <button
      className="pm-link pm-cmp-save"
      type="button"
      aria-pressed={saved}
      aria-label={"Shortlist @" + handle}
      onClick={() => list.toggle(handle)}
    >
      <Bookmark size={16} aria-hidden fill={saved ? "currentColor" : "none"} />
      {saved ? "Shortlisted" : "Shortlist"}
    </button>
  );
}

const localDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZoneName: "short",
});
function Slot({ time }: { time: string }) {
  return <time dateTime={time}>{localDate.format(Date.parse(time))}</time>;
}
export function FitDetails({
  result,
  viewerIsCreator,
}: {
  result: Comparison;
  viewerIsCreator?: boolean;
}) {
  const { delta } = result;
  const budget =
    viewerIsCreator && delta
      ? partnerPrice(Math.abs(delta)) +
        (delta > 0 ? " below your rate" : " above your rate")
      : result.budget;
  return (
    <>
      <div className="pm-cmp-fit">
        {result.blocked ? (
          <strong>{result.blocked}</strong>
        ) : (
          <>
            <strong>{budget}</strong>
            <span>{result.price}</span>
            {result.unspecifiedBrand && <span>Confirm the brand category</span>}
            {result.next && !viewerIsCreator && (
              <span>
                Next opening <Slot time={result.next} />
              </span>
            )}
          </>
        )}
      </div>
      <Match fit={result.fit} />
    </>
  );
}
function RateList({ creator }: { creator: Creator }) {
  return creator.rateCard?.map((rate) => (
    <div key={rate.format}>
      <strong>
        <bdi>{rate.format}</bdi>
      </strong>{" "}
      · {partnerPrice(rate.amount)} for {rate.seconds}s
    </div>
  ));
}
export function PublishedTerms({
  creator,
  now,
}: {
  creator: Creator;
  now: number;
}) {
  const available = openings(creator, now);
  return (
    <>
      {creator.paidEligible === false && (
        <p>This channel can accept free placements only.</p>
      )}
      {!!creator.rateCard?.length && (
        <div className="pm-cmp-terms">
          <h3>Rates by format</h3>
          <RateList creator={creator} />
        </div>
      )}
      {!!available.length && (
        <div className="pm-cmp-terms">
          <h3>Available times</h3>
          <Slot time={available[0]} />
          {available.length > 1 && (
            <details>
              <summary>{available.length - 1} more</summary>
              {available.slice(1).map((time) => (
                <Slot key={time} time={time} />
              ))}
            </details>
          )}
        </div>
      )}
      {!!creator.excludedCategories?.length && (
        <p>
          Excluded brand categories · {creator.excludedCategories.join(", ")}
        </p>
      )}
      {creator.witnessReady && <p>Independent verification configured</p>}
    </>
  );
}

type Props = BoardProps & {
  list: List;
  target?: Campaign;
  actions?: ActionProps;
};
function CompareTable({ list, target, actions, board, now }: Props) {
  const [selected, select] = useState("");
  const form = useRef<HTMLDivElement>(null);
  const columns = list.handles.flatMap((handle) => {
    const creator = board.creators.find((c) => c.handle === handle);
    if (!creator) return [];
    const result = target && compareTerms(target, creator, now, board.payments);
    const deal =
      target &&
      board.deals.find(
        (d) => d.campaignId === target.id && d.creator === handle,
      );
    return [{ creator, result, deal }];
  });
  const missing = list.handles.filter(
    (handle) => !columns.some((c) => c.creator.handle === handle),
  );
  const invite = columns.find(
    (c) => c.creator.handle === selected && !c.result?.blocked && !c.deal,
  );
  useEffect(() => {
    if (selected) form.current?.focus();
  }, [selected]);
  function row(title: string, value: (creator: Creator) => ReactNode) {
    return (
      <tr>
        <th scope="row">{title}</th>
        {columns.map(({ creator }) => (
          <td key={creator.handle}>
            {value(creator) || (
              <span className="pm-cmp-unknown">Not listed</span>
            )}
          </td>
        ))}
      </tr>
    );
  }
  return (
    <>
      {missing.length > 0 && (
        <div className="pm-cmp-missing">
          No longer listed
          {missing.map((handle) => (
            <button
              type="button"
              className="pm-link"
              key={handle}
              aria-label={"Remove @" + handle}
              onClick={() => list.toggle(handle)}
            >
              @{handle} <X size={15} aria-hidden />
            </button>
          ))}
        </div>
      )}
      {columns.length > 0 && (
        <>
          <p>
            {target && (
              <>
                <bdi>{target.title}</bdi> · {partnerPrice(target.amount)} per{" "}
                {target.seconds}s spot.{" "}
              </>
            )}
            Creators report their audience and availability.
            {columns.length > 2 && (
              <span className="pm-cmp-scroll-tip">
                {" "}
                Swipe across for more channels.
              </span>
            )}
          </p>
          <section
            className="pm-cmp-scroll"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need to scroll the table in both directions.
            tabIndex={0}
            aria-label="Compare shortlisted channels"
          >
            <table
              style={{ "--channels": columns.length } as CSSProperties}
              aria-label="Creator comparison"
            >
              <thead>
                <tr>
                  <th scope="col">Channel</th>
                  {columns.map(({ creator }) => (
                    <th scope="col" key={creator.handle}>
                      <a
                        href={"#partners/creator/" + creator.handle}
                        onClick={() =>
                          rememberComparison(
                            board.actor,
                            creator.handle,
                            target?.id,
                          )
                        }
                      >
                        <bdi>{creator.name}</bdi>
                        <span>@{creator.handle}</span>
                      </a>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">{target ? "Brief" : "Direct"}</th>
                  {columns.map(({ creator, result, deal }) => (
                    <td key={creator.handle}>
                      {deal ? (
                        <a className="pm-link" href={routeFor(deal)}>
                          View offer
                        </a>
                      ) : target && actions ? (
                        result?.blocked || (
                          <button
                            type="button"
                            className="pm-link"
                            aria-label={
                              "Invite @" + creator.handle + " to this brief"
                            }
                            aria-expanded={
                              invite?.creator.handle === creator.handle
                            }
                            onClick={() =>
                              select(
                                selected === creator.handle
                                  ? ""
                                  : creator.handle,
                              )
                            }
                          >
                            {selected === creator.handle
                              ? "Close invite"
                              : "Invite"}
                          </button>
                        )
                      ) : (
                        <a
                          className="pm-link"
                          href={"#partners/post/" + creator.handle}
                        >
                          Invite privately
                        </a>
                      )}
                    </td>
                  ))}
                </tr>
                {target && (
                  <tr>
                    <th scope="row">Brief fit</th>
                    {columns.map(({ creator, result }) => (
                      <td key={creator.handle}>
                        {result && !result.blocked ? (
                          <FitDetails result={result} />
                        ) : (
                          <Match fit={result?.fit} />
                        )}
                      </td>
                    ))}
                  </tr>
                )}
                {row("Standard", (c) =>
                  c.paidEligible === false
                    ? "Free placements only"
                    : partnerPrice(c.amount) + " for " + c.seconds + "s",
                )}
                {columns.some((c) => c.creator.rateCard?.length) &&
                  row("Rate card", (c) =>
                    c.rateCard?.length ? <RateList creator={c} /> : null,
                  )}
                {row(
                  "Banners",
                  (c) =>
                    c.placements.map((p) => placements[p].label).join(", ") ||
                    "Text spots only",
                )}
                {row("Stream", (c) =>
                  [c.platform, c.category, c.language].join(" · "),
                )}
                {row("Avg. live viewers", (c) =>
                  c.audience?.toLocaleString("en-US"),
                )}
                {row("Age", (c) => c.targetAudience.ages.join(", "))}
                {row("Gender", (c) => c.targetAudience.genders.join(", "))}
                {row("Interests", (c) => c.targetAudience.interests.join(", "))}
                {row("Regions", (c) => c.targetAudience.regions.join(", "))}
                {row("Schedule", (c) => c.schedule)}
                {row("Next opening", (c) => {
                  const time = openings(c, now)[0];
                  return time && <Slot time={time} />;
                })}
                {row("Excluded brand categories", (c) =>
                  c.excludedCategories?.join(", "),
                )}
                {row("Independent verification", (c) =>
                  c.witnessReady ? "Configured" : "Not configured",
                )}
                {row("Settled spots", (c) =>
                  c.completed.toLocaleString("en-US"),
                )}
                {row("Shortlist", (c) => (
                  <button
                    type="button"
                    className="pm-link"
                    aria-label={"Remove @" + c.handle}
                    onClick={() => list.toggle(c.handle)}
                  >
                    Remove
                  </button>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
      {target && actions && invite && (
        <div tabIndex={-1} ref={form} className="pm-cmp-invite">
          <button type="button" className="pm-link" onClick={() => select("")}>
            Close invitation <X size={15} aria-hidden />
          </button>
          <InviteForm
            key={target.id + invite.creator.handle}
            {...actions}
            creator={invite.creator}
            campaign={target}
          />
        </div>
      )}
    </>
  );
}

export function Shortlist(props: Props) {
  const [expanded, setExpanded] = useState(false);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (expanded) panel.current?.scrollIntoView({ block: "start" });
  }, [expanded]);
  const id = useId();
  const { list } = props;
  if (!list.handles.length && list.saved) return null;
  return (
    <>
      <div className="pm-cmp-bar">
        <span role="status">
          {list.saved
            ? "Shortlist · " + list.handles.length + " on this browser"
            : "Changes won’t persist on this browser"}
        </span>
        {list.handles.length > 0 && (
          <button
            className="pm-link"
            type="button"
            aria-controls={id}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Close comparison" : "Compare"}
            <ChevronDown size={16} aria-hidden />
          </button>
        )}
      </div>
      <section id={id} ref={panel} className="pm-cmp-sheet" hidden={!expanded}>
        {expanded && <CompareTable {...props} />}
      </section>
    </>
  );
}
