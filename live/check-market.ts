// Explicit devnet smoke test. Each run uses a new local buyer and buys
// exactly one seeded component for at most 5 test CKB.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Pack, PackInput } from "./shared/catalog.ts";
import { LayerSchema } from "./shared/scenario.ts";

const origin = "http://127.0.0.1:4320";
const buyer = randomUUID();
const other = randomUUID();
const seed = "bda94dea-5665-4eab-bc26-00000000000";

async function request<T>(
  studio: string,
  path = "",
  expected = 200,
): Promise<T> {
  const purchase = path.endsWith("/buy");
  const response = await fetch(`${origin}/api/catalog${path}`, {
    method: purchase ? "POST" : "GET",
    headers: {
      Origin: origin,
      "X-Studio-Id": studio,
      ...(purchase ? { "Content-Type": "application/json" } : {}),
    },
    body: purchase ? "{}" : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(
    response.status,
    expected,
    `Catalog ${path || "list"} returned HTTP ${response.status}, expected ${expected}`,
  );
  const result = await response.json();
  if (expected === 403) {
    assert(!Object.hasOwn(result, "layers"));
    assert.equal(typeof result.error, "string");
  }
  return result;
}

function listed(packs: Pack[], id: string) {
  const pack = packs.find((p) => p.id === id);
  assert(pack, `Missing starter component ${id}`);
  assert.equal(pack.author, "Fanfold Studio");
  assert.equal(pack.mine, false);
  assert(!Object.hasOwn(pack, "layers"));
  return pack;
}

async function download(pack: Pack) {
  const data = await request<PackInput>(buyer, `/${pack.id}/source`);
  assert.equal(data.author, pack.author);
  assert.equal(data.name, pack.name);
  assert.equal(data.price, pack.price);
  const layers = LayerSchema.array().min(1).max(24).parse(data.layers);
  assert.equal(layers.length, pack.layerCount);
  console.info("Downloaded", data.name, layers.length, "layers");
}

const packs = await request<Pack[]>(buyer);
const free = listed(packs, seed + "1");
assert.equal(free.price, 0);
assert.equal(free.owned, true);
assert.equal(free.receipt, null);
await download(free);

const paid = listed(packs, seed + "6");
assert.equal(paid.name, "Tea break");
assert(Number.isInteger(paid.price) && paid.price > 0 && paid.price <= 5);
assert.equal(paid.owned, false);
assert.equal(paid.receipt, null);
const source = `/${paid.id}/source`;
const buy = `/${paid.id}/buy`;
await request(buyer, source, 403);

const order = await request<Pack>(buyer, buy);
assert.equal(order.id, paid.id);
const initial = order.receipt;
assert(initial);
assert.match(initial.hash, /^0x[a-f0-9]{64}$/);
assert.equal(initial.amount, paid.price);
console.info("Local devnet purchase", paid.price, "test CKB", initial.hash);

const deadline = Date.now() + 45_000;
let latest = order;
while (latest.receipt?.status !== "paid") {
  assert.equal(latest.owned, false);
  assert(
    latest.receipt && ["pending", "held"].includes(latest.receipt.status),
    `Unexpected receipt status ${latest.receipt?.status}`,
  );
  assert(
    Date.now() < deadline,
    `Timed out with receipt status ${latest.receipt.status}`,
  );
  await delay(350);
  latest = listed(await request<Pack[]>(buyer), paid.id);
  assert.equal(latest.receipt?.hash, initial.hash);
}
assert.equal(latest.receipt.key, initial.key);
assert.equal(latest.receipt.amount, paid.price);
assert.equal(latest.receipt.invoice, "Paid");
assert.equal(latest.receipt.payment, "Success");
assert.equal(latest.owned, true);
await download(latest);

const repeated = await request<Pack>(buyer, buy);
assert.equal(repeated.owned, true);
assert.deepEqual(repeated.receipt, latest.receipt);
const separate = listed(await request<Pack[]>(other), paid.id);
assert.equal(separate.receipt, null);
assert.equal(separate.owned, false);
await request(other, source, 403);
console.info(
  "Paid source unlocked for the buyer. Repeat purchase returned the same receipt. Other studio remains locked.",
);
