import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { Printer } from "lucide-react";
import type { Channel } from "../shared/channel.ts";
import {
  partnerPrice,
  type PartnerBoard,
  type Profile,
} from "../shared/partners.ts";
import type { StatsSettings } from "../shared/platformStats.ts";
import {
  kitReport,
  kitSelection,
  type KitReport,
  type KitResult,
} from "./kitReport.ts";
import "./media-kit.css";

const stamp = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});
const dateTime = (iso: string) => stamp.format(Date.parse(iso)) + " UTC";
const link = { target: "_blank", rel: "noopener noreferrer" };
type Props = { channel: Channel; board: PartnerBoard };
type Saved = Props & { profile: Profile };

function Imported({ report }: { report: KitReport }) {
  return (
    <section className="mk-imported">
      <h3>{report.source} statistics</h3>
      <p className="mk-small">
        Private report imported {dateTime(report.fetchedAt)}. Report expires{" "}
        {dateTime(report.expiresAt)}.
      </p>
      {report.metrics.map((metric) => (
        <div key={metric.id}>
          <div className="mk-pair">
            <strong>{metric.label}</strong>
            {metric.breakdown ? null : <span>{metric.value}</span>}
          </div>
          {metric.period && <p className="mk-small">{metric.period}</p>}
          {metric.breakdown && (
            <dl>
              {metric.breakdown.map(([label, value]) => (
                <div className="mk-pair" key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      ))}
      {report.metrics.some((m) => m.breakdown) && (
        <p className="mk-small">YouTube may withhold small audience groups.</p>
      )}
    </section>
  );
}

function Sheet({
  channel,
  board,
  profile: p,
  report,
}: { report?: KitReport } & Saved) {
  const { page, handle } = channel;
  const listed = p.listed && board.creators.some((c) => c.handle === handle);
  const a = p.targetAudience;
  const audience = [
    ["Average live viewers", p.audience?.toLocaleString("en-US")],
    ["Age", a.ages.join(", ")],
    ["Gender", a.genders.join(", ")],
    ["Regions", a.regions.join(", ")],
    ["Interests", a.interests.join(", ")],
  ].filter(([, value]) => value);
  const slots = (p.availability ?? []).filter(
    (s) => Date.parse(s) > Date.now(),
  );
  const offer = page.offers.find((o) => o.kind === "sponsor" && o.enabled);
  const rates = p.rateCard?.length
    ? p.rateCard
    : offer && !page.paused
      ? [
          {
            format: offer.label,
            amount: board.payments ? offer.amount : 0,
            seconds: offer.seconds,
          },
        ]
      : [];
  return (
    <article className="mk-sheet" aria-label="Media kit preview">
      <header>
        {page.avatar && (
          <img
            src={"/api/media/" + page.avatar}
            width={66}
            height={66}
            alt=""
          />
        )}
        <div>
          <h2>{page.name}</h2>
          <p>
            {p.platform} · {p.category} · {p.language}
          </p>
          <a {...link} href={p.url}>
            {p.url}
          </a>
        </div>
      </header>
      <p className="mk-pitch">{p.pitch}</p>
      {audience.length > 0 && (
        <section>
          <h3>Audience estimates</h3>
          <p className="mk-small">Provided by the creator.</p>
          <dl>
            {audience.map(([label, value]) => (
              <div className="mk-line" key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <section>
        <h3>Sponsorship rates</h3>
        {rates.length ? (
          <table>
            <thead>
              <tr>
                <th scope="col">Format</th>
                <th scope="col">Length</th>
                <th scope="col">Rate</th>
              </tr>
            </thead>
            <tbody>
              {rates.map((rate) => (
                <tr key={rate.format}>
                  <th scope="row">{rate.format}</th>
                  <td>{rate.seconds} sec</td>
                  <td>{partnerPrice(rate.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>Ask the creator for a quote.</p>
        )}
        {p.excludedCategories?.length ? (
          <p>Excluded categories · {p.excludedCategories.join(", ")}</p>
        ) : null}
      </section>
      {(p.schedule || slots.length > 0) && (
        <section>
          <h3>Availability</h3>
          {p.schedule && <p>{p.schedule}</p>}
          {slots.length > 0 && (
            <ul>
              {slots.map((s) => (
                <li key={s}>
                  <time dateTime={s}>{dateTime(s)}</time>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {p.highlights?.length ? (
        <section>
          <h3>Stream highlights</h3>
          {p.highlights.map((clip) => (
            <p key={clip.url}>
              <strong>{clip.title}</strong>
              <br />
              <a {...link} href={clip.url}>
                {clip.url}
              </a>
            </p>
          ))}
        </section>
      ) : null}
      {report && <Imported report={report} />}
      <footer>
        {listed ? (
          <a href={"#partners/creator/" + handle} {...link}>
            Invite @{handle} on Fanfold
          </a>
        ) : (
          <span>@{handle} · Fanfold</span>
        )}
        <time>
          {new Date().toLocaleDateString("en-GB", { dateStyle: "medium" })}
        </time>
      </footer>
    </article>
  );
}

function Editor({ reload, ...props }: Saved & { reload: () => void }) {
  const {
    channel,
    profile: { platform, url },
  } = props;
  const [result, setResult] = useState<KitResult>();
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [warning, warn] = useState("");
  const clock = useRef(0);
  const root = useRef<HTMLDivElement>(null);
  const permission = useRef(0);
  const report = result && "report" in result ? result.report : undefined;
  const selected = kitSelection(report, chosen, Date.now() + clock.current);

  const load = useCallback(async () => {
    const response = await fetch("/api/partners/stats", {
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error();
    const settings: StatsSettings = await response.json();
    const now = Date.parse(response.headers.get("Date") ?? "") || Date.now();
    clock.current = now - Date.now();
    return kitReport(settings, channel.handle, { platform, url }, now);
  }, [channel.handle, platform, url]);
  useEffect(() => {
    let active = true;
    setChosen([]);
    setResult(undefined);
    load()
      .then((value) => {
        if (active) setResult(value);
      })
      .catch(() => {
        if (active)
          setResult({
            message:
              "Couldn’t load your reports. You can still print the profile.",
          });
      });
    function clear() {
      root.current?.removeAttribute("data-print-report");
    }
    // A browser print shortcut cannot revalidate a private report in time.
    // Reveal selected fields for one print job only, after the fresh owner GET.
    function beforePrint() {
      if (permission.current > Date.now() + clock.current)
        root.current?.setAttribute("data-print-report", "true");
      else clear();
      permission.current = 0;
    }
    function restored(event: PageTransitionEvent) {
      if (event.persisted) reload();
    }
    window.addEventListener("beforeprint", beforePrint);
    window.addEventListener("afterprint", clear);
    window.addEventListener("pageshow", restored);
    return () => {
      active = false;
      window.removeEventListener("beforeprint", beforePrint);
      window.removeEventListener("afterprint", clear);
      window.removeEventListener("pageshow", restored);
    };
  }, [load, reload]);

  useEffect(() => {
    if (!report) return;
    const end = Date.parse(report.expiresAt);
    const timer = window.setTimeout(
      () => {
        setChosen([]);
        setResult({ message: "The report expired. Import a fresh copy." });
      },
      Math.max(0, end - Date.now() - clock.current),
    );
    return () => window.clearTimeout(timer);
  }, [report]);

  async function print() {
    warn("");
    permission.current = 0;
    if (chosen.length) {
      setBusy(true);
      try {
        const fresh = await load();
        if (!root.current) return;
        const latest = kitSelection(
          "report" in fresh ? fresh.report : undefined,
          chosen,
          Date.now() + clock.current,
        );
        if (!latest || JSON.stringify(latest) !== JSON.stringify(selected)) {
          setResult(fresh);
          setChosen([]);
          warn(
            "The report changed. Review the preview and choose your metrics again.",
          );
          return;
        }
        permission.current = Date.parse(latest.expiresAt);
      } catch {
        setChosen([]);
        setResult({ message: "Refresh the report before adding metrics." });
        warn("Couldn’t confirm the report. Check again or print without it.");
        return;
      } finally {
        setBusy(false);
      }
    }
    try {
      window.print();
    } catch {
      permission.current = 0;
      warn(
        "Printing is unavailable in this browser. Open the media kit in a browser with print support.",
      );
    }
  }

  return (
    <div className="mk-editor" ref={root}>
      <div className="pm-heading">
        <h1>Media kit</h1>
        <div className="pm-actions">
          <a className="pm-link" href="#partners/list">
            Edit profile
          </a>
          <button
            type="button"
            className="pm-primary"
            disabled={busy}
            onClick={print}
          >
            <Printer size={17} aria-hidden />
            {busy ? "Checking report…" : "Print or save PDF"}
          </button>
        </div>
      </div>
      {warning && (
        <p className="mk-warning" role="alert">
          {warning}
        </p>
      )}
      <div className="mk-layout">
        <aside aria-label="Media kit settings">
          <h2>Include platform data</h2>
          <p>
            Your saved profile and rates are in the preview. Printing creates a
            copy you control. Nothing is published.
          </p>
          {!result && <p role="status">Checking reports…</p>}
          {result && "message" in result && (
            <p role="status">{result.message}</p>
          )}
          {report && (
            <>
              <p>
                {report.source} · {dateTime(report.fetchedAt)}
                <br />
                Expires {dateTime(report.expiresAt)}
              </p>
              <fieldset disabled={busy}>
                <legend>Choose what to include</legend>
                {report.metrics.map((m) => (
                  <label key={m.id}>
                    <input
                      type="checkbox"
                      checked={chosen.includes(m.id)}
                      onChange={(event) => {
                        setChosen(
                          event.target.checked
                            ? [...chosen, m.id]
                            : chosen.filter((id) => id !== m.id),
                        );
                        warn("");
                      }}
                    />
                    <span>{m.label}</span>
                    {!m.breakdown && <strong>{m.value}</strong>}
                  </label>
                ))}
              </fieldset>
              {chosen.length > 0 && (
                <p role="status">
                  Only the print button includes selected metrics. Keep the copy
                  private. Saved files remain after the report expires.
                </p>
              )}
            </>
          )}
          <div className="pm-actions">
            <a className="pm-link" href="#partners/list/stats">
              Channel statistics
            </a>
            {chosen.length > 0 && (
              <button
                type="button"
                className="pm-link"
                disabled={busy}
                onClick={() => setChosen([])}
              >
                Clear selection
              </button>
            )}
            {!report && result && (
              <button className="pm-link" type="button" onClick={reload}>
                Check again
              </button>
            )}
          </div>
        </aside>
        <Sheet {...props} report={selected} />
      </div>
    </div>
  );
}

export function MediaKit({ channel, board }: Props) {
  const [retry, reload] = useReducer((n: number) => n + 1, 0);
  if (!channel?.handle || board.actor !== channel.handle)
    return (
      <div className="pm-join">
        <h1>Media kit</h1>
        <a className="pm-primary" href="#account/login/partners/kit">
          Sign in to your channel
        </a>
      </div>
    );
  if (!board.profile)
    return (
      <div className="pm-join">
        <h1>Media kit</h1>
        <p>
          Save a channel profile to prepare your media kit. You can keep it
          unlisted.
        </p>
        <a className="pm-primary" href="#partners/list">
          Create channel profile
        </a>
      </div>
    );
  return (
    <Editor
      key={channel.handle + "-" + board.profileRevision + "-" + retry}
      reload={reload}
      channel={channel}
      board={board}
      profile={board.profile}
    />
  );
}
