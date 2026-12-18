import {
  cloneElement,
  lazy,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  ChartNoAxesColumn,
  Plus,
} from "lucide-react";
import { emptyAudience, matchAudience } from "../shared/audience.ts";
import { placements, type Banner } from "../shared/banner.ts";
import { defaultPage, type Channel } from "../shared/channel.ts";
import {
  BriefSchema,
  HighlightSchema,
  ProfileSchema,
  categories,
  languages,
  platforms,
  partnerPrice,
  type Brief,
  type Campaign,
  type Creator,
  type Profile,
  type PartnerBoard,
  type PartnerCommand,
  type PartnerResult,
} from "../shared/partners.ts";
import { requiredMs } from "../shared/playback.ts";
import { AudienceFields, AudienceSummary } from "./AudienceFields";
import { BannerPicker } from "./BannerPicker";
import {
  briefAudience,
  draftTerms,
  initialBriefRate,
  reviewBrief,
} from "./briefApplication.ts";
import { CreatorTerms } from "./CreatorTerms";
import { CreatorRate } from "./CreatorInvites";
import { brandCategories, blocksCategory } from "../shared/creatorTerms.ts";
import { StatsSettingsPanel } from "./ChannelStats";
import {
  clearDraft,
  keepDraft,
  profileLink,
  readDraft,
  statsView,
} from "./channelImport.ts";
import type { PlatformSnapshot, Provider } from "../shared/platformStats.ts";
import { SponsorPreview } from "./Sponsor";
import "./partner-forms.css";
const BrandedBanner = lazy(() =>
  import("./BrandedBanner").then((m) => ({ default: m.BrandedBanner })),
);

type Props = {
  board: PartnerBoard;
  channel: Channel;
  target?: Creator;
  busy: boolean;
  submit: (cmd: PartnerCommand) => Promise<PartnerResult>;
};

const oneLine = (value: string) => value.replace(/[\r\n]+/g, " ").trim();

function Field({
  title,
  children,
  hint,
}: {
  title: string;
  children: ReactElement<{ id?: string; "aria-describedby"?: string }>;
  hint?: string;
}) {
  const id = useId();
  const help = hint ? id + "-help" : undefined;
  return (
    <div className="pf-field">
      <label htmlFor={id}>{title}</label>
      {cloneElement(children, { id, "aria-describedby": help })}
      {hint && <small id={help}>{hint}</small>}
    </div>
  );
}

function Select<T extends string>({
  title,
  value,
  choices,
  onChange,
}: {
  title: string;
  value: T;
  choices: readonly T[];
  onChange: (value: T) => void;
}) {
  return (
    <Field title={title}>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {choices.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
    </Field>
  );
}

function StreamFields({
  category,
  language,
  onCategory,
  onLanguage,
  any = false,
}: {
  category: Brief["category"];
  language: Brief["language"];
  onCategory: (value: Brief["category"]) => void;
  onLanguage: (value: Brief["language"]) => void;
  any?: boolean;
}) {
  return (
    <div className="pf-pair">
      <Select
        title="Stream category"
        value={category}
        choices={any ? ["Any", ...categories] : categories}
        onChange={onCategory}
      />
      <Select
        title="Stream language"
        value={language}
        choices={any ? ["Any", ...languages] : languages}
        onChange={onLanguage}
      />
    </div>
  );
}

// The owner may leave this form open through many refreshes. Keep its original
// revision and actor until it is submitted, so stale edits cannot win silently.
function Form({
  title,
  intro,
  children,
  summary,
  action,
  busy,
  save,
  disabled,
}: {
  title: string;
  intro: ReactNode;
  children: ReactNode;
  summary: ReactNode;
  action: string;
  busy: boolean;
  disabled?: boolean;
  save: () => Promise<PartnerResult>;
}) {
  const [error, setError] = useState("");
  const waiting = useRef(false);
  const problem = useRef<HTMLParagraphElement>(null);
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || disabled || waiting.current) return;
    waiting.current = true;
    setError("");
    try {
      await save();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Couldn’t save this change. Try again.",
      );
      requestAnimationFrame(() => problem.current?.focus());
    } finally {
      waiting.current = false;
    }
  }
  return (
    <form className="pf-form" onSubmit={send} onChange={() => setError("")}>
      <header className="pf-hd">
        <h2>{title}</h2>
        <p>{intro}</p>
      </header>
      <fieldset className="pf-layout" disabled={busy}>
        <div className="pf-edit">{children}</div>
        <div className="pf-review">
          {summary}
          {error && (
            <p className="pf-error" role="alert" tabIndex={-1} ref={problem}>
              {error}
            </p>
          )}
          <button
            type="submit"
            className="btn accent"
            disabled={busy || disabled}
          >
            {busy ? "Saving…" : action}
          </button>
        </div>
      </fieldset>
    </form>
  );
}

const examples = {
  Twitch: "https://www.twitch.tv/yourchannel",
  YouTube: "https://www.youtube.com/@yourchannel",
  Kick: "https://kick.com/yourchannel",
  Other: "https://example.com/yourchannel",
};

type HighlightDraft = NonNullable<Profile["highlights"]>[number] & {
  id: number;
};

function Highlights({
  clips,
  listed,
  onChange,
}: {
  clips: HighlightDraft[];
  listed: boolean;
  onChange: (next: HighlightDraft[]) => void;
}) {
  const nextId = useRef(clips.length);
  const section = useRef<HTMLElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const urls = clips.map(
    ({ url }) => HighlightSchema.shape.url.safeParse(url).data,
  );

  function focusLink(index: number) {
    requestAnimationFrame(() => {
      const links =
        section.current?.querySelectorAll<HTMLInputElement>(
          'input[type="url"]',
        );
      (links?.[index] ?? addButton.current)?.focus();
    });
  }
  function edit(index: number, patch: Partial<HighlightDraft>) {
    onChange(
      clips.map((clip, i) => (i === index ? { ...clip, ...patch } : clip)),
    );
  }
  function move(from: number, to: number) {
    const next = [...clips];
    [next[from], next[to]] = [next[to], next[from]];
    onChange(next);
    focusLink(to);
  }
  function remove(index: number) {
    onChange(clips.filter((_, i) => i !== index));
    focusLink(index);
  }
  function add() {
    onChange([...clips, { id: nextId.current++, url: "", title: "" }]);
    focusLink(clips.length);
  }
  return (
    <section ref={section} className="pf-clips">
      <h3>Stream highlights (optional)</h3>
      <p className="pf-help">
        Add up to three Twitch clips or YouTube videos.{" "}
        {listed
          ? "Anyone viewing your listing can open these links."
          : "Only sponsors you share your profile with can see these links here."}
      </p>
      {clips.map(({ id, url, title }, i) => {
        const name = "highlight " + (i + 1);
        const urlError =
          url && !urls[i]
            ? "Paste a public HTTPS link to a Twitch clip or YouTube video."
            : urls[i] && urls.indexOf(urls[i]) !== i
              ? "This video is already in your highlights. Choose another."
              : "";
        return (
          <fieldset
            key={id}
            className="pf-clip"
            aria-label={"Highlight " + (i + 1)}
          >
            <div className="pf-clip-tools">
              <strong>Highlight {i + 1}</strong>
              <button
                type="button"
                className="icon-btn"
                aria-label={"Move " + name + " up"}
                disabled={i === 0}
                onClick={() => move(i, i - 1)}
              >
                <ArrowUp size={17} />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={"Move " + name + " down"}
                disabled={i === clips.length - 1}
                onClick={() => move(i, i + 1)}
              >
                <ArrowDown size={17} />
              </button>
              <button
                type="button"
                className="pf-remove"
                aria-label={"Remove " + name}
                onClick={() => remove(i)}
              >
                Remove
              </button>
            </div>
            <Field title="Video link">
              <input
                required
                type="url"
                ref={(el) => el?.setCustomValidity(urlError)}
                placeholder="https://clips.twitch.tv/…"
                maxLength={300}
                value={url}
                onChange={(e) => edit(i, { url: e.target.value })}
              />
            </Field>
            <Field title="Caption">
              <input
                required
                ref={(el) =>
                  el?.setCustomValidity(
                    title &&
                      !HighlightSchema.shape.title.safeParse(title).success
                      ? "Add a short caption in plain text."
                      : "",
                  )
                }
                maxLength={70}
                value={title}
                placeholder="Chat picks the next speedrun challenge"
                onChange={(e) => edit(i, { title: e.target.value })}
              />
            </Field>
          </fieldset>
        );
      })}
      {clips.length < 3 && (
        <button ref={addButton} type="button" className="btn" onClick={add}>
          <Plus size={16} /> Add highlight
        </button>
      )}
    </section>
  );
}

export function ProfileForm({
  channel,
  board,
  busy,
  submit,
  view,
}: Props & { view?: string }) {
  const [{ actor, revision }] = useState(() => ({
    actor: channel.handle,
    revision: board.profileRevision,
  }));
  const [restored] = useState(() => {
    // The browser's Back button can also return to the original import page.
    if (!statsView(view)) return;
    try {
      return readDraft(sessionStorage, actor, revision);
    } catch {
      return;
    }
  });
  const [brief] = useState(
    () => restored?.brief ?? board.campaigns.find((c) => c.id === view)?.id,
  );
  const [profile, setProfile] = useState<Profile>(
    () =>
      restored?.fields?.profile ??
      board.profile ?? {
        platform: "Twitch",
        url: "",
        pitch: "",
        category: "Gaming",
        language: "English",
        schedule: "",
        targetAudience: emptyAudience(),
        listed: false,
      },
  );
  const [size, setSize] = useState(
    () => restored?.fields?.size ?? String(profile.audience ?? ""),
  );
  const [clips, setClips] = useState(() =>
    (restored?.fields?.clips ?? profile.highlights ?? []).map((clip, id) => ({
      ...clip,
      id,
    })),
  );
  const pitchInput = useRef<HTMLTextAreaElement>(null);
  const initial = useRef({ profile, size, clips });
  const [copied, setCopied] = useState(false);
  const update = (patch: Partial<Profile>) => {
    if ("url" in patch || "platform" in patch) setCopied(false);
    setProfile((p) => ({ ...p, ...patch }));
  };
  useEffect(() => {
    function discard() {
      try {
        clearDraft(sessionStorage);
      } catch {
        /* Storage was disabled. */
      }
    }
    discard();
    window.addEventListener("pageshow", discard);
    return () => window.removeEventListener("pageshow", discard);
  }, []);
  function prepareImport(provider: Provider) {
    const changed =
      restored?.fields ||
      initial.current.profile !== profile ||
      initial.current.clips !== clips ||
      initial.current.size !== size;
    try {
      keepDraft(sessionStorage, {
        actor,
        revision,
        brief,
        provider,
        fields: changed ? { profile, size, clips } : undefined,
      });
      return true;
    } catch {
      return (
        !changed ||
        window.confirm(
          "Fanfold can’t keep this draft in your browser. Continue without saving profile edits?",
        )
      );
    }
  }
  const profileRoute = "#partners/list" + (brief ? "/" + brief : "");
  function onUseLink(snapshot: PlatformSnapshot) {
    if (
      profile.url.trim() &&
      profile.url.trim() !== snapshot.url &&
      !window.confirm(
        "Replace the channel link in your draft? Your saved profile stays unchanged until you save.",
      )
    )
      return;
    update(profileLink(snapshot));
    setCopied(true);
    location.hash = profileRoute;
  }
  useEffect(() => {
    if (copied && !statsView(view)) pitchInput.current?.focus();
  }, [copied, view]);
  const offer = channel.page.offers.find((o) => o.kind === "sponsor");
  const positions =
    channel.page.bannerSlots ??
    (Object.keys(placements) as Banner["placement"][]);
  const open = offer?.enabled && !channel.page.paused;
  function save() {
    const result = ProfileSchema.safeParse({
      ...profile,
      pitch: oneLine(profile.pitch),
      url: profile.url.trim(),
      audience: size === "" ? undefined : Number(size),
      highlights: clips.length
        ? clips.map(({ title, url }) => ({
            title: title.trim(),
            url: url.trim(),
          }))
        : undefined,
    });
    if (!result.success) {
      const issue = result.error.issues[0];
      if (issue.path[0] === "url")
        throw Error(
          "Use the public HTTPS link to your " +
            (profile.platform === "Other" ? "stream" : profile.platform) +
            " channel.",
        );
      if (issue.path[0] === "pitch" && !profile.pitch.trim())
        throw Error("Describe your stream before saving.");
      if (issue.path[0] === "highlights" && typeof issue.path[1] === "number") {
        const n = issue.path[1] + 1;
        if (issue.path[2] === "title")
          throw Error("Add a plain text caption for highlight " + n + ".");
        throw Error("Check the link for highlight " + n + ". " + issue.message);
      }
      throw Error(issue.message);
    }
    return submit({ actor, action: "profile", revision, profile: result.data });
  }
  if (statsView(view))
    return (
      <StatsSettingsPanel
        handle={actor}
        view={view}
        returningProvider={restored?.provider}
        profileRoute={profileRoute}
        currentUrl={profile.url}
        onUseLink={onUseLink}
        prepareImport={prepareImport}
      />
    );
  return (
    <>
      <div className="pm-jump">
        <a
          className="pm-link"
          href="#partners/kit"
          target="_blank"
          rel="noopener noreferrer"
          title="Open a media kit from your saved profile in a new tab"
        >
          Build a media kit <ArrowUpRight size={16} aria-hidden />
        </a>
        <a className="pm-link" href="#partners/list/stats">
          <ChartNoAxesColumn size={18} aria-hidden /> Import channel statistics
        </a>
        <button
          type="button"
          className="pm-link"
          onClick={() => document.getElementById("pm-logins")?.focus()}
        >
          Sign-in methods <ArrowDown size={16} aria-hidden />
        </button>
      </div>
      {copied && (
        <p className="pf-imported" role="status">
          Channel link added to your draft. Your statistics stay private.
        </p>
      )}
      <Form
        title="Your creator profile"
        intro="Help brands choose a stream and decide where to place their ad."
        busy={busy}
        save={save}
        action={
          profile.listed
            ? board.profile?.listed
              ? "Save changes"
              : "List my channel"
            : board.profile?.listed
              ? "Unlist and save"
              : "Save profile"
        }
        summary={
          <>
            <h3>What brands see</h3>
            <div className="pf-identity">
              {channel.page.avatar && (
                <img src={"/api/media/" + channel.page.avatar} alt="" />
              )}
              <div>
                <strong>{channel.page.name}</strong>
                <p>@{actor}</p>
              </div>
            </div>
            {profile.pitch.trim() && <p>{profile.pitch}</p>}
            <dl>
              <div>
                <dt>Platform</dt>
                <dd>{profile.platform}</dd>
              </div>
              <div>
                <dt>Category</dt>
                <dd>{profile.category}</dd>
              </div>
              <div>
                <dt>Language</dt>
                <dd>{profile.language}</dd>
              </div>
              {size !== "" && (
                <div>
                  <dt>Avg. viewers</dt>
                  <dd>{Number(size).toLocaleString("en-US")}</dd>
                </div>
              )}
              {offer && (
                <div>
                  <dt>Listed rate</dt>
                  <dd>
                    {partnerPrice(offer.amount)} for {offer.seconds}s
                  </dd>
                </div>
              )}
            </dl>
            {clips.some((clip) => clip.title.trim()) && (
              <div className="pf-clip-summary">
                <strong>Stream highlights</strong>
                <ol>
                  {clips.map(
                    (clip) =>
                      clip.title.trim() && (
                        <li key={clip.id}>{clip.title.trim()}</li>
                      ),
                  )}
                </ol>
              </div>
            )}
            <AudienceSummary value={profile.targetAudience} brand={false} />
            <p className="pf-help">
              {positions.length
                ? "Text ads and banners. Positions include " +
                  positions
                    .map((p) => placements[p].label.toLowerCase())
                    .join(", ") +
                  "."
                : "Text ads only."}
            </p>
            <a href="#channel" target="_blank" rel="noopener">
              Edit sponsor settings <ArrowUpRight size={15} />
            </a>
            {!open && (
              <p className="pf-warning">
                Enable sponsor spots and resume requests to appear in the
                directory.
              </p>
            )}
            <label className="pf-check">
              <input
                type="checkbox"
                checked={profile.listed}
                onChange={(e) => update({ listed: e.target.checked })}
              />
              <span>List my channel for direct invitations</span>
            </label>
            <p className="pf-help">
              {profile.listed
                ? "Anyone can see your profile and audience estimates."
                : "Only sponsors you apply to can see your profile. You won’t receive direct invites."}
            </p>
          </>
        }
      >
        <section>
          <h3>Your channel</h3>
          <div className="pf-url">
            <Select
              title="Platform"
              choices={platforms}
              value={profile.platform}
              onChange={(platform) => update({ platform })}
            />
            <Field title="Public channel link">
              <input
                required
                type="url"
                placeholder={examples[profile.platform]}
                maxLength={300}
                value={profile.url}
                onChange={(e) => update({ url: e.target.value })}
              />
            </Field>
          </div>
          <Field title="What do you stream?">
            <textarea
              ref={pitchInput}
              required
              rows={3}
              maxLength={180}
              placeholder="I test indie games with chat and host a weekly speedrun race."
              value={profile.pitch}
              onChange={(e) => update({ pitch: e.target.value })}
            />
          </Field>
          <StreamFields
            category={profile.category}
            language={profile.language}
            onCategory={(category) => {
              if (category !== "Any") update({ category });
            }}
            onLanguage={(language) => {
              if (language !== "Any") update({ language });
            }}
          />
          <div className="pf-pair">
            <Field title="Schedule (optional)">
              <input
                value={profile.schedule}
                placeholder="Tuesdays at 19:00 UTC"
                maxLength={90}
                onChange={(e) => update({ schedule: e.target.value })}
              />
            </Field>
            <Field
              title="Average live viewers (optional)"
              hint="Your estimate per stream."
            >
              <input
                inputMode="numeric"
                type="number"
                min={0}
                max={100000000}
                value={size}
                onChange={(e) => setSize(e.target.value)}
              />
            </Field>
          </div>
        </section>
        <CreatorTerms
          profile={profile}
          update={update}
          payments={board.payments}
          positions={positions}
        />
        <Highlights clips={clips} onChange={setClips} listed={profile.listed} />
        <AudienceFields
          value={profile.targetAudience}
          onChange={(targetAudience) => update({ targetAudience })}
          brand={false}
        />
      </Form>
    </>
  );
}

const minute = 60_000,
  day = 1440 * minute;
const deadlineFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
function localDate(ms: number) {
  const time = new Date(ms);
  return new Date(ms - time.getTimezoneOffset() * minute)
    .toISOString()
    .slice(0, 16);
}

function AdPreview({
  name,
  message,
  banner,
  amount,
  seconds,
  requireObs,
}: Pick<Brief, "message" | "banner" | "amount" | "seconds" | "requireObs"> & {
  name: string;
}) {
  const page = defaultPage("Sample");
  const placement = page.offers.find((o) => o.kind === "sponsor")!;
  if (
    !Number.isInteger(seconds) ||
    seconds < 5 ||
    seconds > 90 ||
    amount > 100 ||
    amount < 0 ||
    !Number.isInteger(amount)
  )
    return null;
  placement.seconds = seconds;
  placement.amount = amount;
  return (
    <SponsorPreview
      page={page}
      name={name}
      message={message}
      banner={banner}
      amount={amount}
      requireObs={requireObs}
    />
  );
}

export function BriefForm({
  board,
  channel,
  target,
  busy,
  submit,
  repeat,
}: Props & { repeat?: Campaign }) {
  const [{ actor, earliest, latest }] = useState(() => ({
    actor: channel.handle,
    earliest: localDate(Date.now() + 2 * minute),
    latest: localDate(Date.now() + 90 * day),
  }));
  const [end, setEnd] = useState(() => localDate(Date.now() + 7 * day));
  const endsAt = new Date(end);
  const [brand, setBrand] = useState(repeat?.brand ?? channel.page.name);
  const [brandCategory, setBrandCategory] = useState(
    repeat?.brandCategory ?? "",
  );
  const excluded = !!target && blocksCategory(target, { brandCategory });
  const categoryError = excluded
    ? "This creator excludes your advertiser category."
    : "";
  const [title, setTitle] = useState(repeat?.title ?? "");
  const [description, setDescription] = useState(repeat?.description ?? "");
  const [message, setMessage] = useState(
    repeat?.banner ? "" : (repeat?.message ?? ""),
  );
  const [banner, setBanner] = useState<Banner | undefined>(
    repeat?.destination ? undefined : repeat?.banner,
  );
  const [destination, setDestination] = useState("");
  const [generating, setGenerating] = useState(false);
  const [requireWitness, setRequireWitness] = useState(
    !!repeat?.requireWitness,
  );
  const [uploading, setUploading] = useState(false);
  const [category, setCategory] = useState<Brief["category"]>(
    repeat?.category ?? target?.category ?? "Any",
  );
  const [language, setLanguage] = useState<Brief["language"]>(
    repeat?.language ?? target?.language ?? "Any",
  );
  const [targetAudience, setAudience] = useState(
    () => repeat?.targetAudience ?? emptyAudience(),
  );
  const comparison =
    target && matchAudience({ targetAudience, language, category }, target);
  const [spots, setSpots] = useState(String(repeat?.slots ?? 1));
  const canPay = board.payments && target?.paidEligible !== false;
  const [terms, setTerms] = useState(() => draftTerms(board, repeat));
  const current = draftTerms(board);
  const [rate, setRate] = useState(() =>
    String(initialBriefRate(board, target, repeat)),
  );
  const [wasPaid, setWasPaid] = useState(Number(rate) > 0);
  const [length, setLength] = useState(() =>
    String(repeat?.seconds ?? target?.seconds ?? 15),
  );
  const [live, setLive] = useState(repeat?.requireObs ?? false);
  const [id] = useState(() => crypto.randomUUID());
  const amount = Number(rate);
  const slots = target ? 1 : Number(spots);
  const seconds = Number(length);
  const mayVerify =
    amount > 0 &&
    !!banner &&
    board.witnessEnabled &&
    (!target || target.witnessReady);
  const requireObs = live || requireWitness;
  const review = reviewBrief(board, target, terms, {
    amount: rate ? amount : NaN,
    requireObs,
    requireWitness,
    hasBanner: !!banner,
    wasPaid,
  });
  const audience = briefAudience(
    { amount, target: target?.handle, fiberNetwork: board.fiberNetwork },
    board,
  );
  function makeFree() {
    setRate("0");
    setWasPaid(false);
    setLive(false);
    setRequireWitness(false);
  }
  const text = banner ? "" : oneLine(message);
  function save() {
    if (
      !Number.isFinite(endsAt.getTime()) ||
      localDate(+endsAt) !== end ||
      +endsAt <= Date.now() + minute ||
      +endsAt > Date.now() + 90 * day
    )
      throw Error(
        "Choose a local deadline between two minutes and 90 days from now.",
      );
    if (target && banner && !target.placements.includes(banner.placement))
      throw Error("Choose a banner position this creator accepts.");
    if (categoryError) throw Error(categoryError);
    const result = BriefSchema.safeParse({
      brand,
      brandCategory: brandCategory.trim() || undefined,
      destination: destination || undefined,
      requireWitness: requireWitness || undefined,
      title,
      description: oneLine(description),
      message: text,
      banner,
      category,
      language,
      targetAudience,
      seconds,
      slots,
      amount,
      requireObs,
      endsAt: endsAt.toISOString(),
      target: target?.handle,
    });
    if (!result.success) {
      const issue = result.error.issues[0];
      const field = String(issue.path[0]);
      if (
        issue.code === "too_small" &&
        ["title", "brand", "description", "message"].includes(field)
      )
        throw Error(
          "Add the missing " +
            (field === "description" ? "campaign brief" : field) +
            ".",
        );
      throw Error(issue.message);
    }
    return submit({
      action: "publish",
      actor,
      id,
      ...(amount > 0 && { expectedNetwork: terms.network }),
      brief: result.data,
    });
  }
  return (
    <Form
      title={
        target
          ? "Invite " + target.name
          : repeat
            ? "Repeat brief"
            : "Post a campaign"
      }
      intro={
        target ? (
          <>
            Only @{target.handle} receives this invitation.{" "}
            {amount > 0
              ? "The creator can accept, decline or suggest another rate."
              : "The creator can accept or decline this free placement."}
          </>
        ) : amount > 0 ? (
          "Choose who to book and agree on a rate for each spot."
        ) : (
          "Choose one creator for each free spot."
        )
      }
      busy={busy}
      disabled={uploading || generating || review !== null}
      save={save}
      action={target ? "Send invitation" : "Publish campaign"}
      summary={
        <>
          <h3>{target ? "Your offer" : "Campaign terms"}</h3>
          <p className="pf-help">
            {brand.trim()} via @{actor}
          </p>
          <dl>
            <div>
              <dt>{target ? "Creator" : "Creator spots"}</dt>
              <dd>{target ? "@" + target.handle : spots || "—"}</dd>
            </div>
            <div>
              <dt>On screen</dt>
              <dd>{length ? seconds + "s" : "—"}</dd>
            </div>
            <div>
              <dt>Book by</dt>
              <dd>
                {Number.isFinite(+endsAt) ? deadlineFormat.format(endsAt) : "—"}
              </dd>
            </div>
            {(canPay || wasPaid) && (
              <div>
                <dt>Per spot</dt>
                <dd>{rate ? partnerPrice(amount) : "—"}</dd>
              </div>
            )}
            {!target && slots > 1 && amount > 0 && (
              <div>
                <dt>At your rate</dt>
                <dd>{partnerPrice(slots * amount)}</dd>
              </div>
            )}
            {amount > 0 && (
              <div>
                <dt>Fiber network</dt>
                <dd>
                  {terms.network === "pudge"
                    ? "Pudge testnet"
                    : "Private devnet"}
                </dd>
              </div>
            )}
          </dl>
          {target && canPay && (
            <CreatorRate
              creator={target}
              banner={banner}
              amount={rate ? amount : null}
              seconds={seconds}
              onChoose={(value, duration) => {
                setRate(String(value));
                setWasPaid(true);
                setLength(String(duration));
              }}
            />
          )}
          <AudienceSummary value={targetAudience} brand />
          {comparison && target && (
            <div className="pf-match" aria-live="polite">
              <strong>Compared with @{target.handle}</strong>
              {!!comparison.matches.length && (
                <p>Matches on {comparison.matches.join(", ").toLowerCase()}.</p>
              )}
              {!!comparison.misses.length && (
                <p>Different {comparison.misses.join(", ").toLowerCase()}.</p>
              )}
              {!!comparison.unknown.length && (
                <p>
                  No data for {comparison.unknown.join(", ").toLowerCase()}.
                </p>
              )}
              {!comparison.matches.length &&
                !comparison.misses.length &&
                !comparison.unknown.length && (
                  <p>Choose an audience or stream category to compare.</p>
                )}
            </div>
          )}
          <p className="pf-help">
            {amount > 0 ? (
              <>
                Confirm each hold separately before the show. The ad needs at
                least {requiredMs(seconds) / 1000}s of visibility
                {requireObs ? " and the same time with a live OBS signal" : ""}.
                A shorter showing releases the hold.
              </>
            ) : canPay ? (
              "This is a free placement."
            ) : target?.paidEligible === false ? (
              "This creator can only receive free invitations."
            ) : (
              "Only free placements are available to this account."
            )}
          </p>
          {amount > 0 && (
            <p className="pf-help">
              {requireWitness
                ? "An independent feed must also show your banner."
                : "Reports measure browser visibility."}{" "}
              Audience reach is unverified.
            </p>
          )}
          {(banner || text) && (
            <>
              <h3>Sample preview</h3>
              <AdPreview
                name={brand}
                message={text}
                amount={amount}
                banner={banner}
                requireObs={requireObs}
                seconds={seconds}
              />
            </>
          )}
          {review === "unavailable" || review === "confirm-free" ? (
            <>
              <p className="pf-warning" role="status">
                {review === "unavailable" &&
                  (target?.paidEligible === false
                    ? "This creator can’t accept paid invitations. "
                    : "Paid placements are unavailable for this account. ")}
                {target
                  ? "A free invitation stays private."
                  : "Anyone can read the brief and see the ad if you make it free."}
                {requireObs &&
                  (requireWitness
                    ? " Free spots skip live OBS and independent verification."
                    : " Free spots skip the live OBS check.")}
              </p>
              <button type="button" className="btn" onClick={makeFree}>
                {target ? "Use a free invitation" : "Use a free public brief"}
              </button>
            </>
          ) : review === "confirm-network" ? (
            <>
              <p className="pf-warning" role="status">
                {terms.network !== current.network
                  ? `This draft uses ${terms.network === "pudge" ? "Pudge testnet" : "the private devnet"}. Switch networks to continue.`
                  : "Access to paid placements has changed."}{" "}
                {target
                  ? "This invitation will stay private."
                  : current.pilot
                    ? "Only invited pilot accounts will see the brief."
                    : "Anyone will be able to read the brief and see your ad."}
              </p>
              <button
                type="button"
                className="btn"
                onClick={() => setTerms(current)}
              >
                {terms.network === current.network
                  ? "Accept new visibility"
                  : current.network === "pudge"
                    ? "Use Pudge testnet"
                    : "Use private devnet"}
              </button>
            </>
          ) : review ? (
            <p className="pf-warning" role="status">
              {review === "banner"
                ? "Add a banner or turn off independent verification under On stream."
                : "The independent feed is unavailable. Wait for it to return or turn off independent verification under On stream."}
            </p>
          ) : (
            <p className="pf-help">
              {audience === "private"
                ? "This invitation stays off the public board."
                : audience === "pilot"
                  ? "Only invited pilot accounts can see this brief. Offers stay private."
                  : "Your brief and ad will be public. Offers stay between you and each applicant."}
              {audience === "pilot" &&
                destination &&
                " Anyone who scans the QR code can see your brand, campaign title and link."}
            </p>
          )}
        </>
      }
    >
      <section>
        <h3>Campaign brief</h3>
        {repeat && (
          <p className="pf-help">
            This creates a new {target ? "private invitation" : "brief"}. Check
            the new deadline and terms before sending.
            {repeat.destination && target
              ? " Private invitations can’t use the public QR code. Add new artwork or on-screen text."
              : repeat.destination
                ? " Create a fresh QR code for this campaign."
                : ""}
          </p>
        )}
        <Field title="Brand name">
          <input
            required
            maxLength={32}
            value={brand}
            onChange={(e) => setBrand(e.target.value)}
          />
        </Field>
        <Field
          title="Advertiser category"
          hint={
            categoryError ||
            (target?.excludedCategories?.length
              ? "@" +
                target.handle +
                " excludes " +
                target.excludedCategories.join(", ") +
                "."
              : "Creators can exclude specific industries.")
          }
        >
          <input
            ref={(field) => field?.setCustomValidity(categoryError)}
            aria-invalid={excluded}
            list="pm-brand-categories"
            placeholder="e.g. Technology"
            maxLength={40}
            value={brandCategory}
            onChange={(e) => setBrandCategory(e.target.value)}
          />
        </Field>
        <datalist id="pm-brand-categories">
          {brandCategories.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <Field title="Campaign title">
          <input
            required
            maxLength={68}
            value={title}
            placeholder="Launch stream for our co-op puzzle game"
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <Field
          title="What should the creator do?"
          hint="Include the timing, context and any restrictions."
        >
          <textarea
            required
            maxLength={480}
            rows={4}
            value={description}
            placeholder="Show the banner between rounds on launch weekend. Leave the scoreboard visible."
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        <StreamFields
          any
          category={category}
          language={language}
          onCategory={setCategory}
          onLanguage={setLanguage}
        />
      </section>
      <AudienceFields value={targetAudience} onChange={setAudience} brand />
      <section>
        <h3>Placement</h3>
        <div className="pf-pair">
          {!target && (
            <Field title="Creator spots">
              <input
                required
                type="number"
                inputMode="numeric"
                min={1}
                max={25}
                value={spots}
                onChange={(e) => setSpots(e.target.value)}
              />
            </Field>
          )}
          <Field title="Ad duration (seconds)">
            <input
              required
              type="number"
              inputMode="numeric"
              min={5}
              max={90}
              value={length}
              onChange={(e) => setLength(e.target.value)}
            />
          </Field>
          {(canPay || wasPaid) && (
            <Field
              title="Offer per spot (test CKB)"
              hint={
                !canPay
                  ? "Rate preserved while paid placements are unavailable."
                  : "Enter 0 for a free spot."
              }
            >
              <input
                required
                type="number"
                inputMode="numeric"
                min={0}
                max={100}
                value={rate}
                readOnly={!canPay}
                onChange={(e) => {
                  setRate(e.target.value);
                  if (Number(e.target.value) > 0) setWasPaid(true);
                }}
              />
            </Field>
          )}
          <Field
            title="Booking deadline"
            hint={deadlineFormat.resolvedOptions().timeZone}
          >
            <input
              required
              lang="en-GB"
              type="datetime-local"
              min={earliest}
              max={latest}
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </Field>
        </div>
        {amount > 0 && (
          <label className="pf-check">
            <input
              type="checkbox"
              checked={requireObs}
              disabled={requireWitness}
              onChange={(e) => setLive(e.target.checked)}
            />
            <span>Require a live OBS signal to release payment</span>
          </label>
        )}
      </section>
      <section>
        <h3>On stream</h3>
        {!destination && (
          <BannerPicker
            allowed={target?.placements}
            value={banner}
            onChange={setBanner}
            onBusyChange={setUploading}
            disabled={busy || generating}
          />
        )}
        {!target && (
          <Suspense fallback={<p role="status">Loading QR tools…</p>}>
            <BrandedBanner
              key={id}
              initialDestination={repeat?.destination}
              campaignId={id}
              brand={brand}
              message={message}
              destination={destination}
              onChange={(url: string) => {
                setDestination(url);
                if (!url) setBanner(undefined);
              }}
              onBanner={setBanner}
              onBusyChange={setGenerating}
              disabled={busy || uploading}
            />
          </Suspense>
        )}
        {(mayVerify || requireWitness) && amount > 0 && (
          <label className="pf-check">
            <input
              type="checkbox"
              checked={requireWitness}
              onChange={(e) => {
                setRequireWitness(e.target.checked);
                if (e.target.checked) setLive(true);
              }}
            />
            <span>
              Require independent verification. An operator’s feed must show
              this banner for {requiredMs(seconds) / 1000}s, in addition to the
              live OBS check.
            </span>
          </label>
        )}
        {!banner && !generating && (
          <Field
            title="On-screen text"
            hint={
              target?.placements.length === 0
                ? undefined
                : "Adding a banner replaces the text in this ad."
            }
          >
            <textarea
              required
              rows={2}
              value={message}
              maxLength={120}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Play the first chapter free this weekend."
            />
          </Field>
        )}
      </section>
    </Form>
  );
}
