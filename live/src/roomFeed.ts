import type { Room } from "../shared/contract.ts";

export function roomBanner(room: Room) {
  return room.banner ?? room.scenario.stages.find((s) => s.banner)?.banner;
}

// Keep the same stage references while polling so speech and music continue.
// A sponsor can replace artwork at funding. The host can remove a viewer's
// video cue at start, including when another Host tab approved the request.
export function mergeRoom(prev: Room | undefined | null, next: Room | null) {
  if (!prev || !next || prev.id !== next.id) return next;
  if (prev.videoChoice !== next.videoChoice) return next;
  const before = roomBanner(prev),
    after = roomBanner(next);
  if (before?.asset !== after?.asset || before?.placement !== after?.placement)
    return next;
  return { ...next, scenario: prev.scenario };
}
