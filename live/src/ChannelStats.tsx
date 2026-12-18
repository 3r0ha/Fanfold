import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  LockKeyhole,
} from "lucide-react";
import type {
  PlatformSnapshot,
  Provider,
  StatsRecord,
  StatsSettings,
} from "../shared/platformStats.ts";
import { channelPlatforms } from "../shared/platformStats.ts";
import { api } from "./document";
import "./channel-stats.css";

const AudienceCsvPreview = lazy(() => import("./AudienceCsvPreview"));

const providers = ["youtube", "twitch", "kick"] as const;
const sources = {
  youtube: {
    label: channelPlatforms.youtube,
    login: "accounts.google.com",
    description:
      "See subscribers, views and where your audience lives. YouTube shares age and gender when enough viewers qualify.",
    retention: "7 days",
    privacy: "https://policies.google.com/privacy",
    revoke: "https://security.google.com/settings/security/permissions",
    account: "Google",
  },
  twitch: {
    label: channelPlatforms.twitch,
    login: "id.twitch.tv",
    description:
      "Follower count and, if you’re live, current viewers, category and language.",
    retention: "24 hours",
    privacy: "https://legal.twitch.com/en/legal/privacy-notice/",
    revoke: "https://www.twitch.tv/settings/connections",
    account: "Twitch",
  },
  kick: {
    label: channelPlatforms.kick,
    login: "id.kick.com",
    description:
      "Active subscribers where available and, if you’re live, current viewers, category and language.",
    retention: "24 hours",
    privacy: "https://kick.com/privacy-policy",
    revoke:
      "https://help.kick.com/en/articles/14994505-managing-your-viewer-profile-and-privacy-settings-on-kick",
    account: "Kick",
  },
};
const stamp = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZoneName: "short",
});
const day = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const regions = new Intl.DisplayNames("en", { type: "region" });
const number = new Intl.NumberFormat("en").format;
const metric = (value?: number) =>
  value === undefined ? "Unavailable" : number(value);
const external = { target: "_blank", rel: "noopener noreferrer" };

function Report({ snapshot: s }: { snapshot: PlatformSnapshot }) {
  if (s.provider === "twitch" || s.provider === "kick")
    return (
      <>
        <dl className="cs-metrics">
          <div>
            <dt>
              {s.provider === "kick" ? "Active subscribers" : "Followers"}
            </dt>
            <dd>
              {metric(
                s.provider === "kick" ? s.activeSubscribers : s.followers,
              )}
            </dd>
          </div>
          <div>
            <dt>Stream at import</dt>
            <dd>{s.live ? number(s.live.viewers) + " viewers" : "Offline"}</dd>
          </div>
          {s.live?.category && (
            <div>
              <dt>Category</dt>
              <dd>{s.live.category}</dd>
            </div>
          )}
          {s.live?.language && (
            <div>
              <dt>Language</dt>
              <dd>{s.live.language}</dd>
            </div>
          )}
        </dl>
        <p>
          The viewer count describes one point in time.{" "}
          {sources[s.provider].label} doesn’t supply age or gender in this
          report.
        </p>
      </>
    );

  return (
    <>
      <dl className="cs-metrics">
        <div>
          <dt>Subscribers at import</dt>
          <dd>{metric(s.subscribers)}</dd>
        </div>
        <div>
          <dt>Views in 28 days</dt>
          <dd>{metric(s.views)}</dd>
        </div>
      </dl>
      <p>
        YouTube Analytics from{" "}
        <time dateTime={s.startDate}>
          {day.format(Date.parse(s.startDate))}
        </time>{" "}
        to <time dateTime={s.endDate}>{day.format(Date.parse(s.endDate))}</time>
        . YouTube may withhold small samples. Missing values are unknown.
      </p>
      <div className="cs-tables">
        {s.demographics.length ? (
          <table>
            <caption>Signed-in viewers</caption>
            <thead>
              <tr>
                <th scope="col">Age</th>
                <th scope="col">Gender</th>
                <th scope="col">Share</th>
              </tr>
            </thead>
            <tbody>
              {s.demographics.map((d) => (
                <tr key={d.ageGroup + "/" + d.gender}>
                  <td>
                    {d.ageGroup === "age65-"
                      ? "65+"
                      : d.ageGroup.replace(/^age(?=\d)/, "")}
                  </td>
                  <td>{d.gender.replaceAll("_", " ")}</td>
                  <td>{d.viewerPercentage}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>No age or gender breakdown available.</p>
        )}
        {s.countries.length ? (
          <table>
            <caption>Top countries by views (up to 10)</caption>
            <thead>
              <tr>
                <th scope="col">Country</th>
                <th scope="col">Views</th>
              </tr>
            </thead>
            <tbody>
              {s.countries.map((c) => (
                <tr key={c.country}>
                  <td>
                    {/^[A-Z]{2}$/.test(c.country)
                      ? regions.of(c.country)
                      : c.country}
                  </td>
                  <td>{number(c.views)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>No country breakdown available.</p>
        )}
      </div>
    </>
  );
}

function ProviderLinks({ provider }: { provider: Provider }) {
  const source = sources[provider];
  return (
    <div className="cs-links">
      <a href={source.privacy} {...external}>
        {source.account} privacy policy
      </a>
      <a href={source.revoke} {...external}>
        {provider === "kick"
          ? "How to revoke access on Kick"
          : "Revoke access on " + source.account}
      </a>
    </div>
  );
}

function Consent({
  provider,
  hasRecord,
  disabled,
  start,
}: {
  provider: Provider;
  hasRecord: boolean;
  disabled: boolean;
  start: () => void;
}) {
  const source = sources[provider];
  const form = (
    <form
      className="cs-permission"
      onSubmit={(event) => {
        event.preventDefault();
        start();
      }}
    >
      {hasRecord && (
        <p>A new import replaces this report for up to {source.retention}.</p>
      )}
      <label>
        <input type="checkbox" required disabled={disabled} />
        <span>
          I agree to the{" "}
          <a
            href="#docs/partnerships/connect-platform-statistics"
            {...external}
          >
            Fanfold data policy
          </a>
          {provider === "youtube" && (
            <>
              {" "}
              and the{" "}
              <a href="https://www.youtube.com/t/terms" {...external}>
                YouTube Terms of Service
              </a>
            </>
          )}{" "}
          and allow this one-time import.
        </span>
      </label>
      <button className="btn accent" type="submit" disabled={disabled}>
        Continue to {source.account}
        <ArrowUpRight size={16} aria-hidden />
      </button>
    </form>
  );
  return hasRecord ? (
    <details className="cs-consent">
      <summary>Refresh from {source.label}</summary>
      {form}
    </details>
  ) : (
    form
  );
}

type ProfileActions = {
  currentUrl: string;
  profileRoute: string;
  onUseLink: (snapshot: PlatformSnapshot) => void;
};
type SettingsProps = ProfileActions & {
  handle: string;
  view?: string;
  returningProvider?: Provider;
  prepareImport: (provider: Provider) => boolean;
};

function SourceRow({
  provider,
  record,
  configured,
  disabled,
  run,
  currentUrl,
  profileRoute,
  onUseLink,
}: ProfileActions & {
  provider: Provider;
  record?: StatsRecord;
  configured: boolean;
  disabled: boolean;
  run: (operation: "start" | "delete") => void;
}) {
  const { label, description, retention } = sources[provider];
  return (
    <section className="cs-row" aria-label={label}>
      <div className="cs-source">
        <h2>{record ? label : "Import from " + label}</h2>
        {record ? (
          <>
            <a href={record.snapshot.url} {...external}>
              <bdi>{record.snapshot.name}</bdi>{" "}
              <ArrowUpRight size={14} aria-hidden />
            </a>
            {currentUrl.trim() === record.snapshot.url ? (
              <a className="cs-profile" href={profileRoute}>
                Edit creator profile <ArrowRight size={16} aria-hidden />
              </a>
            ) : (
              <button
                type="button"
                className="btn accent cs-profile"
                disabled={disabled}
                onClick={() => onUseLink(record.snapshot)}
              >
                Use channel link in profile <ArrowRight size={16} aria-hidden />
              </button>
            )}
            <p>
              Imported{" "}
              <time dateTime={record.fetchedAt}>
                {stamp.format(Date.parse(record.fetchedAt))}
              </time>
            </p>
            <p>
              Expires{" "}
              <time dateTime={record.expiresAt}>
                {stamp.format(Date.parse(record.expiresAt))}
              </time>
            </p>
          </>
        ) : (
          <>
            <p>{description}</p>
            <p>
              {provider === "youtube" && "Covers the last 28 days. "}Delete the
              report anytime. It expires after {retention}.
            </p>
          </>
        )}
      </div>
      <div className="cs-tools">
        {record && <Report snapshot={record.snapshot} />}
        {configured && (
          <Consent
            provider={provider}
            hasRecord={!!record}
            disabled={disabled}
            start={() => run("start")}
          />
        )}
        {record && (
          <button
            className="cs-delete"
            type="button"
            disabled={disabled}
            onClick={() => {
              if (
                window.confirm(
                  "Delete the saved " +
                    label +
                    " report for " +
                    record.snapshot.name +
                    " from Fanfold? This leaves your channel and profile unchanged.",
                )
              )
                run("delete");
            }}
          >
            Delete {label} report
          </button>
        )}
        <ProviderLinks provider={provider} />
      </div>
    </section>
  );
}

function Settings({
  handle,
  view,
  retry,
  returningProvider,
  prepareImport,
  ...profile
}: SettingsProps & { retry: () => void }) {
  const heading = useId();
  const root = useRef<HTMLElement>(null);
  const [data, setData] = useState<StatsSettings>();
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [selected, select] = useState<Provider | undefined>(returningProvider);
  const [csv, showCsv] = useState(false);
  const returned = view === "connected" || view === "failed" ? view : null;
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    if (returned) root.current?.focus();
    return () => {
      active.current = false;
    };
  }, [returned]);

  useEffect(() => {
    let done = false;
    fail("");
    api<StatsSettings>("partners/stats")
      .then((result) => {
        if (done) return;
        if (result.actor !== handle) throw Error();
        setData({
          ...result,
          records: result.records.filter(
            (r) => Date.parse(r.expiresAt) > Date.now(),
          ),
        });
      })
      .catch(() => {
        if (!done) {
          setData(undefined);
          fail(
            "Couldn’t load your channel statistics. Check your sign-in and try again.",
          );
        }
      });
    return () => {
      done = true;
    };
  }, [handle]);

  useEffect(() => {
    if (!data?.records.length) return;
    const expires = Math.min(
      ...data.records.map((r) => Date.parse(r.expiresAt)),
    );
    const timer = window.setTimeout(
      () => {
        setData(
          (current) =>
            current && {
              ...current,
              records: current.records.filter(
                (r) => Date.parse(r.expiresAt) > Date.now(),
              ),
            },
        );
        setNotice(
          "A saved report expired. Import it again for fresh statistics.",
        );
      },
      Math.max(0, expires - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [data]);

  async function run(
    provider: Provider,
    operation: "start" | "delete",
    record?: StatsRecord,
  ) {
    if (busy) return;
    setBusy(true);
    fail("");
    const path = "partners/stats/" + provider + "/" + operation;
    const source = sources[provider];
    try {
      if (operation === "start") {
        setNotice("Opening " + source.account + "…");
        const { url } = await api<{ url: string }>(path, { actor: handle });
        const target = new URL(url);
        if (
          target.protocol !== "https:" ||
          target.host !== source.login ||
          target.username ||
          target.password
        )
          throw Error();
        if (!active.current) return;
        if (prepareImport(provider)) {
          window.location.assign(target.href);
          return;
        }
        setNotice("");
        setBusy(false);
        return;
      }
      if (!record) throw Error();
      const result = await api<{ ok: boolean }>(path, {
        actor: handle,
        fetchedAt: record.fetchedAt,
      });
      if (!result.ok) throw Error();
      setData(
        (current) =>
          current && {
            ...current,
            records: current.records.filter((r) => r !== record),
          },
      );
      setNotice(
        source.label +
          " report deleted. Use " +
          source.account +
          " settings to revoke access.",
      );
    } catch {
      setNotice("");
      fail(
        operation === "start"
          ? "Couldn’t open " +
              source.account +
              ". Check your sign-in and try again."
          : "Couldn’t confirm deletion. Reload your reports before trying again.",
      );
    }
    setBusy(false);
  }

  const available = providers.filter(
    (p) =>
      data?.configured[p] ||
      data?.records.some((r) => r.snapshot.provider === p),
  );
  const recent = data?.records.reduce<StatsRecord | undefined>(
    (last, r) => (!last || r.fetchedAt > last.fetchedAt ? r : last),
    undefined,
  );
  const provider =
    selected && available.includes(selected)
      ? selected
      : (recent?.snapshot.provider ?? available[0]);
  const record = data?.records.find((r) => r.snapshot.provider === provider);
  return (
    <section
      className="cs-panel"
      aria-labelledby={heading}
      tabIndex={-1}
      ref={root}
    >
      <div className="cs-heading">
        <h1 id={heading}>Channel statistics</h1>
        <a href={profile.profileRoute}>
          Edit profile <ArrowRight size={16} aria-hidden />
        </a>
      </div>
      <p>
        <LockKeyhole size={15} aria-hidden /> Private to you. Importing won’t
        change your public profile.
      </p>
      {!data && !error && <p role="status">Loading reports…</p>}
      {notice && <p role="status">{notice}</p>}
      {!notice &&
        !error &&
        data &&
        returned === "connected" &&
        record &&
        (!returningProvider || returningProvider === provider) && (
          <p role="status">Your private report is ready.</p>
        )}
      {!notice && !error && returned === "failed" && (
        <p role="alert">
          The import didn’t finish. Choose a channel you manage and allow read
          access when you try again.
        </p>
      )}
      {error && (
        <div className="cs-error">
          <p role="alert">{error}</p>
          <button type="button" className="btn" onClick={retry}>
            Reload reports
          </button>
        </div>
      )}
      {data && (
        <>
          {available.length > 1 && (
            <fieldset aria-label="Choose platform" className="cs-choices">
              {available.map((p) => (
                <button
                  type="button"
                  key={p}
                  disabled={busy}
                  aria-pressed={p === provider}
                  onClick={() => select(p)}
                >
                  {sources[p].label}
                </button>
              ))}
            </fieldset>
          )}
          {provider && (
            <SourceRow
              key={provider + "-" + (record?.fetchedAt ?? "new")}
              {...profile}
              provider={provider}
              record={record}
              configured={data.configured[provider]}
              disabled={busy}
              run={(op) => run(provider, op, record)}
            />
          )}
          {provider && (
            <button
              type="button"
              className="cs-csv"
              aria-expanded={csv}
              onClick={() => showCsv(!csv)}
            >
              Preview a CSV file <ChevronDown size={16} aria-hidden />
            </button>
          )}
          {(!provider || csv) && (
            <Suspense fallback={<p role="status">Loading CSV preview…</p>}>
              <AudienceCsvPreview />
            </Suspense>
          )}
        </>
      )}
    </section>
  );
}

export function StatsSettingsPanel(props: SettingsProps) {
  const [reload, setReload] = useState(0);
  useEffect(() => {
    function onReturn(event: PageTransitionEvent) {
      if (event.persisted) setReload((n) => n + 1);
    }
    window.addEventListener("pageshow", onReturn);
    return () => window.removeEventListener("pageshow", onReturn);
  }, []);
  return (
    <Settings
      key={props.handle + "-" + reload}
      {...props}
      retry={() => setReload((n) => n + 1)}
    />
  );
}
