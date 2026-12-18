import { ArrowUpRight } from "lucide-react";
import { useEffect, useState } from "react";
import type { HostQueue } from "../shared/partners.ts";

function useHostQueue(handle: string) {
  const [queue, update] = useState<HostQueue>();
  useEffect(() => {
    let request: AbortController | undefined;
    let timer: number;
    let expiry: number;
    function refresh() {
      window.clearTimeout(timer);
      request?.abort();
      if (document.hidden) {
        window.clearTimeout(expiry);
        update(undefined);
        return;
      }
      const controller = new AbortController();
      request = controller;
      async function load() {
        const start = performance.now();
        try {
          const response = await fetch("/api/partners/host", {
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(6000),
            ]),
          });
          if (!response.ok) throw Error();
          const data: HostQueue = await response.json();
          if (controller.signal.aborted) return;
          window.clearTimeout(expiry);
          if (data.handle !== handle) {
            update(undefined);
            return;
          }
          if (data.next) {
            const left =
              data.next.until - data.now - (performance.now() - start);
            if (left <= 0) delete data.next;
            else
              expiry = window.setTimeout(() => {
                update((old) => old && { ...old, next: undefined });
              }, left);
          }
          update(data);
        } catch {
          if (controller.signal.aborted) return;
          update(undefined);
        }
        timer = window.setTimeout(refresh, 4000);
      }
      void load();
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      request?.abort();
      window.clearTimeout(timer);
      window.clearTimeout(expiry);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [handle]);
  return queue?.handle === handle ? queue : undefined;
}

function QueueLink({
  href,
  live,
  children,
  title,
  accent = false,
}: {
  href: string;
  live: boolean;
  children: React.ReactNode;
  title: string;
  accent?: boolean;
}) {
  // When playing, keep the visible Host tab in the foreground on desktop.
  return (
    <a
      className={accent ? "btn accent" : "btn"}
      href={href}
      target="_blank"
      rel="noopener"
      title={title}
      onClick={(event) => {
        if (
          !live ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        // A blocked popup should leave the ordinary new-tab link usable.
        // Detach the blank window before it loads any application content.
        const panel = window.open(
          "about:blank",
          "_blank",
          "popup,width=900,height=780",
        );
        if (!panel) return;
        panel.opener = null;
        panel.location.replace(event.currentTarget.href);
        event.preventDefault();
      }}
    >
      {children}
      <ArrowUpRight size={15} aria-hidden />
    </a>
  );
}

export function HostQueueLinks({
  handle,
  live,
  showInbox = true,
}: {
  handle: string;
  live: boolean;
  showInbox?: boolean;
}) {
  const queue = useHostQueue(handle);
  return (
    <>
      {showInbox && (
        <QueueLink
          href="#inbox"
          live={live}
          title="Review requests without leaving Host"
        >
          Inbox
          {queue && <span className="ff-room-waiting">{queue.pending}</span>}
        </QueueLink>
      )}
      {queue?.next && (
        <QueueLink
          href={"#partners/deal/" + queue.next.id}
          live={live}
          accent
          title="Open the booking to review it before starting the funding window"
        >
          <span role="status">Sponsor ready</span>
        </QueueLink>
      )}
    </>
  );
}
