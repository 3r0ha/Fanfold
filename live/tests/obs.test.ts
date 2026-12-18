import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { Script } from "node:vm";
import { obsStatus } from "../src/obs.ts";

const early = new Script(
  readFileSync(new URL("../public/obs-state.js", import.meta.url), "utf8"),
);
type Reply = (value: { streaming?: unknown } | null) => void;
function browser(t: TestContext, getStatus?: (cb: Reply) => void) {
  const win = Object.assign(new EventTarget(), {
    document: { visibilityState: "visible" },
    obsstudio: { pluginVersion: "2.17.0", getStatus },
  });
  const prev = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    value: win,
    configurable: true,
  });
  t.after(() => {
    if (prev) Object.defineProperty(globalThis, "window", prev);
    else Reflect.deleteProperty(globalThis, "window");
  });
  const send = (name: string, detail: unknown = null) =>
    win.dispatchEvent(new CustomEvent(name, { detail }));
  return {
    win,
    boot: () => early.runInNewContext({ window: win }),
    active: (active: unknown) => send("obsSourceActiveChanged", { active }),
    visible: (visible: unknown) => send("obsSourceVisibleChanged", { visible }),
    send,
  };
}

test("no OBS status in SSR or an ordinary browser even with OBS-like events", (t) => {
  assert.equal(obsStatus(), undefined);
  const { win, boot, active, send } = browser(t);
  Reflect.deleteProperty(win, "obsstudio");
  boot();
  active(true);
  send("obsStreamingStarted");
  assert.equal(obsStatus(), undefined);
  assert.equal("fanfoldObs" in win, false);
});

test("standby until a positive activation event, including when OBS is already streaming", (t) => {
  const { win, boot, active, visible, send } = browser(t);
  assert.equal(obsStatus(), "standby");
  boot();
  visible(true);
  active("true");
  send("obsStreamingStarted");
  assert.equal(obsStatus(), "standby");
  active(true);
  assert.equal(obsStatus(), "streaming");
  visible(false);
  assert.equal(obsStatus(), "standby");
  visible(true);
  win.document.visibilityState = "hidden";
  assert.equal(obsStatus(), "standby");
  win.document.visibilityState = "visible";
  assert.equal(obsStatus(), "streaming");
  active(false);
  assert.equal(obsStatus(), "standby");
  active(true);
  win.obsstudio = { ...win.obsstudio };
  assert.equal(obsStatus(), "standby");
});

test("source, recording and stream signals remain separate without status read access", (t) => {
  const { boot, active, send } = browser(t);
  boot();
  active(true);
  send("obsRecordingStarted");
  assert.equal(obsStatus(), "active");
  send("obsStreamingStarting");
  assert.equal(obsStatus(), "active");
  send("obsStreamingStarted");
  assert.equal(obsStatus(), "streaming");
  send("obsStreamingStopping");
  assert.equal(obsStatus(), "active");
  send("obsStreamingStopped");
  assert.equal(obsStatus(), "active");
  send("obsExit");
  assert.equal(obsStatus(), "standby");
});

test("a stream started before the overlay loaded needs a recent positive status reading", (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const queries: Reply[] = [];
  const { boot, active } = browser(t, (cb) => queries.push(cb));
  boot();
  assert.equal(obsStatus(), "standby");
  assert.equal(queries.length, 0);
  active(true);
  assert.equal(obsStatus(), "active");
  queries[0]({ streaming: true });
  assert.equal(obsStatus(), "streaming");
  now = 999;
  assert.equal(obsStatus(), "streaming");
  assert.equal(queries.length, 1);
  now = 1000;
  assert.equal(obsStatus(), "streaming");
  assert.equal(queries.length, 2);
  now = 2500;
  assert.equal(obsStatus(), "active");
  queries[1]({ streaming: true });
  assert.equal(obsStatus(), "active");
  queries[2]({ streaming: true });
  assert.equal(obsStatus(), "streaming");
  now = 3500;
  assert.equal(obsStatus(), "streaming");
  queries[3]({ streaming: false });
  assert.equal(obsStatus(), "active");
});

test("a late status callback cannot overwrite a streaming event", (t) => {
  const pending: Reply[] = [];
  const { boot, active, send } = browser(t, (cb) => pending.push(cb));
  boot();
  active(true);
  assert.equal(obsStatus(), "active");
  send("obsStreamingStopped");
  pending[0]({ streaming: true });
  assert.equal(obsStatus(), "active");
  send("obsStreamingStarted");
  assert.equal(obsStatus(), "streaming");
});

test("denied, unreadable and malformed output status preserve source information only", (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const { boot, active } = browser(t, (cb) => {
    if (now === 0) cb(null);
    else if (now === 1000) cb({ streaming: "yes" });
    else throw Error("No status available");
  });
  boot();
  active(true);
  for (now = 0; now <= 2000; now += 1000) {
    assert.equal(obsStatus(), "active");
  }
});
