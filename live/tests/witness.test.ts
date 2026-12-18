import { test } from "node:test";
import assert from "node:assert/strict";
import { PNG } from "pngjs";
import { bannerReader, readFrames, frameBytes } from "../server/witness.ts";
import { verifiableBanner } from "../server/bannerVision.ts";
import { bannerSample } from "./bannerSample.ts";

test("the operator reader checks the actual agreed pixels, caches only the active reference and rejects late frames", async () => {
  const { png, frame } = bannerSample();
  const bytes = PNG.sync.write(png);
  assert.ok(verifiableBanner(bytes, "lower"));
  let queries = 0;
  let active = true;
  const samples: boolean[] = [];
  const reader = bannerReader("studio", {
    target: async (owner) =>
      active && owner === "studio"
        ? {
            roomId: "a",
            asset: "b",
            placement: "lower",
            deadline: Date.now() + 1000,
          }
        : null,
    image: async () => {
      queries++;
      return bytes;
    },
    observe: async (id, asset, match) => {
      assert.equal(id, "a");
      assert.equal(asset, "b");
      samples.push(match);
    },
  });
  await reader(frame);
  await reader(Buffer.alloc(frameBytes));
  await reader(frame, performance.now() - 1000);
  await reader(frame.subarray(0, 400));
  active = false;
  await reader(frame);
  assert.equal(queries, 1);
  assert.deepEqual(samples, [true, false, false, false]);
  active = true;
  await reader(frame);
  assert.equal(queries, 2);
});
test("video pipe assembles split frames and discards a decoder burst", async () => {
  const { frame } = bannerSample();
  async function* pipe() {
    yield frame.subarray(0, 100);
    yield Buffer.concat([frame.subarray(100), Buffer.alloc(frameBytes)]);
  }
  let counted = 0;
  await readFrames(pipe(), async (data) => {
    assert.deepEqual(data, frame);
    counted++;
  });
  assert.equal(counted, 1);
  async function* truncated() {
    yield Buffer.alloc(13);
  }
  await assert.rejects(
    readFrames(truncated(), async () => {}),
    /mid-frame/,
  );
});
