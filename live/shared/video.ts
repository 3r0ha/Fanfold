import type { Stage } from "./scenario.ts";

type Cue = NonNullable<Stage["video"]>;
const idFormat = /^[\w-]{11}$/;
const acceptedHosts = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "www.youtube-nocookie.com",
  "youtube-nocookie.com",
  "youtu.be",
  "www.youtu.be",
]);

export function timecode(value: string) {
  const clean = value.trim().toLowerCase();
  if (/^\d+$/.test(clean)) return Number(clean);
  if (/^\d{1,4}(?::[0-5]?\d){1,2}$/.test(clean)) {
    return clean
      .split(":")
      .reduce((seconds, num) => seconds * 60 + Number(num), 0);
  }
  const units = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(clean);
  if (units && clean)
    return (
      Number(units[1] || 0) * 3600 +
      Number(units[2] || 0) * 60 +
      Number(units[3] || 0)
    );
  throw Error("Use seconds or a time like 1:25.");
}

export function clipTime(seconds: number) {
  const pad = (n: number) => String(n).padStart(2, "0");
  const prefix =
    seconds >= 3600
      ? Math.floor(seconds / 3600) + ":" + pad(Math.floor(seconds / 60) % 60)
      : String(Math.floor(seconds / 60));
  return prefix + ":" + pad(seconds % 60);
}

// Only the canonical video ID and time markers enter a draft.
// Share tracking parameters and user-provided hosts never reach the iframe.
export function parseVideo(input: string): Omit<Cue, "muted"> {
  const raw = input.trim();
  if (idFormat.test(raw)) return { youtube: raw, start: 0 };
  const invalid = "Paste a YouTube video link or its 11-character ID.";
  if (!/^https:\/\//i.test(raw) || /[\s\\]/.test(raw) || raw.length > 2048)
    throw Error(invalid);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw Error(invalid);
  }
  if (
    !acceptedHosts.has(url.hostname) ||
    url.username ||
    url.password ||
    url.port
  )
    throw Error(invalid);
  const path = url.pathname.replace(/\/$/, "");
  const params = url.searchParams;
  const youtube = url.hostname.endsWith("youtu.be")
    ? path.slice(1)
    : path === "/watch"
      ? params.get("v")
      : /^\/(?:shorts|embed|live)\/([\w-]{11})$/.exec(path)?.[1];
  if (!youtube || !idFormat.test(youtube)) throw Error(invalid);
  const start = timecode(
    params.get("start") ??
      params.get("t") ??
      new URLSearchParams(url.hash.slice(1)).get("t") ??
      "0",
  );
  const end = params.has("end") ? timecode(params.get("end")!) : undefined;
  checkTimes(start, end);
  return { youtube, start, ...(end === undefined ? {} : { end }) };
}

export function checkTimes(start: number, end?: number) {
  if (!Number.isInteger(start) || start < 0 || start > 86400)
    throw Error("Choose a start within 24 hours.");
  if (
    end !== undefined &&
    (!Number.isInteger(end) || end <= start || end > 86580)
  )
    throw Error("The end must be later than the start and within 24:03:00.");
}

export function clipWindow(cue: Cue, seconds: number, elapsed = 0) {
  const first = cue.start + Math.max(0, Math.floor(elapsed));
  const last = Math.min(cue.end ?? Infinity, cue.start + seconds);
  return { first, last, finished: first >= last };
}

export function videoSource(cue: Cue, seconds: number, elapsed: number) {
  const { first, last, finished } = clipWindow(cue, seconds, elapsed);
  if (finished || !idFormat.test(cue.youtube)) return undefined;
  const params = new URLSearchParams({
    start: String(first),
    end: String(last),
    autoplay: "1",
    controls: "1",
    playsinline: "1",
    mute: cue.muted ? "1" : "0",
  });
  return "https://www.youtube-nocookie.com/embed/" + cue.youtube + "?" + params;
}
