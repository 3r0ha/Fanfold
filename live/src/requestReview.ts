import { buildRequest } from "../shared/buildRequest.ts";
import { placements } from "../shared/banner.ts";
import {
  checkRequest,
  names,
  RequestSchema,
  type Page,
  type RequestInput,
  type Ticket,
} from "../shared/channel.ts";
import { checkTimes, clipTime, parseVideo, timecode } from "../shared/video.ts";
import { requiredMs } from "../shared/playback.ts";

type Offer = Page["offers"][number];

// New channel, new quote. Don't carry the sample price, a previous tip,
// or an OBS condition into a placement that's now free.
export function reprice(
  page: Page,
  input: RequestInput,
  payments: boolean,
  source: "sample" | "repeat" = "sample",
) {
  if (page.paused)
    throw Error("Requests are paused. Try again when the host reopens them.");
  const offer = page.offers.find((o) => o.enabled && o.kind === input.kind);
  if (!offer)
    throw Error(
      `The host doesn’t offer ${names[input.kind]}. Choose another request.`,
    );
  if (offer.amount && !payments)
    throw Error("Paid requests are currently unavailable.");
  const next = RequestSchema.parse({
    ...input,
    amount:
      source === "repeat" && offer.amount && offer.kind !== "sponsor"
        ? Math.max(offer.amount, input.amount)
        : offer.amount,
    requireObs: offer.amount ? input.requireObs : undefined,
  });
  // A receipt has no editor. Let the viewer fix an outdated clip, mask or
  // banner in the form. Submission still validates against the current menu.
  if (source === "repeat") return next;
  if (
    input.banner &&
    page.bannerSlots &&
    !page.bannerSlots.includes(input.banner.placement)
  ) {
    const positions = page.bannerSlots
      .map((id) => placements[id].label)
      .join(", ");
    throw Error(
      positions
        ? "Go back and choose a position this channel accepts. Available positions include " +
            positions +
            "."
        : "This channel accepts text ads only. Go back to remove the image.",
    );
  }
  if (input.kind === "video" && input.source) {
    const { start, end } = parseVideo(input.source);
    if (end !== undefined && end - start > offer.seconds)
      throw Error(
        `This channel takes clips up to ${offer.seconds}s. Shorten the clip before continuing.`,
      );
  }
  checkRequest(page, next);
  return next;
}

export type VideoLink = { url: string; start: string; end: string };

// Keep the viewer's access to YouTube separate from the on-screen request.
// Never pass pasted hosts, query strings or share tokens to an anchor.
export function youtubeWatchUrl(source?: string) {
  if (!source) return;
  try {
    const { youtube, start } = parseVideo(source);
    const link = new URL("https://www.youtube.com/watch");
    link.searchParams.set("v", youtube);
    if (start) link.searchParams.set("t", String(start) + "s");
    return link.href;
  } catch {
    return;
  }
}

export function challengeEffects(show: Page["challenge"]) {
  const effects: NonNullable<Ticket["requiredEffects"]> = [];
  if (show?.stages.some((stage) => stage.mode === "random"))
    effects.push("wheel");
  if (show?.stages.some((stage) => stage.mask)) effects.push("mask");
  return effects;
}

export function effectTerms(
  kind: RequestInput["kind"],
  seconds: number,
  effects: Ticket["requiredEffects"] = [],
) {
  const minimum = requiredMs(seconds) / 1000;
  const window = `${minimum}s of ${seconds}s (75%)`;
  if (kind === "video")
    return `Your tip goes through once your alert appears in the host’s browser or overlay for at least ${window}. The streamer decides whether to play the video.`;
  if (kind === "mask")
    return `Your card on the host’s screen and the mask on a face in Mask camera must each appear for at least ${window}. If either falls short, the hold is released.`;
  if (kind !== "challenge" || !effects.length) return;
  const requirements = [`Your final card needs at least ${window} on screen.`];
  if (effects.includes("wheel"))
    requirements.push(
      "The wheel must be visible in the host’s browser or overlay for at least 75% of each spin. No bets and no cash prize.",
    );
  if (effects.includes("mask"))
    requirements.push(
      "Mask camera must show the mask on a face for at least 75% of each mask scene.",
    );
  return requirements.join(" ");
}

export function readLink(url: string): VideoLink {
  try {
    const cue = parseVideo(url);
    return {
      url,
      start: clipTime(cue.start),
      end: cue.end ? clipTime(cue.end) : "",
    };
  } catch {
    return { url, start: "", end: "" };
  }
}

export function reviewClip(link: VideoLink, seconds: number) {
  let field: keyof VideoLink = "url";
  try {
    const { youtube } = parseVideo(link.url);
    field = "start";
    const start = timecode(link.start.trim() || "0");
    checkTimes(start);
    field = "end";
    const end = link.end.trim() ? timecode(link.end) : start + seconds;
    checkTimes(start, end);
    if (end - start > seconds)
      throw Error(
        `Choose a clip up to ${seconds}s. Set End to ${clipTime(start + seconds)} or earlier.`,
      );
    return { source: `https://youtu.be/${youtube}?start=${start}&end=${end}` };
  } catch (error) {
    return { field, error: (error as Error).message };
  }
}

export type Quote = Pick<Offer, "kind" | "seconds" | "amount">;
export function revisedAmount(amount: string | undefined, offer?: Offer) {
  // A deliberate higher tip is kept when still valid. The default follows
  // the current minimum. A fixed price can never keep a custom tip.
  if (
    !offer ||
    !offer.amount ||
    offer.kind === "sponsor" ||
    amount === undefined ||
    +amount < offer.amount
  )
    return;
  return amount;
}

export class ReviewRequired extends Error {}

export async function postRequest(
  handle: string,
  body: { input: RequestInput; id: string; revision: number },
  send = fetch,
): Promise<Ticket> {
  const response = await send(
    "/api/channel/" + encodeURIComponent(handle) + "/request",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify(body),
    },
  );
  const result = await response.json();
  if (response.status === 409)
    throw new ReviewRequired(
      result.message || result.error || "The page changed.",
    );
  if (!response.ok)
    throw Error(
      result.message || result.error || "Couldn’t send this request.",
    );
  return result;
}

export function viewerName(raw: string, hide: boolean) {
  return hide ? "Anonymous" : raw.trim() || "Anonymous";
}

export function lineForStream(raw: string) {
  return raw.replace(/[\r\n]+/g, " ").trim();
}

// Use the same normalisation, stage builder, voice script and fonts as Host.
// This never sends a ticket, requests audio or invokes speech synthesis.
export function messageStage(
  page: Page,
  name: string,
  message: string,
  amount: number,
  trial: boolean,
  videoSource?: string,
) {
  const kind = videoSource === undefined ? "message" : "video";
  const offer = page.offers.find((o) => o.kind === kind && o.enabled);
  if (!offer) return;
  const input = RequestSchema.safeParse({
    kind,
    source: videoSource,
    name,
    amount,
    message: lineForStream(message),
  });
  if (!input.success || amount < offer.amount || (!offer.amount && amount > 0))
    return;
  try {
    const scenario = buildRequest(
      {
        id: "preview",
        handle: "preview",
        input: input.data,
        trial,
        status: "pending",
        created: "",
        seconds: offer.seconds,
      },
      page,
    );
    return scenario.stages.find((s) => s.mode === "win");
  } catch {
    // In-progress text may not fit yet. Don't substitute a different message.
    return undefined;
  }
}
