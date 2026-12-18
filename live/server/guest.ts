import { createHash, randomBytes } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";

// A ticket number or a public round URL alone never claims a receipt.
function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
export function existingGuest(req: FastifyRequest) {
  const value = req.headers.cookie?.match(
    /(?:^|;\s*)fanfold_guest=([a-f0-9]{64})(?:;|$)/,
  )?.[1];
  return value && hash(value);
}
export function guestHash(req: FastifyRequest, reply?: FastifyReply) {
  const existing = existingGuest(req);
  if (existing) return existing;
  if (!reply)
    throw Object.assign(Error("Request not found in this browser."), {
      statusCode: 404,
    });
  const key = randomBytes(32).toString("hex");
  reply.header(
    "Set-Cookie",
    `fanfold_guest=${key}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=2592000${(req.protocol === "https" || process.env.FANFOLD_ORIGIN?.startsWith("https://")) ? "; Secure" : ""}`,
  );
  return hash(key);
}
