import assert from "node:assert/strict";
import { test } from "node:test";
import qrcode from "qrcode-generator";
import {
  artworkSize,
  bannerDestination,
  headlineLines,
  inkFor,
  uploadArtwork,
  visitCode,
} from "../src/bannerArtwork.ts";
import { slotSize } from "../src/bannerFit.ts";

test("the public destination accepts HTTPS links, including campaign parameters", () => {
  const link = "https://studio.example/launch?source=stream&part=2#signup";
  assert.equal(bannerDestination(`  ${link} `), link);
  for (const bad of [
    "",
    "https:studio.example",
    "http://studio.example",
    "https://studio.example:8000",
    "https://studio.example/space here",
    "https://localhost/",
    `https://studio.example/${"a".repeat(500)}`,
  ])
    assert.equal(bannerDestination(bad), undefined);
});

test("each full-frame creative encodes its own Fanfold visit URL with a white quiet zone", () => {
  assert.deepEqual(artworkSize, slotSize("full").suggested);
  const origin = "https://fanfold.example";
  for (const id of [crypto.randomUUID(), crypto.randomUUID()]) {
    const expected = qrcode(0, "Q");
    expected.addData(`${origin}/#partners/visit/${id}`);
    expected.make();
    const squares: number[][] = [];
    visitCode(
      origin,
      id,
    )({
      fillStyle: "",
      fillRect(x, y, w, h) {
        assert.equal(this.fillStyle, squares.length ? "#000" : "#fff");
        squares.push([x, y, w, h]);
      },
    });
    const background = squares.shift();
    assert(background);
    const [left, top, width, height] = background;
    const [x0, y0, pitch] = squares[0];
    const n = expected.getModuleCount();
    assert(Number.isInteger(pitch) && pitch >= 12);
    assert(x0 - left >= 4 * pitch && y0 - top >= 4 * pitch);
    assert(left + width - x0 >= (n + 4) * pitch);
    assert(top + height - y0 >= (n + 4) * pitch);
    const modules = new Set(
      squares.map(([x, y, w, h]) => {
        assert.equal(w, pitch);
        assert.equal(h, pitch);
        return `${(y - y0) / pitch},${(x - x0) / pitch}`;
      }),
    );
    for (let row = 0; row < n; row++)
      for (let col = 0; col < n; col++)
        assert.equal(modules.has(`${row},${col}`), expected.isDark(row, col));
  }
});

test("long words and grapheme clusters survive wrapping with readable ink", () => {
  assert.deepEqual(
    headlineLines("A game for two", (s) => s.length <= 7),
    ["A game", "for two"],
  );
  const pair = "👩‍🎤";
  assert.deepEqual(
    headlineLines(pair.repeat(2), (s) => s.length <= pair.length),
    [pair, pair],
  );
  assert.equal(inkFor("#5535cd"), "#fff");
  assert.equal(inkFor("#dcfa65"), "#000");
});

function frame(blob: Blob | null = new Blob(["frame"], { type: "image/png" })) {
  return {
    toBlob(resolve: BlobCallback, mime?: string) {
      assert.equal(mime, "image/png");
      resolve(blob);
    },
  };
}

test("saving only uploads the PNG and returns a usable full-frame asset", async (t) => {
  const asset = "a".repeat(64);
  const send = t.mock.method(
    globalThis,
    "fetch",
    async (url: string, init: RequestInit) => {
      assert.equal(url, "/api/media/image");
      assert.equal(init.method, "POST");
      assert.equal(
        new Headers(init.headers).get("Content-Type"),
        "application/octet-stream",
      );
      assert(init.body instanceof Blob && init.body.type === "image/png");
      return Response.json({ id: asset });
    },
  );
  const signal = new AbortController().signal;
  assert.deepEqual(await uploadArtwork(frame(), signal), {
    asset,
    placement: "full",
  });
  assert.equal(send.mock.callCount(), 1);
});

test("a failed, cancelled or stale upload cannot replace the last banner", async (t) => {
  const request = new AbortController();
  const send = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ id: "invalid" }),
  );
  await assert.rejects(uploadArtwork(frame(null), request.signal));
  await assert.rejects(uploadArtwork(frame(), AbortSignal.abort()));
  assert.equal(send.mock.callCount(), 0);
  await assert.rejects(uploadArtwork(frame(), request.signal));
  send.mock.mockImplementation(async () => {
    request.abort();
    return Response.json({ id: "b".repeat(64) });
  });
  await assert.rejects(uploadArtwork(frame(), request.signal), {
    name: "AbortError",
  });
});
