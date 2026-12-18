import { Check, Pipette, QrCode } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Banner } from "../shared/banner.ts";
import {
  artworkSize,
  bannerDestination,
  drawArtwork,
  inkFor,
  uploadArtwork,
  visitCode,
} from "./bannerArtwork.ts";
import "./branded-banner.css";

type Props = {
  campaignId: string;
  brand: string;
  message: string;
  destination: string;
  initialDestination?: string;
  onChange: (url: string) => void;
  onBanner: (banner: Banner) => void;
  onBusyChange?: (editing: boolean) => void;
  disabled?: boolean;
};

const colors = {
  Ink: "#1b1924",
  Lime: "#dcfa65",
  Iris: "#5535cd",
  Cherry: "#a82549",
  Linen: "#f6e8cd",
};

function Swatches({
  color,
  change,
}: {
  color: string;
  change: (color: string) => void;
}) {
  const group = useId();
  const custom = !Object.values(colors).includes(color);
  return (
    <fieldset className="bb-colors">
      <legend>Background</legend>
      <div>
        {Object.entries(colors).map(([name, value]) => (
          <label key={name} title={name}>
            <input
              type="radio"
              name={group}
              aria-label={name}
              value={value}
              checked={color === value}
              onChange={() => change(value)}
            />
            <span style={{ backgroundColor: value, color: inkFor(value) }}>
              {color === value && <Check size={19} aria-hidden />}
            </span>
          </label>
        ))}
        <label title="Choose a custom color">
          <input
            type="color"
            aria-label="Custom background color"
            value={color}
            onChange={(e) => change(e.target.value)}
          />
          <span
            style={
              custom
                ? { backgroundColor: color, color: inkFor(color) }
                : undefined
            }
          >
            <Pipette size={17} aria-hidden />
          </span>
        </label>
      </div>
    </fieldset>
  );
}

type Draft = { url: string; headline: string; color: string };

function Editor({
  brand,
  campaignId,
  initial,
  cancel,
  apply,
}: Pick<Props, "brand" | "campaignId"> & {
  initial: Draft;
  cancel: () => void;
  apply: (draft: Draft, banner: Banner) => void;
}) {
  const [url, setUrl] = useState(initial.url);
  const [headline, setHeadline] = useState(initial.headline);
  const [color, setColor] = useState(initial.color);
  const [checking, setChecking] = useState(false);
  const [urlTouched, setUrlTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const request = useRef<AbortController | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const help = useId();
  const address = useId();
  const target = bannerDestination(url);
  const domain = target ? new URL(target).hostname : "";
  const name = brand.trim();
  const title = headline.trim().replace(/\s+/gu, " ");
  const paintCode = useMemo(
    () => visitCode(location.origin, campaignId),
    [campaignId],
  );
  const invalid = !target && (checking || (urlTouched && url !== ""));

  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) {
      setUnavailable(true);
      return;
    }
    drawArtwork(ctx, paintCode, name, title, color, domain);
    // A brand edit outside this editor invalidates an in-flight export.
    return () => request.current?.abort();
  }, [paintCode, name, title, color, domain]);

  async function generate() {
    if (request.current || !canvas.current || unavailable) return;
    setChecking(true);
    if (!target || !title || !name) return;
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setSaving(true);
    try {
      const banner = await uploadArtwork(canvas.current, controller.signal);
      if (!controller.signal.aborted)
        apply({ url: target, headline: title, color }, banner);
    } catch {
      setError(
        controller.signal.aborted
          ? "Brand name changed. Review the banner and try again."
          : "Couldn’t save the PNG. Check your connection and try again.",
      );
    } finally {
      request.current = null;
      setSaving(false);
    }
  }

  return (
    <div className="bb-editor">
      <p className="pf-help">
        A full-frame banner keeps the QR code large enough to scan. The link
        starts working when you publish.
      </p>
      <fieldset disabled={saving}>
        <div className="pf-field">
          <label htmlFor={address}>Website address</label>
          <input
            id={address}
            type="url"
            inputMode="url"
            autoCapitalize="none"
            spellCheck={false}
            value={url}
            placeholder="https://example.com/launch"
            aria-describedby={help}
            aria-invalid={invalid}
            onChange={(e) => setUrl(e.target.value)}
            onBlur={() => setUrlTouched(true)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void generate();
              }
            }}
          />
          <small id={help}>
            Viewers scan to open your campaign on Fanfold, then choose whether
            to visit this public HTTPS page.
          </small>
          {invalid && (
            <small className="bb-error" role="alert">
              Enter a public https:// address up to 500 characters, without
              sign-in details or a custom port.
            </small>
          )}
        </div>
        <label className="pf-field">
          Banner headline
          <textarea
            rows={2}
            maxLength={120}
            value={headline}
            onChange={(e) => setHeadline(e.target.value)}
            placeholder="Play the first chapter free this weekend."
          />
        </label>
        <Swatches color={color} change={setColor} />
      </fieldset>
      {unavailable ? (
        <p className="bb-error" role="alert">
          Your browser can’t draw this banner. Cancel and upload a PNG instead.
        </p>
      ) : (
        <canvas
          {...artworkSize}
          ref={canvas}
          role="img"
          aria-label={`Full-frame preview for ${name}. ${title}. Scan to visit ${domain}.`}
        />
      )}
      {checking && (!title || !name) && (
        <p className="bb-error" role="alert">
          {name
            ? "Add a headline for your banner."
            : "Fill in the brand name above."}
        </p>
      )}
      {error && (
        <p className="bb-error" role="alert">
          {error}
        </p>
      )}
      <div className="bb-actions">
        <button
          type="button"
          className="btn primary"
          disabled={saving || unavailable}
          onClick={generate}
        >
          {saving ? "Saving PNG…" : "Use this banner"}
        </button>
        <button type="button" className="btn" onClick={cancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export function BrandedBanner({
  campaignId,
  brand,
  message,
  destination,
  initialDestination = "",
  onChange,
  onBanner,
  onBusyChange,
  disabled,
}: Props) {
  const [draft, setDraft] = useState<Draft>();
  const [saved, setSaved] = useState({
    brand,
    url: initialDestination,
    headline: "",
    color: colors.Iris,
  });
  const changedBrand = !!destination && saved.brand.trim() !== brand.trim();
  const pending = !!draft || changedBrand;
  const launch = useRef<HTMLButtonElement>(null);
  const notify = useEffectEvent((editing: boolean) => onBusyChange?.(editing));
  useEffect(() => {
    if (!pending) return;
    notify(true);
    return () => notify(false);
  }, [pending]);

  function close() {
    setDraft(undefined);
    requestAnimationFrame(() => launch.current?.focus());
  }

  if (draft)
    return (
      <Editor
        key={campaignId}
        brand={brand}
        campaignId={campaignId}
        initial={draft}
        cancel={close}
        apply={(result, banner) => {
          onBanner(banner);
          onChange(result.url);
          setSaved({ ...result, brand });
          close();
        }}
      />
    );
  return (
    <div className="bb-launch">
      {destination && (
        <p className="pf-help" role="status">
          Full-frame banner links to {destination}
        </p>
      )}
      {changedBrand && (
        <p className="bb-error" role="alert">
          The banner still shows “{saved.brand}”. Edit it to apply the new brand
          name or remove it.
        </p>
      )}
      <div className="bb-actions">
        <button
          type="button"
          className="btn"
          disabled={disabled}
          ref={launch}
          onClick={() =>
            setDraft(
              destination
                ? { ...saved, url: destination }
                : { url: saved.url, headline: message, color: colors.Iris },
            )
          }
        >
          <QrCode size={18} aria-hidden />
          {destination ? "Edit QR banner" : "Create QR banner"}
        </button>
        {destination && (
          <button
            type="button"
            className="btn"
            disabled={disabled}
            onClick={() => {
              setSaved({ ...saved, url: "" });
              onChange("");
              close();
            }}
          >
            Remove
          </button>
        )}
      </div>
    </div>
  );
}
