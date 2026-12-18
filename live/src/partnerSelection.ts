import { matchAudience } from "../shared/audience.ts";
import { placements, type Banner } from "../shared/banner.ts";
import { Handle, type Channel } from "../shared/channel.ts";
import { blocksCategory, rateFormats } from "../shared/creatorTerms.ts";
import {
  partnerPrice,
  type Campaign,
  type Creator,
  type PartnerBoard,
  type Profile,
} from "../shared/partners.ts";

type Terms = Profile &
  Pick<
    Creator,
    "amount" | "seconds" | "placements" | "witnessReady" | "paidEligible"
  > & {
    paused?: boolean;
  };

// A private profile never enters board.creators. Use the signed-in channel's
// own settings and the same pricing fallback as the public directory.
export function ownTerms(
  board: PartnerBoard,
  channel?: Channel,
): Terms | undefined {
  if (!board.profile || !board.actor) return;
  if (!channel || channel.handle !== board.actor)
    return board.creators.find((c) => c.handle === board.actor);
  const { page } = channel;
  const offer = page.offers.find((o) => o.kind === "sponsor");
  if (!offer) return;
  return {
    ...board.profile,
    amount: board.payments ? offer.amount : 0,
    seconds: offer.seconds,
    placements:
      page.bannerSlots ?? (Object.keys(placements) as Banner["placement"][]),
    paused: page.paused || !offer.enabled,
    witnessReady: board.witnessReady,
  };
}

export function openings(profile: Profile, now: number) {
  return (profile.availability ?? [])
    .filter((time) => Date.parse(time) > now)
    .sort((a, b) => Date.parse(a) - Date.parse(b));
}

function incompatible(brief: Campaign, terms: Terms, payments: boolean) {
  if (blocksCategory(terms, brief))
    return "Excluded brand category · " + brief.brandCategory;
  if (terms.paused) return "Sponsor requests are off";
  if (brief.amount && (!payments || terms.paidEligible === false))
    return "Paid placements are unavailable";
  if (brief.banner && !terms.placements.includes(brief.banner.placement))
    return (
      placements[brief.banner.placement].label + " banners aren’t accepted"
    );
  if (brief.requireWitness && !terms.witnessReady)
    return "Independent verification required but unavailable";
}

export function placementRate(
  terms: Pick<Creator, "amount" | "seconds" | "rateCard">,
  banner?: Banner,
) {
  const format = banner ? placements[banner.placement].label : rateFormats[0];
  const specific = terms.rateCard?.find((row) => row.format === format);
  const rate = specific ?? terms;
  const price =
    (specific ? format + " · " : "Standard · ") +
    partnerPrice(rate.amount) +
    " for " +
    rate.seconds +
    "s";
  return { amount: rate.amount, seconds: rate.seconds, price };
}

export function invitationAmount(brief: Pick<Campaign, "amount">, raw: string) {
  if (!brief.amount) return 0;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 1 && value <= 100 ? value : null;
}

export function compareTerms(
  brief: Campaign,
  terms: Terms,
  now: number,
  payments: boolean,
) {
  const blocked = incompatible(brief, terms, payments);
  const fit = matchAudience(brief, terms);
  const rate = placementRate(terms, brief.banner);
  // A custom format or a different duration is not a quote for this spot.
  const quoted = rate.seconds === brief.seconds;
  const delta = quoted ? rate.amount - brief.amount : null;
  const budget =
    delta === null
      ? "Confirm the " + brief.seconds + "s rate"
      : delta > 0
        ? brief.amount
          ? partnerPrice(delta) + " over budget"
          : "Free brief · paid rate"
        : delta === 0
          ? brief.amount
            ? "Rate matches budget"
            : "Both free"
          : "Within budget";
  const next = openings(terms, now)[0];
  const unspecifiedBrand =
    !brief.brandCategory && !!terms.excludedCategories?.length;
  const conflicts = fit.misses.length + Number(delta !== null && delta > 0);
  const recommended =
    !blocked &&
    !conflicts &&
    quoted &&
    !unspecifiedBrand &&
    (fit.matches.length > 0 || !fit.unknown.length);
  return {
    blocked,
    fit,
    price: rate.price,
    budget,
    next,
    unspecifiedBrand,
    conflicts,
    recommended,
    delta,
  };
}

export type Comparison = ReturnType<typeof compareTerms>;

// Leave self and existing conversations accessible, outside new suggestions.
// A brief closes for applications at endsAt, not necessarily for airing.
export function recommendationOrder(
  a: Comparison | undefined,
  b: Comparison | undefined,
) {
  if (!a || !b) return Number(!!b) - Number(!!a);
  return (
    Number(!!a.blocked) - Number(!!b.blocked) ||
    Number(b.recommended) - Number(a.recommended) ||
    a.conflicts - b.conflicts ||
    (b.fit.score ?? -1) - (a.fit.score ?? -1) ||
    b.fit.matches.length - a.fit.matches.length ||
    Number(a.delta === null) - Number(b.delta === null) ||
    Number(!!b.next) - Number(!!a.next) ||
    (a.next && b.next ? Date.parse(a.next) - Date.parse(b.next) : 0)
  );
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

// Keep the comparison in this tab without adding private context to a
// creator's shareable link. Validate it against the current open briefs.
const comparisonKey = "ff-creator-comparison/v1";
export function rememberComparison(
  actor: string | null,
  handle: string,
  briefId?: string,
  store?: Store,
) {
  if (!actor) return;
  try {
    const storage = store ?? window.sessionStorage;
    if (briefId === undefined) storage.removeItem(comparisonKey);
    else storage.setItem(comparisonKey, actor + "/" + handle + "/" + briefId);
  } catch {
    // The brief selector also works when browser storage is disabled.
  }
}

export function selectedBrief(
  actor: string | null,
  handle: string,
  openBriefs: Pick<Campaign, "id">[],
  store?: Store,
) {
  if (!actor) return "";
  const prefix = actor + "/" + handle + "/";
  try {
    const saved = (store ?? window.sessionStorage).getItem(comparisonKey);
    if (saved?.startsWith(prefix)) {
      const id = saved.slice(prefix.length);
      return openBriefs.some((brief) => brief.id === id) ? id : "";
    }
  } catch {
    // Never guess which of several active briefs the sponsor intended.
  }
  return openBriefs.length === 1 ? openBriefs[0].id : "";
}

export const shortlistKey = (actor: string | null) =>
  "ff-creator-shortlist/v1/" + (actor ? "@" + actor : "guest");

export function readShortlist(actor: string | null, store?: Store): string[] {
  try {
    const raw: unknown = JSON.parse(
      (store ?? window.localStorage).getItem(shortlistKey(actor)) ?? "[]",
    );
    if (!Array.isArray(raw)) return [];
    return [
      ...new Set(
        raw.filter(
          (entry): entry is string =>
            typeof entry === "string" &&
            entry !== actor &&
            Handle.safeParse(entry).data === entry,
        ),
      ),
    ];
  } catch {
    return [];
  }
}

export function saveShortlist(
  actor: string | null,
  handles: string[],
  store?: Store,
) {
  try {
    const storage = store ?? window.localStorage;
    if (handles.length)
      storage.setItem(shortlistKey(actor), JSON.stringify(handles));
    else storage.removeItem(shortlistKey(actor));
    return true;
  } catch {
    return false;
  }
}
