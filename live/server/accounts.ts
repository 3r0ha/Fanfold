import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { TransactionSql } from "postgres";
import { z } from "zod";
import { verifyMedia } from "./media.ts";
import { sql } from "./db.ts";
import {
  Handle,
  PageSchema,
  defaultPage,
  type Channel,
  type Page,
} from "../shared/channel.ts";

const login = z.strictObject({
  handle: Handle,
  password: z
    .string()
    .min(10)
    .max(128)
    .refine((p) => p.trim().length > 0, "Enter a password."),
});
const registration = login.extend({ name: PageSchema.shape.name });
const edit = z.strictObject({
  handle: Handle.optional(),
  page: PageSchema,
  revision: z.int().positive(),
});
const cookieName = "ff_creator";
const lifetime = 7 * 86400;
const missingSalt = randomBytes(16);

function fail(statusCode: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode });
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    fail(
      400,
      issue.path.length
        ? `${issue.path.join(".")} ${issue.message}`
        : issue.message,
    );
  }
  return result.data;
}

// Keep derivation off the event loop and bound memory use alongside live rooms.
let hashing = 0;
async function derive(password: string, salt: Buffer) {
  if (hashing >= 2)
    fail(429, "Other sign-ins are in progress. Try again shortly.");
  hashing++;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scrypt(
        password,
        salt,
        32,
        { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
        (err, key) => (err ? reject(err) : resolve(key)),
      );
    });
  } finally {
    hashing--;
  }
}

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

export function sessionId(req: FastifyRequest) {
  const entry = req.headers.cookie
    ?.split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${cookieName}=`));
  const value = entry?.slice(cookieName.length + 1);
  return value && /^[a-f0-9]{64}$/.test(value) ? digest(value) : null;
}

export function cookie(
  reply: FastifyReply,
  value: string,
  origin = process.env.FANFOLD_ORIGIN,
) {
  const secure =
    reply.request.protocol === "https" || origin?.startsWith("https://")
      ? "; Secure"
      : "";
  reply.header(
    "Set-Cookie",
    `${cookieName}=${value}; Path=/api; Max-Age=${value ? lifetime : 0}; HttpOnly; SameSite=Strict${secure}`,
  );
}

export async function startSession(
  tx: TransactionSql,
  req: FastifyRequest,
  handle: string,
) {
  const token = randomBytes(32).toString("hex");
  await tx`DELETE FROM ff_creator_sessions WHERE expires <= now() OR id=${sessionId(req)}`;
  await tx`INSERT INTO ff_creator_sessions(id,handle,expires)
    VALUES(${digest(token)},${handle},now() + ${lifetime} * interval '1 second')`;
  return token;
}

export async function current(req: FastifyRequest): Promise<Channel | null> {
  const id = sessionId(req);
  if (!id) return null;
  const [channel] = await sql<Channel[]>`
    SELECT a.handle,a.page,a.revision FROM ff_creator_sessions s
      JOIN ff_accounts a ON a.handle=s.handle
      WHERE s.id=${id} AND s.expires > now()`;
  return channel ?? null;
}

export async function requireChannel(req: FastifyRequest): Promise<Channel> {
  return (await current(req)) ?? fail(401, "Sign in to manage your channel.");
}

// A queue submission can hold this read lock until its quoted price is saved.
export async function readChannel(
  handle: string,
  tx?: TransactionSql,
): Promise<Channel> {
  const key = parse(Handle, handle);
  if (key === "demo") fail(404, "This channel could not be found.");
  const db = tx ?? sql;
  const [channel] = await db<
    Channel[]
  >`SELECT handle,page,revision FROM ff_accounts WHERE handle=${key} ${tx ? db`FOR SHARE` : db``}`;
  return channel ?? fail(404, "This channel could not be found.");
}

async function verifyImages(page: Page) {
  if (page.challenge) await verifyMedia(page.challenge);
  const ids = new Set<string>();
  if (page.avatar) ids.add(page.avatar);
  if (page.cover) ids.add(page.cover);
  if (page.alerts?.design?.asset) ids.add(page.alerts.design.asset);
  for (const { mask } of page.customMasks) {
    if (!mask.parts.length) fail(400, "Add a part to every custom mask.");
    for (const part of mask.parts) {
      if (part.kind === "image" && !part.asset)
        fail(400, "Choose an image for each mask sticker.");
      if (part.asset) ids.add(part.asset);
    }
  }
  if (!ids.size) return;
  const images =
    await sql`SELECT id FROM ff_media WHERE mime='image/png' AND id IN ${sql([...ids])}`;
  if (images.length !== ids.size)
    fail(400, "A channel image is missing. Import it into this studio.");
}

export async function savePage(
  handle: string,
  page: Page,
  revision: number,
): Promise<Channel> {
  const key = parse(Handle, handle);
  const next = parse(edit, { page, revision });
  await verifyImages(next.page);
  const [saved] = await sql<
    Channel[]
  >`UPDATE ff_accounts SET page=${sql.json(next.page)},revision=revision+1
    WHERE handle=${key} AND revision=${next.revision} RETURNING handle,page,revision`;
  return (
    saved ??
    fail(409, "This page was updated elsewhere. Reopen it before saving.")
  );
}

export async function insertAccount(
  tx: TransactionSql,
  handle: string,
  name: string,
  password: { salt: Buffer; hash: Buffer } | null,
): Promise<Channel> {
  if (handle === "demo") fail(409, "This handle is reserved for the demo.");
  // Apply this only to the initial page. Changing a server setting must
  // never reprice an existing channel or a viewer's saved request.
  const page = defaultPage(name);
  if (process.env.FANFOLD_PAYMENTS === "off")
    for (const offer of page.offers) offer.amount = 0;
  const [channel] = await tx<Channel[]>`
    INSERT INTO ff_accounts(handle,salt,password_hash,passwordless,page)
    VALUES(${handle},${password?.salt ?? randomBytes(16)},${password?.hash ?? randomBytes(32)},${password === null},${tx.json(page)})
    ON CONFLICT(handle) DO NOTHING RETURNING handle,page,revision`;
  return channel ?? fail(409, "This channel handle is already taken.");
}

export async function registerAccounts(app: FastifyInstance) {
  await sql`CREATE TABLE IF NOT EXISTS ff_accounts(
    handle text PRIMARY KEY, salt bytea NOT NULL, password_hash bytea NOT NULL,
    page jsonb NOT NULL, revision integer NOT NULL DEFAULT 1,
    created timestamptz NOT NULL DEFAULT now())`;
  await sql`ALTER TABLE ff_accounts ADD COLUMN IF NOT EXISTS passwordless boolean NOT NULL DEFAULT false`;
  await sql`CREATE TABLE IF NOT EXISTS ff_creator_sessions(
    id bytea PRIMARY KEY, handle text NOT NULL REFERENCES ff_accounts(handle) ON DELETE CASCADE,
    expires timestamptz NOT NULL)`;
  await sql`CREATE INDEX IF NOT EXISTS ff_creator_sessions_expiry ON ff_creator_sessions(expires)`;

  // The trusted loopback service has a single network origin.
  const attempts: number[] = [];
  function throttle() {
    const now = Date.now();
    while (attempts.length && attempts[0] <= now - 60000) attempts.shift();
    if (attempts.length >= 30)
      fail(429, "Too many sign-in attempts. Try again in a minute.");
    attempts.push(now);
  }

  app.get("/api/account", async (req, reply) => {
    return reply.type("application/json").send(await current(req));
  });
  app.post("/api/account/register", { bodyLimit: 2048 }, async (req, reply) => {
    const { handle, password, name } = parse(registration, req.body);
    if (handle === "demo") fail(409, "This handle is reserved for the demo.");
    throttle();
    const salt = randomBytes(16);
    const hash = await derive(password, salt);
    const { channel, token } = await sql.begin(async (tx) => {
      const channel = await insertAccount(tx, handle, name, { salt, hash });
      return { channel, token: await startSession(tx, req, handle) };
    });
    cookie(reply, token);
    return channel;
  });
  app.post("/api/account/login", { bodyLimit: 2048 }, async (req, reply) => {
    const { handle, password } = parse(login, req.body);
    throttle();
    const [account] = await sql<
      { salt: Buffer; password_hash: Buffer }[]
    >`SELECT salt,password_hash FROM ff_accounts WHERE handle=${handle} AND NOT passwordless`;
    const hash = await derive(password, account?.salt ?? missingSalt);
    if (!account || !timingSafeEqual(hash, account.password_hash))
      fail(401, "Check your handle and password.");
    const { channel, token } = await sql.begin(async (tx) => ({
      channel: await readChannel(handle, tx),
      token: await startSession(tx, req, handle),
    }));
    cookie(reply, token);
    return channel;
  });
  app.post("/api/account/logout", async (req, reply) => {
    const id = sessionId(req);
    if (id) await sql`DELETE FROM ff_creator_sessions WHERE id=${id}`;
    cookie(reply, "");
    return { ok: true };
  });
  app.get<{ Params: { handle: string } }>("/api/channel/:handle", (req) =>
    readChannel(req.params.handle),
  );
  app.post("/api/account/page", async (req) => {
    const { handle } = await requireChannel(req);
    const { page, revision, handle: expected } = parse(edit, req.body);
    if (expected && expected !== handle)
      fail(400, "The signed-in channel changed. Reload this page.");
    return savePage(handle, page, revision);
  });
}
