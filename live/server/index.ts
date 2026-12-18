import { registerOAuth } from "./oauth.ts";
import { registerPrivacy } from "./privacy.ts";
import { registerPartners } from "./partners.ts";
import { registerSampleHolds, sampleHolds } from "./sampleHold.ts";
import { assertSandboxAccounts } from "./partnerSandbox.ts";
import { availableImports, registerPlatformStats } from "./platformStats.ts";
import { current, registerAccounts } from "./accounts.ts";
import { registerAssist } from "./assist.ts";
import { registerQueue } from "./queue.ts";
import { preparedVoice } from "./voice.ts";
import { Handle, PageSchema } from "../shared/channel.ts";
import { PackInputSchema, listingIssue } from "../shared/catalog.ts";
import { registerMedia } from "./media.ts";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { sql } from "./db.ts";
import { validateScenario } from "../shared/scenario.ts";
import { registerRooms, tickRooms } from "./room.ts";
import { registerHistory } from "./history.ts";
import { registerStatement } from "./statement.ts";
import { registerSources } from "./sources.ts";
import { registerCatalog, tickCatalog } from "./catalog.ts";

const port = z.coerce
  .number()
  .int()
  .min(1024)
  .max(65535)
  .parse(process.env.FANFOLD_PORT ?? 4320);
const host = z
  .enum(["127.0.0.1", "0.0.0.0"])
  .parse(process.env.FANFOLD_BIND ?? "127.0.0.1");
const origin = process.env.FANFOLD_ORIGIN ?? "http://127.0.0.1:" + port;
const base = new URL(origin);
if (!["http:", "https:"].includes(base.protocol) || origin !== base.origin)
  throw Error(
    "FANFOLD_ORIGIN must be the exact origin without a trailing slash.",
  );
const payments =
  z.enum(["on", "off"]).parse(process.env.FANFOLD_PAYMENTS ?? "on") === "on";
if (host === "0.0.0.0" && (!process.env.FANFOLD_ORIGIN || payments))
  throw Error(
    "Use FANFOLD_ORIGIN and disable local payer with FANFOLD_PAYMENTS=off for container mode.",
  );
const viewerPayer = z
  .enum(["shared", "external"])
  .parse(process.env.FANFOLD_VIEWER_PAYER ?? "shared");
const authority = base.host;

const app = Fastify({ bodyLimit: 128 * 1024 });
app.get("/api/config", async () => ({
  payments,
  viewerPayer,
  sampleHolds: sampleHolds(),
  imports: availableImports(),
}));
app.get("/api/health", async () => {
  await sql`SELECT 1`;
  return { ok: true };
});
app.addHook("onRequest", async (req, res) => {
  if (
    req.headers.host !== authority ||
    (req.headers.origin && req.headers.origin !== origin) ||
    (req.method === "POST" &&
      (req.headers.origin !== origin ||
        req.headers["content-type"]?.split(";")[0] !==
          (req.routeOptions.url?.startsWith("/api/media/")
            ? "application/octet-stream"
            : "application/json")))
  ) {
    return res.code(403).send({ error: "Use the local Fanfold app." });
  }
  res.header("X-Content-Type-Options", "nosniff");
  res.header("Referrer-Policy", "no-referrer");
  res.header(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; media-src 'self' https: blob:; frame-src https://www.youtube-nocookie.com https://www.youtube.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  );
  if (req.url.startsWith("/api/")) res.header("Cache-Control", "no-store");
});
app.setErrorHandler((err: Error & { statusCode?: number }, req, res) => {
  const code = err instanceof z.ZodError ? 400 : (err.statusCode ?? 500);
  const message =
    err instanceof z.ZodError
      ? err.issues[0].path.join(".") + " " + err.issues[0].message
      : code < 500
        ? err.message
        : "Could not finish this action. Check the local server.";
  if (code >= 500)
    console.error(req.method, req.routeOptions.url, err.name, err.message);
  res.code(code).send({ error: message, message });
});
await sql`CREATE TABLE IF NOT EXISTS ff_drafts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), created timestamptz NOT NULL DEFAULT now(),
 source text NOT NULL, scenario jsonb NOT NULL)`;
await sql`ALTER TABLE ff_drafts ADD COLUMN IF NOT EXISTS owner text NOT NULL DEFAULT ''`;
await sql`ALTER TABLE ff_drafts ADD COLUMN IF NOT EXISTS listing jsonb`;
await sql`CREATE INDEX IF NOT EXISTS ff_owned_drafts ON ff_drafts(owner,created DESC)`;
app.get("/api/drafts", async (req) => {
  const owner = (await current(req))?.handle ?? "";
  return await sql`SELECT id,created,source,scenario->>'name' AS name,listing IS NOT NULL AS listing FROM ff_drafts WHERE owner=${owner} ORDER BY created DESC LIMIT 100`;
});
app.get("/api/draft/:id", async (req, res) => {
  const { id } = z.object({ id: z.uuid() }).parse(req.params);
  const owner = (await current(req))?.handle ?? "";
  const [found] =
    await sql`SELECT scenario, listing FROM ff_drafts WHERE id=${id} AND (owner=${owner} OR (owner='' AND source='mcp'))`;
  if (!found) return res.code(404).send({ error: "Draft not found." });
  const { review } = z
    .object({ review: z.literal("1").optional() })
    .parse(req.query);
  return review
    ? {
        scenario: found.scenario,
        ...(found.listing && { listing: found.listing }),
      }
    : found.scenario;
});
app.post("/api/draft", async (req, res) => {
  const { source, scenario, listing, handle } = z
    .strictObject({
      source: z.enum(["mcp", "studio"]),
      handle: Handle.optional(),
      scenario: z.unknown(),
      listing: PackInputSchema.optional(),
    })
    .parse(req.body);
  let data: ReturnType<typeof validateScenario>;
  try {
    data = validateScenario(scenario);
  } catch (e) {
    if (e instanceof z.ZodError) throw e;
    return res.code(400).send({ error: (e as Error).message });
  }
  if (listing) {
    const issue = listingIssue(data, listing);
    if (issue) return res.code(400).send({ error: issue });
  }
  const owner = (await current(req))?.handle ?? "";
  if (handle && handle !== owner)
    return res
      .code(403)
      .send({ error: "Please sign back into the correct studio." });
  const [row] =
    await sql`INSERT INTO ff_drafts(owner,source,scenario,listing) VALUES (${owner},${source},${sql.json(data)},${listing ? sql.json(listing) : null}) RETURNING id`;
  return listing ? { id: row.id, listing: true } : row;
});
await sql`CREATE TABLE IF NOT EXISTS ff_page_drafts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), created timestamptz NOT NULL DEFAULT now(), page jsonb NOT NULL)`;
app.post("/api/page-draft", async (req) => {
  const { page } = z.strictObject({ page: PageSchema }).parse(req.body);
  const [row] =
    await sql`INSERT INTO ff_page_drafts(page) VALUES(${sql.json(page)}) RETURNING id`;
  return row;
});
app.get("/api/page-draft/:id", async (req, res) => {
  const { id } = z.object({ id: z.uuid() }).parse(req.params);
  const [found] = await sql`SELECT page FROM ff_page_drafts WHERE id=${id}`;
  return found?.page ?? res.code(404).send({ error: "Page draft not found." });
});
app.post("/api/voice", { bodyLimit: 2048 }, async (req, reply) => {
  const audio = await preparedVoice(req.body);
  return reply.type("audio/wav").send(audio);
});
await registerMedia(app);
await registerAccounts(app);
await assertSandboxAccounts(sql);
await registerPrivacy(app);
await registerOAuth(app, origin);
await registerRooms(app);
await registerQueue(app);
await registerPartners(app);
await registerSampleHolds(app);
await registerPlatformStats(app, origin);
await registerCatalog(app);
await registerHistory(app);
await registerStatement(app);
registerSources(app);
if (host === "127.0.0.1" && origin === "http://127.0.0.1:" + port)
  registerAssist(app);
await app.register(fastifyStatic, {
  root: fileURLToPath(new URL("../dist/", import.meta.url)),
});
await app.listen({ port, host });
console.log("Fanfold · " + origin);
const workers = new Set<Promise<void>>();
function worker(task: () => Promise<void>, delay: number) {
  let running = false;
  return setInterval(() => {
    if (running) return;
    running = true;
    const job = task()
      .catch((e) => console.error(task.name, e.message))
      .finally(() => {
        running = false;
        workers.delete(job);
      });
    workers.add(job);
  }, delay);
}
const timers = [worker(tickRooms, 180), worker(tickCatalog, 900)];
async function stop() {
  timers.forEach(clearInterval);
  await app.close();
  await Promise.all(workers);
  await sql.end();
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
