import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { maskImageReady, maskSampler } from "../src/maskFrames.ts";

function camera(t: TestContext) {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const pixels = new Uint8ClampedArray(4);
  const drawImage = t.mock.fn();
  const document = {
    visibilityState: "visible",
    createElement: () => ({
      getContext: () => ({ drawImage, getImageData: () => ({ data: pixels }) }),
    }),
  };
  const bridge = { pluginVersion: "test" };
  const source = {
    bridge,
    active: true,
    visible: true,
    output: { phase: "Started" },
  };
  const window = {
    document,
    innerWidth: 640,
    innerHeight: 360,
    obsstudio: bridge,
    fanfoldObs: source,
  };
  const globals = {
    window,
    document,
    getComputedStyle: (element: { style: object }) => element.style,
  };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const track = { readyState: "live", enabled: true, muted: false };
  const stream = { active: true, getVideoTracks: () => [track] };
  const video = {
    isConnected: true,
    srcObject: stream as object | null,
    paused: false,
    ended: false,
    readyState: 4,
    videoWidth: 640,
    videoHeight: 360,
    checkVisibility: () => true,
  };
  const image = {} as SVGImageElement;
  const piece = {
    dataset: { maskPiece: "glasses" },
    style: { visibility: "visible", opacity: "1" },
    getBoundingClientRect: () => ({
      left: 80,
      top: 40,
      right: 120,
      bottom: 60,
    }),
    querySelector: (): SVGImageElement | null => image,
  };
  const pieces = [piece];
  const art = {
    isConnected: true,
    style: { visibility: "visible", opacity: "1" },
    getBoundingClientRect: () => ({
      left: -100,
      top: 0,
      right: 740,
      bottom: 360,
    }),
    querySelectorAll: (selector: string) =>
      selector === "[data-mask-piece]" ? pieces : [],
  };
  const svg = art as unknown as SVGSVGElement;
  const sample = maskSampler(
    video as unknown as HTMLVideoElement,
    stream as unknown as MediaStream,
  );
  const sent: number[] = [];
  function send(...args: unknown[]) {
    assert.deepEqual(args, []);
    sent.push(now);
  }
  function frame(
    at: number,
    count = at + 1,
    mediaTime = at / 1000,
    presented = at,
  ) {
    now = at;
    return sample({
      presentedFrames: count,
      mediaTime,
      presentationTime: presented,
    });
  }
  function show(at: number) {
    frame(at)?.(svg, send);
  }
  return {
    frame,
    show,
    send,
    sent,
    svg,
    art,
    video,
    track,
    stream,
    source,
    document,
    image,
    pixels,
    drawImage,
    piece,
    pieces,
  };
}

test("a fresh camera and visible artwork give one empty signal about every 200 ms", (t) => {
  const c = camera(t);
  for (let at = 0; at <= 800; at += 50) c.show(at);
  assert.deepEqual(c.sent, [0, 200, 400, 600, 800]);
  assert.equal(c.drawImage.mock.callCount(), 0);
});

test("replayed, frozen, superseded or delayed frames never count", (t) => {
  const c = camera(t);
  const first = c.frame(0);
  const next = c.frame(200);
  first?.(c.svg, c.send);
  next?.(c.svg, c.send);
  c.frame(400, 201)?.(c.svg, c.send);
  c.frame(600, 301, 0.2)?.(c.svg, c.send);
  c.frame(800, 401, 0.1)?.(c.svg, c.send);
  c.frame(1000, 501, 1, 700)?.(c.svg, c.send);
  next?.(c.svg, c.send);
  assert.deepEqual(c.sent, [200]);
});

test("no report from an interrupted, disabled, detached or replaced camera", (t) => {
  const c = camera(t);
  const pending = c.frame(0);
  c.track.muted = true;
  pending?.(c.svg, c.send);
  c.show(200);
  c.track.muted = false;
  c.track.enabled = false;
  c.show(400);
  c.track.enabled = true;
  c.track.readyState = "ended";
  c.show(600);
  c.track.readyState = "live";
  c.stream.active = false;
  c.show(800);
  c.stream.active = true;
  c.video.paused = true;
  c.show(1000);
  c.video.paused = false;
  c.video.srcObject = {};
  c.show(1200);
  c.video.srcObject = null;
  c.show(1400);
  assert.deepEqual(c.sent, []);
});

test("a hidden tab, inactive OBS source or hidden video cannot report", (t) => {
  const c = camera(t);
  const pending = c.frame(0);
  c.document.visibilityState = "hidden";
  pending?.(c.svg, c.send);
  const hidden = c.frame(200);
  c.document.visibilityState = "visible";
  hidden?.(c.svg, c.send);
  c.source.active = false;
  c.show(400);
  c.source.active = true;
  c.source.visible = false;
  c.show(600);
  c.source.visible = true;
  c.video.checkVisibility = () => false;
  c.show(800);
  c.video.checkVisibility = () => true;
  c.show(1000);
  assert.deepEqual(c.sent, [1000]);
});

test("a lost face, empty mask, hidden trigger or cropped artwork cannot count", (t) => {
  const c = camera(t);
  c.frame(0)?.(null, c.send);
  c.pieces.length = 0;
  c.show(200);
  c.pieces.push(c.piece);
  c.piece.style.visibility = "hidden";
  c.show(400);
  c.piece.style.visibility = "visible";
  c.art.style.opacity = "0";
  c.show(600);
  c.art.style.opacity = "1";
  c.piece.getBoundingClientRect = () => ({
    left: 650,
    top: 20,
    right: 690,
    bottom: 40,
  });
  c.show(800);
  c.piece.getBoundingClientRect = () => ({
    left: 610,
    top: 20,
    right: 690,
    bottom: 40,
  });
  c.show(1000);
  assert.deepEqual(c.sent, [1000]);
});

test("PNG must be loaded and non-empty, and replacement must not inherit readiness", (t) => {
  const c = camera(t);
  c.piece.dataset.maskPiece = "image";
  const waiting = c.frame(0);
  waiting?.(c.svg, c.send);
  maskImageReady(c.image, true);
  c.show(200);
  c.pixels[3] = 255;
  maskImageReady(c.image, true);
  waiting?.(c.svg, c.send);
  c.show(400);
  maskImageReady(c.image, false);
  c.show(600);
  maskImageReady(c.image, true);
  c.piece.querySelector = () => ({}) as SVGImageElement;
  c.show(800);
  c.pieces.push({ ...c.piece, dataset: { maskPiece: "star" } });
  c.show(1000);
  assert.deepEqual(c.sent, [400, 1000]);
  assert.equal(c.drawImage.mock.callCount(), 3);
  for (const call of c.drawImage.mock.calls)
    assert.equal(call.arguments[0], c.image);
});
