import { MusicMark, MaskMark, MessageMark, WheelMark } from "./ShowMarks";
import { stickerShow, stickerColors, type Tone } from "../shared/sticker.ts";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUpRight, Eye, EyeOff, Square } from "lucide-react";
import { SponsorshipHome } from "./SponsorshipHome";
import { Handle, type Channel } from "../shared/channel.ts";
import type { OAuthProvider } from "../shared/oauth.ts";
import type { Scenario } from "../shared/scenario.ts";
import { extras } from "../shared/extras.ts";
import { masks } from "../shared/masks.ts";
import { portrait } from "./sampleFace";
import { trackUrl } from "../shared/music.ts";
import { Art } from "./Art";
import { Dialog } from "./Dialogs";
import { MaskArt } from "./MaskArt";
import { api } from "./document";
import { useAccountMethods, useOAuthStart } from "./SocialLogin";
import "./welcome.css";
import { Tour, type OpenShow } from "./Tour";
import "./sponsorship-home.css";

const Rehearsal = lazy(() =>
  import("./Rehearsal").then((m) => ({ default: m.Rehearsal })),
);

function Brand() {
  return (
    <a className="fwc-brand" href="#home">
      <img src="/fanfold.png" alt="" width="42" height="42" />
      Fanfold
    </a>
  );
}

function demoShows() {
  const vinyl = extras.find((s) => s.stages[0].id === "jukebox")?.stages[1];
  const orbit = vinyl?.music?.tracks.find((track) => track.id === "orbit");
  const spin = extras.find((s) => s.stages[0].id === "wheel");
  if (!vinyl || !orbit || !spin) throw Error("Missing studio demo scenarios.");
  return { vinyl, orbit, spin };
}
const { vinyl, orbit, spin } = demoShows();
const wheel = { ...spin.stages[0], seconds: 3 };

type Effect = "mask" | "music" | "wheel";

function Deck({ rehearsing }: { rehearsing: boolean }) {
  const [effect, select] = useState<Effect>("music");
  const [mask, changeMask] = useState(0);
  const [winner, choose] = useState(0);
  const [time, seek] = useState(0);
  const [error, fail] = useState("");
  const [playing, toggle] = useState(false);
  const player = useRef<HTMLAudioElement | null>(null);
  const spinFrame = useRef(0);

  const stop = useCallback(() => {
    cancelAnimationFrame(spinFrame.current);
    const audio = player.current;
    player.current = null;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
  }, []);

  // No playback should survive a route change, including a pending play().
  useEffect(() => stop, [stop]);
  useEffect(() => {
    if (rehearsing && player.current) {
      stop();
      toggle(false);
    }
  }, [rehearsing, stop]);

  function trigger(next: Effect) {
    stop();
    select(next);
    fail("");
    toggle(false);
    if (next === "mask") {
      if (effect === "mask") changeMask((i) => (i + 1) % masks.length);
      return;
    }
    if (next === "music" && playing) return;
    seek(0);
    if (next === "music") {
      const audio = new Audio(trackUrl(orbit));
      player.current = audio;
      audio.volume = 0.32;
      toggle(true);
      const sync = () => {
        if (audio === player.current) seek(audio.currentTime);
      };
      const finish = () => {
        if (audio === player.current) {
          stop();
          toggle(false);
        }
      };
      const unavailable = () => {
        if (audio !== player.current) return;
        finish();
        fail("Couldn’t play the sample. Press Play to retry.");
      };
      audio.ontimeupdate = sync;
      audio.onended = finish;
      audio.onerror = unavailable;
      void audio.play().catch(unavailable);
    } else if (next === "wheel") {
      const start = performance.now();
      choose(Math.floor(Math.random() * wheel.choices.length));
      function draw(now: number) {
        const elapsed = Math.max(0, (now - start) / 1000);
        seek(elapsed);
        if (elapsed < wheel.seconds)
          spinFrame.current = requestAnimationFrame(draw);
      }
      spinFrame.current = requestAnimationFrame(draw);
    }
  }

  const dare = spin.stages.find((s) => s.id === wheel.choices[winner].to);
  const stage = effect === "wheel" ? wheel : vinyl;
  const seconds = effect === "music" ? orbit.seconds : wheel.seconds;

  return (
    <section className="fwc-deck" aria-label="Interactive stream preview">
      <div
        className="fwc-screen ff-stage"
        data-scenario={
          effect === "wheel"
            ? "wheel"
            : effect === "music"
              ? "jukebox"
              : undefined
        }
      >
        {effect === "mask" && (
          <img
            className="fwc-face"
            src="/portrait.png"
            alt="Sample stream host"
            width="1672"
            height="941"
          />
        )}
        {effect === "mask" && (
          <MaskArt
            mask={masks[mask].mask}
            points={portrait}
            width={1672}
            height={941}
          />
        )}
        {(effect === "wheel" || effect === "music") && (
          <Art
            key={effect}
            stage={stage}
            elapsed={time}
            remaining={Math.max(0, seconds - time)}
            count={0}
            score={0}
            track={orbit.title}
            draw={(winner + 0.5) / wheel.choices.length}
            preview={false}
          />
        )}
      </div>
      <div className="fwc-readout fwc-stream-controls">
        <span role="status">
          {error ||
            (effect === "mask"
              ? `${masks[mask].name} mask`
              : effect === "music"
                ? (playing ? "Playing " : "Play ") + orbit.title
                : time < wheel.seconds * 0.78
                  ? "Picking a challenge…"
                  : dare?.prompt)}
        </span>
        <i aria-hidden="true" />
      </div>
      <div className="fwc-pads fh-effect-keys">
        <button
          type="button"
          aria-pressed={effect === "mask"}
          onClick={() => trigger("mask")}
        >
          <MaskMark />
          {effect === "mask" ? "Next mask" : "Face mask"}
        </button>
        <button
          type="button"
          aria-pressed={playing}
          onClick={() => trigger("music")}
        >
          {playing ? <Square /> : <MusicMark />}
          {playing ? "Stop track" : "Play track"}
        </button>
        <button
          type="button"
          aria-pressed={effect === "wheel"}
          onClick={() => trigger("wheel")}
        >
          <WheelMark />
          {effect === "wheel" ? "Spin again" : "Spin wheel"}
        </button>
      </div>
    </section>
  );
}

function Finder() {
  const [error, setError] = useState("");
  function go(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const raw = String(new FormData(event.currentTarget).get("handle"));
    const handle = Handle.safeParse(
      raw
        .trim()
        .split("#p/")
        .at(-1)
        ?.replace(/^@/, "")
        .replace(/\/sponsor$/, ""),
    );
    if (!handle.success) {
      setError("Enter a channel handle or paste a Fanfold page link.");
      return;
    }
    location.hash = `p/${handle.data}${raw.trim().endsWith("/sponsor") ? "/sponsor" : ""}`;
  }
  return (
    <section className="fwc-find">
      <div>
        <h2>Looking for a streamer?</h2>
        <p>Send a request or propose a sponsor spot without signing up.</p>
      </div>
      <form onSubmit={go}>
        <div className="fwc-search">
          <label>
            <span aria-hidden="true">@</span>
            <input
              name="handle"
              aria-label="Streamer handle or page link"
              required
              placeholder="Streamer handle"
              spellCheck={false}
              autoCapitalize="none"
              onChange={() => setError("")}
              aria-invalid={!!error}
            />
          </label>
          <button className="fwc-lookup" type="submit">
            Open page
          </button>
        </div>
        {error && <small role="alert">{error}</small>}
      </form>
    </section>
  );
}

const perspectives = ["Studio", "Viewer requests", "Sticker packs"] as const;
function jump(id: string, focus: string) {
  const section = document.getElementById(id);
  section?.scrollIntoView({
    block: "start",
    behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "instant"
      : "smooth",
  });
  section?.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
}
export function Welcome({
  channel,
  open,
  brand,
  onBrand,
}: {
  brand: string;
  onBrand: (value: string) => void;
  channel: Channel | null;
  open: OpenShow;
}) {
  const [persona, setPersona] =
    useState<(typeof perspectives)[number]>("Studio");
  const [ink, chooseInk] = useState<Tone>("Lime");
  const [caption, write] = useState("REPLAY");
  const [test, rehearse] = useState<Scenario>();
  const artist = persona === "Sticker packs";
  const sticker = artist ? stickerShow(caption, ink) : null;
  const creator = persona === "Studio";

  return (
    <main className="fwc">
      <header className="fwc-nav fwc-home-nav">
        <Brand />
        <nav aria-label="Fanfold">
          <a href="#partners">Open briefs</a>
          <a href="#partners/creators">Find streamers</a>
          {channel && <a href="#partners/deals">My deals</a>}
          <button
            type="button"
            className="fh-tool-jump"
            onClick={() => jump("stream-tools", 'button[aria-pressed="true"]')}
          >
            Tools <ArrowDown size={14} aria-hidden />
          </button>
          <a className="fh-docs" href="#docs">
            Docs
          </a>
          {channel ? (
            <a href="#inbox">Inbox</a>
          ) : (
            <a href="#account/login/partners/deals">Sign in</a>
          )}
        </nav>
      </header>
      <SponsorshipHome brand={brand} onBrand={onBrand} member={!!channel} />
      <div className="fwc-set fh-tools" id="stream-tools">
        <section className="fwc-intro">
          <fieldset className="ft-persona" aria-label="Explore by role">
            {perspectives.map((p) => (
              <button
                type="button"
                key={p}
                aria-pressed={p === persona}
                onClick={() => setPersona(p)}
              >
                {p}
              </button>
            ))}
          </fieldset>
          <h2>
            {artist
              ? "Make a sticker pack"
              : creator
                ? "Build a show in Studio"
                : "Join a stream"}
          </h2>
          <p>
            {artist
              ? "Try a caption and color here. Edit the layers in Studio and share your pack in the catalog."
              : creator
                ? "Build a live vote, challenge or sponsored break with blocks. Start with a template or connect your AI assistant through MCP."
                : "Send a tip, pick a song, request a mask or share a YouTube link. Each streamer chooses what to accept."}
          </p>
          <div className="fwc-actions">
            {sticker ? (
              <button
                className="fwc-primary"
                type="button"
                onClick={() => open(sticker, "design")}
              >
                Edit this pack <ArrowUpRight size={17} />
              </button>
            ) : creator ? (
              <a className="fwc-primary" href="#studio">
                Open Studio <ArrowUpRight size={17} />
              </a>
            ) : (
              <button
                type="button"
                className="fwc-primary"
                onClick={() => jump("find", ".fwc-search input")}
              >
                Open a channel <ArrowDown size={17} />
              </button>
            )}
            <a
              className="fwc-link"
              href={
                artist ? "#catalog" : creator ? "#partners/shows" : "#p/demo"
              }
            >
              {artist
                ? "Browse catalog"
                : creator
                  ? "Sponsored shows"
                  : "Try a request"}
            </a>
          </div>
          {!artist && (
            <div className="fwc-rehearsal">
              <a href="#demo">
                <MessageMark size={21} />
                Try a donation
              </a>
              <small>Rehearsal only. No funds move.</small>
            </div>
          )}
        </section>
        <div className="fwc-machine">
          {sticker ? (
            <section className="fwc-deck" aria-label="Sticker design">
              <div className="fwc-screen ff-stage">
                <Art
                  stage={sticker.stages[0]}
                  score={0}
                  count={0}
                  remaining={8}
                  elapsed={0}
                  preview
                />
              </div>
              <div className="fwc-readout">
                <label>
                  Sticker text
                  <input
                    value={caption}
                    maxLength={12}
                    placeholder="REPLAY"
                    onChange={(e) => write(e.target.value)}
                  />
                </label>
                <i aria-hidden="true" />
              </div>
              <div className="fwc-pads">
                {(Object.keys(stickerColors) as Tone[]).map((tone) => (
                  <button
                    type="button"
                    key={tone}
                    aria-pressed={tone === ink}
                    onClick={() => chooseInk(tone)}
                  >
                    <svg
                      width="22"
                      height="22"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <circle
                        cx="12"
                        cy="12"
                        r="8"
                        fill={tone === ink ? "currentColor" : "none"}
                        stroke="currentColor"
                        strokeWidth="2"
                      />
                      {tone === ink && (
                        <path
                          stroke={stickerColors[tone]}
                          strokeWidth="2"
                          fill="none"
                          d="m8 12 3 3 5-6"
                        />
                      )}
                    </svg>
                    {tone}
                  </button>
                ))}
              </div>
            </section>
          ) : (
            <Deck rehearsing={!!test} />
          )}
        </div>
      </div>
      <div id="find">
        <Finder />
      </div>
      <nav className="fwc-studio-links" aria-label="Stream tools">
        <button
          type="button"
          className="fwc-link"
          onClick={() => jump("shows", '.ft-reel button[aria-pressed="true"]')}
        >
          Try a show
        </button>
        <button
          type="button"
          className="fwc-link"
          onClick={() => jump("ai", '.ft-labels button[aria-pressed="true"]')}
        >
          Create with AI
        </button>
        <a className="fwc-link" href={channel ? "#channel" : "#account"}>
          {channel ? "Edit my page" : "Create my page"}
        </a>
        {channel && (
          <a className="fwc-link" href="#partners/list/stats">
            Channel statistics
          </a>
        )}
      </nav>
      <Tour open={open} rehearse={rehearse} member={!!channel} />
      {test &&
        createPortal(
          <Dialog
            title={`Test run · ${test.name}`}
            width={780}
            close={() => rehearse(undefined)}
          >
            <Suspense fallback={<div className="ff-edit-form">Opening…</div>}>
              <Rehearsal
                scenario={test}
                onEdit={(id) => {
                  rehearse(undefined);
                  open(test, "flow", id);
                }}
              />
            </Suspense>
          </Dialog>,
          document.body,
        )}
      <div className="ft-links">
        <Brand />
        <nav aria-label="Resources">
          <a href="#partners">Partnerships</a>
          <a href="#p/demo">Viewer preview</a>
          <a href="#catalog">Catalog</a>
          <a href="#docs">Docs</a>
          <a href="#docs/api">API</a>
          <a href="#docs/operations">Self-hosting</a>
        </nav>
      </div>
      <footer>
        <p>
          Fanfold uses test CKB for payment trials.{" "}
          <a href="/privacy">Privacy policy</a>
        </p>
        <a href="#studio">Explore Studio</a>
      </footer>
    </main>
  );
}

function Pass({ name, handle }: { name: string; handle: string }) {
  return (
    <div className="fwc-card" aria-hidden="true">
      <div className="fwc-tag">
        <span>Fanfold pass</span>
        <svg aria-hidden="true" viewBox="0 0 220 126" fill="none">
          <path d="M0 126 92 34H210L118 126Z" fill="#beaffc" />
          <path d="M92 34 58 0H176L210 34Z" fill="#352366" />
          <path d="M0 58 58 0H176L118 58Z" fill="#6846e9" />
          <path d="M0 126H118L220 24V126Z" fill="#dcfa65" />
        </svg>
        <div>
          <b>{name.trim() || "Your name"}</b>
          <span>@{handle || "handle"}</span>
        </div>
      </div>
    </div>
  );
}

export function Account({
  onLogin,
  signIn = false,
  backTo,
}: {
  onLogin: (c: Channel) => void;
  signIn?: boolean;
  backTo?: string;
}) {
  const returnPath = backTo ? `/${backTo.slice(1)}` : "";
  const forStats = backTo === "#partners/list/stats";
  const [handle, changeHandle] = useState("");
  const [name, changeName] = useState("");
  const [visible, show] = useState(false);
  const oauth = useOAuthStart();
  const [saving, setSaving] = useState(false);
  const busy = saving || !!oauth.pending;
  const [error, fail] = useState(() =>
    typeof location !== "undefined" && location.hash === "#account/oauth/failed"
      ? "Provider sign-in didn’t finish. Try again with a linked account, or create an account if you’re new."
      : "",
  );
  const mounted = useRef(false);
  const handleInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const parsed = Handle.safeParse(handle);
  const reserved = !signIn && parsed.data === "demo";
  const handleIssue = reserved
    ? "This handle is reserved for the demo."
    : !parsed.success
      ? "Start with a–z. Use 3–24 characters (a–z, 0–9, - or _)."
      : "";
  const showHint = !signIn || (!!handle && !!handleIssue);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  function clearErrors() {
    fail("");
    oauth.clear();
  }
  function chooseProvider(provider: OAuthProvider) {
    if (busy) return;
    clearErrors();
    if (signIn) {
      void oauth.start(provider, { mode: "login", backTo });
      return;
    }
    if (!name.trim()) {
      nameInput.current?.focus();
      return fail("Enter a display name for your page.");
    }
    if (!parsed.success || reserved) {
      handleInput.current?.focus();
      return fail(handleIssue);
    }
    void oauth.start(provider, {
      mode: "register",
      handle: parsed.data,
      name: name.trim(),
      backTo,
    });
  }
  const social = useAccountMethods({
    signIn,
    choose: chooseProvider,
    pending: oauth.pending,
  });
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!parsed.success || reserved) {
      handleInput.current?.focus();
      return;
    }
    if (!signIn && !name.trim())
      return fail("Enter a display name for your page.");
    const password = new FormData(event.currentTarget).get("password");
    setSaving(true);
    clearErrors();
    try {
      const channel = await api<Channel>(
        signIn ? "account/login" : "account/register",
        {
          handle: parsed.data,
          password,
          ...(!signIn && { name: name.trim() }),
        },
      );
      if (mounted.current) onLogin(channel);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <main className="fwc fwc-account">
      <header className="fwc-nav">
        <Brand />
        <a
          className="fwc-link"
          href={forStats ? "#partners" : backTo || "#studio"}
        >
          {backTo ? "Back to partnerships" : "Open Studio"}
        </a>
      </header>
      <div className="fwc-desk">
        <form
          method="post"
          className="fwc-auth"
          onSubmit={submit}
          onInput={clearErrors}
        >
          <h1>
            {forStats
              ? signIn
                ? "Sign in to view your statistics"
                : "Create an account to import statistics"
              : signIn
                ? "Welcome back"
                : "Create your account"}
          </h1>
          <p>
            {forStats && signIn
              ? "Open your private reports or import statistics from a channel you manage."
              : signIn
                ? "Sign in to manage partnerships, requests and your channel."
                : "Use one account for sponsoring and streaming. Your name and handle appear on your public channel page."}
          </p>
          {!signIn && (
            <small className="sl-policy">
              You can import channel statistics after signing up.{" "}
              <a href="/privacy" target="_blank" rel="noopener noreferrer">
                Privacy policy
              </a>
            </small>
          )}
          <fieldset disabled={busy}>
            {signIn && social.buttons}
            {!signIn && (
              <label>
                Display name
                <input
                  ref={nameInput}
                  name="name"
                  autoComplete="nickname"
                  value={name}
                  maxLength={32}
                  placeholder="Radio Club"
                  required
                  onChange={(e) => changeName(e.target.value)}
                />
              </label>
            )}
            <label>
              Fanfold handle
              <span className="fwc-input">
                <span aria-hidden="true">@</span>
                <input
                  ref={handleInput}
                  aria-label="Fanfold handle"
                  aria-describedby={showHint ? "fwc-handle-hint" : undefined}
                  aria-invalid={!!handle && !!handleIssue}
                  name="handle"
                  autoComplete="username"
                  value={handle}
                  placeholder="radio-club"
                  required
                  minLength={3}
                  maxLength={24}
                  spellCheck={false}
                  autoCapitalize="none"
                  onChange={(e) =>
                    changeHandle(
                      e.target.value.trim().replace(/^@/, "").toLowerCase(),
                    )
                  }
                />
              </span>
              {showHint && (
                <small
                  id="fwc-handle-hint"
                  aria-live="polite"
                  data-invalid={!!handleIssue && handle.length >= 3}
                >
                  {handleIssue || `Your page link ends in #p/${handle}`}
                </small>
              )}
            </label>
            {!signIn && social.buttons}
            <div className="fwc-password">
              <label htmlFor="fwc-pw">Password</label>
              <span className="fwc-input">
                <input
                  id="fwc-pw"
                  name="password"
                  type={visible ? "text" : "password"}
                  autoComplete={signIn ? "current-password" : "new-password"}
                  required
                  minLength={10}
                  maxLength={128}
                  placeholder={
                    signIn ? "Your password" : "At least 10 characters"
                  }
                />
                <button
                  type="button"
                  aria-label={visible ? "Hide password" : "Show password"}
                  onClick={() => show(!visible)}
                >
                  {visible ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </span>
              {!signIn && (
                <small>Use a unique password for this Fanfold server.</small>
              )}
            </div>
          </fieldset>
          {(error || oauth.problem) && (
            <div role="alert">{error || oauth.problem}</div>
          )}
          <button className="fwc-primary" type="submit" disabled={busy}>
            {saving ? "One moment…" : signIn ? "Sign in" : "Create account"}
          </button>
          <p>
            {signIn ? "New here?" : "Already have an account?"}{" "}
            <a
              className="fwc-link"
              href={(signIn ? "#account" : "#account/login") + returnPath}
            >
              {signIn ? "Create account" : "Sign in"}
            </a>
          </p>
          {social.note}
        </form>
        <Pass
          handle={handleIssue ? "" : handle}
          name={signIn ? "Fanfold" : name}
        />
      </div>
    </main>
  );
}
