import type { Sql } from "postgres";
import { Handle } from "../shared/channel.ts";
import { isPudge } from "./fiberNetwork.ts";

// This mode never changes the general payments flag. Fail at startup rather
// than falling back to the operator's payer for a misconfigured deployment.
export function sandboxAccounts(): string[] | null {
  const flag = process.env.FANFOLD_PARTNER_SANDBOX ?? "off";
  if (flag === "off") {
    if (isPudge) throw Error("Pudge requires FANFOLD_PARTNER_SANDBOX=on.");
    return null;
  }
  if (flag !== "on") throw Error("FANFOLD_PARTNER_SANDBOX must be on or off.");
  if (
    process.env.FANFOLD_PAYMENTS !== "off" ||
    process.env.FANFOLD_VIEWER_PAYER !== "external"
  )
    throw Error(
      "The partner sandbox requires FANFOLD_PAYMENTS=off and FANFOLD_VIEWER_PAYER=external.",
    );
  const origin = process.env.FANFOLD_ORIGIN ?? "";
  const url = URL.parse(origin);
  if (
    url?.protocol !== "https:" ||
    url.origin !== origin ||
    !/\.[a-z][a-z0-9-]+$/.test(url.hostname) ||
    /\.(localhost|local|internal)$/.test(url.hostname)
  )
    throw Error("The partner sandbox requires a public HTTPS FANFOLD_ORIGIN.");
  const handles = (process.env.FANFOLD_SANDBOX_ACCOUNTS ?? "")
    .split(",")
    .map((handle) => handle.trim());
  if (
    handles.length < 2 ||
    new Set(handles).size !== handles.length ||
    handles.some(
      (handle) => handle === "demo" || Handle.safeParse(handle).data !== handle,
    )
  )
    throw Error(
      "Set FANFOLD_SANDBOX_ACCOUNTS to at least two distinct registered handles.",
    );
  return handles;
}

export function sandboxEnabled(): boolean {
  return sandboxAccounts() !== null;
}

// A single handle checks the signed-in board or brief author. Once the other
// party is known, both distinct accounts must be eligible for a paid booking.
export function partnerPayments(actor: string | null, other?: string): boolean {
  const handles = sandboxAccounts();
  if (!handles) return process.env.FANFOLD_PAYMENTS !== "off";
  return (
    actor !== null &&
    handles.includes(actor) &&
    (other === undefined || (other !== actor && handles.includes(other)))
  );
}

// Do not reserve an unused public registration name for a future payer.
export async function assertSandboxAccounts(db: Sql) {
  const handles = sandboxAccounts();
  if (!handles) return;
  const existing =
    await db`SELECT 1 FROM ff_accounts WHERE handle IN ${db(handles)}`;
  if (existing.length !== handles.length)
    throw Error(
      "Register and verify all sandbox accounts before enabling the sandbox.",
    );
}
