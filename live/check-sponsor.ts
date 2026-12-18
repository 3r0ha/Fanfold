// Run explicitly with node live/check-sponsor.ts. Two 1 CKB private-devnet
// holds, one payout. Synthetic frame reports exercise the server contract.
// They neither start OBS nor measure the output of a real broadcast.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { RoundReport } from "./server/history.ts";
import type { Action, Room } from "./shared/contract.ts";
import { validateScenario } from "./shared/scenario.ts";
import type { Statement } from "./shared/statement.ts";

const origin = "http://127.0.0.1:4320";
const scenario = validateScenario({
  name: "Synthetic sponsor check",
  description: "Compare two local five-second sponsor end cards.",
  accent: "#6242dc",
  stages: [
    {
      id: "countdown",
      title: "Countdown",
      mode: "timer",
      prompt: "Stand by.",
      seconds: 2,
      target: 1,
      choices: [{ label: "Show card", to: "card" }],
      layers: [],
      sound: "none",
    },
    {
      id: "card",
      title: "Sponsor card",
      mode: "win",
      prompt: "Show the sponsor.",
      seconds: 5,
      target: 1,
      choices: [],
      sound: "none",
      layers: [
        {
          kind: "text",
          x: 50,
          y: 50,
          size: 6,
          color: "#ffffff",
          text: "QA SPONSOR",
        },
      ],
    },
  ],
});
const threshold = scenario.stages[1].seconds * 750;

// Separate, memory-only localhost clients. Each retains only its own cookies.
// Refuse redirects and never include request data or response bodies in errors.
function browser() {
  const cookies = new Map<string, string>();
  const actor = randomUUID();
  async function request<T>(path: string, body?: unknown): Promise<T> {
    const response = await fetch(origin + "/api/" + path, {
      method: body === undefined ? "GET" : "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: {
        origin,
        ...(cookies.size ? { cookie: [...cookies.values()].join("; ") } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: JSON.stringify(body),
    });
    for (const header of response.headers.getSetCookie()) {
      const pair = header.split(";", 1)[0];
      cookies.set(pair.split("=", 1)[0], pair);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw Object.assign(
        Error(`${path.split(/[?/]/)[0]} returned HTTP ${response.status}`),
        { status: response.status },
      );
    }
    return (await response.json()) as T;
  }
  return { actor, request };
}

type Browser = ReturnType<typeof browser>;
type Listing = Pick<RoundReport, "id" | "name" | "status"> & {
  channel: string;
};
const owner = browser(),
  sponsor = browser(),
  overlay = browser();
const handle = "qa-" + randomUUID().slice(0, 18);
const query = "?channel=" + handle;
const brand = "QA Sponsor";
const done = (room: Room) =>
  ["paid", "complete", "cancelled"].includes(room.status);

async function current(id: string, client = owner) {
  const room = await client.request<Room | null>("room" + query);
  assert(
    room && room.id === id && room.owner === handle && !room.ticket,
    "Unexpected round. Aborting.",
  );
  return room;
}

async function act(
  client: Browser,
  r: Room,
  action: Action["action"],
  streaming = false,
) {
  const body: Action = {
    id: r.id,
    stageId: r.run.stageId,
    actor: client.actor,
    action,
    ...(action === "fund" && { sponsor: brand }),
    ...(streaming && { obs: "streaming" as const }),
  };
  const result = await client.request<Room>("action" + query, body);
  assert(
    result?.id === r.id && result.owner === handle,
    "Action returned another round.",
  );
  return result;
}

async function wait(r: Room, target: "ready" | "finished", streaming = false) {
  const until = Date.now() + 45_000;
  let room = r;
  while (Date.now() < until) {
    if (done(room) || (target === "ready" && room.status === "ready"))
      return room;
    const next = Date.now() + 220;
    if (
      room.status === "playing" &&
      room.run.stageId === "card" &&
      room.deadline - Date.now() > 50
    ) {
      try {
        await act(overlay, room, "frame", streaming);
      } catch (error) {
        // The server can close the stage between the GET and the heartbeat.
        if (!(
          error instanceof Error &&
          "status" in error &&
          error.status === 400 &&
          Date.now() >= room.deadline
        ))
          throw error;
      }
    }
    await delay(Math.max(0, next - Date.now()));
    room = await current(r.id);
  }
  throw Error("Timed out waiting for sponsor round to reach " + target);
}

async function run(streaming: boolean) {
  const created = await owner.request<Room>("rooms", {
    scenario,
    mode: "sponsor",
    amount: 1,
    goal: 1,
    requireObs: true,
  });
  assert(
    created.owner === handle && !created.ticket,
    "Expected a standalone channel round.",
  );
  try {
    assert.equal(created.mode, "sponsor");
    assert.equal(created.status, "funding");
    assert.equal(created.amount, 1);
    assert.equal(created.goal, 1);
    assert.equal(created.requireObs, true);
    assert.equal(created.receipts.length, 0);
    const first = await act(sponsor, created, "fund");
    assert.equal(first.receipts.length, 1);
    const hash = first.receipts[0].hash;
    assert(/^0x[a-f0-9]{64}$/.test(hash));
    // Retry the same pledge. A fast worker may have closed funding already.
    try {
      const repeated = await act(sponsor, created, "fund");
      assert(
        repeated.receipts.length === 1 && repeated.receipts[0].hash === hash,
      );
    } catch (error) {
      if (!(
        error instanceof Error &&
        "status" in error &&
        error.status === 400 &&
        (await current(created.id)).status === "ready"
      ))
        throw error;
    }
    const ready = await wait(first, "ready");
    assert.equal(ready.status, "ready");
    assert.equal(ready.sponsor, brand);
    assert.equal((await current(created.id, sponsor)).ownSponsorship, true);
    assert.equal(ready.receipts.length, 1);
    const held = ready.receipts[0];
    assert(held.hash === hash && held.amount === 1);
    assert.equal(held.status, "held");
    assert.equal(held.invoice, "Received");
    assert.equal(held.payment, "Inflight");
    // Starting is the creator's explicit approval for standalone sponsors.
    const started = await act(owner, ready, "start");
    assert.equal(started.status, "playing");
    const result = await wait(started, "finished", streaming);
    assert.equal(result.run.stageId, "card");
    assert(result.observedMs >= threshold && result.observedMs <= 5000);
    assert.equal(result.obsMs, streaming ? result.observedMs : 0);
    assert.equal(result.streamMs, streaming ? result.observedMs : 0);
    assert.equal(result.status, streaming ? "paid" : "cancelled");
    if (!streaming) assert.match(result.reason, /OBS.*75%/i);
    assert.equal(result.receipts.length, 1);
    const receipt = result.receipts[0];
    assert(receipt.hash === hash && receipt.amount === 1);
    assert.equal(receipt.status, result.status);
    assert.equal(receipt.invoice, streaming ? "Paid" : "Cancelled");
    assert.equal(receipt.payment, streaming ? "Success" : "Failed");
    console.info(
      "Synthetic overlay",
      result.status,
      "visible ms",
      result.observedMs,
      "streaming ms",
      result.streamMs,
    );
    return result;
  } catch (error) {
    try {
      let room = await current(created.id);
      if (!done(room) && room.status !== "settling")
        room = await act(owner, room, "stop");
      if (!done(room)) await wait(room, "finished");
    } catch {
      console.warn("Could not confirm closure of the isolated QA round.");
    }
    throw error;
  }
}

async function verify(rounds: Room[]) {
  const list = await sponsor.request<Listing[]>("sponsorships");
  assert.equal(list.length, 2);
  assert.equal((await owner.request<Listing[]>("sponsorships")).length, 0);
  const statement = await owner.request<Statement>("statement?source=sponsor");
  assert.equal(statement.handle, handle);
  assert.equal(statement.entries.length, 2);
  for (const total of [
    statement.totals.cancelled,
    statement.totals.paid,
    statement.confirmed.sponsor,
  ]) {
    assert.deepEqual(total, { count: 1, amount: 1 });
  }
  for (const room of rounds) {
    assert(
      list.some(
        (row) =>
          row.id === room.id &&
          row.channel === handle &&
          row.status === room.status &&
          row.name === scenario.name,
      ),
    );
    const report = await sponsor.request<RoundReport>("history/" + room.id);
    assert.equal(report.id, room.id);
    assert.equal(report.sponsoredChannel, handle);
    assert.equal(report.sponsor, brand);
    assert.equal(report.outcome, room.status);
    assert.equal(report.paidCKB, room.status === "paid" ? 1 : 0);
    assert.equal(report.requireObs, true);
    assert.equal(report.winMs, 5000);
    assert.equal(report.streamMs, room.streamMs);
    assert.equal(report.observedMs, room.observedMs);
    assert.equal(report.receipts.length, 1);
    assert.equal(report.receipts[0].confirmed, room.status === "paid");
    const entry = statement.entries.find((row) => row.reference === room.id);
    assert(entry?.inHistory && entry.source === "sponsor");
    for (const record of [entry, report.receipts[0]]) {
      assert(record.hash === room.receipts[0].hash);
      assert.equal(record.status, room.status);
      assert.equal(record.amount, 1);
      assert.equal(record.invoice, room.receipts[0].invoice);
      assert.equal(record.payment, room.receipts[0].payment);
    }
  }
  console.info(
    "Sponsor reports",
    list.length,
    "confirmed test CKB",
    statement.confirmed.sponsor.amount,
    "cancelled test CKB",
    statement.totals.cancelled.amount,
  );
}

export async function checkSponsor() {
  const config = await owner.request<{ payments: boolean }>("config");
  assert(config.payments === true, "Local devnet payments must be enabled.");
  const account = await owner.request<{ handle: string }>("account/register", {
    handle,
    name: "Synthetic QA channel",
    password: randomUUID(),
  });
  try {
    assert(account.handle === handle);
    assert.equal(
      await owner.request("room" + query),
      null,
      "Refusing to replace an existing round.",
    );
    const cancelled = await run(false);
    const paid = await run(true);
    assert(
      paid.id !== cancelled.id &&
        paid.receipts[0].hash !== cancelled.receipts[0].hash,
    );
    await verify([cancelled, paid]);
  } finally {
    await owner.request("account/logout", {});
  }
}
if (import.meta.main) await checkSponsor();
