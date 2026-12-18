import assert from "node:assert/strict";
import { test } from "node:test";
import { placements } from "../shared/banner.ts";
import {
  bannerFit,
  frameCrop,
  previewFrameError,
  slotSize,
} from "../src/bannerFit.ts";

function close(actual: number, expected: number) {
  assert(Math.abs(actual - expected) < 1e-8, `${actual} ≠ ${expected}`);
}

test("suggestions cover the slot at 1080p with exact integral ratios under the upload cap", () => {
  for (const [id, width, height, ratio, w, h] of [
    ["upper", 1612.8, 259.2, "56:9", 1624, 261],
    ["lower", 1612.8, 259.2, "56:9", 1624, 261],
    ["corner", 537.6, 259.2, "56:27", 560, 270],
    ["full", 1843.2, 972, "256:135", 2048, 1080],
  ] as const) {
    const slot = slotSize(id);
    assert.deepEqual(slot, {
      width,
      height,
      ratio,
      suggested: { width: w, height: h },
    });
    const fit = bannerFit(id, slot.suggested);
    assert(fit && fit.scale <= 1);
    close(fit.fill, 1);
    close(fit.width, width);
    close(fit.height, height);
    close(fit.rect.x, placements[id].x);
    close(fit.rect.y, placements[id].y);
  }
});

test("banner fitting keeps narrow and wide art centred and uncropped in every slot", () => {
  for (const id of ["upper", "lower", "corner", "full"] as const) {
    const box = placements[id];
    for (const width of [1, 960, 1920, 2048]) {
      for (const height of [1, 216, 1080, 2048]) {
        const fit = bannerFit(id, { width, height });
        assert(fit && fit.fill > 0 && fit.fill <= 1 + 1e-8);
        const { rect } = fit;
        close(rect.x + rect.width / 2, box.x + box.width / 2);
        close(rect.y + rect.height / 2, box.y + box.height / 2);
        close(fit.width / fit.height, width / height);
        close(fit.phone.height, (fit.height * 360) / 1920);
        close(fit.phone.width, (fit.width * 360) / 1920);
        close(Math.max(rect.width / box.width, rect.height / box.height), 1);
      }
    }
  }
  const square = bannerFit("lower", { width: 100, height: 100 });
  assert(square && square.scale > 1);
  close(square.fill, 9 / 56);
  close(square.phone.width, 48.6);
  assert.equal(bannerFit("corner", { width: 0, height: 10 }), undefined);
  assert.equal(bannerFit("corner", { width: 1, height: NaN }), undefined);
});

test("only the local background frame is centre-cropped to 16:9", () => {
  for (const [width, height] of [
    [1080, 1920],
    [3000, 800],
    [720, 720],
    [3840, 2160],
  ]) {
    const crop = frameCrop({ width, height });
    close(crop.left * 2 + crop.width, width);
    close(crop.top * 2 + crop.height, height);
    close(crop.width / crop.height, 16 / 9);
    assert(crop.width <= width && crop.height <= height);
    assert.equal(crop.cropped, width !== 3840);
  }
});

test("the local frame picker rejects oversized, empty and unsupported files", () => {
  const size = 24 * 1024 * 1024;
  for (const type of ["image/png", "image/jpeg", "image/webp"]) {
    assert.equal(previewFrameError({ type, size }), undefined);
    assert.match(previewFrameError({ type, size: 0 }) ?? "", /24 MB/);
    assert.match(previewFrameError({ type, size: size + 1 }) ?? "", /24 MB/);
  }
  assert.match(
    previewFrameError({ type: "image/svg+xml", size: 128 }) ?? "",
    /PNG/,
  );
});
