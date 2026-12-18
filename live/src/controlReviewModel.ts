import { checkRequest, type Channel, type Ticket } from "../shared/channel.ts";
import { decodeAction, type ChannelAction } from "../shared/control.ts";
import type { Policy } from "../shared/moderation.ts";
import { api } from "./document.ts";
import { canReplay } from "./inboxItems.ts";

export type Review = {
  action: ChannelAction;
  channel: Channel;
  ticket?: Ticket;
  before?: number;
};

// Keep only recent request IDs on this device. The owner APIs still enforce
// authorization, revisions, and the state transitions behind every decision.
const used = new Map<string, number>();
const key = "ff-reviewed-commands";
function remembered(id: string) {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(key) ?? "{}");
    if (saved && typeof saved === "object")
      for (const [k, v] of Object.entries(saved))
        if (typeof v === "number" && v > Date.now()) used.set(k, v);
  } catch {
    /* Continue with the tab's in-memory list. */
  }
  for (const [k, v] of used) if (v <= Date.now()) used.delete(k);
  return used.has(id);
}

function markUsed(action: ChannelAction) {
  used.set(action.id, action.expiresAt);
  try {
    window.localStorage.setItem(key, JSON.stringify(Object.fromEntries(used)));
  } catch {
    /* Storage can be disabled. */
  }
}

function readAction(encoded: string, handle: string) {
  const action = decodeAction(encoded);
  if (action.handle !== handle)
    throw Error(
      `This link is for @${action.handle}. Open it while signed in to that channel.`,
    );
  if (remembered(action.id))
    throw Error("This change has already been confirmed in this browser.");
  return action;
}

// All information shown for an existing ticket comes from the owner's inbox.
// No caller-supplied title, action label, link or viewer message is trusted.
export async function inspectAction(
  encoded: string,
  handle: string,
): Promise<Review> {
  const action = readAction(encoded, handle);
  const channel = await api<Channel | null>("account");
  if (channel?.handle !== handle)
    throw Error("Your signed-in channel changed. Reload Fanfold to continue.");
  if ("revision" in action && channel.revision !== action.revision)
    throw Error(
      "The donation page changed. Ask for a new link with the latest settings.",
    );
  const review: Review = { action, channel };
  if ("ticketId" in action) {
    const list = await api<Ticket[]>("inbox");
    const ticket = list.find(
      (t) => t.id === action.ticketId && t.handle === handle,
    );
    if (!ticket) throw Error("This request is no longer in your inbox.");
    if (action.action === "replay") {
      if (!canReplay(ticket) || !ticket.roomId)
        throw Error("Only a completed viewer message can be replayed.");
    } else if (ticket.status !== "pending")
      throw Error("This request is no longer waiting for review.");
    review.ticket = ticket;
  } else if (action.action === "trial") {
    const { seconds } = checkRequest(channel.page, action.input);
    review.ticket = {
      id: action.id,
      handle,
      input: action.input,
      seconds,
      trial: true,
      status: "pending",
      created: new Date().toISOString(),
    };
  } else if (action.action === "cooldown") {
    review.before = (await api<Policy>("account/moderation")).cooldown;
    if (review.before === action.seconds)
      throw Error("The wait between requests already matches this setting.");
  } else if (Boolean(channel.page.paused) === (action.action === "pause")) {
    throw Error(
      channel.page.paused
        ? "New requests are already paused."
        : "Your channel already accepts requests.",
    );
  }
  readAction(encoded, handle);
  return review;
}

export async function confirmAction(
  encoded: string,
  shown: Review,
  stillOpen: () => boolean,
): Promise<Channel | undefined> {
  const handle = shown.channel.handle;
  const apply = async () => {
    const fresh = await inspectAction(encoded, handle);
    const { channel, action } = fresh;
    if (
      JSON.stringify(shown.action) !== JSON.stringify(action) ||
      channel.revision !== shown.channel.revision ||
      fresh.before !== shown.before ||
      JSON.stringify(fresh.ticket?.input) !==
        JSON.stringify(shown.ticket?.input) ||
      fresh.ticket?.trial !== shown.ticket?.trial ||
      fresh.ticket?.seconds !== shown.ticket?.seconds ||
      fresh.ticket?.roomId !== shown.ticket?.roomId
    )
      throw Error(
        "Details changed in another tab. Review them again before confirming.",
      );
    if (!stillOpen()) throw Error("Review closed.");
    let saved: Channel | undefined;
    switch (action.action) {
      case "accept":
      case "reject":
        await api(`inbox/${action.ticketId}/${action.action}`, {});
        break;
      case "replay":
        await api("inbox/replay", { id: action.ticketId });
        break;
      case "trial":
        await api("account/trial", {
          handle,
          id: action.id,
          input: action.input,
          revision: action.revision,
        });
        break;
      case "pause":
      case "resume":
        saved = await api<Channel>("account/page", {
          handle,
          revision: action.revision,
          page: { ...channel.page, paused: action.action === "pause" },
        });
        break;
      case "cooldown":
        await api("account/cooldown", {
          handle,
          before: fresh.before,
          seconds: action.seconds,
        });
        break;
    }
    markUsed(action);
    return saved;
  };
  // Two tabs may open the same review link before either has confirmed it.
  return globalThis.navigator?.locks
    ? navigator.locks.request(`ff-review-${shown.action.id}`, apply)
    : apply();
}
