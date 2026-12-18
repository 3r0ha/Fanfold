import assert from "node:assert/strict";
import { test } from "node:test";
import { partnerOps as ops } from "../shared/assistPartners.ts";
import type { CallApi } from "../shared/assistOperation.ts";
import type { Ticket } from "../shared/channel.ts";
import {
  BriefSchema,
  PartnerCommandSchema,
  ProfileSchema,
  type Campaign,
  type Creator,
  type Deal,
  type PartnerBoard,
  type PartnerCommand,
} from "../shared/partners.ts";

const sponsor = "acme",
  creator = "radio_luna";
const audience = {
  ages: ["25–34"],
  genders: ["Women"],
  regions: ["Europe"],
  interests: ["Gaming"],
};
const profile = ProfileSchema.parse({
  pitch: "Weekly tournament",
  category: "Gaming",
  language: "English",
  platform: "Twitch",
  url: "https://twitch.tv/radio_luna",
  listed: true,
  schedule: "Friday",
  audience: 50,
  targetAudience: audience,
});
const highlights = [
  {
    title: "League finals",
    url: "https://www.youtube.com/watch?v=abcdefghijk",
  },
  {
    title: "Last save",
    url: "https://clips.twitch.tv/SwiftCheerfulSlugExample",
  },
];

function setup(handle = sponsor) {
  const now = new Date().toISOString();
  const brief = BriefSchema.parse({
    brand: "Acme",
    title: "Winter finals",
    description: "Once during the break",
    category: "Gaming",
    language: "English",
    message: "Acme Replay",
    amount: 5,
    seconds: 10,
    slots: 2,
    requireObs: true,
    endsAt: new Date(Date.now() + 3600000).toISOString(),
    targetAudience: audience,
  });
  const card: Creator = {
    ...profile,
    handle: creator,
    name: "Luna",
    amount: 4,
    seconds: 10,
    placements: ["lower"],
    completed: 3,
    revision: 3,
  };
  const campaign: Campaign = {
    ...brief,
    id: crypto.randomUUID(),
    sponsor,
    createdAt: now,
    closed: false,
    remaining: 2,
  };
  const deal: Deal = {
    id: crypto.randomUUID(),
    campaignId: campaign.id,
    creator,
    sponsor,
    creatorProfile: card,
    revision: 1,
    status: "negotiating",
    offers: [{ by: creator, amount: 7, note: "PRIVATE", at: now }],
    updatedAt: now,
  };
  const board: PartnerBoard = {
    actor: handle,
    payments: true,
    externalPayer: false,
    creators: [card],
    profile: handle === creator ? structuredClone(profile) : null,
    profileRevision: handle === creator ? card.revision : 0,
    campaigns: [campaign],
    deals: [deal],
  };
  const writes: PartnerCommand[] = [];
  const api: CallApi = async <T>(path: string, body?: unknown) => {
    assert.equal(path, "partners");
    if (body === undefined) return structuredClone(board) as T;
    const cmd = PartnerCommandSchema.parse(body);
    writes.push(cmd);
    return {
      ...("id" in cmd && { id: cmd.id }),
      externalInvoice: "PRIVATE",
    } as T;
  };
  const decision = { handle, id: deal.id, revision: deal.revision };
  function prepare() {
    deal.status = "started";
    const ticket: Ticket = {
      id: deal.id,
      handle: creator,
      status: "accepted",
      created: now,
      roomId: crypto.randomUUID(),
      roomStatus: "funding",
      seconds: campaign.seconds,
      input: {
        kind: "sponsor",
        name: brief.brand,
        message: brief.message,
        amount: 7,
        requireObs: true,
      },
      deadline: Date.now() + 180000,
      externalPayer: true,
      externalInvoice: { address: "PRIVATE", hash: "PRIVATE" },
    };
    deal.ticket = ticket;
    return ticket;
  }
  return { api, board, writes, brief, campaign, card, deal, decision, prepare };
}

test("all marketplace reviews require the signed-in actor and allowlist shared fields", async () => {
  const { api, card, campaign, board, writes, decision } = setup();
  for (const op of Object.values(ops)) assert.equal(op.role, "owner");
  Object.assign(card, {
    analytics: { revenue: "PRIVATE" },
    accessToken: "PRIVATE",
  });
  board.creators.push({
    ...card,
    handle: "hidden",
    listed: false,
    pitch: "PRIVATE",
  });
  board.campaigns.push({
    ...campaign,
    id: crypto.randomUUID(),
    target: creator,
    title: "PRIVATE",
  });
  const browse = (view: string, options = {}) =>
    ops.browse_partnerships.review({ handle: sponsor, view, ...options }, api);
  const review = await browse("creators", {
    campaignId: campaign.id,
    query: "Gaming",
  });
  const creators = await review.run();
  assert.equal(creators.total, 1);
  assert.match(JSON.stringify(creators), /"score":100/);
  assert.doesNotMatch(JSON.stringify(creators), /PRIVATE/);
  const campaigns = await (await browse("campaigns")).run();
  assert.equal(campaigns.total, 1);
  assert.doesNotMatch(JSON.stringify(campaigns), /PRIVATE/);
  const deals = await (await browse("deals")).run();
  assert.doesNotMatch(JSON.stringify(deals), /PRIVATE/);
  const pending = await browse("deals");
  board.actor = "bystander";
  await assert.rejects(pending.run(), /Sign in/);
  await assert.rejects(
    ops.get_partnership.review({ handle: board.actor, id: decision.id }, api),
    /unavailable/,
  );
  assert.equal(writes.length, 0);
});

test("creator highlights show the reviewed clips and exclude extra provider data", async () => {
  const { api, board, card, writes } = setup(creator);
  const update = (items: unknown[]) =>
    ops.save_creator_profile.review(
      {
        handle: creator,
        revision: card.revision,
        profile: { ...profile, highlights: items },
      },
      api,
    );
  assert.throws(() => update([...highlights, ...highlights]));
  assert.throws(() =>
    update([{ title: "Link", url: "https://example.com/film" }]),
  );
  const empty = await update([]);
  assert.match(JSON.stringify(empty.facts), /None/);
  const save = await update([
    { ...highlights[0], url: "https://youtu.be/abcdefghijk?si=PRIVATE" },
    highlights[1],
  ]);
  assert.doesNotMatch(JSON.stringify(save.facts), /PRIVATE/);
  for (const clip of highlights) {
    assert.ok(JSON.stringify(save.facts).includes(clip.title));
    assert.ok(JSON.stringify(save.facts).includes(clip.url));
  }
  await save.run();
  assert.equal(writes[0].action, "profile");
  assert.deepEqual(writes[0].profile.highlights, highlights);
  card.highlights = highlights.map((clip) => ({
    ...clip,
    url: clip.url + (clip.url.includes("?") ? "&" : "?") + "tracking=PRIVATE",
    providerStats: "PRIVATE",
  }));
  board.actor = sponsor;
  const list = await ops.browse_partnerships.review(
    { handle: sponsor, view: "creators" },
    api,
  );
  const result = await list.run();
  assert.ok(Array.isArray(result.items));
  assert.equal(result.items[0].profileRevision, card.revision);
  assert.deepEqual(result.items[0].highlights, highlights);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
});

test("creator search ranks audience matches before paging and detects changed results", async () => {
  const { api, board, campaign, card } = setup();
  board.creators.unshift({
    ...card,
    handle: "unknown",
    targetAudience: { ages: [], genders: [], interests: [], regions: [] },
  });
  const review = () =>
    ops.browse_partnerships.review(
      {
        handle: sponsor,
        view: "creators",
        campaignId: campaign.id,
        limit: 1,
      },
      api,
    );
  const result = await (await review()).run();
  assert.equal(result.total, 2);
  assert.equal(result.nextOffset, 1);
  assert.ok(Array.isArray(result.items));
  assert.equal(result.items[0].handle, creator);
  const pending = await review();
  card.amount++;
  await assert.rejects(pending.run(), /changed/);
});

test("profile edits require the current revision, and unlisted applications confirm exactly what gets shared", async () => {
  const { api, board, campaign, writes } = setup(creator);
  board.deals = [];
  assert.ok(board.profile);
  board.profile.listed = false;
  const account = { handle: creator };
  const data = await (
    await ops.browse_partnerships.review({ ...account, view: "profile" }, api)
  ).run();
  assert.equal(data.profileRevision, 3);
  const save = (revision: number) =>
    ops.save_creator_profile.review(
      { ...account, revision, profile: board.profile },
      api,
    );
  await assert.rejects(save(2), /changed/);
  const update = await save(3);
  assert.equal(writes.length, 0);
  assert.deepEqual(await update.run(), { action: "profile" });
  const apply = (amount: number) =>
    ops.apply_campaign.review(
      {
        ...account,
        campaignId: campaign.id,
        amount,
        note: "PRIVATE",
      },
      api,
    );
  await assert.rejects(apply(0), /free/);
  const first = await apply(8);
  assert.match(first.detail, /unlisted/);
  board.profile.pitch = "Changed";
  await assert.rejects(first.run(), /changed/);
  const ready = await apply(8);
  const result = await ready.run();
  assert.equal(writes.length, 2);
  assert.equal(writes[1].action, "apply");
  assert.equal(writes[1].profileRevision, 3);
  assert.deepEqual(result, { action: "apply", id: writes[1].id });
  campaign.amount = 0;
  campaign.requireObs = false;
  await assert.rejects(apply(8), /free/);
  assert.ok(await apply(0));
});

test("brand publishes a public brief or a one-spot invitation and closes only its public campaign", async () => {
  const { api, brief, campaign, writes } = setup();
  const publish = (fields = {}) =>
    ops.publish_campaign.review(
      { handle: sponsor, brief: { ...brief, ...fields } },
      api,
    );
  assert.throws(() => publish({ target: creator }), /one spot/);
  await assert.rejects(publish({ target: "unknown", slots: 1 }), /listed/);
  await assert.rejects(
    publish({ endsAt: new Date().toISOString() }),
    /deadline/,
  );
  const planned = await publish();
  assert.equal(writes.length, 0);
  const open = await planned.run();
  assert.equal(planned.next?.href, "#partners/brief/" + open.id);
  const banner = { asset: "a".repeat(64), placement: "lower" };
  const invitation = await publish({ target: creator, slots: 1, banner });
  assert.equal(invitation.image, "/api/media/" + banner.asset);
  const direct = await invitation.run();
  assert.equal(invitation.next?.href, "#partners/deal/" + direct.id);
  const close = () =>
    ops.close_campaign.review({ handle: sponsor, id: campaign.id }, api);
  assert.deepEqual(await (await close()).run(), {
    action: "close",
    id: campaign.id,
  });
  campaign.target = creator;
  await assert.rejects(close(), /public/);
});

test("a private invitation uses an existing public campaign, one listed creator and the reviewed profile version", async () => {
  const { board, api, card, campaign, deal, writes } = setup();
  const invite = (extra = {}) =>
    ops.invite_creator.review(
      {
        handle: sponsor,
        campaignId: campaign.id,
        creator,
        profileRevision: 3,
        amount: 8,
        note: "PRIVATE",
        ...extra,
      },
      api,
    );
  await assert.rejects(invite(), /already/);
  deal.creator = "another_creator";
  await assert.rejects(invite({ amount: 0 }), /free/);
  await assert.rejects(invite({ profileRevision: 2 }), /changed/);
  card.listed = false;
  await assert.rejects(invite(), /listed/);
  card.listed = true;
  campaign.target = creator;
  await assert.rejects(invite(), /public/);
  delete campaign.target;
  campaign.remaining = 0;
  await assert.rejects(invite(), /full/);
  campaign.remaining = 1;
  campaign.banner = { asset: "c".repeat(64), placement: "corner" };
  await assert.rejects(invite(), /placement/);
  campaign.banner.placement = "lower";
  board.actor = "other_brand";
  await assert.rejects(invite({ handle: board.actor }), /own/);
  board.actor = sponsor;
  const stale = await invite();
  card.revision++;
  await assert.rejects(stale.run(), /changed/);
  const current = await invite({ profileRevision: 4 });
  assert.equal(writes.length, 0);
  assert.match(JSON.stringify(current.facts), /PRIVATE/);
  const result = await current.run();
  assert.equal(writes[0].action, "invite");
  assert.notEqual(writes[0].id, campaign.id);
  assert.deepEqual(result, { action: "invite", id: writes[0].id });
  assert.equal(current.next?.href, "#partners/deal/" + writes[0].id);
  assert.deepEqual(writes[0], {
    action: "invite",
    actor: sponsor,
    creator,
    profileRevision: 4,
    amount: 8,
    id: writes[0].id,
    campaignId: campaign.id,
    note: "PRIVATE",
  });
  campaign.amount = 0;
  campaign.requireObs = false;
  await assert.rejects(invite({ profileRevision: 4 }), /free/);
  assert.ok(await invite({ profileRevision: 4, amount: 0 }));
});

test("only the opposite party may change or accept a paid offer and only reviewed terms can be sent", async () => {
  const { api, board, campaign, writes, deal, decision } = setup();
  const counter = (amount: number) =>
    ops.counter_offer.review({ ...decision, amount, note: "PRIVATE" }, api);
  const respond = (action: string) =>
    ops.respond_to_offer.review({ ...decision, action }, api);
  await assert.rejects(counter(7), /different/);
  await assert.rejects(respond("withdraw"), /turn/);
  const offer = await counter(6);
  deal.revision++;
  await assert.rejects(offer.run(), /changed/);
  deal.revision--;
  const accept = await respond("accept");
  deal.offers[0].note = "Different terms";
  await assert.rejects(accept.run(), /changed/);
  assert.equal(writes.length, 0);
  const result = await (await counter(9)).run();
  assert.deepEqual(result, { action: "counter", id: deal.id });
  assert.deepEqual(writes[0], {
    action: "counter",
    actor: sponsor,
    id: deal.id,
    revision: 1,
    amount: 9,
    note: "PRIVATE",
  });
  await (await respond("accept")).run();
  await (await respond("decline")).run();
  deal.offers[0].by = sponsor;
  await assert.rejects(respond("accept"), /turn/);
  await (await respond("withdraw")).run();
  deal.offers[0].by = creator;
  board.payments = false;
  await assert.rejects(respond("accept"), /payments/);
  board.payments = true;
  deal.offers = Array.from({ length: 12 }, () => deal.offers[0]);
  await assert.rejects(counter(10), /different/);
  campaign.remaining = 0;
  await assert.rejects(respond("accept"), /full/);
});

test("creator prepares the booking, sponsor confirms the exact amount, and no open invoice crosses MCP", async () => {
  const { api, board, writes, deal, decision, prepare } = setup();
  const manage = (action: string, amount?: number) =>
    ops.manage_booking.review(
      { ...decision, handle: board.actor, action, amount },
      api,
    );
  deal.status = "booked";
  await assert.rejects(manage("prepare"), /creator/);
  await (await manage("cancel")).run();
  board.actor = creator;
  deal.sponsorReadyUntil = new Date(Date.now() + 180000).toISOString();
  const ready = await manage("prepare");
  assert.equal(ready.next?.href, "#host");
  await ready.run();
  assert.equal(writes[1].action, "prepare");
  assert.equal(writes[1].expectedReadyUntil, deal.sponsorReadyUntil);
  const ticket = prepare();
  await assert.rejects(manage("fund", 7), /sponsor/);
  board.actor = sponsor;
  assert.throws(() => manage("fund"), /amount/);
  await assert.rejects(manage("fund", 6), /agreed/);
  const invoice = await manage("fund", 7);
  assert.equal(invoice.confirm, "Request invoice");
  delete ticket.externalPayer;
  await assert.rejects(invoice.run(), /changed/);
  const hold = await manage("fund", 7);
  assert.equal(hold.confirm, "Request hold");
  const release = await manage("release");
  await release.run();
  const result = await hold.run();
  assert.deepEqual(result, { action: "fund", id: deal.id });
  assert.deepEqual(writes.at(-1), {
    action: "fund",
    actor: sponsor,
    id: deal.id,
    revision: 1,
  });
  ticket.fundingRequested = true;
  await assert.rejects(manage("release"), /funding/);
  await assert.rejects(manage("fund", 7), /funding/);
  const inspect = async () =>
    (
      await ops.get_partnership.review(
        { handle: board.actor, id: deal.id },
        api,
      )
    ).run();
  assert.doesNotMatch(JSON.stringify(await inspect()), /PRIVATE/);
  ticket.roomStatus = "paid";
  ticket.receipt = { status: "paid", amount: 7, hash: "confirmed-hash" };
  assert.match(JSON.stringify(await inspect()), /confirmed-hash/);
  board.actor = creator;
  assert.doesNotMatch(
    JSON.stringify(await inspect()),
    /PRIVATE|confirmed-hash/,
  );
  ticket.id = crypto.randomUUID();
  await assert.rejects(inspect(), /changed/);
});

test("first application creates only an unlisted profile with the reviewed rates, times and exclusions", async () => {
  const { api, board, campaign, writes } = setup(creator);
  board.deals = [];
  board.profile = null;
  board.profileRevision = 0;
  const initialProfile = {
    ...profile,
    listed: false,
    availability: [new Date(Date.now() + 300000).toISOString()],
    rateCard: [{ format: "Lower strip", amount: 8, seconds: 15 }],
    excludedCategories: ["Crypto"],
  };
  const submit = (p = initialProfile) =>
    ops.apply_campaign.review(
      {
        handle: creator,
        campaignId: campaign.id,
        initialProfile: p,
        amount: 9,
      },
      api,
    );
  assert.throws(() => submit({ ...initialProfile, listed: true }), /unlisted/);
  campaign.brandCategory = "crypto";
  await assert.rejects(submit(), /excludes/);
  campaign.brandCategory = "Gaming";
  const first = await submit();
  assert.match(first.confirm, /Create profile/);
  for (const value of ["Lower strip", initialProfile.availability[0], "Crypto"])
    assert.ok(JSON.stringify(first.facts).includes(value));
  board.profile = profile;
  await assert.rejects(first.run(), /first time/);
  board.profile = null;
  const result = await (await submit()).run();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].action, "apply");
  assert.equal(writes[0].profileRevision, 0);
  assert.deepEqual(writes[0].initialProfile, initialProfile);
  assert.deepEqual(result, { action: "apply", id: writes[0].id });
});

test("discussion and scheduling use current revisions, keep messages private and require the other party to confirm", async () => {
  const { api, board, campaign, deal, decision, writes } = setup();
  const at = new Date(Date.now() + 600000).toISOString();
  const current = () => ({
    ...decision,
    handle: board.actor,
    revision: deal.revision,
  });
  const discuss = (note: string) =>
    ops.discuss_partnership.review({ ...current(), note }, api);
  const propose = (time = at) =>
    ops.schedule_partnership.review({ ...current(), at: time }, api);
  const confirm = () => ops.confirm_partnership_time.review(current(), api);
  assert.throws(() => discuss(" "));
  assert.throws(() => discuss("x".repeat(321)));
  await assert.rejects(propose(campaign.endsAt), /future/);
  await assert.rejects(propose(new Date().toISOString()), /future/);
  await assert.rejects(confirm(), /other party/);
  const send = await discuss("PRIVATE message for creator");
  assert.match(JSON.stringify(send.facts), /PRIVATE message for creator/);
  assert.deepEqual(await send.run(), { action: "discuss", id: deal.id });
  assert.equal(writes[0].action, "discuss");
  assert.equal(writes[0].note, "PRIVATE message for creator");
  deal.messages = [{ by: sponsor, at, note: writes[0].note }];
  deal.revision++;
  await (await propose()).run();
  deal.proposedTime = { by: sponsor, at };
  deal.revision++;
  await assert.rejects(confirm(), /other party/);
  board.actor = creator;
  const pending = await confirm();
  assert.ok(JSON.stringify(pending.facts).includes(at));
  deal.proposedTime.at = new Date(Date.now() + 800000).toISOString();
  await assert.rejects(pending.run(), /changed/);
  deal.proposedTime.at = at;
  deal.status = "booked";
  const approved = await confirm();
  await approved.run();
  assert.deepEqual(writes[2], {
    action: "confirmTime",
    actor: creator,
    id: deal.id,
    revision: deal.revision,
  });
  deal.scheduledAt = at;
  const info = await (
    await ops.get_partnership.review({ handle: creator, id: deal.id }, api)
  ).run();
  assert.equal(info.messageCount, 1);
  assert.equal(info.scheduledAt, at);
  assert.deepEqual(info.proposedTime, { by: sponsor, at });
  assert.doesNotMatch(JSON.stringify(info), /PRIVATE/);
  const list = await (
    await ops.browse_partnerships.review(
      { handle: creator, view: "deals" },
      api,
    )
  ).run();
  assert.doesNotMatch(JSON.stringify(list), /PRIVATE/);
  const prep = await ops.manage_booking.review(
    { ...current(), action: "prepare" },
    api,
  );
  assert.equal(prep.next?.href, "#host");
  deal.messages = Array.from({ length: 80 }, () => ({
    by: sponsor,
    at,
    note: "PRIVATE",
  }));
  await assert.rejects(discuss("Done"), /80/);
  deal.status = "started";
  await assert.rejects(propose(), /negotiation/);
  await assert.rejects(confirm(), /negotiation/);
  await assert.rejects(discuss("Done"), /negotiation/);
});

test("only the recipient can decline a proposed time without cancelling an existing booking", async () => {
  const { api, deal, decision, writes } = setup(creator);
  const decline = () => ops.decline_partnership_time.review(decision, api);
  const at = new Date(Date.now() + 600000).toISOString();
  await assert.rejects(decline(), /other party/);
  deal.proposedTime = { by: creator, at };
  await assert.rejects(decline(), /other party/);
  deal.proposedTime.by = sponsor;
  const pending = await decline();
  deal.proposedTime.at = new Date(Date.now() + 900000).toISOString();
  await assert.rejects(pending.run(), /changed/);
  deal.status = "booked";
  deal.scheduledAt = at;
  const review = await decline();
  assert.match(review.detail, /agreed time stay in place/);
  for (const time of [at, deal.proposedTime.at])
    assert.ok(JSON.stringify(review.facts).includes(time));
  assert.deepEqual(await review.run(), { action: "declineTime", id: deal.id });
  assert.deepEqual(writes, [
    {
      action: "declineTime",
      actor: creator,
      id: deal.id,
      revision: deal.revision,
    },
  ]);
  deal.status = "started";
  await assert.rejects(decline(), /negotiation/);
});

test("either party can withdraw their own pending time, even if it passed, without changing the price or agreed time", async () => {
  for (const handle of [sponsor, creator]) {
    const { api, deal, campaign, decision, writes } = setup(handle);
    const withdraw = () => ops.withdraw_partnership_time.review(decision, api);
    const at = new Date(Date.now() - 60000).toISOString();
    await assert.rejects(withdraw(), /you proposed/);
    deal.proposedTime = { by: handle === sponsor ? creator : sponsor, at };
    await assert.rejects(withdraw(), /you proposed/);
    deal.proposedTime.by = handle;
    const pending = await withdraw();
    deal.revision++;
    await assert.rejects(pending.run(), /changed/);
    decision.revision = deal.revision;
    if (handle === sponsor) deal.status = "booked";
    deal.scheduledAt = new Date(Date.now() + 600000).toISOString();
    const review = await withdraw();
    assert.match(review.detail, /price and any previously agreed time/);
    for (const value of [at, deal.scheduledAt, "7 test CKB"])
      assert.ok(JSON.stringify(review.facts).includes(value));
    assert.deepEqual(await review.run(), {
      action: "withdrawTime",
      id: deal.id,
    });
    assert.deepEqual(writes, [
      {
        action: "withdrawTime",
        actor: handle,
        id: deal.id,
        revision: deal.revision,
      },
    ]);
    deal.status = "started";
    await assert.rejects(withdraw(), /negotiation/);
    deal.status = "booked";
    campaign.endsAt = new Date(Date.now() - 1).toISOString();
    await assert.rejects(withdraw(), /negotiation/);
  }
});

test("readiness requires the sponsor, a current paid booking, agreed terms and the active Fiber network", async () => {
  const { api, board, campaign, deal, decision, writes } = setup();
  const signal = (ready: unknown = true) =>
    ops.set_sponsor_readiness.review(
      { ...decision, handle: board.actor, ready },
      api,
    );
  assert.throws(() => ops.set_sponsor_readiness.review(decision, api));
  assert.throws(() => signal("true"));
  await assert.rejects(signal(), /active paid booking/);
  deal.status = "booked";
  board.actor = creator;
  await assert.rejects(signal(), /Only the sponsor/);
  await assert.rejects(signal(false), /Only the sponsor/);
  board.actor = sponsor;
  campaign.amount = 0;
  deal.offers[0].amount = 0;
  await assert.rejects(signal(), /active paid booking/);
  campaign.amount = 5;
  deal.offers[0].amount = 7;
  deal.proposedTime = {
    by: creator,
    at: new Date(Date.now() + 600000).toISOString(),
  };
  await assert.rejects(signal(), /proposed time/);
  delete deal.proposedTime;
  board.payments = false;
  await assert.rejects(signal(), /payments are off/);
  board.payments = true;
  campaign.fiberNetwork = "pudge";
  await assert.rejects(signal(), /another Fiber network/);
  board.fiberNetwork = "pudge";
  const pending = await signal();
  deal.revision++;
  await assert.rejects(pending.run(), /changed/);
  decision.revision = deal.revision;
  const review = await signal();
  assert.match(review.detail, /5 minutes/);
  assert.match(review.detail, /separate approval/);
  assert.deepEqual(await review.run(), { action: "readiness", id: deal.id });
  deal.sponsorReadyUntil = new Date(Date.now() + 300000).toISOString();
  deal.revision++;
  decision.revision = deal.revision;
  board.payments = false;
  delete board.fiberNetwork;
  const withdraw = await signal(false);
  assert.match(withdraw.confirm, /Withdraw/);
  await withdraw.run();
  assert.deepEqual(writes, [
    {
      action: "readiness",
      actor: sponsor,
      id: deal.id,
      revision: 2,
      ready: true,
    },
    {
      action: "readiness",
      actor: sponsor,
      id: deal.id,
      revision: 3,
      ready: false,
    },
  ]);
  board.payments = true;
  board.fiberNetwork = "pudge";
  campaign.endsAt = new Date(Date.now() - 1).toISOString();
  await assert.rejects(signal(), /active paid booking/);
});

test("deal reads show personal unread counts and current readiness without exposing messages or marking them read", async () => {
  const { api, deal, board, writes, decision } = setup(creator);
  const get = () =>
    ops.get_partnership.review({ handle: creator, id: deal.id }, api);
  const browse = () =>
    ops.browse_partnerships.review({ handle: creator, view: "deals" }, api);
  assert.equal((await (await get()).run()).unreadMessages, 0);
  deal.status = "booked";
  deal.messages = [creator, sponsor].map((by) => ({
    by,
    note: "PRIVATE",
    at: deal.updatedAt,
  }));
  deal.unreadMessages = 1;
  deal.sponsorReadyUntil = new Date(Date.now() + 240000).toISOString();
  const listReview = await browse();
  assert.equal(listReview.next?.href, "#partners/deals");
  const list = await listReview.run();
  assert.ok(Array.isArray(list.items));
  for (const result of [list.items[0], await (await get()).run()]) {
    assert.equal(result.messageCount, 2);
    assert.equal(result.unreadMessages, 1);
    assert.equal(result.sponsorReadyUntil, deal.sponsorReadyUntil);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  }
  board.payments = false;
  assert.equal((await (await get()).run()).sponsorReadyUntil, undefined);
  board.payments = true;
  board.fiberNetwork = "pudge";
  assert.doesNotMatch(
    JSON.stringify(await (await browse()).run()),
    /sponsorReadyUntil/,
  );
  delete board.fiberNetwork;
  const pending = await get();
  const prepare = await ops.manage_booking.review(
    { ...decision, action: "prepare" },
    api,
  );
  assert.ok(JSON.stringify(prepare.facts).includes(deal.sponsorReadyUntil));
  deal.sponsorReadyUntil = new Date(Date.now() - 1).toISOString();
  await assert.rejects(pending.run(), /changed/);
  await assert.rejects(prepare.run(), /changed/);
  assert.equal(
    Object.hasOwn(await (await get()).run(), "sponsorReadyUntil"),
    false,
  );
  const pendingList = await browse();
  deal.unreadMessages = 0;
  await assert.rejects(pendingList.run(), /changed/);
  assert.equal(writes.length, 0);
});

test("repeat shares a fresh brief only after review, preserves private targeting and never copies a QR", async () => {
  const { api, board, campaign, brief, writes } = setup();
  const endsAt = new Date(Date.now() + 7200000).toISOString();
  const copy = (mode?: string) =>
    ops.repeat_campaign.review(
      {
        handle: board.actor,
        campaignId: campaign.id,
        endsAt,
        amount: 9,
        mode,
      },
      api,
    );
  board.actor = creator;
  await assert.rejects(copy(), /own/);
  board.actor = sponsor;
  campaign.closed = true;
  campaign.clicks = 5;
  const stale = await copy();
  campaign.title = "Updated campaign";
  await assert.rejects(stale.run(), /changed/);
  const result = await (await copy()).run();
  assert.deepEqual(result, {
    published: false,
    brief: { ...brief, title: campaign.title, amount: 9, endsAt },
  });
  assert.equal(writes.length, 0);
  const next = await (await copy("publish")).run();
  assert.equal(writes[0].action, "publish");
  assert.notEqual(writes[0].id, campaign.id);
  assert.equal(next.publicPath, "/#partners/brief/" + writes[0].id);
  campaign.target = creator;
  campaign.slots = 1;
  await assert.rejects(copy(), /private/i);
  const privateCopy = await (await copy("publish")).run();
  assert.equal(writes[1].action, "publish");
  assert.equal(writes[1].brief.target, creator);
  assert.ok(!Object.hasOwn(privateCopy, "publicPath"));
  delete campaign.target;
  campaign.banner = { asset: "d".repeat(64), placement: "lower" };
  campaign.message = "PRIVATE banner note";
  assert.doesNotMatch(JSON.stringify(await (await copy()).run()), /PRIVATE/);
  campaign.destination = "https://acme.example/promo";
  await assert.rejects(copy(), /QR/);
  await assert.rejects(copy("publish"), /QR/);
  assert.equal(writes.length, 2);
});

test("rebooking a closed deal shares only an editor link by default and privately invites one creator at the last quote after approval", async () => {
  const { api, board, campaign, deal, writes, brief, prepare } = setup();
  const endsAt = new Date(Date.now() + 7200000).toISOString();
  const repeat = (extra = {}) =>
    ops.repeat_campaign.review(
      {
        handle: board.actor,
        dealId: deal.id,
        revision: deal.revision,
        endsAt,
        ...extra,
      },
      api,
    );
  const publish = () => repeat({ mode: "publish" });
  assert.throws(() => repeat({ campaignId: campaign.id }));
  assert.throws(() => repeat({ revision: undefined }));
  assert.throws(() => repeat({ amount: 0 }));
  assert.throws(() => repeat({ slots: 2 }));
  await assert.rejects(publish(), /closed deal/);
  const ticket = prepare();
  await assert.rejects(publish(), /closed deal/);
  ticket.roomStatus = "cancelled";
  deal.messages = [{ by: creator, note: "PRIVATE", at: deal.updatedAt }];
  deal.scheduledAt = deal.updatedAt;
  board.actor = creator;
  await assert.rejects(publish(), /own closed deal/);
  board.actor = sponsor;
  const draft = await repeat();
  const editorPath = `#partners/rebook/${deal.id}`;
  assert.equal(draft.next?.href, editorPath);
  assert.deepEqual(await draft.run(), { published: false, editorPath });
  const review = await publish();
  assert.equal(writes.length, 0);
  assert.equal(review.confirm, "Send invitation");
  const result = await review.run();
  const [submitted] = writes;
  assert.equal(submitted.action, "publish");
  assert.notEqual(submitted.id, campaign.id);
  assert.notEqual(submitted.id, deal.id);
  for (const value of [endsAt, `@${creator} only`, "7 test CKB", submitted.id])
    assert.ok(JSON.stringify(review.facts).includes(value));
  assert.equal(review.next?.href, `#partners/deal/${submitted.id}`);
  assert.deepEqual(result, { action: "publish", id: submitted.id });
  assert.deepEqual(submitted, {
    action: "publish",
    actor: sponsor,
    id: submitted.id,
    expectedNetwork: "devnet",
    brief: { ...brief, target: creator, amount: 7, slots: 1, endsAt },
  });
  assert.doesNotMatch(JSON.stringify([review, submitted]), /PRIVATE/);
});

test("a repeat invitation refuses stale terms, unsupported conditions and QR reuse instead of changing the offer", async () => {
  const { api, board, campaign, deal, writes, card } = setup();
  deal.status = "declined";
  const endsAt = new Date(Date.now() + 7200000).toISOString();
  const repeat = (mode = "publish") =>
    ops.repeat_campaign.review(
      {
        handle: sponsor,
        dealId: deal.id,
        revision: deal.revision,
        endsAt,
        mode,
      },
      api,
    );
  const stale = await repeat();
  deal.revision++;
  await assert.rejects(stale.run(), /changed/);
  const repriced = await repeat();
  deal.offers[0].amount++;
  await assert.rejects(repriced.run(), /changed/);
  const changedProfile = await repeat();
  card.revision++;
  await assert.rejects(changedProfile.run(), /changed/);
  card.listed = false;
  await assert.rejects(repeat(), /listed creator/);
  card.listed = true;
  card.paidEligible = false;
  await assert.rejects(repeat(), /paid invitations/);
  card.paidEligible = true;
  const offline = await repeat();
  board.payments = false;
  await assert.rejects(offline.run(), /payments are off/);
  board.payments = true;
  campaign.fiberNetwork = "pudge";
  await assert.rejects(repeat(), /another Fiber network/);
  board.fiberNetwork = "pudge";
  campaign.banner = { asset: "c".repeat(64), placement: "lower" };
  campaign.message = "PRIVATE banner note";
  campaign.destination = "https://acme.example/old";
  await assert.rejects(repeat(), /QR/);
  const draft = await repeat("draft");
  assert.match(draft.detail, /QR/);
  assert.doesNotMatch(JSON.stringify(await draft.run()), /acme|PRIVATE/);
  delete campaign.destination;
  campaign.requireWitness = true;
  await assert.rejects(repeat(), /verification/);
  board.witnessEnabled = true;
  await assert.rejects(repeat(), /verification/);
  card.witnessReady = true;
  const switched = await repeat();
  delete board.fiberNetwork;
  await assert.rejects(switched.run(), /another Fiber network/);
  board.fiberNetwork = "pudge";
  assert.equal(writes.length, 0);
  await (await repeat()).run();
  assert.equal(writes[0].action, "publish");
  assert.equal(writes[0].expectedNetwork, "pudge");
  assert.equal(writes[0].brief.requireWitness, true);
  assert.equal(writes[0].brief.requireObs, true);
  assert.equal(writes[0].brief.message, "");
  assert.equal(writes[0].brief.amount, 8);
});

test("public links, sponsor counts and witness evidence are scoped to the reviewed account and exact spot", async () => {
  const { api, board, card, campaign, deal, brief, writes, prepare } = setup();
  const banner = { asset: "d".repeat(64), placement: "lower" } as const;
  const destination = "https://acme.example/promo";
  const publish = () =>
    ops.publish_campaign.review(
      { handle: sponsor, brief: { ...brief, banner, requireWitness: true } },
      api,
    );
  await assert.rejects(publish(), /verification/);
  board.witnessEnabled = true;
  const plan = await publish();
  assert.match(JSON.stringify(plan.facts), /75%/);
  campaign.requireWitness = true;
  campaign.banner = banner;
  campaign.destination = destination;
  campaign.clicks = 6;
  await assert.rejects(plan.run(), /QR/);
  const details = async () =>
    (
      await ops.get_partnership.review(
        { handle: board.actor, id: deal.id },
        api,
      )
    ).run();
  const publicList = async () =>
    (
      await ops.browse_partnerships.review(
        { handle: board.actor, view: "campaigns" },
        api,
      )
    ).run();
  const sponsorView = await publicList();
  assert.ok(Array.isArray(sponsorView.items));
  assert.equal(
    sponsorView.items[0].publicPath,
    "/#partners/brief/" + campaign.id,
  );
  assert.equal(sponsorView.items[0].destination, destination);
  assert.deepEqual(sponsorView.items[0].banner, banner);
  assert.equal(sponsorView.items[0].clicks, 6);
  assert.match(JSON.stringify(await details()), /"clicks":6/);
  board.actor = creator;
  assert.doesNotMatch(JSON.stringify(await publicList()), /clicks/);
  assert.doesNotMatch(JSON.stringify(await details()), /clicks/);
  deal.status = "booked";
  const ready = () =>
    ops.manage_booking.review(
      {
        handle: creator,
        id: deal.id,
        revision: deal.revision,
        action: "prepare",
      },
      api,
    );
  await assert.rejects(ready(), /verification/);
  board.witnessReady = true;
  assert.ok(await ready());
  board.actor = sponsor;
  const apply = () =>
    ops.invite_creator.review(
      {
        handle: sponsor,
        campaignId: campaign.id,
        creator,
        profileRevision: card.revision,
        amount: 6,
      },
      api,
    );
  await assert.rejects(apply(), /verification/);
  const ticket = prepare();
  ticket.input.banner = banner;
  await assert.rejects(details(), /changed/);
  ticket.input.requireWitness = true;
  assert.match(JSON.stringify(await details()), /"witnessMet":null/);
  ticket.report = {
    seconds: 10,
    observedMs: 10000,
    streamMs: 10000,
    witnessMs: 7499,
  };
  assert.match(JSON.stringify(await details()), /"witnessMet":false/);
  ticket.report.witnessMs = 7500;
  assert.match(JSON.stringify(await details()), /"witnessMet":true/);
  assert.equal(writes.length, 0);
});

function witnessBooking() {
  const state = setup(creator);
  const { api, board, campaign, deal, decision, prepare } = state;
  board.witnessReady = true;
  campaign.requireWitness = true;
  campaign.banner = { asset: "c".repeat(64), placement: "lower" };
  campaign.message = "PRIVATE banner note";
  deal.status = "booked";
  const detail = () =>
    ops.get_partnership.review({ handle: board.actor, id: deal.id }, api);
  const list = (view = "deals") =>
    ops.browse_partnerships.review({ handle: board.actor, view }, api);
  const manage = (action: "prepare" | "fund") =>
    ops.manage_booking.review(
      {
        ...decision,
        handle: board.actor,
        action,
        ...(action === "fund" && { amount: 7 }),
      },
      api,
    );
  const start = () => {
    const ticket = prepare();
    ticket.input.banner = campaign.banner;
    ticket.input.message = campaign.message;
    ticket.input.requireWitness = true;
    return ticket;
  };
  return { ...state, detail, list, manage, start };
}

test("operator frame status is private to active verified bookings and cannot be inferred from configuration", async () => {
  const { board, campaign, deal, detail, list, writes } = witnessBooking();
  assert.equal((await (await detail()).run()).witnessFeed, undefined);
  for (const handle of [creator, sponsor]) {
    board.actor = handle;
    for (const feed of [
      "recent",
      "stale",
      "missing",
      "unknown",
      "disabled",
    ] as const) {
      deal.witnessFeed = feed;
      const read = await detail();
      const shared = await read.run();
      assert.equal(shared.witnessFeed, feed);
      assert.ok(
        read.facts?.some(
          ([key, text]) =>
            key === "Operator video" && text === shared.witnessAdvice,
        ),
      );
      const page = await (await list()).run();
      assert.ok(Array.isArray(page.items));
      assert.equal(page.items[0].witnessFeed, feed);
      assert.equal(page.items[0].review, undefined);
      assert.doesNotMatch(JSON.stringify([page, shared]), /PRIVATE/);
    }
    for (const view of ["creators", "campaigns", "profile"])
      assert.doesNotMatch(
        JSON.stringify(await (await list(view)).run()),
        /witnessFeed|witnessAdvice/,
      );
  }
  const old = await list();
  deal.witnessFeed = "recent";
  await assert.rejects(old.run(), /changed/);
  campaign.requireWitness = false;
  assert.equal((await (await detail()).run()).witnessFeed, undefined);
  campaign.requireWitness = true;
  deal.status = "negotiating";
  assert.equal((await (await detail()).run()).witnessAdvice, undefined);
  assert.equal(writes.length, 0);
});

test("preparation and funding reviews show the current operator warning without authorizing any action", async () => {
  const { board, deal, detail, manage, start, writes } = witnessBooking();
  deal.witnessFeed = "recent";
  const review = await manage("prepare");
  assert.match(JSON.stringify(review.facts), /cannot confirm a live broadcast/);
  const read = await detail();
  deal.witnessFeed = "missing";
  await assert.rejects(read.run(), /changed/);
  await assert.rejects(review.run(), /changed/);
  assert.match(JSON.stringify((await manage("prepare")).facts), /No frame/);
  start();
  board.actor = sponsor;
  deal.witnessFeed = "stale";
  const funding = await manage("fund");
  assert.match(JSON.stringify(funding.facts), /check the feed/);
  deal.witnessFeed = "unknown";
  await assert.rejects(funding.run(), /changed/);
  assert.match(
    JSON.stringify((await manage("fund")).facts),
    /status is unavailable/,
  );
  assert.equal(writes.length, 0);
});

test("the campaign owner can share totals on the first unfiltered deal page only", async () => {
  const { board, campaign, api, start } = witnessBooking();
  const ticket = start();
  ticket.roomStatus = "cancelled";
  ticket.report = {
    seconds: 10,
    observedMs: 10000,
    streamMs: 9800,
    witnessMs: 7499,
  };
  const overview = (params = {}) =>
    ops.browse_partnerships.review(
      {
        handle: board.actor,
        view: "deals",
        campaignId: campaign.id,
        ...params,
      },
      api,
    );
  board.actor = sponsor;
  const review = await overview();
  assert.match(JSON.stringify(review.facts), /All finished placements/);
  const response = await review.run();
  assert.partialDeepStrictEqual(response, {
    campaignResults: { finished: 1, short: 1, cancelled: 1, settledTestCkb: 0 },
  });
  assert.doesNotMatch(
    JSON.stringify(response.campaignResults),
    /PRIVATE|receipt|invoice/,
  );
  for (const other of [{ offset: 1 }, { query: "test" }, { view: "campaigns" }])
    assert.equal(
      (await (await overview(other)).run()).campaignResults,
      undefined,
    );
  ticket.report.witnessMs = 7600;
  await assert.rejects(review.run(), /changed/);
  board.actor = creator;
  assert.equal((await (await overview()).run()).campaignResults, undefined);
});

test("completed deals separate required readings from payment and exclude private data", async () => {
  const { board, deal, detail, list, start, writes } = witnessBooking();
  deal.witnessFeed = "recent";
  const ticket = start();
  ticket.roomStatus = "cancelled";
  ticket.report = {
    seconds: 10,
    observedMs: 8800,
    streamMs: 7500,
    witnessMs: 7499,
  };
  for (const handle of [creator, sponsor]) {
    board.actor = handle;
    const result = await (await detail()).run();
    const page = await (await list()).run();
    assert.ok(Array.isArray(page.items));
    assert.deepEqual(page.items[0].review, {
      playback: "short",
      payment: "cancelled",
    });
    assert.partialDeepStrictEqual(result, {
      spot: {
        review: {
          requiredMs: 7500,
          playback: "short",
          payment: "cancelled",
          checks: [{ source: "witness", observedMs: 7499, shortfallMs: 1 }],
        },
      },
    });
    assert.doesNotMatch(
      JSON.stringify([page, result]),
      /PRIVATE|witnessFeed|witnessAdvice/,
    );
  }
  const pending = await detail();
  ticket.report.witnessMs = 7500;
  await assert.rejects(pending.run(), /changed/);
  assert.partialDeepStrictEqual(await (await detail()).run(), {
    spot: { review: { playback: "met", payment: "cancelled" } },
  });
  ticket.roomStatus = "paid";
  delete ticket.report.witnessMs;
  assert.partialDeepStrictEqual(await (await detail()).run(), {
    spot: { review: { playback: "unknown", payment: "unverified" } },
  });
  ticket.receipt = { status: "paid", amount: 7, hash: "confirmed-hash" };
  assert.partialDeepStrictEqual(await (await detail()).run(), {
    spot: {
      review: { payment: "paid", settledTestCkb: 7 },
      receipt: { hash: "confirmed-hash" },
    },
  });
  assert.doesNotMatch(
    JSON.stringify(await (await list()).run()),
    /confirmed-hash/,
  );
  ticket.input.banner = undefined;
  await assert.rejects(detail(), /changed/);
  assert.doesNotMatch(JSON.stringify(await (await list()).run()), /"review"/);
  assert.equal(writes.length, 0);
});

test("a free booking has no settlement threshold even with zero observed time", async () => {
  const { api, campaign, deal, prepare } = setup();
  campaign.amount = deal.offers[0].amount = 0;
  campaign.requireObs = false;
  const ticket = prepare();
  ticket.input.amount = 0;
  delete ticket.input.requireObs;
  ticket.roomStatus = "complete";
  ticket.report = { seconds: 10, observedMs: 0 };
  const read = await ops.get_partnership.review(
    { handle: sponsor, id: deal.id },
    api,
  );
  assert.partialDeepStrictEqual(await read.run(), {
    spot: {
      minimumMs: null,
      review: { playback: "free", payment: "free", requiredMs: null },
    },
  });
});
