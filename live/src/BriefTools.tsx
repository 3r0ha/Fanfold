import { useEffect, useRef, useState } from "react";
import { Check, Copy, Share2 } from "lucide-react";
import {
  categories,
  languages,
  type Campaign,
  type PartnerBoard,
} from "../shared/partners.ts";
import { publicBriefURL } from "./briefApplication.ts";
import "./brief-page.css";

type LinkState = "idle" | "sharing" | "copying" | "copied" | "manual";

export function BriefLink({
  campaign,
  board,
  now,
}: {
  campaign: Campaign;
  board: PartnerBoard;
  now: number;
}) {
  const [state, set] = useState<LinkState>("idle");
  const fallback = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (state === "manual") {
      fallback.current?.focus();
      fallback.current?.select();
    }
    if (state !== "copied") return;
    const timer = window.setTimeout(() => set("idle"), 2600);
    return () => window.clearTimeout(timer);
  }, [state]);
  // Compute the canonical URL separately from the account return route.
  const url = publicBriefURL(campaign, board, now, globalThis.location?.origin);
  if (!url) return null;
  const pending = state === "copying" || state === "sharing";
  async function copy(link: string) {
    set("copying");
    try {
      await navigator.clipboard.writeText(link);
      set("copied");
    } catch {
      set("manual");
    }
  }
  async function share(link: string) {
    set("sharing");
    try {
      await navigator.share({ title: campaign.title, url: link });
      set("idle");
    } catch (error) {
      set(
        error instanceof Error && error.name === "AbortError"
          ? "idle"
          : "manual",
      );
    }
  }
  return (
    <>
      <div className="pb-share">
        <button
          type="button"
          className="pm-quiet"
          onClick={() => copy(url)}
          disabled={pending}
        >
          {state === "copied" ? <Check size={16} /> : <Copy size={16} />}
          <span aria-live="polite">
            {state === "copied"
              ? "Link copied"
              : state === "copying"
                ? "Copying…"
                : "Copy link"}
          </span>
        </button>
        {typeof globalThis.navigator?.share === "function" && (
          <button
            type="button"
            className="pm-link"
            aria-label="Share"
            onClick={() => share(url)}
            disabled={pending}
          >
            <Share2 size={16} /> <span>Share</span>
          </button>
        )}
      </div>
      {state === "manual" && (
        <label className="pb-manual">
          Select and copy the public link
          <input
            ref={fallback}
            readOnly
            value={url}
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
      )}
    </>
  );
}

export function PrivateProfile() {
  return (
    <>
      <label>
        Public channel link
        <input
          name="channel"
          inputMode="url"
          autoCapitalize="off"
          spellCheck={false}
          required
          maxLength={300}
          placeholder="twitch.tv/yourchannel"
        />
      </label>
      <div className="pb-pair">
        <label>
          Stream category
          <select name="category" required defaultValue="">
            <option disabled value="">
              Choose
            </option>
            {categories.map((category) => (
              <option key={category}>{category}</option>
            ))}
          </select>
        </label>
        <label>
          Stream language
          <select name="language" required defaultValue="">
            <option disabled value="">
              Choose
            </option>
            {languages.map((language) => (
              <option key={language}>{language}</option>
            ))}
          </select>
        </label>
      </div>
      <label>
        What do you stream?
        <textarea
          required
          name="pitch"
          rows={2}
          maxLength={180}
          placeholder="I host a speedrun race every Friday."
        />
      </label>
    </>
  );
}
