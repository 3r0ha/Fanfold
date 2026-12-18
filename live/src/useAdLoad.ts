import { type RefObject, useEffect, useState } from "react";

// Confirm the actual SVG image in the player. A successful upload alone does
// not tell us whether this browser could display the resulting asset.
export function useAdLoad(
  monitor: RefObject<HTMLElement | null>,
  assetKey: string | undefined,
) {
  const [result, record] = useState<{ key: string; error: boolean }>();
  useEffect(() => {
    const node = monitor.current;
    if (!assetKey || !node) {
      record(undefined);
      return;
    }
    let timer: number | undefined;
    const check = () => {
      const loaded = node.querySelector('[data-ad-loaded="true"]');
      const failed = node.querySelector('[data-ad-error="true"]');
      if (!loaded && !failed) return;
      window.clearTimeout(timer);
      record((old) =>
        old?.key === assetKey && old.error === !loaded
          ? old
          : { key: assetKey, error: !loaded },
      );
    };
    const watcher = new MutationObserver(check);
    watcher.observe(node, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-ad-loaded", "data-ad-error"],
    });
    timer = window.setTimeout(
      () => record({ key: assetKey, error: true }),
      6000,
    );
    check();
    return () => {
      window.clearTimeout(timer);
      watcher.disconnect();
    };
  }, [monitor, assetKey]);
  return !assetKey
    ? "none"
    : result?.key !== assetKey
      ? "loading"
      : result.error
        ? "error"
        : "ready";
}
