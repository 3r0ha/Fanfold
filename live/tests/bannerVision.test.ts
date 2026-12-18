import assert from "node:assert/strict";
import { test } from "node:test";
import { PNG } from "pngjs";
import { createBannerDetector } from "../server/bannerVision.ts";
import type { Banner } from "../shared/banner.ts";
import { bannerFit } from "../src/bannerFit.ts";

type Slot = Banner["placement"];
const W = 640,
  H = 360;
const encode = (image: PNG) => PNG.sync.write(image, { deflateLevel: 1 });

// A small bitmap wordmark, graphic emblem and accent line. Construct the
// creative at upload resolution rather than from the detector's samples.
function creative(width: number, height: number, variant = false) {
  const image = new PNG({ width, height });
  const letters = [
    [30, 17, 17, 30, 20, 18, 17],
    [31, 16, 16, 30, 16, 16, 31],
    [14, 17, 17, 31, 17, 17, 17],
    [30, 17, 17, 17, 17, 17, 30],
    [17, 17, 10, 4, 4, 4, 4],
  ];
  if (variant) letters.reverse();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / width,
        v = y / height;
      const col = Math.floor((u - 0.26) * 44);
      const row = Math.floor((v - 0.2) * 12);
      const glyph = letters[Math.floor(col / 6)]?.[row] ?? 0;
      const ink = (glyph & (1 << (col % 6))) !== 0;
      const logo = Math.hypot((u - 0.13) * 4, v - 0.5);
      const accent =
        (logo < 0.34 && logo > 0.2) || (u > 0.26 && v > 0.84 && v < 0.9);
      const k = 4 * (y * width + x);
      image.data[k] = ink ? 245 : accent ? 255 : 25 + 25 * u;
      image.data[k + 1] = ink ? 244 : accent ? 158 : 38 + 22 * v;
      image.data[k + 2] = ink ? 250 : accent ? 20 : 97 + 35 * u;
      image.data[k + 3] = 255;
    }
  }
  return image;
}

function compose(
  image: PNG,
  slot: Slot,
  dx = 0,
  dy = 0,
  zoom = 1,
  background = 45,
) {
  const { rect } = bannerFit(slot, image)!;
  const w = (rect.width * W * zoom) / 100,
    h = (rect.height * H * zoom) / 100;
  const left = ((rect.x + rect.width / 2) * W) / 100 - w / 2 + dx;
  const top = ((rect.y + rect.height / 2) * H) / 100 - h / 2 + dy;
  const frame = Buffer.alloc(W * H * 3, background);
  for (let y = Math.ceil(top); y < top + h - 1; y++) {
    for (let x = Math.ceil(left); x < left + w - 1; x++) {
      let r = 0,
        g = 0,
        b = 0;
      for (const sy of [0.25, 0.75]) {
        for (const sx of [0.25, 0.75]) {
          const i = Math.floor(((x + sx - left) * image.width) / w);
          const j = Math.floor(((y + sy - top) * image.height) / h);
          const k = (j * image.width + i) * 4;
          const a = image.data[k + 3] / 255;
          r += image.data[k] * a + background * (1 - a);
          g += image.data[k + 1] * a + background * (1 - a);
          b += image.data[k + 2] * a + background * (1 - a);
        }
      }
      const k = (y * W + x) * 3;
      frame[k] = r / 4;
      frame[k + 1] = g / 4;
      frame[k + 2] = b / 4;
    }
  }
  return { frame, left, top, w, h };
}

// Simulate chroma subsampling, rounding and a deterministic noisy decode.
function degraded(frame: Buffer) {
  const copy = Buffer.alloc(frame.length);
  for (let y = 0; y < H; y += 2) {
    for (let x = 0; x < W; x += 2) {
      const k = (y * W + x) * 3;
      const samples = [k, k + 3, k + 3 * W, k + 3 * W + 3];
      const luma = (i: number) =>
        (frame[i] + 2 * frame[i + 1] + frame[i + 2]) / 4;
      for (let c = 0; c < 3; c++) {
        const chroma =
          samples.reduce((s, i) => s + frame[i + c] - luma(i), 0) / 4;
        for (const i of samples) {
          const noise = (((i + 11 * c) * 173) % 23) - 11;
          const value = Math.round((luma(i) + chroma + noise) / 8) * 8;
          copy[i + c] = Math.max(0, Math.min(255, value));
        }
      }
    }
  }
  return copy;
}

for (const [slot, w, h] of [
  ["lower", 1624, 261],
  ["upper", 720, 192],
  ["corner", 560, 270],
  ["full", 1024, 540],
  ["corner", 128, 128],
] as const) {
  test(`${slot} ${w}x${h}: placement, scale, compression and occlusion`, () => {
    const image = creative(w, h);
    const matches = createBannerDetector(encode(image), slot, W, H);
    const { frame, left, top, w: width, h: height } = compose(image, slot);
    assert(matches(frame), "clean");
    assert(
      matches(degraded(compose(image, slot, 3, -2, 1.015).frame)),
      "noisy, shifted and enlarged",
    );
    assert(
      matches(compose(image, slot, -2, 3, 0.98).frame),
      "shifted and reduced",
    );
    assert(
      matches(compose(image, slot, 1.3, -1.7, 1.0125).frame),
      "fractional alignment",
    );
    assert(
      !matches(compose(creative(w, h, true), slot).frame),
      "different wordmark",
    );
    assert(!matches(compose(image, slot, 14, -9).frame), "wrong location");
    assert(!matches(Buffer.alloc(frame.length, 50)), "blank footage");
    assert(!matches(frame.subarray(1)), "misaligned frame");
    for (const [u, v, dw, dh, shade = 190] of [
      [0, 0, 0.12, 1],
      [0.32, 0.25, 0.2, 0.4],
      [0.8, 0.8, 0.2, 0.2],
      [0.95, 0, 0.05, 1],
      [0.24, 0.1, 0.06, 0.6, 64],
    ]) {
      const hidden = Buffer.from(frame);
      const x = Math.floor(left + width * u);
      for (
        let y = Math.floor(top + height * v);
        y < top + height * (v + dh);
        y++
      ) {
        const start = (y * W + x) * 3;
        hidden.fill(shade, start, start + 3 * Math.floor(width * dw));
      }
      assert(!matches(hidden), `hidden region ${u}, ${v}`);
    }
  });
}

test("transparent padding ignores underlying footage, invisible art earns no match", () => {
  const image = creative(840, 150);
  for (let i = 3; i < image.data.length; i += 4) {
    const x = Math.floor(i / 4) % image.width;
    image.data[i] = x < 42 || x > 800 || i < image.width * 4 * 15 ? 0 : 220;
  }
  const matches = createBannerDetector(encode(image), "lower", W, H);
  for (const background of [5, 230])
    assert(matches(compose(image, "lower", 1, 1, 1, background).frame));
  assert(!matches(Buffer.alloc(W * H * 3, 50)));
  for (let i = 3; i < image.data.length; i += 4) image.data[i] = 10;
  assert(
    !createBannerDetector(
      encode(image),
      "lower",
      W,
      H,
    )(compose(image, "lower").frame),
  );
});

test("rejects malformed, uniform and insufficiently distinctive references", () => {
  const image = creative(320, 100);
  const bytes = encode(image);
  assert(
    !createBannerDetector(
      bytes.subarray(0, 60),
      "corner",
      W,
      H,
    )(compose(image, "corner").frame),
  );
  image.data.fill(255);
  const check = () =>
    assert(
      !createBannerDetector(
        encode(image),
        "corner",
        W,
        H,
      )(compose(image, "corner").frame),
    );
  check();
  for (let i = 0; i < image.data.length; i += 4)
    if (i % (4 * image.width) < 2 * image.width) image.data.fill(10, i, i + 3);
  check();
  image.data.fill(255);
  for (let y = 25; y < 75; y++) {
    for (let x = 60; x < 260; x++) {
      const k = (y * image.width + x) * 4;
      image.data.fill(0, k, k + 3);
    }
  }
  check();
  image.data.fill(0);
  check();
});

test("an average-color field cannot stand in for low-contrast detail", () => {
  const image = new PNG({ width: 560, height: 270 });
  for (let i = 0; i < image.data.length; i += 4) {
    const x = ((i / 4) % image.width) / image.width,
      y = Math.floor(i / 4 / image.width) / image.height;
    const value = 128 + 18 * Math.sign(Math.cos(x * 40) * Math.cos(y * 24));
    image.data.fill(value, i, i + 3);
    image.data[i + 3] = 255;
  }
  const matches = createBannerDetector(encode(image), "corner", W, H);
  assert(matches(compose(image, "corner").frame));
  assert(!matches(Buffer.alloc(W * H * 3, 128)));
});
