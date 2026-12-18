import type { Ticket } from "../shared/channel.ts";
import { finished, needsHold } from "../shared/receipt.ts";
export { finished, needsHold, verified } from "../shared/receipt.ts";

// Bookmarks identify a local record only. Neither ticket IDs nor payment data
// travel in URLs. The API still checks the browser's cookie for every read.
type Link = { id: string; tag: string; room?: string };
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const id = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const tag = /^[a-f0-9]{32}$/;
const key = (handle: string) => "ff-receipt-links/" + handle;
function links(handle: string, store?: Store): Link[] {
  try {
    const data: unknown = JSON.parse(
      (store ?? localStorage).getItem(key(handle)) ?? "[]",
    );
    if (!Array.isArray(data)) return [];
    return data
      .filter(
        (v): v is Link =>
          v &&
          typeof v.id === "string" &&
          id.test(v.id) &&
          typeof v.tag === "string" &&
          tag.test(v.tag) &&
          (v.room === undefined ||
            (typeof v.room === "string" && id.test(v.room))),
      )
      .slice(0, 60);
  } catch {
    return [];
  }
}

export function linkReceipt(
  ticket: Pick<Ticket, "handle" | "id" | "roomId">,
  store?: Store,
) {
  const { handle } = ticket;
  if (!id.test(ticket.id)) return;
  const list = links(handle, store);
  const known = list.find((entry) => entry.id === ticket.id);
  if (known && known.room === ticket.roomId) return known.tag;
  try {
    const entry: Link = {
      id: ticket.id,
      tag: known?.tag ?? crypto.randomUUID().replaceAll("-", ""),
      room: ticket.roomId,
    };
    (store ?? localStorage).setItem(
      key(handle),
      JSON.stringify(
        [entry, ...list.filter((saved) => saved.id !== entry.id)].slice(0, 60),
      ),
    );
    return entry.tag;
  } catch {
    // When storage is unavailable, the current receipt and My requests work.
    return undefined;
  }
}

export function resolveReceipt(handle: string, marker: string, store?: Store) {
  return links(handle, store).find((item) => item.tag === marker)?.id;
}

export function receiptRoute(handle: string, marker?: string) {
  return (
    "#p/" + handle + (marker && tag.test(marker) ? "/receipt-" + marker : "")
  );
}

export function roundReceipt(handle: string, route: string, store?: Store) {
  const [prefix, owner, room] = route.split("/");
  if (prefix !== "#view" || handle !== owner || !id.test(room)) return;
  return links(handle, store).find((item) => item.room === room)?.tag;
}

export function receiptOrder(a: Ticket, b: Ticket) {
  if (needsHold(a) && needsHold(b))
    return (a.deadline ?? Infinity) - (b.deadline ?? Infinity) || 0;
  return (
    Number(needsHold(b)) - Number(needsHold(a)) ||
    Number(finished(a)) - Number(finished(b))
  );
}
