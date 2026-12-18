import { useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Search,
  SlidersHorizontal,
  Plus,
  X,
} from "lucide-react";
import {
  partnerPrice,
  categories,
  languages,
  type Campaign,
  type Creator,
} from "../shared/partners.ts";
import { ageBands, genderOptions, regionOptions } from "../shared/audience.ts";
import { Handle } from "../shared/channel.ts";
import { placements } from "../shared/banner.ts";
import { AudienceSummary } from "./AudienceFields";
import { CreatorInvite, Highlights } from "./CreatorInvites";
import {
  FitDetails,
  PublishedTerms,
  SaveCreator,
  Shortlist,
  useShortlist,
} from "./CreatorShortlist";
import {
  compareTerms,
  ownTerms,
  recommendationOrder,
  rememberComparison,
  selectedBrief,
  type Comparison,
} from "./partnerSelection.ts";
import { PartnerExample } from "./PartnerExample";
import {
  deadline,
  open,
  vacancy,
  routeFor,
  DirectoryHeading,
  Rate,
  type BoardProps,
  type ActionProps,
} from "./PartnerComponents";
function Listing({
  item,
  board,
  now,
  result,
  briefId,
}: {
  item: Creator | Campaign;
  result?: Comparison;
  briefId?: string;
} & BoardProps) {
  const brand = "brand" in item;
  const mine = board.actor === (brand ? item.sponsor : item.handle);
  const handle = brand ? item.sponsor : item.handle;
  const image = brand ? item.banner?.asset : item.avatar;
  const title = brand ? item.title : item.name;
  const href = brand
    ? "#partners/brief/" + item.id
    : "#partners/creator/" + item.handle;
  const deal =
    brand &&
    board.deals.find(
      (d) => d.campaignId === item.id && d.creator === board.actor,
    );
  const label = brand ? item.brand : item.platform;
  return (
    <a
      href={deal ? routeFor(deal) : href}
      className="pm-row"
      onClick={
        brand
          ? undefined
          : () => rememberComparison(board.actor, handle, briefId)
      }
    >
      <span
        className="pm-art"
        data-image={!!image}
        data-brand={brand}
        aria-hidden
      >
        {image ? (
          <img src={"/api/media/" + image} loading="lazy" alt="" />
        ) : (
          (brand ? label : title).slice(0, 1).toUpperCase()
        )}
      </span>
      <div className="pm-info">
        <div className="pm-context">
          {label}
          {brand && item.brandCategory ? " · " + item.brandCategory : ""} · @
          {handle}
          {mine ? " · Yours" : ""}
        </div>
        <h2>{title}</h2>
        <p>
          {item.category === "Any" ? "Any category" : item.category} ·{" "}
          {item.language === "Any" ? "Any language" : item.language}
          {brand
            ? item.requireWitness
              ? " · Live OBS and independent verification required"
              : item.requireObs
                ? " · Live OBS required"
                : ""
            : item.audience != null
              ? " · " + item.audience.toLocaleString("en-US") + " avg. viewers"
              : ""}
        </p>
        <p className="pm-desc">{brand ? item.description : item.pitch}</p>
        <AudienceSummary compact value={item.targetAudience} brand={brand} />
        {result && <FitDetails result={result} viewerIsCreator={brand} />}
      </div>
      <div className="pm-terms">
        <div>
          {!brand && !!item.rateCard?.length && <small>Standard rate</small>}
          <Rate value={item} />
        </div>
        <span>
          {brand ? (
            <>
              {vacancy(item, now)}
              <br />
              Until {deadline(item)}
            </>
          ) : (
            item.schedule || "Schedule on request"
          )}
        </span>
      </div>
      <span className="pm-go">
        {deal
          ? "My offer"
          : mine
            ? "Manage"
            : brand
              ? "View brief"
              : "View channel"}{" "}
        <ArrowRight size={16} />
      </span>
    </a>
  );
}
const filters = {
  category: categories,
  language: languages,
  ages: ageBands,
  genders: genderOptions,
  regions: regionOptions,
};
const names = {
  category: "Category",
  language: "Language",
  ages: "Age",
  genders: "Gender",
  regions: "Region",
};
type Filter = keyof typeof filters;

function DirectRequest({ actor }: { actor: string | null }) {
  const [error, fail] = useState("");
  return (
    <details className="pm-direct">
      <summary>Already know a streamer?</summary>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const input = String(new FormData(event.currentTarget).get("handle"));
          const handle = Handle.safeParse(
            input
              .trim()
              .split("#p/")
              .at(-1)
              ?.replace(/^@/, "")
              .replace(/\/sponsor$/, ""),
          );
          if (!handle.success || handle.data === "demo")
            return fail("Enter a creator’s Fanfold handle or page link.");
          if (handle.data === actor)
            return fail("Choose another channel to sponsor.");
          location.hash = "p/" + handle.data + "/sponsor";
        }}
      >
        <label>
          Creator handle or page link
          <input
            required
            name="handle"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="@channel"
            aria-invalid={!!error}
            aria-describedby={error ? "pm-direct-error" : undefined}
            onChange={() => fail("")}
          />
        </label>
        <button type="submit" className="pm-quiet">
          Open request page
        </button>
      </form>
      {error && (
        <p id="pm-direct-error" role="alert">
          {error}
        </p>
      )}
    </details>
  );
}

function EmptyDirectory({
  creators,
  target,
  board,
  paused,
}: {
  creators: boolean;
  target?: Campaign;
  board: BoardProps["board"];
  paused: boolean;
}) {
  const listed = board.creators.some((c) => c.handle === board.actor);
  const [text, link, label] = target
    ? [
        "Creators can still apply from your brief.",
        "#partners/brief/" + target.id,
        "View brief",
      ]
    : creators
      ? [
          "Post a brief so streamers can apply privately. You choose who to book.",
          "#partners/post",
          "Post a brief",
        ]
      : paused
        ? [
            "Turn on sponsor requests to receive offers and apply for spots.",
            "#channel",
            "Edit requests",
          ]
        : listed
          ? [
              "Your channel is listed. Sponsors can invite you directly.",
              "#partners/creator/" + board.actor,
              "View my listing",
            ]
          : [
              "List your channel to receive invitations or stay unlisted and apply when a brief opens.",
              "#partners/list",
              board.profile ? "Edit my profile" : "List my channel",
            ];
  return (
    <div className="pm-empty pm-start">
      <div>
        <h2>
          {target
            ? "No other channels are listed"
            : creators
              ? "No public channels yet"
              : "No open briefs yet"}
        </h2>
        <p>{text}</p>
      </div>
      <a className="pm-primary" href={link}>
        {label} <ArrowRight size={16} aria-hidden />
      </a>
      {creators && !target && <DirectRequest actor={board.actor} />}
    </div>
  );
}

export function Directory({
  board,
  now,
  creators,
  id,
  actions,
}: { creators: boolean; id?: string; actions?: ActionProps } & BoardProps) {
  const [search, setSearch] = useState("");

  const [show, setShow] = useState(false);
  const [recommended, limit] = useState(false);
  const list = useShortlist(board.actor);
  const [fields, filter] = useState<Partial<Record<Filter, string>>>({});
  const campaigns = board.campaigns.filter((c) => !c.target && open(c, now));
  const own = campaigns.filter((c) => c.sponsor === board.actor);
  const target = creators ? own.find((c) => c.id === id) : undefined;
  const mine = !creators && ownTerms(board, actions?.channel);
  const matching = !!(target || mine);
  const rows: (Creator | Campaign)[] = creators
    ? board.creators.filter((item) => !target || item.handle !== board.actor)
    : campaigns;
  const active = (Object.keys(filters) as Filter[]).filter((k) => fields[k]);
  const words = search.trim().toLowerCase().split(/\s+/);
  const matches = rows
    .filter((item) => {
      const text = [
        ...("brand" in item
          ? [
              item.title,
              item.brand,
              "@" + item.sponsor,
              item.description,
              item.brandCategory,
            ]
          : [
              item.name,
              "@" + item.handle,
              item.pitch,
              item.platform,
              item.schedule,
              ...item.placements.map((p) => placements[p].label),
              ...(item.rateCard?.map((rate) => rate.format) ?? []),
            ]),
        item.category,
        item.language,
        ...Object.values(item.targetAudience).flat(),
      ]
        .join(" ")
        .toLowerCase();
      return (
        words.every((word) => text.includes(word)) &&
        active.every((key) => {
          const value = fields[key]!;
          if (key === "category" || key === "language")
            return item[key] === "Any" || item[key] === value;
          const list: readonly string[] = item.targetAudience[key];
          return list.includes(value) || ("brand" in item && !list.length);
        })
      );
    })
    .map((item) => {
      const existing =
        matching &&
        board.deals.some((d) =>
          "brand" in item
            ? d.campaignId === item.id && d.creator === board.actor
            : d.campaignId === target?.id && d.creator === item.handle,
        );
      const result = existing
        ? undefined
        : "brand" in item
          ? mine && item.sponsor !== board.actor
            ? compareTerms(item, mine, now, board.payments)
            : undefined
          : target && compareTerms(target, item, now, board.payments);
      return { item, result };
    })
    .filter(({ result }) => !matching || !recommended || result?.recommended)
    .sort((a, b) => recommendationOrder(a.result, b.result));
  const reset = () => {
    filter({});
    setSearch("");
    limit(false);
  };
  const listing = board.profile ? "Edit profile" : "List my channel";
  return (
    <>
      <DirectoryHeading title={creators ? "Creator directory" : "Open briefs"}>
        {!!rows.length && !creators && (
          <a href="#partners/creators" className="pm-link">
            Find creators
          </a>
        )}
        {!!rows.length && (
          <a
            href={creators ? "#partners/post" : "#partners/list"}
            className="pm-primary"
          >
            {creators ? (
              <>
                <Plus size={17} /> Post a brief
              </>
            ) : (
              <>
                {listing} <ArrowUpRight size={17} />
              </>
            )}
          </a>
        )}
      </DirectoryHeading>
      {target && (
        <p className="pm-context">
          Matching against{" "}
          <a className="pm-link" href={"#partners/brief/" + target.id}>
            {target.title}
          </a>{" "}
          · {vacancy(target, now)} · {partnerPrice(target.amount)} per{" "}
          {target.seconds}s spot ·{" "}
          {target.banner ? placements[target.banner.placement].label : "Text"}
          {target.requireWitness
            ? " · Independent verification required"
            : target.requireObs
              ? " · Live OBS required"
              : ""}
        </p>
      )}
      {creators && id && !target && (
        <p className="pm-note">
          This brief is no longer open. Choose another brief or invite a creator
          privately.
        </p>
      )}
      {!rows.length ? (
        <>
          {creators && (
            <Shortlist
              list={list}
              target={target}
              board={board}
              now={now}
              actions={actions}
            />
          )}
          <EmptyDirectory
            target={target}
            creators={creators}
            board={board}
            paused={!!(mine && mine.paused)}
          />
          <PartnerExample start={creators ? "brand" : "creator"} />
        </>
      ) : (
        <>
          <div className="pm-tools">
            <label className="pm-search">
              <Search size={18} />
              <input
                aria-label="Search listings"
                type="search"
                value={search}
                placeholder={
                  creators ? "Name or interest" : "Brand or interest"
                }
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            {creators && own.length > 0 && (
              <select
                aria-label="Match creators to a brief"
                value={target?.id ?? ""}
                onChange={(e) => {
                  location.hash =
                    "partners/creators" +
                    (e.target.value ? "/" + e.target.value : "");
                }}
              >
                <option value="">Compare with my brief</option>
                {own.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="pm-quiet"
              onClick={() => setShow(!show)}
              aria-expanded={show}
            >
              <SlidersHorizontal size={16} />
              Filters {active.length || ""}
            </button>
          </div>
          {show && (
            <div className="pm-filters">
              {(Object.keys(filters) as Filter[]).map((k) => (
                <label key={k}>
                  {names[k]}
                  <select
                    value={fields[k] ?? ""}
                    onChange={(e) => filter({ ...fields, [k]: e.target.value })}
                  >
                    <option value="">All</option>
                    {filters[k].map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          )}
          {mine && mine.paused && (
            <p className="pm-note">
              Enable sponsor requests to apply for briefs.{" "}
              <a className="pm-link" href="#channel">
                Edit requests
              </a>
            </p>
          )}
          {matching && (
            <div className="pm-cmp-filter">
              <label>
                <input
                  type="checkbox"
                  checked={recommended}
                  onChange={(event) => limit(event.target.checked)}
                />
                Recommended only
              </label>
              <details>
                <summary>How we compare</summary>
                <p>
                  We look for open opportunities within budget at the requested
                  length. We use the rate for that format when listed, otherwise
                  the standard rate. Prices are suggestions.
                </p>
                <p>
                  We compare stream category, language and audience. One shared
                  choice matches a field. We skip unknown fields and require at
                  least one match if the brief has preferences. Earlier openings
                  break ties.
                </p>
                <p>
                  We check banner position, independent verification when
                  required and excluded brand categories. Confirm the date and
                  live OBS setup before booking.
                </p>
              </details>
            </div>
          )}
          <div className="pm-count">
            <span role="status">
              {matches.length}{" "}
              {creators
                ? matches.length === 1
                  ? "channel"
                  : "channels"
                : matches.length === 1
                  ? "brief"
                  : "briefs"}
              {matching
                ? " · Closest matches first · Self-reported audiences"
                : creators
                  ? " · Audience estimates by creators"
                  : ""}
            </span>
            {(active.length > 0 || search || (matching && recommended)) && (
              <button type="button" className="pm-link" onClick={reset}>
                Clear filters <X size={14} />
              </button>
            )}
          </div>
          {creators && (
            <Shortlist
              list={list}
              target={target}
              board={board}
              now={now}
              actions={actions}
            />
          )}
          {matches.length ? (
            <div className="pm-rows">
              {matches.map(({ item, result }) => {
                const key = "brand" in item ? item.id : item.handle;
                const row = (
                  <Listing
                    key={key}
                    item={item}
                    result={result}
                    briefId={target?.id}
                    now={now}
                    board={board}
                  />
                );
                return !("brand" in item) && item.handle !== board.actor ? (
                  <div className="pm-choice" key={key}>
                    {row}
                    <div className="pm-cmp-row-actions">
                      <SaveCreator list={list} handle={item.handle} />
                      {target && actions && !result?.blocked && (
                        <CreatorInvite
                          creator={item}
                          campaign={target}
                          {...actions}
                        />
                      )}
                    </div>
                  </div>
                ) : (
                  row
                );
              })}
            </div>
          ) : (
            <div className="pm-empty">
              {matching && recommended
                ? "No recommendations with these filters."
                : "No results. Try a broader audience or a different keyword."}
              <button type="button" className="pm-link" onClick={reset}>
                Show all {creators ? "channels" : "briefs"}
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}
export function CreatorPage({
  creator,
  board,
  actions,
  now,
}: BoardProps & { creator: Creator; actions?: ActionProps }) {
  const own = board.campaigns.filter(
    (c) => c.sponsor === board.actor && !c.target && open(c, now),
  );
  const [selected, pick] = useState(() =>
    selectedBrief(board.actor, creator.handle, own),
  );
  const campaign = own.find((c) => c.id === selected);
  const self = creator.handle === board.actor;
  const canCompare = !self && !!actions && own.length > 0;
  const briefSelect = useRef<HTMLSelectElement>(null);
  const result =
    campaign && compareTerms(campaign, creator, now, board.payments);
  const list = useShortlist(board.actor);
  return (
    <>
      <a
        className="pm-link"
        href={"#partners/creators" + (campaign ? "/" + campaign.id : "")}
      >
        <ArrowLeft size={16} aria-hidden /> Creator directory
      </a>
      <DirectoryHeading title={creator.name}>
        <SaveCreator list={list} handle={creator.handle} />
        <a
          className={canCompare ? "pm-link" : "pm-primary"}
          href={self ? "#partners/list" : "#partners/post/" + creator.handle}
        >
          {self
            ? "Edit my profile"
            : canCompare
              ? "New private brief"
              : "Invite privately"}
          <ArrowRight size={17} />
        </a>
        {canCompare && (
          <button
            className="pm-primary"
            type="button"
            onClick={() => {
              briefSelect.current?.focus({ preventScroll: true });
              briefSelect.current?.scrollIntoView({ block: "center" });
            }}
          >
            Use an open brief <ArrowRight size={17} aria-hidden />
          </button>
        )}
      </DirectoryHeading>
      <Shortlist
        list={list}
        target={campaign}
        board={board}
        now={now}
        actions={actions}
      />
      <div className="pm-split">
        <section className="pm-stack">
          {creator.cover && (
            <img
              src={"/api/media/" + creator.cover}
              className="pm-cover"
              alt=""
            />
          )}
          <h2>
            @{creator.handle} · {creator.category} · {creator.language}
          </h2>
          <p>{creator.pitch}</p>
          <a
            className="pm-link"
            href={creator.url}
            target="_blank"
            rel="noreferrer"
          >
            Open on {creator.platform} <ArrowUpRight size={15} />
          </a>
          {creator.schedule && <p>{creator.schedule}</p>}
          {creator.audience != null && (
            <p>
              Average live viewers · {creator.audience.toLocaleString("en-US")}{" "}
              (creator estimate)
            </p>
          )}
          <AudienceSummary value={creator.targetAudience} brand={false} />
          <Highlights creator={creator} />
        </section>
        <aside className="pm-stack pm-paper">
          <h2>Suggested rate</h2>
          <Rate value={creator} />
          <PublishedTerms creator={creator} now={now} />
          <p>
            {creator.placements.length
              ? "Banner positions · " +
                creator.placements.map((k) => placements[k].label).join(", ")
              : "Text spots only"}
          </p>
          {creator.completed > 0 && (
            <p>{creator.completed} settled spots on Fanfold</p>
          )}
          {canCompare && (
            <>
              <h2>Use an open brief</h2>
              <select
                ref={briefSelect}
                aria-label="My open briefs"
                value={campaign?.id ?? ""}
                onChange={(e) => {
                  pick(e.target.value);
                  rememberComparison(
                    board.actor,
                    creator.handle,
                    e.target.value,
                  );
                }}
              >
                <option value="">Select a brief</option>
                {own.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
              {campaign && result && (
                <>
                  <FitDetails result={result} />
                  {(!result.blocked ||
                    board.deals.some(
                      (d) =>
                        d.campaignId === campaign.id &&
                        d.creator === creator.handle,
                    )) && (
                    <CreatorInvite
                      key={campaign.id}
                      campaign={campaign}
                      creator={creator}
                      {...actions}
                    />
                  )}
                </>
              )}
            </>
          )}
          {!self && (
            <a className="pm-link" href={"#p/" + creator.handle + "/sponsor"}>
              Request a spot directly <ArrowRight size={16} />
            </a>
          )}
        </aside>
      </div>
    </>
  );
}
