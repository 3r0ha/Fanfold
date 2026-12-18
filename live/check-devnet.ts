// Run explicitly with node live/check-devnet.ts against the local demo.
// Four 1 CKB devnet holds, exactly one payout. No public network fallback.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Action, Room } from "./shared/contract.ts";
import { validateScenario } from "./shared/scenario.ts";

const origin = "http://127.0.0.1:4320";
const host = randomUUID();
const overlay = randomUUID();
const scenario = validateScenario({
  name: "Local delivery check",
  description: "Verify a short end card on the private devnet.",
  accent: "#ffaa34",
  stages: [
    {
      id: "countdown",
      mode: "timer",
      title: "Get ready",
      prompt: "Wait for the end card.",
      seconds: 2,
      target: 1,
      choices: [{ label: "Show card", to: "card" }],
      sound: "none",
      layers: [],
    },
    {
      id: "card",
      mode: "win",
      title: "Delivery check",
      prompt: "Keep this end card visible.",
      seconds: 4,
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
          text: "LOCAL CHECK",
        },
      ],
    },
  ],
});

async function request(
  path: "room" | "rooms" | "action",
  body?: unknown,
): Promise<Room | null> {
  const res = await fetch(`${origin}/api/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      origin,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    const message = (await res.text()).slice(0, 200);
    throw Error(`/api/${path} returned ${res.status} ${message}`);
  }
  const text = await res.text();
  assert(
    !/"[^"]*(?:secret|preimage)[^"]*"\s*:/i.test(text),
    "Private payment field in response",
  );
  return JSON.parse(text);
}

function active(room: Room) {
  return (
    !["paid", "complete", "cancelled"].includes(room.status) ||
    room.receipts.some((r) => r.status !== "paid" && r.status !== "cancelled")
  );
}

async function current(id: string) {
  const room = await request("room");
  assert(room?.id === id, "The active room changed. Aborting.");
  return room;
}

async function act(room: Room, action: Action["action"], actor = host) {
  const data: Action = {
    id: room.id,
    stageId: room.run.stageId,
    actor,
    action,
  };
  if (action === "fund" && room.mode === "sponsor")
    data.sponsor = "Fanfold test";
  const result = await request("action", data);
  assert(result?.id === room.id, "Unexpected room in action response");
  return result;
}

async function waitFor(
  room: Room,
  expected: "ready" | "paid" | "cancelled",
  frames = false,
) {
  const end = Date.now() + 45_000;
  let latest = room;
  const target = expected === "ready" ? "held" : expected;
  while (Date.now() < end) {
    if (
      latest.status === expected &&
      latest.receipts.length === room.goal &&
      latest.receipts.every((row) => row.status === target)
    )
      return latest;
    if (!active(latest)) break;
    // Only the positive test supplies synthetic overlay heartbeats. This
    // checks the HTTP delivery contract, not OBS or an external video feed.
    if (
      frames &&
      latest.status === "playing" &&
      latest.run.stageId === "card" &&
      Date.now() + 60 < latest.deadline
    ) {
      try {
        latest = await act(latest, "frame", overlay);
      } catch (e) {
        // A timer can end the card between GET and POST.
        const fresh = await current(room.id);
        if (fresh.status === "playing" && Date.now() < fresh.deadline) throw e;
        latest = fresh;
      }
    }
    await delay(250);
    latest = await current(room.id);
  }
  throw Error(
    `Expected ${expected}, got ${latest.status} in ${room.id} (${latest.receipts.map((r) => r.status).join(", ")}). ${latest.reason}`,
  );
}

async function check(kind: "shown" | "stopped" | "missing") {
  const previous = await request("room");
  if (previous && active(previous))
    throw Error(`Refusing to replace active round ${previous.id}`);
  const mode = kind === "stopped" ? "crowd" : "sponsor";
  const goal = mode === "crowd" ? 2 : 1;
  const created = await request("rooms", { scenario, mode, amount: 1, goal });
  assert(
    created &&
      created.id !== previous?.id &&
      created.mode === mode &&
      created.goal === goal &&
      created.amount === 1,
  );
  assert.equal(created.receipts.length, 0);
  const viewers = Array.from({ length: goal }, () => randomUUID());
  let room = created;
  try {
    for (const viewer of viewers) room = await act(room, "fund", viewer);
    const ready = await waitFor(room, "ready");
    const holds = new Map(ready.receipts.map((r) => [r.key, r.hash]));
    assert.equal(holds.size, goal);
    assert.equal(new Set(holds.values()).size, goal);
    for (const actor of viewers)
      assert(holds.has(`${room.id}:${mode === "sponsor" ? "sponsor" : actor}`));
    for (const r of ready.receipts) {
      assert.equal(r.amount, 1);
      assert.match(r.hash, /^0x[a-f0-9]{64}$/);
      assert.equal(r.invoice, "Received");
      assert.equal(r.payment, "Inflight");
    }
    console.info(kind, room.id, "held", ...holds.values());
    room = await act(ready, "start");
    assert.equal(room.status, "playing");
    if (kind === "stopped") room = await act(room, "stop");
    const paid = kind === "shown";
    const result = await waitFor(room, paid ? "paid" : "cancelled", paid);
    assert.equal(new Set(result.receipts.map((r) => r.key)).size, goal);
    for (const r of result.receipts) {
      assert.equal(r.amount, 1);
      assert.equal(holds.get(r.key), r.hash);
      assert.equal(r.invoice, paid ? "Paid" : "Cancelled");
      assert.equal(r.payment, paid ? "Success" : "Failed");
    }
    assert.equal(result.run.outcome, paid ? "win" : "cancel");
    if (paid) assert(result.observedMs >= scenario.stages[1].seconds * 750);
    if (kind === "missing") {
      assert.equal(result.run.stageId, "card");
      assert.equal(result.observedMs, 0);
      assert.match(result.reason, /visible|75%/i);
    }
    if (kind === "stopped") assert.match(result.reason, /host|stop/i);
    console.info(
      kind,
      result.status,
      result.observedMs,
      "observed ms",
      result.reason,
    );
  } catch (error) {
    // Never send a stop command to a replacement room.
    try {
      const live = await current(created.id);
      if (["funding", "ready", "playing"].includes(live.status))
        await act(live, "stop");
    } catch {
      console.warn("Could not confirm cleanup of test room", created.id);
    }
    throw error;
  }
}
export async function checkDevnet() {
  await check("shown");
  await check("stopped");
  await check("missing");
  console.info("Passed 4 devnet holds, 1 payout and 3 cancellations.");
}
if (import.meta.main) await checkDevnet();
