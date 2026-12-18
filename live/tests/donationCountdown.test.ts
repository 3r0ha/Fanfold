import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { watchDonation } from "../src/donationCountdown.ts";

function player(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let observed = false,
    waiting = false,
    starts = 0;
  let update: (entries: Partial<IntersectionObserverEntry>[]) => void;
  const queued: Partial<IntersectionObserverEntry>[] = [];
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const stage = { isConnected: true, ownerDocument: doc };
  const previous = Object.getOwnPropertyDescriptor(
    globalThis,
    "IntersectionObserver",
  );
  class Observer {
    constructor(callback: typeof update, options: IntersectionObserverInit) {
      update = callback;
      assert.equal(options.threshold, 0.5);
    }
    observe(el: Element) {
      assert.equal(el, stage);
      observed = true;
    }
    disconnect() {
      observed = false;
    }
    takeRecords() {
      return queued.splice(0);
    }
  }
  Object.defineProperty(globalThis, "IntersectionObserver", {
    value: Observer,
    configurable: true,
  });
  t.after(() => {
    if (previous)
      Object.defineProperty(globalThis, "IntersectionObserver", previous);
    else Reflect.deleteProperty(globalThis, "IntersectionObserver");
  });
  const leave = watchDonation(
    stage as unknown as Element,
    (value) => {
      waiting = value;
    },
    () => {
      starts++;
    },
  );
  t.after(leave);
  const entry = (ratio: number) => ({
    isIntersecting: ratio > 0,
    intersectionRatio: ratio,
  });
  return {
    leave,
    stage,
    check(active: boolean, total = 0) {
      assert.equal(waiting, active);
      assert.equal(starts, total);
    },
    cross(ratio: number) {
      if (observed) update([entry(ratio)]);
    },
    queue(ratio: number) {
      queued.push(entry(ratio));
    },
    hide(hidden: boolean) {
      doc.visibilityState = hidden ? "hidden" : "visible";
      doc.dispatchEvent(new Event("visibilitychange"));
    },
    tick(ms: number) {
      t.mock.timers.tick(ms);
    },
    get starts() {
      return starts;
    },
  };
}

test("An approved message needs three seconds at half visibility and starts once", (t) => {
  const p = player(t);
  p.cross(0.49);
  p.tick(4500);
  p.check(false);
  p.cross(0.5);
  p.tick(2999);
  p.check(true);
  p.cross(0.7);
  p.tick(1);
  p.check(false, 1);
  p.cross(0.9);
  p.tick(9000);
  p.check(false, 1);
});
test("A hidden tab cannot play a donation and needs a new measurement on return", (t) => {
  const p = player(t);
  p.cross(1);
  p.tick(1999);
  p.hide(true);
  p.check(false);
  p.tick(3000);
  p.hide(false);
  p.tick(3000);
  p.check(false);
  p.cross(0.8);
  p.tick(2999);
  p.check(true);
  p.tick(1);
  p.check(false, 1);
});
test("A pending scroll out and back in starts a fresh grace period", (t) => {
  const p = player(t);
  p.cross(1);
  p.tick(2999);
  p.queue(0.3);
  p.queue(0.7);
  p.tick(1);
  p.check(true);
  p.tick(2999);
  p.check(true);
  p.tick(1);
  p.check(false, 1);
});
test("Removing a stage or disabling auto-play cancels the last millisecond", (t) => {
  const p = player(t);
  p.cross(1);
  p.tick(2999);
  p.stage.isConnected = false;
  p.tick(1);
  p.check(false);
  p.stage.isConnected = true;
  p.cross(1);
  p.tick(2999);
  p.check(true);
  p.leave();
  p.tick(3000);
  assert.equal(p.starts, 0);
});
