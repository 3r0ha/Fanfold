// node --env-file-if-exists=.local/db.env live/check-obs.ts [--obs-audio] [--repeat] [--custom]
// One private-devnet donation per Enter. Only OBS reports frames and audio.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { alertSettings } from "./shared/alerts.ts";
import { alertDesignPresets } from "./shared/alertDesign.ts";
import { defaultCue } from "./shared/alertCue.ts";
import { observe, validateInvoice } from "./server/fiber.ts";
import type { RoundReport } from "./server/history.ts";
import { assertDevnet, bindRecipient } from "./server/recipients.ts";
import type { Channel, RequestInput, Ticket } from "./shared/channel.ts";
import type { Action, Room } from "./shared/contract.ts";

const origin = "http://127.0.0.1:4320";
const handle = "qa-obs-" + randomUUID().slice(0, 16);
const query = "?channel=" + handle;
const actor = randomUUID();
const seconds = 30;
const requireAudio = process.argv.includes("--obs-audio");
const repeat = process.argv.includes("--repeat");
const custom = process.argv.includes("--custom");
const input: RequestInput = {
  kind: "message",
  name: custom ? "Mira" : "Мира",
  message: custom
    ? "Great stream! One more round?"
    : "Спасибо за стрим! Жду следующий раунд.",
  amount: 1,
};

// Keep the owner and donor cookies separate and in memory for this run.
function client() {
  const cookies = new Map<string, string>();
  return async function request<T>(path: string, body?: unknown): Promise<T> {
    const response = await fetch(origin + "/api/" + path, {
      method: body === undefined ? "GET" : "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: {
        origin,
        ...(cookies.size && { cookie: [...cookies.values()].join("; ") }),
        ...(body !== undefined && { "content-type": "application/json" }),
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
  };
}
const owner = client();
const viewer = client();

type Sources = { active: number; streaming: number; standby: number };

// A local server restart clears its in-memory source list. Wait for fresh
// pulses, retrying only the diagnostic GET, never a donation or action.
async function waitForObs(timeout = 15 * 60_000) {
  const until = Date.now() + timeout;
  let notice = "";
  while (Date.now() < until) {
    let message: string;
    try {
      const counts = await owner<Sources>("sources");
      assert.equal(counts.streaming, 0, "OBS reports streaming. Aborting.");
      if (counts.active > 0) return;
      message = counts.standby
        ? "OBS is connected. Hide and show the source once to activate it."
        : "Waiting for an active OBS Browser Source.";
    } catch (error) {
      if (!(
        error instanceof Error &&
        (error.name === "TimeoutError" ||
          (error instanceof TypeError && error.cause) ||
          ("status" in error &&
            typeof error.status === "number" &&
            error.status >= 500))
      ))
        throw error;
      message = "Waiting for the local server to reconnect.";
    }
    if (notice !== message) console.info(message);
    notice = message;
    await delay(1000);
  }
  throw Error("Timed out waiting for OBS.");
}

async function confirmDonation() {
  console.info(`Press Enter to send 1 test CKB from ${input.name}, or type q to quit.`);
  const lines = createInterface({ input: process.stdin });
  try {
    for await (const line of lines) {
      if (line.trim().toLowerCase() === "q") return false;
      if (line === "") return true;
      console.info("Enter sends one donation. Type q to quit.");
    }
    return false;
  } finally {
    lines.close();
  }
}

async function current(id: string) {
  const room = await owner<Room | null>("room" + query);
  assert(
    room?.id === id && room.owner === handle && room.ticket && room.donation,
    "Unexpected donation room. Aborting.",
  );
  return room;
}

async function control(room: Room, action: "start" | "stop") {
  const body: Action = {
    id: room.id,
    stageId: room.run.stageId,
    actor,
    action,
    ...(action === "start" &&
      requireAudio && {
        audioOutput: "obs" as const,
      }),
  };
  const result = await owner<Room>("action" + query, body);
  assert(result.id === room.id && result.owner === handle);
  return result;
}

async function waitForRoom(id: string, target: "ready" | "finished") {
  const until = Date.now() + (target === "ready" ? 45_000 : 90_000);
  while (Date.now() < until) {
    const room = await current(id);
    if (["paid", "complete", "cancelled"].includes(room.status)) return room;
    if (target === "ready" && room.status === "ready") return room;
    await delay(500);
  }
  throw Error("Timed out waiting for donation to reach " + target);
}

async function verify(room: Room, ticketId: string, hash?: string) {
  const { id, status, observedMs, obsMs, streamMs, reason } = room;
  console.info({
    id,
    status,
    observedMs,
    obsMs,
    streamMs,
    ...(requireAudio && { obsAudio: room.obsAudio ?? "missing" }),
    reason,
  });
  assert.equal(streamMs, 0);
  const audioOk = !requireAudio || room.obsAudio === "ended";
  if (!audioOk) console.warn("OBS did not report completed audio playback.");
  if (status === "cancelled") {
    assert(room.receipts.every((receipt) => receipt.status === "cancelled"));
    return false;
  }
  assert.equal(status, "paid");
  assert.equal(room.run.outcome, "win");
  assert(hash && obsMs !== undefined);
  assert(obsMs <= observedMs && observedMs <= seconds * 1000);
  const history = await owner<RoundReport>("history/" + id);
  assert.equal(history.id, id);
  assert.equal(history.winMs, seconds * 1000);
  assert.equal(history.outcome, "paid");
  assert.equal(history.paidCKB, input.amount);
  assert.equal(history.receipts.length, 1);
  assert.equal(history.receipts[0].confirmed, true);
  assert.equal(history.receipts[0].hash, hash);
  const ticket = await viewer<Ticket>("tickets/" + ticketId);
  assert.equal(ticket.roomId, id);
  assert.equal(ticket.roomStatus, "paid");
  assert.deepEqual(ticket.receipt, {
    hash,
    amount: input.amount,
    status: "paid",
  });
  assert(ticket.report?.firstVisibleAt);
  for (const report of [ticket.report, history]) {
    assert.equal(report.observedMs, observedMs);
    assert.equal(report.obsMs, obsMs);
    assert.equal(report.streamMs, streamMs);
  }
  const receiver = await assertDevnet(bindRecipient(handle));
  const { bill, pay } = await observe(hash, receiver);
  assert(bill && bill.status === "Paid" && pay?.status === "Success");
  validateInvoice(bill, hash, input.amount);
  console.info("Confirmed 1 test CKB on local Fiber devnet", hash);
  if (obsMs < seconds * 750) {
    console.warn("OBS covered less than 75% of the card.");
    return false;
  }
  return audioOk;
}

async function donate() {
  const page = await viewer<Channel>("channel/" + handle);
  assert.equal(page.handle, handle);
  const id = randomUUID();
  const pending = await viewer<Ticket>(`channel/${handle}/request`, {
    id,
    revision: page.revision,
    input,
  });
  assert(pending.id === id && pending.handle === handle && !pending.trial);
  assert.equal(pending.status, "pending");
  assert.equal(pending.seconds, seconds);
  assert.deepEqual(pending.input, input);
  const ticket = await owner<Ticket>(`inbox/${id}/accept`, {});
  const { roomId } = ticket;
  assert(ticket.id === id && ticket.status === "accepted" && roomId);
  try {
    const room = await current(roomId);
    assert.equal(room.status, "funding");
    assert.equal(room.amount, input.amount);
    assert.equal(room.goal, 1);
    assert.equal(room.receipts.length, 0);
    await assertDevnet(bindRecipient(handle));
    await waitForObs(10_000);
    const funded = await viewer<Ticket>(`tickets/${id}/fund`, {});
    assert(funded.roomId === roomId && funded.fundingRequested);
    const ready = await waitForRoom(roomId, "ready");
    if (ready.status === "cancelled") return { room: ready, id };
    assert.equal(ready.status, "ready");
    assert.equal(ready.receipts.length, 1);
    const held = ready.receipts[0];
    assert.match(held.hash, /^0x[a-f0-9]{64}$/);
    assert.equal(held.amount, input.amount);
    assert.equal(held.status, "held");
    assert.equal(held.invoice, "Received");
    assert.equal(held.payment, "Inflight");
    await waitForObs(10_000);
    const started = await control(ready, "start");
    assert.equal(started.status, "playing");
    if (custom) {
      assert.equal(started.scenario.stages[0].cue?.instrument, "marimba");
      assert(
        started.scenario.stages.some(
          (stage) =>
            stage.mode === "win" &&
            stage.layers.some((l) => l.plate?.ticket && l.y === 29),
        ),
      );
    }
    console.info(
      "Playing in OBS. Keep the source active for the full 30s card.",
    );
    return { room: await waitForRoom(roomId, "finished"), id, hash: held.hash };
  } catch (error) {
    try {
      const room = await current(roomId);
      if (["funding", "ready", "playing"].includes(room.status))
        await control(room, "stop");
      await waitForRoom(roomId, "finished");
    } catch {
      console.warn("Could not confirm closure of the QA donation", roomId);
    }
    throw error;
  }
}

export async function checkObs() {
  const config = await owner<{ payments: boolean }>("config");
  assert(config.payments === true, "Local devnet payments must be enabled.");
  await assertDevnet(bindRecipient(handle));
  const channel = await owner<Channel>("account/register", {
    handle,
    name: "OBS QA",
    password: randomUUID(),
  });
  try {
    assert.equal(channel.handle, handle);
    const offer = channel.page.offers.find((item) => item.kind === "message");
    assert(offer?.enabled && offer.amount === input.amount);
    offer.seconds = seconds;
    if (custom) {
      const preset = alertDesignPresets.find((p) => p.name === "Arcade");
      assert(preset);
      channel.page.alerts = {
        ...alertSettings(channel.page),
        cue: { ...defaultCue(), instrument: "marimba" },
        sound: "none",
        design: { ...preset.design, x: 50, y: 29, width: 65 },
      };
    }
    const saved = await owner<Channel>("account/page", channel);
    assert.equal(saved.handle, handle);
    console.info(`${origin}/#overlay/${handle}`);
    await waitForObs();
    console.info("OBS active.");
    let previousId: string | undefined;
    let passed = true;
    do {
      if (!(await confirmDonation())) break;
      await waitForObs();
      const account = await owner<Channel | null>("account");
      assert.equal(account?.handle, handle, "QA owner session changed.");
      if (previousId) {
        const prior = await current(previousId);
        assert(
          prior.status === "paid" || prior.status === "cancelled",
          "The previous donation is still active.",
        );
      } else {
        assert.equal(await owner("room" + query), null);
      }
      const { room, id, hash } = await donate();
      previousId = room.id;
      passed = await verify(room, id, hash);
      console.info(passed ? "OBS check passed." : "OBS check failed.");
    } while (repeat);
    if (!passed) process.exitCode = 1;
  } finally {
    await owner("account/logout", {});
  }
}

if (import.meta.main) await checkObs();
