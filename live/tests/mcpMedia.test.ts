import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { PNG } from "pngjs";
import { mcpHelpers } from "../mcp/helpers.ts";
import { registerMediaTools } from "../mcp/media.ts";

const origin = "http://127.0.0.1:4320";
const pixels = new PNG({ width: 7, height: 3, fill: true });
const incoming = PNG.sync.write(pixels, { deflateLevel: 0 });
const stored = PNG.sync.write(pixels, { deflateLevel: 6 });
const base64 = incoming.toString("base64");
const asset = createHash("sha256").update(stored).digest("hex");
const url = `${origin}/api/media/${asset}`;
const size = { width: 7, height: 3 };
const input = { base64, confirmPublic: true };
const png = { headers: { "Content-Type": "image/png" } };

async function setup(t: TestContext, ...responses: Response[]) {
  const requests: Request[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    requests.push(new Request(url, init));
    return responses.shift() ?? Response.error();
  });
  const identity = { name: "media-test", version: "1" };
  const server = new McpServer(identity);
  const client = new Client(identity);
  registerMediaTools(server, mcpHelpers(origin));
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  async function call(name: string, args: Record<string, unknown>) {
    return CallToolResultSchema.parse(
      await client.callTool({ name, arguments: args }),
    );
  }
  return { client, requests, call };
}

test("imports an explicitly chosen public PNG and previews the normalized asset on request", async (t) => {
  const { client, requests, call } = await setup(
    t,
    Response.json({ id: asset, ...size }),
    new Response(new Uint8Array(stored), png),
  );
  const { tools } = await client.listTools();
  const [upload, preview] = tools;
  assert.equal(upload.name, "import_image");
  assert.equal(upload.annotations?.readOnlyHint, false);
  assert.equal(upload.annotations?.idempotentHint, true);
  assert.equal(preview.name, "preview_image");
  assert.deepEqual(preview.annotations, mcpHelpers(origin).readOnly);

  const imported = await call("import_image", input);
  assert.equal(imported.isError, false);
  assert.deepEqual(imported.structuredContent, {
    asset,
    url,
    ...size,
    public: true,
  });
  assert.equal(imported.content.length, 1);
  assert.doesNotMatch(JSON.stringify(imported), /iVBORw0KGgo/);
  assert.equal(requests.length, 1);
  const [post] = requests;
  assert.equal(post.url, `${origin}/api/media/image`);
  assert.equal(post.method, "POST");
  assert.equal(post.headers.get("origin"), origin);
  assert.equal(post.headers.get("content-type"), "application/octet-stream");
  assert.deepEqual(Buffer.from(await post.arrayBuffer()), incoming);

  const shown = await call("preview_image", { asset });
  assert.equal(shown.isError, false);
  assert.deepEqual(shown.structuredContent, imported.structuredContent);
  assert.deepEqual(shown.content[1], {
    type: "image",
    mimeType: "image/png",
    data: stored.toString("base64"),
  });
  assert.equal(requests.length, 2);
  assert.equal(requests[1].url, url);
  assert.equal(requests[1].method, "GET");
  for (const request of requests) {
    assert.equal(request.redirect, "error");
    assert.equal(request.headers.get("cookie"), null);
  }
});

test("rejects unconfirmed imports, paths, URLs, oversized and corrupt PNGs before fetch", async (t) => {
  const { call, requests } = await setup(t);
  const damaged = Buffer.from(incoming);
  damaged[damaged.length - 1] ^= 1;
  const wide = new PNG({ width: 2049, height: 1, fill: true });
  for (const args of [
    { base64 },
    { ...input, confirmPublic: false },
    { ...input, path: "/tmp/image.png" },
    { ...input, base64: "https://example.org/a.png" },
    { ...input, base64: `data:image/png;base64,${base64}` },
    { ...input, base64: base64 + "!" },
    { ...input, base64: Buffer.from("wrong format").toString("base64") },
    { ...input, base64: incoming.subarray(0, -12).toString("base64") },
    { ...input, base64: damaged.toString("base64") },
    { ...input, base64: PNG.sync.write(wide).toString("base64") },
    { ...input, base64: Buffer.alloc(4 * 1024 * 1024 + 1).toString("base64") },
  ]) {
    assert.equal((await call("import_image", args)).isError, true);
  }
  for (const args of [{ asset: url }, { asset: "../file" }, { asset, url }])
    assert.equal((await call("preview_image", args)).isError, true);
  assert.equal(requests.length, 0);
});

test("does not echo failed requests, mismatched images or untrusted server replies", async (t) => {
  const { call, requests } = await setup(
    t,
    Response.json({ id: "invalid", ...size }),
    Response.json({ id: asset, ...size, width: 8 }),
    new Response("private response", { status: 413 }),
    new Response("private response", { status: 404 }),
    new Response(new Uint8Array(stored)),
    new Response(new Uint8Array(incoming), png),
  );
  for (const name of ["import_image", "preview_image"]) {
    for (let i = 0; i < 3; i++) {
      const reply = await call(
        name,
        name === "import_image" ? input : { asset },
      );
      assert.equal(reply.isError, true);
      assert.doesNotMatch(
        JSON.stringify(reply),
        /private response|iVBORw0KGgo/,
      );
    }
  }
  assert.equal(requests.length, 6);
});
