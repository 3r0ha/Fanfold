import {
  ProfileSchema,
  type Campaign,
  type Creator,
  type PartnerBoard,
  type Profile,
} from "../shared/partners.ts";

type BoardAccess = Pick<
  PartnerBoard,
  "payments" | "operatorSandbox" | "fiberNetwork"
>;
type Offer = Pick<Campaign, "amount" | "target" | "fiberNetwork">;

export function briefAudience(brief: Offer, board: BoardAccess) {
  if (brief.target) return "private";
  if (!brief.amount) return "public";
  if (!board.payments || brief.fiberNetwork !== board.fiberNetwork)
    return "participants";
  return board.operatorSandbox || board.fiberNetwork === "pudge"
    ? "pilot"
    : "public";
}

// Match the public board's visibility. A full brief can still be viewed.
export function publicBriefURL(
  brief: Offer & Pick<Campaign, "closed" | "endsAt" | "id">,
  board: BoardAccess,
  now: number,
  origin?: string,
) {
  if (
    briefAudience(brief, board) !== "public" ||
    brief.closed ||
    !(Date.parse(brief.endsAt) > now)
  )
    return null;
  const path = "/#partners/brief/" + encodeURIComponent(brief.id);
  return origin ? new URL(path, origin).href : path;
}

export function draftTerms(board: BoardAccess, repeat?: Offer) {
  const network = repeat?.amount ? repeat.fiberNetwork : board.fiberNetwork;
  return {
    network: network ?? "devnet",
    pilot: network === "pudge" || !!board.operatorSandbox,
  } as const;
}

export function initialBriefRate(
  board: BoardAccess,
  target?: Pick<Creator, "amount" | "paidEligible">,
  repeat?: Offer,
) {
  if (repeat) return repeat.amount;
  if (!board.payments || target?.paidEligible === false) return 0;
  return target?.amount ?? 5;
}

// Keep the sponsor's choices independent of the latest board refresh. A
// temporary loss of eligibility must never turn a paid request into a free ad.
export function reviewBrief(
  board: BoardAccess & Pick<PartnerBoard, "witnessEnabled">,
  target: Pick<Creator, "paidEligible" | "witnessReady"> | undefined,
  terms: ReturnType<typeof draftTerms>,
  draft: {
    amount: number;
    requireObs: boolean;
    requireWitness: boolean;
    hasBanner: boolean;
    wasPaid: boolean;
  },
) {
  if (draft.amount === 0)
    return draft.requireObs ||
      draft.requireWitness ||
      (!target && terms.pilot && draft.wasPaid)
      ? "confirm-free"
      : null;
  if (!board.payments || target?.paidEligible === false) return "unavailable";
  const active = draftTerms(board);
  if (
    active.network !== terms.network ||
    (!target && active.pilot !== terms.pilot)
  )
    return "confirm-network";
  if (draft.requireWitness) {
    if (!draft.hasBanner) return "banner";
    if (!board.witnessEnabled || (target && !target.witnessReady))
      return "verification";
  }
  return null;
}

function platform(host: string): Profile["platform"] {
  if (/(^|\.)twitch\.tv$/.test(host)) return "Twitch";
  if (/(^|\.)youtube\.com$/.test(host)) return "YouTube";
  if (/(^|\.)kick\.com$/.test(host)) return "Kick";
  return "Other";
}

export function initialProfile(form: FormData): Profile {
  if (form.get("consent") !== "yes")
    throw Error(
      "Confirm you want to share a private profile with the sponsor.",
    );
  const raw = String(form.get("channel") ?? "").trim();
  const url = URL.parse(raw.includes("://") ? raw : "https://" + raw);
  if (!url || !url.hostname.includes(".") || url.protocol !== "https:")
    throw Error("Enter the HTTPS link to your public channel.");
  const result = ProfileSchema.safeParse({
    url: url.href,
    platform: platform(url.hostname),
    pitch: String(form.get("pitch") ?? "").replace(/[\r\n]+/g, " "),
    category: form.get("category"),
    language: form.get("language"),
    schedule: "",
    listed: false,
  });
  if (!result.success) {
    const field = result.error.issues[0].path[0];
    if (field === "url")
      throw Error("Use a full channel link, including your handle.");
    if (field === "pitch") throw Error("Describe your stream in plain text.");
    throw Error("Choose your stream category and language.");
  }
  return result.data;
}
