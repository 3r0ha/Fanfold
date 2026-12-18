import assert from "node:assert/strict";
import { test } from "node:test";
import { alertSettings } from "../shared/alerts.ts";
import { guestOps } from "../shared/assistGuest.ts";
import type { CallApi } from "../shared/assistOperation.ts";
import {
  defaultPage,
  type RequestInput,
  type Ticket,
} from "../shared/channel.ts";
import { masks } from "../shared/masks.ts";
import { examples } from "../shared/examples.ts";

const handle = "radio";
const revision = 7;
const selected = { handle, ticketId: crypto.randomUUID() };
const donation: RequestInput = {
  kind: "message",
  name: "Anonymous",
  amount: 8,
  message: "Great show!",
};
const sponsor: RequestInput = {
  kind: "sponsor",
  name: "Blue",
  amount: 5,
  message: "Private instructions",
  banner: { placement: "corner", asset: "a".repeat(64) },
  requireObs: true,
};
const stream: RequestInput = {
  ...donation,
  kind: "music",
  source: "https://radio.example.org/live.mp3?private=123",
};
const video: RequestInput = {
  ...donation,
  kind: "video",
  amount: 0,
  source: "https://youtu.be/M7lc1UVf-VE?t=5&tracking=123",
};
const proposal = (input: RequestInput) => ({ handle, revision, input });
const selection = { ...selected, amount: sponsor.amount };

function fixture(override: Partial<Ticket> = {}) {
  const page = defaultPage("Radio");
  for (const offer of page.offers)
    if (offer.kind === "video" || offer.kind === "mask") offer.amount = 0;
  const ticket: Ticket = {
    id: selected.ticketId,
    handle,
    input: sponsor,
    seconds: 15,
    status: "accepted",
    created: new Date().toISOString(),
    roomId: crypto.randomUUID(),
    roomStatus: "funding",
    deadline: Date.now() + 180_000,
    ...override,
  };
  const state = {
    channel: { handle, revision, page },
    payments: true,
    viewerPayer: "shared",
    ticket,
    rows: [ticket],
  };
  const posts: { path: string; body: unknown }[] = [];
  function respond(path: string, body?: unknown) {
    if (body === undefined) {
      if (path === "config")
        return { payments: state.payments, viewerPayer: state.viewerPayer };
      if (path === "channel/radio") return state.channel;
      if (path === "channel/radio/requests") return state.rows;
      if (path === `tickets/${selected.ticketId}`) return state.ticket;
    } else {
      posts.push({ path, body });
      if (path === "channel/radio/request") {
        const { id, input } = body as { id: string; input: RequestInput };
        const offer = page.offers.find((o) => o.kind === input.kind)!;
        return {
          id,
          input,
          handle,
          seconds: offer.seconds,
          status: "pending",
          created: ticket.created,
        };
      }
      if (path === `tickets/${selected.ticketId}/fund`)
        return { ...state.ticket, fundingRequested: true };
      if (path === `tickets/${selected.ticketId}/withdraw`)
        return {
          ...state.ticket,
          status: "withdrawn",
          roomId: undefined,
          roomStatus: undefined,
        };
    }
    assert.fail(`Unexpected call to ${path}`);
  }
  const api: CallApi = async <T>(path: string, body?: unknown) =>
    structuredClone(respond(path, body)) as T;
  return { state, page, api, posts };
}

test("all six offers can be quoted and submitted separately, with one exact browser POST", async () => {
  for (const op of Object.values(guestOps)) assert.equal(op.role, "guest");
  const inputs: RequestInput[] = [
    donation,
    { ...donation, kind: "challenge" },
    { ...donation, kind: "music", source: "drift" },
    stream,
    video,
    { ...donation, kind: "mask", source: masks[0].name, amount: 0 },
    { ...sponsor, banner: undefined, message: "Public ad" },
    sponsor,
  ];
  for (const input of inputs) {
    const { api, posts } = fixture();
    const draft = proposal(input);
    const quote = await guestOps.prepare_request.review(draft, api);
    const prepared = await quote.run();
    assert.equal(prepared.submitted, false);
    assert.equal(prepared.amount, input.amount);
    assert.equal(prepared.kind, input.kind);
    assert.doesNotMatch(
      JSON.stringify(prepared),
      /Private instructions|private=|tracking=/,
    );
    if (input === donation) {
      assert.equal(prepared.showAmount, true);
      assert.match(
        JSON.stringify(prepared.announcement),
        /Anonymous, 8 test C K B. Great show!/,
      );
      assert.match(JSON.stringify(quote.facts), /8 test CKB/);
    }
    const approval = await guestOps.send_request.review(draft, api);
    if (input === sponsor) {
      assert.equal(approval.image, `/api/media/${sponsor.banner!.asset}`);
      assert.match(JSON.stringify(approval.facts), /Private instructions/);
      assert.match(JSON.stringify(approval.facts), /OBS must report streaming/);
    }
    assert.equal(posts.length, 0);
    const result = await approval.run();
    assert.equal(result.status, "pending");
    assert.equal(result.fundingRequested, false);
    assert.equal(result.amount, input.amount);
    assert.doesNotMatch(
      JSON.stringify(result),
      /Private instructions|private=|tracking=/,
    );
    const expected =
      input === video
        ? { ...input, source: "https://youtu.be/M7lc1UVf-VE?start=5&end=20" }
        : input;
    assert.deepEqual(posts, [
      {
        path: "channel/radio/request",
        body: { id: result.ticketId, revision, input: expected },
      },
    ]);
    assert(!approval.next?.href.includes(String(result.ticketId)));
  }
  const { page, api } = fixture();
  page.alerts = { ...alertSettings(page), showAmount: false, voice: "off" };
  const hidden = await guestOps.prepare_request.review(proposal(donation), api);
  const quote = await hidden.run();
  assert.equal(quote.showAmount, false);
  assert.equal(quote.announcement, null);
  assert.equal(quote.amount, donation.amount);
  assert.match(JSON.stringify(hidden.facts), /Hidden/);
});

test("viewers see effect and card terms before submitting, and fund the agreed scenario only", async () => {
  const challenge = { ...donation, kind: "challenge" as const };
  const { api, page, state, posts } = fixture({
    input: challenge,
    requiredEffects: ["wheel"],
  });
  for (const offer of page.offers)
    if (offer.kind === "video" || offer.kind === "mask") offer.amount = 1;
  page.challenge = structuredClone(examples[4]);
  const mask = {
    ...donation,
    kind: "mask" as const,
    source: masks[0].name,
    amount: 1,
  };
  for (const [input, expected] of [
    [{ ...video, amount: 1 }, /YouTube playback is free/],
    [mask, /mask on a face for at least 75%/i],
    [challenge, /wheel for at least 75%/i],
  ] as const) {
    const quote = await guestOps.prepare_request.review(proposal(input), api);
    assert.match(String((await quote.run()).terms), expected);
    const submit = await guestOps.send_request.review(proposal(input), api);
    assert.match(JSON.stringify(submit.facts), expected);
  }
  delete page.challenge;
  const receipt = await guestOps.get_receipt.review(selected, api);
  assert.match(String((await receipt.run()).terms), /wheel for at least 75%/i);
  const approval = await guestOps.fund_request.review(
    { ...selected, amount: challenge.amount },
    api,
  );
  assert.match(JSON.stringify(approval.facts), /wheel for at least 75%/i);
  state.ticket.requiredEffects = ["mask"];
  await assert.rejects(approval.run, /changed/);
  assert.deepEqual(posts, []);
});

test("a viewer receipt shows a missed face mask even with full card visibility", async () => {
  const reading = {
    kind: "mask" as const,
    stageId: "show",
    requiredMs: 11250,
    observedMs: 11249,
  };
  const raw = { ...reading, actor: "private-actor" };
  const { api } = fixture({
    input: { ...donation, kind: "mask", source: masks[0].name, amount: 1 },
    roomStatus: "cancelled",
    report: { seconds: 15, observedMs: 15000, effects: [raw] },
  });
  const receipt = await guestOps.get_receipt.review(selected, api);
  const result = await receipt.run();
  assert.match(JSON.stringify(receipt.facts), /11249 ms shown/);
  assert.partialDeepStrictEqual(result.report, {
    browserPlayback: { effects: [reading] },
    threshold: { effectsMet: false, visibilityMet: true },
    settledTestCkb: 0,
  });
  assert.doesNotMatch(JSON.stringify(result), /private-actor/);
});

test("a stale page, wrong channel, paused intake, changed price or disabled payments cannot submit", async () => {
  for (const change of [
    ({ state }: ReturnType<typeof fixture>) => state.channel.revision++,
    ({ state }: ReturnType<typeof fixture>) => (state.channel.handle = "other"),
    ({ page }: ReturnType<typeof fixture>) => (page.paused = true),
    ({ page }: ReturnType<typeof fixture>) => (page.offers[0].amount = 9),
    ({ page }: ReturnType<typeof fixture>) => page.offers[0].seconds++,
    ({ state }: ReturnType<typeof fixture>) => (state.payments = false),
  ]) {
    const f = fixture();
    const approval = await guestOps.send_request.review(
      proposal(donation),
      f.api,
    );
    change(f);
    await assert.rejects(approval.run);
    assert.equal(f.posts.length, 0);
  }
});

test("invalid sources, placements and prices are refused without editing the requested terms", async () => {
  const { page, posts, api, state } = fixture();
  for (const input of [
    { ...sponsor, amount: 6 },
    { ...donation, amount: 0 },
    { ...video, amount: 1 },
    { ...video, source: video.source + "&end=21" },
    { ...donation, kind: "mask" as const, amount: 0, source: "No such mask" },
    { ...stream, source: "http://example.org/live" },
  ])
    await assert.rejects(async () =>
      guestOps.prepare_request.review(proposal(input), api),
    );
  page.bannerSlots = ["lower"];
  await assert.rejects(
    guestOps.send_request.review(proposal(sponsor), api),
    /position/,
  );
  page.offers[0].amount = 0;
  state.payments = false;
  await assert.rejects(
    guestOps.send_request.review(proposal(donation), api),
    /price/,
  );
  await guestOps.send_request.review(proposal({ ...donation, amount: 0 }), api);
  assert.equal(posts.length, 0);
});

test("the guest receipt explains and separates the operator’s banner check", async () => {
  const { api, state } = fixture({
    input: { ...sponsor, requireWitness: true },
  });
  const before = await guestOps.get_receipt.review(selected, api);
  assert.match(
    JSON.stringify(before.facts),
    /11.25s in the operator’s video feed/,
  );
  state.ticket.roomStatus = "cancelled";
  state.ticket.report = {
    seconds: 15,
    observedMs: 15000,
    streamMs: 12000,
    witnessMs: 11249,
  };
  const review = await guestOps.get_receipt.review(selected, api);
  const after = await review.run();
  assert.partialDeepStrictEqual(after, {
    requireWitness: true,
    report: {
      witnessMs: 11249,
      threshold: { requireWitness: true, witnessMet: false, streamMet: true },
    },
  });
  assert.match(JSON.stringify(review.facts), /11.249s/);
  assert.doesNotMatch(JSON.stringify(after), /Private instructions/);
});

test("history shares the reviewed list only, and one receipt can share verified playback evidence", async () => {
  const { api, state, posts } = fixture({
    roomStatus: "paid",
    fundingRequested: true,
    deadline: undefined,
    receipt: { amount: 5, hash: "paid-hash", status: "paid" },
    report: { seconds: 15, observedMs: 12000, streamMs: 11500 },
  });
  const history = await guestOps.my_requests.review({ handle }, api);
  state.rows.push({ ...state.ticket, id: crypto.randomUUID() });
  const shared = await history.run();
  assert.equal((shared.requests as unknown[]).length, 1);
  assert.doesNotMatch(JSON.stringify(shared), /Private instructions|paid-hash/);
  const receipt = await guestOps.get_receipt.review(selected, api);
  assert.equal(receipt.image, `/api/media/${sponsor.banner!.asset}`);
  const proof = await receipt.run();
  assert.deepEqual(proof.receipt, state.ticket.receipt);
  assert.match(JSON.stringify(proof.report), /"streamMet":true/);
  assert.doesNotMatch(JSON.stringify(proof), /Private instructions/);
  state.ticket.receipt!.amount = 4;
  const mismatch = await (
    await guestOps.get_receipt.review(selected, api)
  ).run();
  assert.equal(mismatch.settlement, "unverified");
  assert.equal(mismatch.receipt, null);
  assert.doesNotMatch(JSON.stringify(mismatch), /paid-hash/);
  state.ticket.input = stream;
  const audio = await (await guestOps.get_receipt.review(selected, api)).run();
  assert.equal(audio.audioHost, "radio.example.org");
  assert.doesNotMatch(JSON.stringify(audio), /live\.mp3|private=/);
  assert.equal(posts.length, 0);
});

test("receipt selection must match the browser ticket, channel and guest role", async () => {
  for (const patch of [
    { handle: "other" },
    { id: crypto.randomUUID() },
    { trial: true },
  ]) {
    const { api } = fixture(patch);
    await assert.rejects(guestOps.get_receipt.review(selected, api), /match/);
    await assert.rejects(guestOps.fund_request.review(selection, api), /match/);
    await assert.rejects(
      guestOps.withdraw_request.review(selected, api),
      /match/,
    );
  }
  const { api } = fixture({ handle: "other" });
  await assert.rejects(guestOps.my_requests.review({ handle }, api), /match/);
});

test("only the reviewed hold is requested, using the local ticket endpoint", async () => {
  const { api, posts } = fixture();
  const hold = await guestOps.fund_request.review(selection, api);
  assert.match(hold.confirm, /5 test CKB/);
  assert.equal(hold.image, `/api/media/${sponsor.banner!.asset}`);
  assert.equal(posts.length, 0);
  const result = await hold.run();
  assert.equal(result.fundingRequested, true);
  assert.doesNotMatch(JSON.stringify(result), /Private instructions/);
  assert.deepEqual(posts, [
    { path: `tickets/${selected.ticketId}/fund`, body: {} },
  ]);
});

test("external viewer and sponsor funding requests only an invoice and keeps it in the receipt", async () => {
  for (const input of [donation, sponsor]) {
    const { api, state, posts } = fixture({ input, externalPayer: true });
    state.viewerPayer = "external";
    const quote = await guestOps.prepare_request.review(proposal(input), api);
    const prepared = await quote.run();
    assert.equal(prepared.externalPayer, true);
    assert.match(
      String(prepared.paymentInstructions),
      /same private Fiber devnet/,
    );
    const send = await guestOps.send_request.review(proposal(input), api);
    assert.match(send.detail, /pay the invoice/);
    assert.equal((await send.run()).externalPayer, true);
    // The global mode may change after the channel accepts a ticket.
    state.viewerPayer = "shared";
    const order = { ...selected, amount: input.amount };
    const review = await guestOps.fund_request.review(order, api);
    assert.match(review.confirm, /invoice/);
    assert.match(review.detail, /separate node/);
    assert.doesNotMatch(review.detail, /shared test payer/);
    const result = await review.run();
    assert.equal(result.fundingRequested, true);
    assert.equal(result.externalPayer, true);
    assert.match(String(result.next), /receipt in the original browser/);
    assert.deepEqual(posts.slice(1), [
      { path: `tickets/${selected.ticketId}/fund`, body: {} },
    ]);
    state.ticket.fundingRequested = true;
    state.ticket.externalInvoice = {
      address: "private-invoice-address",
      hash: "private-open-hash",
    };
    const receipt = await guestOps.get_receipt.review(selected, api);
    const reading = await receipt.run();
    assert.equal(reading.receipt, null);
    assert.equal(reading.externalPayer, true);
    assert.match(String(reading.next), /My requests/);
    assert.ok(receipt.next?.href.startsWith("#p/radio"));
    // Even an extra invoice field on a list response must stay private.
    const history = await guestOps.my_requests.review({ handle }, api);
    assert.doesNotMatch(
      JSON.stringify([receipt, reading, history, await history.run()]),
      /private-|externalInvoice|Private instructions/,
    );
    await assert.rejects(guestOps.fund_request.review(order, api));
    state.ticket.roomStatus = "paid";
    state.ticket.receipt = {
      status: "paid",
      amount: input.amount,
      hash: "verified-hash",
    };
    const paid = await (await guestOps.get_receipt.review(selected, api)).run();
    assert.equal(paid.settlement, "paid");
    assert.deepEqual(paid.receipt, state.ticket.receipt);
    assert.equal(paid.next, undefined);
    assert.doesNotMatch(JSON.stringify(paid), /private-|externalInvoice/);
  }
});

test("external mode leaves free requests unchanged and a payer change invalidates a review", async () => {
  const { api, state, posts } = fixture();
  state.viewerPayer = "external";
  const free = await guestOps.prepare_request.review(proposal(video), api);
  assert.equal((await free.run()).externalPayer, undefined);
  const send = await guestOps.send_request.review(proposal(donation), api);
  state.viewerPayer = "shared";
  await assert.rejects(send.run, /payment method changed/);
  const hold = await guestOps.fund_request.review(selection, api);
  state.ticket.externalPayer = true;
  await assert.rejects(hold.run, /changed/);
  assert.deepEqual(posts, []);
});

test("do not fund a stale, busy, expired, disabled or mismatched hold", async () => {
  const patches: Partial<Ticket>[] = [
    { roomId: crypto.randomUUID() },
    { status: "rejected" },
    { stageBusy: true },
    { deadline: Date.now() - 1 },
    { fundingRequested: true },
    { input: { ...sponsor, amount: 6 } },
    { input: { ...sponsor, requireObs: undefined } },
    { roomStatus: "cancelled" },
  ];
  for (const patch of patches) {
    const { state, api, posts } = fixture();
    const review = await guestOps.fund_request.review(selection, api);
    Object.assign(state.ticket, patch);
    await assert.rejects(review.run);
    assert.equal(posts.length, 0);
  }
  const { state, api } = fixture();
  await assert.rejects(
    guestOps.fund_request.review({ ...selection, amount: 4 }, api),
    /amount/,
  );
  state.payments = false;
  await assert.rejects(guestOps.fund_request.review(selection, api), /offline/);
});

test("withdrawal is available before moderation or a hold, including when the stage is busy", async () => {
  const pending: Partial<Ticket> = {
    status: "pending",
    roomStatus: undefined,
    roomId: undefined,
    deadline: undefined,
  };
  for (const patch of [pending, { stageBusy: true as const }]) {
    const { api, posts } = fixture(patch);
    const review = await guestOps.withdraw_request.review(selected, api);
    assert.equal(posts.length, 0);
    assert.equal((await review.run()).status, "withdrawn");
    assert.deepEqual(posts, [
      { path: `tickets/${selected.ticketId}/withdraw`, body: {} },
    ]);
  }
  const { api, state, posts } = fixture();
  const review = await guestOps.withdraw_request.review(selected, api);
  state.ticket.fundingRequested = true;
  await assert.rejects(review.run);
  await assert.rejects(guestOps.withdraw_request.review(selected, api));
  assert.equal(posts.length, 0);
});
