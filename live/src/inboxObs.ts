import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import type { Ticket } from "../shared/channel.ts";

export function needsBannerCheck({ status, trial, input }: Ticket) {
  return (
    status === "pending" &&
    !trial &&
    input.kind === "sponsor" &&
    input.amount > 0 &&
    !!input.banner &&
    !!input.requireObs
  );
}

const counts = z.object({
  streaming: z.int().nonnegative(),
  active: z.int().nonnegative(),
  standby: z.int().nonnegative(),
});

type BannerSignal =
  "streaming" | "active" | "standby" | "missing" | "unavailable";

// The signed-in channel owns this snapshot. No ticket, asset or host name
// needs to travel with the request.
export async function readBannerSignal(
  signal: AbortSignal,
): Promise<BannerSignal> {
  try {
    const response = await fetch("/api/sources", {
      cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]),
    });
    if (!response.ok) return "unavailable";
    const result = counts.parse(await response.json());
    if (result.streaming) return "streaming";
    if (result.active) return "active";
    if (result.standby) return "standby";
    return "missing";
  } catch {
    return "unavailable";
  }
}

export function useBannerCheck() {
  const panel = useRef<HTMLDivElement>(null);
  const [sample, record] = useState<{ signal: BannerSignal; time: string }>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    // On mobile the first review remains mounted behind the list. Only
    // sample a visible review, once per opening, return or manual check.
    const narrow = window.matchMedia("(max-width: 730px)");
    let timer: number | undefined;
    let current: AbortController | undefined;
    function stop() {
      window.clearTimeout(timer);
      current?.abort();
    }
    function refresh() {
      stop();
      record(undefined);
      if (document.hidden || !panel.current?.getClientRects().length) return;
      const request = new AbortController();
      current = request;
      timer = window.setTimeout(
        async () => {
          const signal = await readBannerSignal(request.signal);
          if (!request.signal.aborted)
            record({ signal, time: new Date().toLocaleTimeString("en") });
        },
        attempt ? 0 : 180,
      );
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    narrow.addEventListener("change", refresh);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", refresh);
      narrow.removeEventListener("change", refresh);
    };
  }, [attempt]);
  return { panel, sample, recheck: () => retry((n) => n + 1) };
}
