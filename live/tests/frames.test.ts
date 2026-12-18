import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { frameCopy, watchFrames } from "../src/frames.ts";
import { alertSettings } from "../shared/alerts.ts";
import { buildRequest } from "../shared/buildRequest.ts";
import { defaultPage, type Ticket } from "../shared/channel.ts";
import type { Room } from "../shared/contract.ts";

function player(t: TestContext) {
  let draw: FrameRequestCallback | undefined;
  let intersect: (entries: object[]) => void;
  const observed = new Set<object>();
  const bridge = { pluginVersion: "test" };
  const document = { visibilityState: "visible" };
  const source = {
    bridge,
    active: true,
    visible: true,
    output: { phase: "Started" },
  };
  const globals = {
    document,
    window: { document, obsstudio: bridge, fanfoldObs: source },
    requestAnimationFrame: (fn: FrameRequestCallback) => {
      draw = fn;
      return 1;
    },
    cancelAnimationFrame: () => {
      draw = undefined;
    },
    IntersectionObserver: class {
      constructor(fn: typeof intersect) {
        intersect = fn;
      }
      observe(target: object) {
        observed.add(target);
      }
      unobserve(target: object) {
        observed.delete(target);
      }
      disconnect() {
        observed.clear();
      }
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const prev = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (prev) Object.defineProperty(globalThis, key, prev);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const ad = {
    isConnected: true,
    loaded: false,
    matches: (): boolean => ad.loaded,
  };
  const copy = new Map<string, { isConnected: boolean }>();
  const element = {
    dataset: {},
    isConnected: true,
    querySelector: (selector: string) =>
      selector === ".ff-art-piece"
        ? {}
        : selector === "image[data-ad-loaded]"
          ? ad
          : (copy.get(selector) ?? null),
  } as unknown as HTMLDivElement;
  return {
    ad,
    copy,
    source,
    document,
    element,
    frame: (now: number) => draw?.(now),
    show(target: object, intersectionRatio: number) {
      assert(observed.has(target));
      intersect([
        {
          target,
          isIntersecting: true,
          intersectionRatio,
          intersectionRect: { width: 10, height: 10 },
        },
      ]);
    },
  };
}

test("slow acknowledgements allow a second live sample but never queue or replay a frame", async (t) => {
  const p = player(t);
  const pending: { signal: AbortSignal; done: () => void }[] = [];
  const stop = watchFrames(p.element, false, true, (obs, signal) => {
    assert.equal(obs, "streaming");
    return new Promise<void>((done) => pending.push({ signal, done }));
  });
  p.show(p.element, 0.5);
  p.frame(0);
  p.frame(10);
  assert.equal(pending.length, 1);
  p.frame(200);
  p.frame(400);
  assert.equal(pending.length, 2);
  pending[1].done();
  await setImmediate();
  assert.equal(pending.length, 2);
  p.frame(2000);
  assert.equal(pending.length, 3);
  stop();
  assert(pending[0].signal.aborted && pending[2].signal.aborted);
  p.frame(2300);
  assert.equal(pending.length, 3);
});

test("only visible player, loaded banner and active OBS qualify together", (t) => {
  const p = player(t);
  const send = t.mock.fn(async () => {});
  const stop = watchFrames(p.element, true, true, send);
  p.show(p.element, 0.49);
  p.show(p.ad, 0.95);
  p.ad.loaded = true;
  p.frame(0);
  p.show(p.element, 0.5);
  p.show(p.ad, 0.94);
  p.frame(250);
  p.show(p.ad, 0.95);
  p.ad.loaded = false;
  p.frame(500);
  p.ad.loaded = true;
  p.document.visibilityState = "hidden";
  p.frame(750);
  p.document.visibilityState = "visible";
  p.source.active = false;
  p.frame(1000);
  assert.equal(send.mock.callCount(), 0);
  p.source.active = true;
  p.frame(1250);
  assert.equal(send.mock.callCount(), 1);
  stop();
});

for (const kind of ["message", "clear", "panel", "sponsor"] as const) {
  test(
    kind +
      " requires the sender and every line, even with half the player visible",
    (t) => {
      const page = defaultPage("Studio");
      page.messageArt = [
        {
          kind: "text",
          text: "Decoration",
          x: 50,
          y: 10,
          size: 12,
          color: "#abcdef",
        },
      ];
      if (kind === "clear" || kind === "panel")
        page.alerts = {
          ...alertSettings(page),
          design: {
            shape: kind,
            y: 74,
            width: 65,
            icon: kind === "panel" ? "heart" : "none",
          },
        };
      const ticket: Ticket = {
        id: crypto.randomUUID(),
        created: "",
        handle: "studio",
        status: "pending",
        seconds: 15,
        input: {
          kind: kind === "sponsor" ? "sponsor" : "message",
          name: "Alex",
          message: "x".repeat(48),
          amount: 5,
        },
      };
      const stage = buildRequest(ticket, page).stages[1];
      const room = {
        ticket: true,
        ...(kind === "sponsor" ? { sponsor: "Alex" } : { donation: true }),
      } as Room;
      const p = player(t);
      const copy = frameCopy(room, stage);
      assert(copy);
      assert.equal(frameCopy({ sponsor: "Name" } as Room, stage), "sponsor");
      assert.equal(
        frameCopy(room, {
          ...stage,
          banner: { asset: "a".repeat(64), placement: "full" },
        }),
        undefined,
      );
      p.element.dataset.frameCopy = copy;
      const lines = stage.layers.flatMap((layer, index) => {
        if (layer.kind !== "text" || layer.text === "Decoration") return [];
        const line = { isConnected: true };
        p.copy.set(`text[data-text-layer="${index}"]`, line);
        return [line];
      });
      assert.equal(lines.length, 3);
      const send = t.mock.fn(async () => {});
      const stop = watchFrames(p.element, false, false, send);
      p.show(p.element, 0.5);
      for (const line of lines) p.show(line, 0);
      p.frame(0);
      for (const line of lines) p.show(line, 1);
      p.show(lines[0], 0.94);
      p.frame(250);
      p.show(lines[0], 1);
      p.show(lines[2], 0);
      p.frame(500);
      assert.equal(send.mock.callCount(), 0);
      p.show(lines[2], 0.95);
      p.frame(750);
      assert.equal(send.mock.callCount(), 1);
      lines[1].isConnected = false;
      p.frame(1000);
      assert.equal(send.mock.callCount(), 1);
      stop();
      assert.equal(frameCopy({ ticket: true } as Room, stage), undefined);
    },
  );
}

test("a standalone text sponsor requires the visible backer credit", (t) => {
  const p = player(t);
  const backer = { isConnected: true };
  p.copy.set(".ff-backer", backer);
  p.element.dataset.frameCopy = "sponsor";
  const send = t.mock.fn(async () => {});
  const stop = watchFrames(p.element, false, true, send);
  p.show(p.element, 0.7);
  p.show(backer, 0.8);
  p.frame(0);
  assert.equal(send.mock.callCount(), 0);
  p.show(backer, 0.95);
  p.frame(200);
  assert.equal(send.mock.callCount(), 1);
  stop();
});

test("the wheel itself has to be in view, even when the background is visible", (t) => {
  const p = player(t);
  const face = { isConnected: true };
  p.element.dataset.frameWheel = "true";
  p.copy.set(".fw-wheel > g", face);
  const send = t.mock.fn(async () => {});
  const stop = watchFrames(p.element, false, true, send);
  p.show(p.element, 1);
  p.show(face, 0.94);
  p.frame(0);
  assert.equal(send.mock.callCount(), 0);
  p.show(face, 0.95);
  p.frame(250);
  assert.equal(send.mock.callCount(), 1);
  face.isConnected = false;
  p.frame(500);
  assert.equal(send.mock.callCount(), 1);
  stop();
});

test("video and mask tips require the full credit and all lines of the viewer alert", () => {
  const page = defaultPage("Host");
  for (const kind of ["mask", "video"] as const) {
    const source = kind === "video" ? "M7lc1UVf-VE" : "Alley cat";
    const ticket: Ticket = {
      id: crypto.randomUUID(),
      handle: "studio",
      created: "",
      seconds: 15,
      status: "pending",
      input: {
        kind,
        name: "Jo",
        amount: 2,
        source,
        message: "Can we put this on during the next break?",
      },
    };
    const stage = buildRequest(ticket, page).stages.at(-1)!;
    const copy = frameCopy({ ticket: true, alertKind: kind } as Room, stage);
    assert.deepEqual(
      copy?.split(" ").map(Number).reverse(),
      stage.layers.flatMap((l, i) => (l.kind === "text" ? [i] : [])),
    );
  }
});
