export function watchDonation(
  stage: Element,
  notify: (waiting: boolean) => void,
  start: () => void,
) {
  const doc = stage.ownerDocument;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const visible = () =>
    !disposed && stage.isConnected && doc.visibilityState === "visible";
  function cancel() {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    notify(false);
  }
  function flush() {
    // A scroll may already have queued a threshold crossing for this frame.
    const elapsed = timer;
    update(observer.takeRecords());
    if (timer === undefined || timer !== elapsed) return;
    timer = undefined;
    notify(false);
    if (!visible()) return;
    disconnect();
    start();
  }
  function update(entries: IntersectionObserverEntry[]) {
    for (const entry of entries) {
      if (!visible() || !entry.isIntersecting || entry.intersectionRatio < 0.5)
        cancel();
      else if (timer === undefined) {
        timer = setTimeout(flush, 3000);
        notify(true);
      }
    }
  }
  const observer = new IntersectionObserver(update, { threshold: 0.5 });
  function refresh() {
    cancel();
    observer.disconnect();
    observer.takeRecords();
    if (visible()) observer.observe(stage);
  }
  function disconnect() {
    disposed = true;
    observer.disconnect();
    doc.removeEventListener("visibilitychange", refresh);
    clearTimeout(timer);
  }
  doc.addEventListener("visibilitychange", refresh);
  refresh();
  return disconnect;
}
