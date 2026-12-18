import type { TransactionSql } from "postgres";
import { createHash } from "node:crypto";
import { Worker } from "node:worker_threads";
import type { FastifyInstance } from "fastify";
import { sql } from "./db.ts";
import type { Scenario } from "../shared/scenario.ts";

const imageLimit = 4 * 1024 * 1024;
const hash = /^[a-f0-9]{64}$/;

function fail(statusCode: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode });
}

type ImageResult = { width: number; height: number; data: Uint8Array };
let activeEncoders = 0;

// Keep expensive image transformations out of the thread that clocks rounds.
async function image(bytes: Buffer): Promise<ImageResult> {
  if (activeEncoders >= 2) fail(503, "Finish the other image uploads first.");
  const worker = new Worker(new URL("./image-worker.ts", import.meta.url), {
    workerData: bytes,
  });
  const timeout = setTimeout(() => void worker.terminate(), 8000);
  activeEncoders++;
  try {
    return await new Promise<ImageResult>((resolve, reject) => {
      worker.once("message", resolve);
      worker.once("error", reject);
      worker.once("exit", () => reject(Error("Image processing interrupted.")));
    });
  } catch {
    fail(400, "Upload a valid PNG up to 2048 × 2048 pixels.");
  } finally {
    clearTimeout(timeout);
    await worker.terminate();
    activeEncoders--;
  }
}

async function store(body: Buffer) {
  const id = createHash("sha256").update(body).digest("hex");
  await sql`INSERT INTO ff_media (id, mime, body)
    VALUES (${id},'image/png',${body}) ON CONFLICT (id) DO NOTHING`;
  return id;
}

// Verify the whole graph in one metadata query before any pledge is accepted.
// A portable scenario contains IDs. The actual files stay in the local studio.
export async function verifyMedia(
  s: Scenario,
  db: typeof sql | TransactionSql = sql,
): Promise<void> {
  const images = new Set<string>();
  for (const stage of s.stages) {
    if (stage.banner) images.add(stage.banner.asset);
    for (const part of stage.mask?.parts ?? [])
      if (part.asset) images.add(part.asset);
    for (const layer of stage.layers) if (layer.asset) images.add(layer.asset);
  }
  if (!images.size) return;
  const rows = await db<{ id: string }[]>`
    SELECT id FROM ff_media WHERE mime='image/png' AND id IN ${db([...images])}`;
  if (rows.length !== images.size)
    fail(400, "A scene image is missing. Import it into this studio.");
}

export async function registerMedia(app: FastifyInstance) {
  await sql`CREATE TABLE IF NOT EXISTS ff_media (
    id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{64}$'),
    mime text NOT NULL CHECK(mime = 'image/png'),
    body bytea NOT NULL,
    created timestamptz NOT NULL DEFAULT now()
  )`;
  await app.register(async (media) => {
    media.removeAllContentTypeParsers();
    media.addContentTypeParser(
      "application/octet-stream",
      { parseAs: "buffer" },
      (_req, data, done) => done(null, data),
    );
    media.post<{ Body: Buffer }>(
      "/api/media/image",
      { bodyLimit: imageLimit },
      async ({ body }) => {
        const { width, height, data } = await image(body);
        return {
          id: await store(Buffer.from(data)),
          width,
          height,
        };
      },
    );
    media.get<{ Params: { id: string } }>(
      "/api/media/:id",
      async ({ params: { id } }, reply) => {
        if (!hash.test(id)) fail(400, "Invalid media identifier.");
        const [asset] = await sql<{ body: Buffer }[]>`
          SELECT body FROM ff_media WHERE id=${id} AND mime='image/png'`;
        if (!asset) fail(404, "Image unavailable in this studio.");
        return reply
          .header("X-Content-Type-Options", "nosniff")
          .header("Cache-Control", "private, max-age=31536000, immutable")
          .type("image/png")
          .send(asset.body);
      },
    );
  });
}
