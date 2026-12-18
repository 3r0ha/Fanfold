import { z } from "zod";
import { Handle, RequestSchema } from "./channel.ts";
import { PolicySchema } from "./moderation.ts";

const lifetime = 10 * 60 * 1000;
const maxLength = 8192;
const channel = Handle.refine(
  (value) => value !== "demo",
  "Choose a creator channel.",
);
const uuid = z.uuidv4().toLowerCase();
const revision = z.int().positive();
const seconds = PolicySchema.shape.cooldown;

// The link is visible to anyone who can read the message or browser history.
// Only public, invented sample copy belongs in it. Never take a media source,
// a payment command, credentials, or an arbitrary destination.
function sampleCopy(text: string) {
  const value = text.normalize("NFKC").replace(/\p{Cf}/gu, "");
  return !/(?:\/\/|(?:https?|mailto|data|javascript|ftp|file|tel):|[\p{L}\d-]\.[\p{L}]{2,}|(?:\d{1,3}\.){3}\d{1,3}|(?:password|token|secret|api[_ -]?key|пароль|токен)\s*[:=])/iu.test(
    value,
  );
}

const trial = z
  .strictObject({
    kind: z.literal("message"),
    name: RequestSchema.shape.name,
    message: RequestSchema.shape.message,
    amount: RequestSchema.shape.amount.describe(
      "Sample offer amount for alert rules only. The test is always free.",
    ),
  })
  .refine(
    (value) => RequestSchema.safeParse(value).success,
    "Write a test message.",
  )
  .refine(
    (value) => sampleCopy(value.name) && sampleCopy(value.message),
    "Use public sample text without links or private data.",
  );

// MCP exposes a single object schema. Both the tool and the browser then
// enforce the exact fields for the selected action with the union below.
export const ActionInput = z.strictObject({
  handle: channel,
  action: z.enum([
    "accept",
    "reject",
    "replay",
    "pause",
    "resume",
    "trial",
    "cooldown",
  ]),
  ticketId: uuid
    .optional()
    .describe("Request ID from Inbox, only for accept, reject or replay."),
  revision: revision
    .optional()
    .describe("Current get_page revision, only for pause, resume or trial."),
  input: trial
    .optional()
    .describe("Fictional, public sample text for trial only."),
  seconds: seconds
    .optional()
    .describe("Cooldown only. Zero removes the delay."),
});

const envelope = { id: uuid, handle: channel, expiresAt: z.int().positive() };
const packet = z.discriminatedUnion("action", [
  z.strictObject({ ...envelope, action: z.literal("accept"), ticketId: uuid }),
  z.strictObject({ ...envelope, action: z.literal("reject"), ticketId: uuid }),
  z.strictObject({ ...envelope, action: z.literal("replay"), ticketId: uuid }),
  z.strictObject({ ...envelope, action: z.literal("pause"), revision }),
  z.strictObject({ ...envelope, action: z.literal("resume"), revision }),
  z.strictObject({
    ...envelope,
    action: z.literal("trial"),
    revision,
    input: trial,
  }),
  z.strictObject({ ...envelope, action: z.literal("cooldown"), seconds }),
]);
export type ChannelAction = z.infer<typeof packet>;

function checked(raw: unknown, now: number) {
  const parsed = packet.safeParse(raw);
  if (!parsed.success) throw Error("Check the fields for this channel action.");
  const remaining = parsed.data.expiresAt - now;
  if (remaining <= 0)
    throw Error("This review link expired. Ask for a new one.");
  if (remaining > lifetime)
    throw Error("This review link has an invalid expiry.");
  return parsed.data;
}

export function prepareAction(
  input: z.infer<typeof ActionInput>,
  now = Date.now(),
): ChannelAction {
  return checked(
    { ...input, id: crypto.randomUUID(), expiresAt: now + lifetime },
    now,
  );
}

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export function encodeAction(action: ChannelAction, now = Date.now()): string {
  const bytes = new TextEncoder().encode(JSON.stringify(checked(action, now)));
  const encoded = base64url(bytes);
  if (encoded.length > maxLength) throw Error("The review link is too long.");
  return encoded;
}

// Decoding never grants permission. The creator must inspect the proposal,
// confirm it while signed in, and use the normal authenticated channel APIs.
export function decodeAction(encoded: string, now = Date.now()): ChannelAction {
  let raw: unknown;
  try {
    if (encoded.length > maxLength || !/^[A-Za-z0-9_-]+$/.test(encoded))
      throw Error();
    const stream = atob(encoded.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = Uint8Array.from(stream, (c) => c.charCodeAt(0));
    if (base64url(bytes) !== encoded) throw Error();
    raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw Error("This review link is invalid. Ask for a new one.");
  }
  return checked(raw, now);
}
