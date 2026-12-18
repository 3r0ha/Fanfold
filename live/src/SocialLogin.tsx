import { useEffect, useId, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import {
  oauthProvider,
  type OAuthProvider,
  type OAuthSettings,
} from "../shared/oauth.ts";
import { api } from "./document";
import "./social-login.css";

const providers = {
  google: { name: "Google", origin: "https://accounts.google.com" },
  twitch: { name: "Twitch", origin: "https://id.twitch.tv" },
  kick: { name: "Kick", origin: "https://id.kick.com" },
};

type Start =
  | { mode: "login"; backTo?: string }
  | { mode: "register"; name: string; handle: string; backTo?: string }
  | { mode: "link"; handle: string };

export function useOAuthStart() {
  const [pending, setPending] = useState<OAuthProvider>();
  const [problem, setProblem] = useState("");
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    // Returning from a provider can restore a page with its buttons disabled.
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(undefined);
    };
    window.addEventListener("pageshow", restore);
    return () => {
      active.current = false;
      window.removeEventListener("pageshow", restore);
    };
  }, []);

  async function start(provider: OAuthProvider, input: Start) {
    if (pending) return;
    setPending(provider);
    setProblem("");
    try {
      const { url } = await api<{ url: string }>(
        `oauth/${provider}/start`,
        input,
      );
      const destination = URL.parse(url);
      if (
        destination?.protocol !== "https:" ||
        destination.origin !== providers[provider].origin ||
        destination.username ||
        destination.password
      )
        throw Error("Couldn’t open this sign-in page. Try another method.");
      if (active.current) window.location.assign(destination.href);
    } catch (e) {
      if (!active.current) return;
      setPending(undefined);
      setProblem(
        (e as Error).message || "Couldn’t start sign-in. Please try again.",
      );
    }
  }
  return { start, pending, problem, clear: () => setProblem("") };
}

function useSettings(handle?: string) {
  const [settings, setSettings] = useState<OAuthSettings>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (failed) return;
    let cancelled = false;
    api<OAuthSettings>("oauth")
      .then((data) => {
        if (cancelled) return;
        if (handle && data.actor !== handle) throw Error();
        setSettings(data);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [handle, failed]);
  const status = failed ? (
    <div className="sl-notice" role="alert">
      Can’t load sign-in methods.{" "}
      <button type="button" onClick={() => setFailed(false)}>
        Try again
      </button>
    </div>
  ) : (
    <small className="sl-notice" role="status">
      Loading sign-in methods…
    </small>
  );
  return { settings, setSettings, status };
}

export function useAccountMethods({
  signIn,
  choose,
  pending,
}: {
  signIn: boolean;
  choose: (provider: OAuthProvider) => void;
  pending?: OAuthProvider;
}) {
  const { settings, status } = useSettings();
  if (!settings) return { note: status, buttons: null };
  const enabled = oauthProvider.options.filter(
    (provider) => settings.configured[provider],
  );
  if (!enabled.length) return { note: null, buttons: null };
  const buttons = (
    <div className="sl-options">
      {!signIn && <small>Choose a provider to skip password setup.</small>}
      {enabled.map((provider) => (
        <button
          key={provider}
          type="button"
          className="sl-provider"
          data-provider={provider}
          onClick={() => choose(provider)}
        >
          {provider === "google" ? (
            <img src="/google-g.png" alt="" width="20" height="20" />
          ) : (
            <ArrowUpRight size={20} aria-hidden />
          )}
          {signIn ? "Sign in" : "Sign up"} with {providers[provider].name}
        </button>
      ))}
      {pending && (
        <small role="status">Opening {providers[pending].name}…</small>
      )}
      <small className="sl-divider">or use a password</small>
    </div>
  );
  return { buttons, note: null };
}

function LoginSettings({ handle }: { handle: string }) {
  const { settings, setSettings, status } = useSettings(handle);
  const oauth = useOAuthStart();
  const [removing, setRemoving] = useState<OAuthProvider>();
  const [route] = useState(() =>
    typeof location === "undefined" ? "" : location.hash,
  );
  const [problem, setProblem] = useState(() =>
    route === "#partners/list/link-failed"
      ? "The account link didn’t finish. Check the provider account you chose and try again."
      : "",
  );
  const [notice, setNotice] = useState<string>();
  const linkedNames = settings?.linked
    .filter((id) => settings.configured[id])
    .map((id) => providers[id].name);
  const statusMessage =
    notice ??
    (route === "#partners/list/logins" && linkedNames?.length
      ? `You can sign in with ${new Intl.ListFormat("en", { type: "disjunction" }).format(linkedNames)}.`
      : "");
  const busy = !!removing || !!oauth.pending;
  const root = useRef<HTMLElement>(null);
  const heading = useId();
  useEffect(() => {
    if (["#partners/list/logins", "#partners/list/link-failed"].includes(route))
      root.current?.focus();
  }, [route]);

  async function change(provider: OAuthProvider, linked: boolean) {
    const { name } = providers[provider];
    if (
      busy ||
      !window.confirm(
        linked
          ? `Unlink ${name} from @${handle}? You’ll need another method to sign in.`
          : `Link your ${name} account to @${handle} for sign-in? Save your profile changes before leaving Fanfold.`,
      )
    )
      return;
    oauth.clear();
    setProblem("");
    setNotice("");
    if (!linked) {
      await oauth.start(provider, { mode: "link", handle });
      return;
    }
    setRemoving(provider);
    try {
      const next = await api<OAuthSettings>(`oauth/${provider}/unlink`, {
        handle,
      });
      if (next.actor !== handle || next.linked.includes(provider))
        throw Error("Couldn’t confirm the change. Reload sign-in methods.");
      setSettings(next);
      setNotice(`${name} was unlinked from @${handle}.`);
    } catch (e) {
      setProblem(
        (e as Error).message || "Couldn’t unlink this method. Try again.",
      );
    } finally {
      setRemoving(undefined);
    }
  }

  return (
    <section
      className="sl-panel"
      ref={root}
      tabIndex={-1}
      aria-labelledby={heading}
    >
      <h2 id={heading}>Sign-in methods</h2>
      <p>
        Link an account to sign in as <bdi>@{handle}</bdi>. You can{" "}
        <a href="#partners/list/stats">import channel statistics</a> separately.{" "}
        <a href="/privacy" target="_blank" rel="noopener noreferrer">
          Privacy policy
        </a>
      </p>
      {(problem || oauth.problem) && (
        <p role="alert">{problem || oauth.problem}</p>
      )}
      {statusMessage && <p role="status">{statusMessage}</p>}
      {!settings ? (
        status
      ) : (
        <>
          {settings.hasPassword && <p>Password sign-in is enabled.</p>}
          {oauthProvider.options.map((id) => {
            const linked = settings.linked.includes(id);
            const enabled = settings.configured[id];
            if (!enabled && !linked) return null;
            const canRemove =
              settings.hasPassword ||
              settings.linked.some(
                (other) => other !== id && settings.configured[other],
              );
            const name = providers[id].name;
            return (
              <div className="sl-method" key={id}>
                <div>
                  <strong>{name}</strong>
                  <p>
                    {!enabled
                      ? "Linked. Sign-in unavailable on this server."
                      : linked
                        ? "Linked for sign-in"
                        : "Available to link"}
                  </p>
                </div>
                {linked && !canRemove ? (
                  <small>
                    Add another sign-in method before removing {name}.
                  </small>
                ) : (
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => change(id, linked)}
                  >
                    {removing === id
                      ? "Unlinking…"
                      : oauth.pending === id
                        ? "Opening…"
                        : linked
                          ? `Unlink ${name}`
                          : `Link ${name}`}
                  </button>
                )}
              </div>
            );
          })}
        </>
      )}
    </section>
  );
}

export function LoginSettingsPanel({ handle }: { handle: string }) {
  return <LoginSettings key={handle} handle={handle} />;
}
