import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import type { CallApi } from "../shared/assistOperation.ts";
import { storeOps } from "../shared/assistStore.ts";
import { type Pack, type PackInput, publicationIssue } from "../shared/catalog.ts";
import { examples } from "../shared/examples.ts";

const handle = "radio";
const id = randomUUID();
const draftId = randomUUID();
const input = { handle, id };
const order = { ...input, price: 3 };
const listing: PackInput = {
  author: "@guest",
  name: "Evening star",
  description: "A star for the closing scene.",
  price: 3,
  layers: [{ kind: "star", x: 25, y: 30, color: "#FFFFFF", size: 15 }],
};
const item: Pack = {
  id,
  author: listing.author,
  name: listing.name,
  description: listing.description,
  price: listing.price,
  listed: true,
  mine: false,
  owned: false,
  layerCount: 1,
  minimumSeconds: 2,
  alignedSeconds: 2,
  receipt: null,
};
const receipt = {
  key: "private-payment-key",
  hash: "0x" + "1".repeat(64),
  status: "paid" as const,
  amount: 3,
  invoice: "Paid",
  payment: "Success",
};
const purchased: Pack = { ...item, receipt, owned: true, listed: false };
const mine: Pack = {
  ...item,
  author: "@radio",
  mine: true,
  owned: true,
  sales: { count: 1, amount: 3 },
};
const draft = {
  listing,
  scenario: {
    ...examples[0],
    stages: examples[0].stages.map((s, i) => (i ? s : { ...s, layers: listing.layers })),
  },
};

function studio(items: Pack[] = [item]) {
  const reads: string[] = [];
  const writes: { path: string; body: unknown }[] = [];
  const state = {
    items,
    payments: true,
    response: item,
    source: listing,
    draft,
  };
  const api: CallApi = async <T>(path: string, body?: unknown) => {
    if (body !== undefined) {
      writes.push({ path, body });
      return state.response as T;
    }
    reads.push(path);
    if (path === "config") return { payments: state.payments } as T;
    if (path === "catalog") return state.items as T;
    if (path === `catalog/${id}/source`) return state.source as T;
    if (path === `draft/${draftId}?review=1`) return state.draft as T;
    throw Error(`Unexpected request for ${path}`);
  };
  return { api, reads, writes, state };
}

test("all studio operations require a signed-in owner and strict inputs", () => {
  for (const op of Object.values(storeOps)) {
    assert.equal(op.role, "owner");
    assert.equal(op.schema.safeParse({ id }).success, false);
  }
  for (const price of [0, -1, 1.1, 101, "3", undefined])
    assert.equal(storeOps.buy_component.schema.safeParse({ ...input, price }).success, false);
  assert.equal(
    storeOps.buy_component.schema.safeParse({ ...order, url: "elsewhere" }).success,
    false,
  );
  assert.equal(
    storeOps.get_owned_component.schema.safeParse({ ...input, id: "../account" }).success,
    false,
  );
});

test("studio pages include unlisted sales and purchases without exposing source or internal keys", async () => {
  const published = { ...mine, id: randomUUID(), listed: false };
  const extra = { ...purchased, layers: listing.layers, buyer: "private-id" };
  const { api, writes } = studio([extra, published]);
  const list = (options = {}) => storeOps.list_studio_catalog.review({ handle, ...options }, api);
  const first = await (await list({ limit: 1 })).run();
  assert.equal(first.nextOffset, 1);
  assert.equal(first.total, 2);
  assert.doesNotMatch(JSON.stringify(first), /layers|private-|payment-key/);
  const sales = await (await list({ view: "published" })).run();
  assert.deepEqual(sales.items, [{ ...published, license: "Single studio" }]);
  assert.deepEqual(await (await list({ offset: 1 })).run(), { ...sales, total: 2 });
  const purchases = await (await list({ view: "purchases", id })).run();
  assert.equal(purchases.total, 1);
  assert.deepEqual(purchases.items, first.items);
  assert.equal((await (await list({ view: "listed" })).run()).total, 0);
  assert.deepEqual(writes, []);
});

test("the largest catalog page fits within 120 KiB and reflects the reviewed snapshot", async () => {
  const rows = Array.from({ length: 51 }, () => ({
    ...purchased,
    id: randomUUID(),
    name: "星".repeat(48),
    author: "星".repeat(40),
    description: "星".repeat(160),
  }));
  const { api } = studio(rows);
  const proposal = await storeOps.list_studio_catalog.review({ handle, limit: 50 }, api);
  rows[0].name = "Changed";
  const result = await proposal.run();
  assert.equal(result.nextOffset, 50);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 120 * 1024);
  assert.doesNotMatch(JSON.stringify(result), /Changed/);
});

test("paid source is fetched after approval and marked for studio use, even when unlisted", async () => {
  const { api, reads, writes, state } = studio([purchased]);
  const proposal = await storeOps.get_owned_component.review(input, api);
  assert.deepEqual(reads, ["catalog"]);
  assert.match(proposal.image!, /library=1/);
  assert.match(proposal.detail, /redistribution/);
  const result = await proposal.run();
  const pack = result.source as PackInput;
  assert.equal(pack.layers[0].sourcePack, id);
  assert.match(publicationIssue(pack.layers)!, /Purchased/);
  assert.equal(listing.layers[0].sourcePack, undefined);
  assert.equal("receipt" in result, false);
  state.items = [mine];
  state.source = { ...listing, author: mine.author };
  const own = await (await storeOps.get_owned_component.review(input, api)).run();
  assert.equal((own.source as PackInput).layers[0].sourcePack, undefined);
  assert.deepEqual(writes, []);
});

test("blocked and mismatched purchases cannot return layers", async () => {
  for (const blocked of [item, { ...purchased, receipt: { ...receipt, amount: 4 } }]) {
    const { api, reads } = studio([blocked]);
    await assert.rejects(storeOps.get_owned_component.review(input, api), /confirmed purchase/);
    assert.deepEqual(reads, ["catalog"]);
  }
  const { api, state } = studio([purchased]);
  state.source = { ...listing, price: 1 };
  await assert.rejects(
    (await storeOps.get_owned_component.review(input, api)).run(),
    /does not match/,
  );
});

test("publishing sends the reviewed draft layers and exact license as the signed-in creator", async () => {
  for (const price of [0, 3]) {
    const { api, state, writes } = studio();
    state.payments = price > 0;
    state.draft = { ...draft, listing: { ...listing, price } };
    state.response = { ...mine, price };
    const proposal = await storeOps.publish_listing.review({ handle, draftId, price }, api);
    assert.equal(writes.length, 0);
    assert.match(proposal.confirm, price ? /3 test CKB/ : /CC0/);
    assert.match(proposal.detail, /rights/);
    assert.ok(proposal.facts?.some(([key, value]) => key === "Draft author" && value === "@guest"));
    assert.ok(
      proposal.facts?.some(([key, value]) => key === "Public author" && value === "@radio"),
    );
    assert.ok("layers" in proposal);
    assert.deepEqual(proposal.layers, listing.layers);
    assert.deepEqual(proposal.previewStage, draft.scenario.stages[0]);
    const result = await proposal.run();
    assert.equal(result.id, id);
    assert.equal("sales" in result, false);
    assert.deepEqual(writes, [{ path: "catalog", body: { ...listing, price, author: "@radio" } }]);
  }
});

test("publication fails on a price mismatch, a changed layer, a license conflict or disabled payments", async () => {
  const { api, state, writes } = studio();
  const review = (price = 3) => storeOps.publish_listing.review({ handle, draftId, price }, api);
  await assert.rejects(review(0), /exact price/);
  for (const [extra, expected] of [
    [{ x: 2 }, /first scene/],
    [{ sourcePack: id }, /Purchased/],
  ] as const) {
    state.draft = {
      ...draft,
      listing: { ...listing, layers: [{ ...listing.layers[0], ...extra }] },
    };
    await assert.rejects(review(), expected);
  }
  state.draft = draft;
  state.payments = false;
  await assert.rejects(review(), /payments are off/);
  assert.equal(writes.length, 0);
});

test("visibility changes only the reviewed publication and keeps sales private", async () => {
  const { api, state, writes } = studio();
  const change = (listed: boolean) =>
    storeOps.set_listing_visibility.review({ ...input, listed }, api);
  await assert.rejects(change(false), /own publications/);
  for (const listed of [false, true]) {
    state.items = [{ ...mine, listed: !listed }];
    state.response = { ...mine, listed };
    const proposal = await change(listed);
    assert.equal(writes.length, Number(listed));
    const result = await proposal.run();
    assert.equal(result.listed, listed);
    assert.equal("sales" in result, false);
    assert.deepEqual(writes.at(-1), { path: `catalog/${id}/visibility`, body: { listed } });
  }
});

test("purchases require an exact amount and recheck availability and payment settings before sending", async () => {
  const { api, state, writes } = studio();
  const buy = () => storeOps.buy_component.review(order, api);
  for (const blocked of [
    { ...item, price: 4 },
    { ...item, price: 0 },
    { ...item, listed: false },
    mine,
    purchased,
    { ...item, receipt: { ...receipt, status: "held" as const } },
    { ...item, id: randomUUID() },
  ]) {
    state.items = [item];
    const proposal = await buy();
    state.items = [blocked];
    await assert.rejects(proposal.run());
    await assert.rejects(buy());
  }
  state.items = [item];
  const proposal = await buy();
  state.payments = false;
  await assert.rejects(proposal.run(), /payments are off/);
  await assert.rejects(buy(), /payments are off/);
  assert.deepEqual(writes, []);
});

test("a purchase sends only one approved ID and retries require the last cancelled hash", async () => {
  const { api, state, writes } = studio();
  state.response = {
    ...item,
    receipt: { ...receipt, status: "pending", invoice: null, payment: null },
  };
  const buy = (retryHash?: string) => storeOps.buy_component.review({ ...order, retryHash }, api);
  const proposal = await buy();
  assert.equal(writes.length, 0);
  assert.match(proposal.confirm, /3 test CKB/);
  assert.match(proposal.detail, /local Fiber/);
  assert.ok(JSON.stringify(proposal.facts).includes(id));
  const result = await proposal.run();
  assert.equal(result.owned, false);
  assert.doesNotMatch(JSON.stringify(result), /private-payment-key|layers/);
  assert.deepEqual(writes, [{ path: `catalog/${id}/buy`, body: {} }]);
  const retryHash = "0x" + "2".repeat(64);
  await assert.rejects(buy(retryHash), /cancelled/);
  state.items = [{ ...item, receipt: { ...receipt, hash: retryHash, status: "cancelled" } }];
  await assert.rejects(buy(), /cancelled/);
  await assert.rejects(buy(receipt.hash), /exact payment hash/);
  const retry = await buy(retryHash);
  assert.match(retry.title, /Retry/);
  await retry.run();
  assert.deepEqual(writes.at(1), { path: `catalog/${id}/buy`, body: { retryHash } });
});
