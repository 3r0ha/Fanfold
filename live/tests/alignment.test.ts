import assert from "node:assert/strict";
import { test } from "node:test";
import { align, geometry, nudge, type DragGeometry } from "../src/alignment.ts";

const frame: DragGeometry = {
  origin: { x: 30, y: 12 },
  anchors: [
    { x: 20, y: 80 },
    { x: 60, y: 90 },
  ],
  width: 800,
  height: 450,
};

test("drag geometry uses the visible SVG anchors, excluding the moving piece", () => {
  const svg = {
    viewBox: { baseVal: { x: 0, y: 0, width: 1600, height: 900 } },
    getBoundingClientRect: () => ({ width: frame.width, height: frame.height }),
    querySelectorAll: () => [back, moving, front],
  };
  const piece = (e: number, f: number) =>
    ({
      ownerSVGElement: svg,
      transform: { baseVal: { getItem: () => ({ matrix: { e, f } }) } },
    }) as unknown as SVGGElement;
  const back = piece(960, 810);
  const front = piece(320, 720);
  const moving = piece(480, 108);
  assert.deepEqual(geometry(moving), frame);
  svg.getBoundingClientRect = () => ({ width: 0, height: 0 });
  assert.equal(geometry(moving), undefined);
});

test("one axis can align to the stage and the other to a different layer", () => {
  const { position, guides } = align({ x: 49.4, y: 90.9 }, frame, 5, false);
  assert.deepEqual(position, { x: 50, y: 90 });
  assert.deepEqual(guides.x, { x: 50, y: 50 });
  assert.equal(guides.y, frame.anchors[1]);
  const across = align({ x: 19.8, y: 89.2 }, frame, 5, false);
  assert.deepEqual(across.position, { x: 20, y: 90 });
  assert.equal(across.guides.x, frame.anchors[0]);
  assert.equal(across.guides.y, frame.anchors[1]);
});

test("pixel thresholds adapt to screen size and a small touch canvas cannot pull the pointer too far", () => {
  const point = { x: 20.7, y: 78.8 };
  assert.deepEqual(align(point, frame, 5, false), {
    position: point,
    guides: {},
  });
  assert.deepEqual(align(point, frame, 8, false).position, frame.anchors[0]);
  const mobile = { ...frame, width: 320, height: 180 };
  assert.deepEqual(align(point, mobile, 5, false).position, frame.anchors[0]);
  assert.deepEqual(align({ x: 16, y: 76 }, mobile, 8, false).guides, {});
});

test("nearest anchor wins, with ties going to frame center then the top layer", () => {
  const nearby = {
    ...frame,
    anchors: [
      { x: 49.2, y: 12 },
      { x: 48.4, y: 11 },
    ],
  };
  assert.deepEqual(align({ x: 49.6, y: 11.5 }, nearby, 5, false).position, {
    x: 50,
    y: 12,
  });
  assert.deepEqual(align({ x: 49.5, y: 11.4 }, nearby, 5, false).position, {
    x: 49.2,
    y: 11,
  });
  assert.deepEqual(
    align({ x: 48.8, y: 11.5 }, nearby, 5, false).position,
    nearby.anchors[0],
  );
});

test("axis lock follows the largest physical displacement and bypass leaves the free axis alone", () => {
  const point = { x: 20.2, y: 26 };
  // 9.8% of 800px is a longer move than 14% of 450px.
  assert.deepEqual(align(point, frame, 5, true).position, { x: 20, y: 12 });
  assert.deepEqual(align(point, frame, 0, true).position, { x: 20.2, y: 12 });
  assert.deepEqual(align(point, frame, 0, false), {
    position: point,
    guides: {},
  });
  assert.deepEqual(align({ x: 30.4, y: 80.4 }, frame, 5, true).position, {
    x: 30,
    y: 80,
  });
});

test("fine keyboard nudges leave center, respect boundaries and preserve the other axis", () => {
  const p = { x: 50, y: 50 };
  assert.deepEqual(nudge(p, "ArrowUp", 0.1), { x: 50, y: 49.9 });
  assert.deepEqual(nudge(p, "ArrowLeft", 1), { x: 49, y: 50 });
  assert.deepEqual(nudge(p, "ArrowRight", 5), { x: 55, y: 50 });
  assert.deepEqual(nudge({ x: 0.333, y: 99 }, "ArrowDown", 5), {
    x: 0.333,
    y: 100,
  });
  assert.deepEqual(nudge({ x: 0, y: 93.7 }, "ArrowLeft", 5), { x: 0, y: 93.7 });
  assert.deepEqual(p, { x: 50, y: 50 });
});
