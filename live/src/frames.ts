import { isDonation, type Action, type Room } from "../shared/contract.ts";
import type { Stage } from "../shared/scenario.ts";
import { obsStatus } from "./obs.ts";

// Generated tickets end with a contiguous block of sender and message
// lines, then optional shapes. Backdrop art can contain unrelated text.
export function frameCopy(room: Room, stage: Stage) {
  if (stage.mode !== "win" || stage.banner) return;
  if (room.sponsor && !room.ticket) return "sponsor";
  if (!isDonation(room) && !room.alertKind && !room.sponsor) return;
  const layers = stage.layers;
  let end = layers.length - (room.replay ? 2 : 1);
  while (end >= 0 && layers[end].kind !== "text") end--;
  const lines: number[] = [];
  for (let i = end; i >= 0; i--) {
    const l = layers[i];
    if (l.kind !== "text" || !!l.fit !== !!layers[end].fit) break;
    lines.push(i);
  }
  return lines.length >= 2 ? lines.join(" ") : "missing";
}

// Sample only on a fresh animation frame. A slow acknowledgement can overlap
// one new sample, but we never enqueue, retry or catch up on missed frames.
export function watchFrames(
  player: HTMLDivElement,
  needsBanner: boolean,
  overlay: boolean,
  send: (obs: Action["obs"], signal: AbortSignal) => Promise<unknown>,
) {
  const controller = new AbortController();
  const interval = overlay ? 160 : 235;
  const copy = player.dataset.frameCopy;
  const targets = copy
    ? copy
        .split(" ")
        .map((index) =>
          player.querySelector(
            index === "sponsor"
              ? ".ff-backer"
              : `text[data-text-layer="${index}"]`,
          ),
        )
    : [];
  // A loaded SVG by itself is insufficient. A cropped wheel cannot qualify.
  const wheel = player.dataset.frameWheel === "true";
  if (wheel) targets.push(player.querySelector(".fw-wheel > g"));
  const visibleCopy = new Set<Element>();
  let last = -Infinity;
  let pending = 0;
  let inView = false;
  let adImage: SVGImageElement | null = null;
  let adVisible = false;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const visible =
          entry.isIntersecting &&
          entry.intersectionRect.width > 0 &&
          entry.intersectionRect.height > 0;
        if (entry.target === player)
          inView = visible && entry.intersectionRatio >= 0.5;
        if (entry.target === adImage)
          adVisible = visible && entry.intersectionRatio >= 0.95;
        if (targets.includes(entry.target)) {
          if (visible && entry.intersectionRatio >= 0.95)
            visibleCopy.add(entry.target);
          else visibleCopy.delete(entry.target);
        }
      }
    },
    { threshold: needsBanner || copy || wheel ? [0.5, 0.95] : 0.5 },
  );
  function observeBanner() {
    if (adImage) observer.unobserve(adImage);
    adVisible = false;
    adImage = player.querySelector<SVGImageElement>("image[data-ad-loaded]");
    if (adImage) observer.observe(adImage);
  }
  observer.observe(player);
  for (const target of targets) if (target) observer.observe(target);
  if (needsBanner) observeBanner();

  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    if (needsBanner && !adImage?.isConnected) observeBanner();
    if (
      pending >= 2 ||
      now - last < interval ||
      !inView ||
      targets.some((node) => !node?.isConnected || !visibleCopy.has(node)) ||
      !player.isConnected ||
      document.visibilityState !== "visible"
    )
      return;
    const obs = overlay ? obsStatus() : undefined;
    if (obs === "standby") return;
    const visible = needsBanner
      ? adVisible && adImage?.matches('[data-ad-loaded="true"]')
      : wheel || player.querySelector(".ff-art-piece");
    if (!visible) return;

    last = now;
    pending++;
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(650),
    ]);
    void send(obs, signal)
      .catch(() => {
        /* Only a later visible frame can submit another report. */
      })
      .finally(() => {
        pending--;
      });
  }
  let raf = requestAnimationFrame(frame);
  return () => {
    cancelAnimationFrame(raf);
    observer.disconnect();
    controller.abort();
  };
}
