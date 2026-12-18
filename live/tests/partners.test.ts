import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { test } from "node:test";
import Fastify from "fastify";
import { bannerSample } from "./bannerSample.ts";
import { z } from "zod";
import type { Channel, Ticket } from "../shared/channel.ts";
import type { Room } from "../shared/contract.ts";
import type {
  Brief,
  Deal,
  PartnerBoard,
  PartnerCommand,
  Profile,
} from "../shared/partners.ts";

const pgAvailable = ["initdb", "pg_ctl"].every(
  (bin) => spawnSync(bin, ["--version"]).status === 0,
);

function profile(handle: string, listed = true): Profile {
  return {
    listed,
    pitch: `Weeknight music club with ${handle}`,
    category: "Music",
    language: "English",
    platform: "Twitch",
    url: "https://www.twitch.tv/" + handle,
    schedule: "Tuesday 8pm UTC",
    audience: 200,
    targetAudience: {
      ages: ["18–24"],
      genders: ["Women"],
      regions: ["Europe"],
      interests: ["Music", "Live looping"],
    },
  };
}

function brief(changes: Partial<Brief> = {}): Brief {
  return {
    title: "Live music launch",
    brand: "Nightingale",
    description: "Play this spot after the second song.",
    category: "Music",
    language: "Any",
    message: "Try our new live loop pedal",
    targetAudience: {
      ages: ["18–24"],
      genders: [],
      regions: [],
      interests: ["Live looping"],
    },
    slots: 1,
    amount: 7,
    seconds: 9,
    requireObs: false,
    endsAt: new Date(Date.now() + 86400000).toISOString(),
    ...changes,
  };
}

type Account = { handle: string; cookie: string };
type Reply =
  | "accept"
  | "decline"
  | "withdraw"
  | "prepare"
  | "cancel"
  | "fund"
  | "release"
  | "declineTime"
  | "withdrawTime"
  | "confirmTime";
const respond = (d: Deal, action: Reply) => ({
  id: d.id,
  revision: d.revision,
  action,
});
const discuss = (
  { id, revision }: Pick<Deal, "id" | "revision">,
  note: string,
) => ({
  action: "discuss" as const,
  id,
  revision,
  note,
});
const schedule = ({ id, revision }: Deal, at: string) => ({
  action: "schedule" as const,
  id,
  revision,
  at,
});
const readiness = ({ id, revision }: Deal, ready = true) => ({
  action: "readiness" as const,
  id,
  revision,
  ready,
});
const counter = (d: Deal, amount: number, note = "") => ({
  id: d.id,
  revision: d.revision,
  action: "counter" as const,
  amount,
  note,
});
const publish = (changes: Partial<Brief> = {}) => ({
  action: "publish" as const,
  id: randomUUID(),
  brief: brief(changes),
});
const apply = (campaignId: string, amount = 7, note = "") => ({
  action: "apply" as const,
  id: randomUUID(),
  campaignId,
  amount,
  note,
});
const inviteCreator = (
  campaignId: string,
  creator: string,
  profileRevision: number,
) => ({
  action: "invite" as const,
  id: randomUUID(),
  campaignId,
  creator,
  profileRevision,
  amount: 12,
  note: "Please play our launch spot during your encore.",
});
type WithoutActor<T> = T extends PartnerCommand ? Omit<T, "actor"> : never;
type Command = WithoutActor<PartnerCommand>;

test(
  "Sponsorships between separate accounts on an isolated PostgreSQL cluster",
  { skip: !pgAvailable },
  async (t) => {
    const dir = mkdtempSync("/tmp/ff-partners-");
    const pg = (...args: string[]) =>
      execFileSync("pg_ctl", ["-D", dir + "/db", ...args]);
    let started = false;
    t.after(() => {
      try {
        if (started) pg("-m", "fast", "stop");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
    execFileSync("initdb", [
      "--locale=C",
      "--encoding=UTF8",
      "-U",
      "ff",
      "-A",
      "trust",
      "-D",
      dir + "/db",
    ]);
    pg("-l", dir + "/log", "-o", "-h '' -k " + dir, "start");
    started = true;
    process.env.DATABASE_URL = "postgres://ff@localhost/postgres?host=" + dir;
    delete process.env.FANFOLD_DEVNET_FILE;
    delete process.env.FANFOLD_RECIPIENTS_FILE;
    delete process.env.FANFOLD_VIEWER_PAYER;
    process.env.FANFOLD_FIBER_NETWORK = "devnet";
    process.env.FANFOLD_PARTNER_SANDBOX = "off";
    process.env.FANFOLD_PAYMENTS = "on";
    process.env.FANFOLD_WITNESS_CHANNELS = "guitar";
    const network = t.mock.method(globalThis, "fetch", async () =>
      Response.error(),
    );
    const { sql } = await import("../server/db.ts");
    const app = Fastify();
    try {
      const { registerMedia } = await import("../server/media.ts");
      const { registerAccounts } = await import("../server/accounts.ts");
      const { registerRooms, tickRooms } = await import("../server/room.ts");
      const { registerQueue } = await import("../server/queue.ts");
      const { registerPartners } = await import("../server/partners.ts");
      app.setErrorHandler(
        (error: Error & { statusCode?: number }, _req, reply) => {
          reply
            .code(error instanceof z.ZodError ? 400 : (error.statusCode ?? 500))
            .send({ message: error.message });
        },
      );
      await registerMedia(app);
      await registerAccounts(app);
      await registerRooms(app);
      await registerQueue(app);
      await registerPartners(app);
      async function request(
        path: string,
        who?: Account,
        body?: object,
        status: number | number[] = 200,
      ) {
        const response = await app.inject({
          method: body ? "POST" : "GET",
          url: "/api/" + path,
          headers: { cookie: who?.cookie ?? "" },
          payload: body,
        });
        const expected = Array.isArray(status) ? status : [status];
        assert.ok(
          expected.includes(response.statusCode),
          `${path} ${response.statusCode}, expected ${expected.join("/")} · ${response.body.slice(0, 350)}`,
        );
        return response;
      }
      async function register(handle: string) {
        const response = await request("account/register", undefined, {
          handle,
          password: randomUUID(),
          name: handle,
        });
        return {
          handle,
          cookie: String(response.headers["set-cookie"]).split(";")[0],
        };
      }
      const board = async (who?: Account) =>
        (await request("partners", who)).json<PartnerBoard>();
      const post = (
        who: Account,
        command: Command,
        status: number | number[] = 200,
      ) => request("partners", who, { ...command, actor: who.handle }, status);
      async function deal(who: Account, id: string) {
        const current = (await board(who)).deals.find((row) => row.id === id);
        assert(current, `Missing deal ${id} for ${who.handle}`);
        return current;
      }
      const receipt = async (who: Account, id: string) =>
        (
          await request("partners/deals/" + id + "/receipt", who)
        ).json<Ticket>();
      const sponsor = await register("pedals");
      const host = await register("guitar");
      const hidden = await register("piano");
      const other = await register("drums");
      async function timedOffer(
        advertiser: Account,
        creator: Account,
        at: string,
        seconds = 9,
      ) {
        const invitation = publish({ target: creator.handle, seconds });
        const { id } = invitation;
        await post(advertiser, invitation);
        await post(creator, schedule(await deal(creator, id), at));
        await post(
          advertiser,
          respond(await deal(advertiser, id), "confirmTime"),
        );
        return deal(creator, id);
      }
      async function uploadBanner(flat = false) {
        const { PNG } = await import("pngjs");
        const { png } = bannerSample();
        if (flat) png.data.fill(255);
        const upload = await app.inject({
          url: "/api/media/image",
          method: "POST",
          payload: PNG.sync.write(png),
          headers: { "content-type": "application/octet-stream" },
        });
        assert.equal(upload.statusCode, 200);
        return {
          asset: upload.json<{ id: string }>().id,
          placement: "lower" as const,
        };
      }

      await t.test(
        "Only listed creators appear publicly and each profile revision belongs to its account",
        async () => {
          const create = {
            action: "profile" as const,
            profile: profile(host.handle),
            revision: 0,
          };
          await request(
            "partners",
            undefined,
            { ...create, actor: host.handle },
            401,
          );
          await request(
            "partners",
            other,
            { ...create, actor: host.handle },
            403,
          );
          assert.deepEqual((await post(host, create)).json(), {});
          await post(
            host,
            { ...create, profile: profile(host.handle, false) },
            409,
          );
          await post(hidden, {
            ...create,
            profile: profile(hidden.handle, false),
          });
          await post(other, { ...create, profile: profile(other.handle) });
          const publicView = await board();
          assert.equal(publicView.actor, null);
          assert.equal(publicView.profile, null);
          assert.equal(publicView.creators.length, 2);
          const creator = publicView.creators.find(
            (c) => c.handle === host.handle,
          );
          assert.deepEqual(
            creator?.targetAudience,
            create.profile.targetAudience,
          );
          assert.deepEqual(
            (await board(hidden)).profile,
            profile(hidden.handle, false),
          );
          assert(!JSON.stringify(publicView).includes(hidden.handle));
        },
      );

      await t.test(
        "Publishing validates expiry, slot counts, targeting and the agreed creative",
        async () => {
          await post(
            sponsor,
            publish({ endsAt: new Date(Date.now() - 1000).toISOString() }),
            400,
          );
          await post(
            sponsor,
            publish({ endsAt: new Date(Date.now() + 59_000).toISOString() }),
            400,
          );
          await post(
            sponsor,
            publish({
              endsAt: new Date(Date.now() + 91 * 86400000).toISOString(),
            }),
            400,
          );
          await post(sponsor, publish({ slots: 0 }), 400);
          await post(sponsor, publish({ target: host.handle, slots: 2 }), 400);
          await post(sponsor, publish({ target: hidden.handle }), 409);
          await post(host, publish({ target: host.handle }), 409);
          await post(sponsor, publish({ message: "" }), 400);
          await post(
            sponsor,
            publish({ banner: { placement: "lower", asset: "0".repeat(64) } }),
            400,
          );
          assert.equal((await board(sponsor)).campaigns.length, 0);
        },
      );

      await t.test(
        "A public QR exposes only the intended page and counts voluntary clicks for its sponsor",
        async () => {
          const asset = await uploadBanner();
          const destination = "https://brand.example/spring";
          for (const bad of [
            "javascript:alert(1)",
            "https://u:p@site.example/",
            "http://localhost:5000",
          ])
            await post(
              sponsor,
              publish({ banner: asset, destination: bad }),
              400,
            );
          await post(sponsor, publish({ destination }), 400);
          await post(
            sponsor,
            publish({ destination, banner: asset, target: host.handle }),
            400,
          );
          const offer = publish({ destination, banner: asset });
          await post(sponsor, offer);
          const path = "partners/visits/" + offer.id;
          assert.deepEqual((await request(path)).json(), {
            brand: offer.brief.brand,
            title: offer.brief.title,
            destination,
          });
          const clicks = async (who?: Account) =>
            (await board(who)).campaigns.find((c) => c.id === offer.id)?.clicks;
          assert.equal(await clicks(sponsor), 0);
          await request(path, undefined, {});
          await request(path, undefined, {});
          assert.equal(await clicks(sponsor), 2);
          assert.equal(await clicks(other), undefined);
          assert.equal(await clicks(), undefined);
          await request(
            "partners/visits/" + randomUUID(),
            undefined,
            undefined,
            404,
          );
          await post(sponsor, { action: "close", id: offer.id });
          await request(path);
        },
      );
      await t.test(
        "An independent check requires a paid banner, OBS and a channel set up for verification",
        async () => {
          const banner = await uploadBanner();
          const checked = { banner, requireObs: true, requireWitness: true };
          delete process.env.FANFOLD_WITNESS_CHANNELS;
          try {
            assert.equal((await board(sponsor)).witnessEnabled, false);
            await post(sponsor, publish(checked), 409);
          } finally {
            process.env.FANFOLD_WITNESS_CHANNELS = host.handle;
          }
          assert.equal((await board(sponsor)).witnessEnabled, true);
          assert.equal((await board(host)).witnessReady, true);
          assert.equal((await board(other)).witnessReady, false);
          await post(sponsor, publish({ ...checked, banner: undefined }), 400);
          await post(sponsor, publish({ ...checked, amount: 0 }), 400);
          await post(sponsor, publish({ ...checked, requireObs: false }), 400);
          await post(
            sponsor,
            publish({ ...checked, target: other.handle }),
            409,
          );
          await post(
            sponsor,
            publish({ ...checked, banner: await uploadBanner(true) }),
            400,
          );
          const publicOffer = publish(checked);
          await post(sponsor, publicOffer);
          await post(other, apply(publicOffer.id), 409);
          await post(
            sponsor,
            inviteCreator(
              publicOffer.id,
              other.handle,
              (await board(other)).profileRevision,
            ),
            409,
          );
          await post(host, apply(publicOffer.id));
          assert.equal(
            (await board(sponsor)).deals.filter(
              (d) => d.campaignId === publicOffer.id,
            ).length,
            1,
          );
        },
      );

      await t.test(
        "Private offer, negotiated rate, Host preparation and withdrawal use one account-bound ticket",
        async () => {
          const invite = publish({
            target: host.handle,
            title: "Confidential pedal preview",
            banner: await uploadBanner(),
            requireObs: true,
            requireWitness: true,
          });
          const { id } = invite;
          assert.equal((await post(sponsor, invite)).json().id, id);
          assert.equal((await post(sponsor, invite)).json().id, id);
          await post(
            sponsor,
            { ...invite, brief: { ...invite.brief, amount: 50 } },
            409,
          );
          await post(other, apply(id), 404);
          await post(
            sponsor,
            inviteCreator(
              id,
              other.handle,
              (await board(other)).profileRevision,
            ),
            404,
          );
          await request(
            "partners/deals/" + id + "/receipt",
            sponsor,
            undefined,
            404,
          );
          const original = await deal(host, id);
          assert.equal(original.status, "negotiating");
          assert.equal(original.campaignId, id);
          assert.equal(original.offers[0].by, sponsor.handle);
          assert.equal(original.offers[0].amount, 7);
          for (const outsider of [undefined, other]) {
            const data = JSON.stringify(await board(outsider));
            assert(!data.includes(id));
            assert(!data.includes(invite.brief.title));
          }
          await post(other, respond(original, "accept"), 404);
          await post(sponsor, respond(original, "accept"), 409);
          await post(host, respond(original, "withdraw"), 409);
          await post(host, counter(original, 101), 400);
          await post(host, counter(original, 0), 409);
          await post(host, counter(original, 7), 409);
          await post(host, counter(original, 11, "Prime time"));
          const offer = await deal(sponsor, id);
          assert.equal(offer.revision, original.revision + 1);
          assert.deepEqual(
            offer.offers.map((o) => [o.by, o.amount]),
            [
              [sponsor.handle, 7],
              [host.handle, 11],
            ],
          );
          assert.equal(offer.offers[1].note, "Prime time");
          await post(host, counter(offer, 12), 409);
          await post(sponsor, respond(original, "accept"), 409);
          await post(sponsor, respond(offer, "accept"));
          const agreed = await deal(host, id);
          assert.equal(agreed.status, "booked");
          assert.equal(agreed.ticket, undefined);
          await post(sponsor, respond(agreed, "prepare"), 403);
          process.env.FANFOLD_WITNESS_CHANNELS = other.handle;
          try {
            await post(host, respond(agreed, "prepare"), 409);
            assert.equal((await deal(sponsor, id)).ticket, undefined);
          } finally {
            process.env.FANFOLD_WITNESS_CHANNELS = host.handle;
          }
          await post(host, respond(agreed, "prepare"));
          await post(host, respond(agreed, "prepare"), 409);
          const active = await deal(sponsor, id);
          assert.equal(active.status, "started");
          await post(host, discuss(active, "Already in Host"), 409);
          await post(
            sponsor,
            schedule(active, new Date(Date.now() + 3600000).toISOString()),
            409,
          );
          const ticket = await receipt(sponsor, id);
          assert.equal(ticket.id, active.ticket?.id);
          assert.equal(ticket.roomStatus, "funding");
          assert.equal(ticket.input.amount, 11);
          assert.equal(ticket.input.requireObs, true);
          assert.equal(ticket.input.requireWitness, true);
          assert.equal(ticket.seconds, invite.brief.seconds);
          assert.equal(ticket.input.name, invite.brief.brand);
          assert.equal(ticket.input.message, invite.brief.message);
          assert.deepEqual(ticket.input.banner, invite.brief.banner);
          const room = (
            await request("room?channel=" + host.handle, host)
          ).json<Room>();
          assert.deepEqual(room.banner, invite.brief.banner);
          assert.equal(room.requireWitness, true);
          assert.deepEqual(
            room.scenario.stages.at(-1)?.banner,
            invite.brief.banner,
          );
          assert.equal(ticket.fundingRequested, undefined);
          const menu = (await request("account", host))
            .json<Channel>()
            .page.offers.find((o) => o.kind === "sponsor");
          assert.equal(menu?.amount, 5);
          assert.equal(menu?.seconds, 15);
          await request(
            "partners/deals/" + id + "/receipt",
            undefined,
            undefined,
            401,
          );
          for (const who of [host, other])
            await request(
              "partners/deals/" + id + "/receipt",
              who,
              undefined,
              404,
            );
          await request("tickets/" + ticket.id, sponsor, undefined, 404);
          await post(host, respond(active, "fund"), 404);
          await post(other, respond(active, "release"), 404);
          await post(sponsor, respond(active, "release"));
          assert.equal(
            (await board(sponsor)).campaigns.find((c) => c.id === id)
              ?.remaining,
            1,
          );
          assert.equal((await sql`SELECT 1 FROM ff_payments`).length, 0);
        },
      );

      await t.test(
        "An unlisted application is visible to the two parties and stays private from other applicants",
        async () => {
          const creatorCampaign = publish();
          await post(host, creatorCampaign);
          await post(host, apply(creatorCampaign.id), 409);
          await post(
            host,
            inviteCreator(
              creatorCampaign.id,
              host.handle,
              (await board(host)).profileRevision,
            ),
            409,
          );
          await post(sponsor, apply(creatorCampaign.id), 409);
          await post(sponsor, { action: "close", id: creatorCampaign.id }, 404);
          await post(host, { action: "close", id: creatorCampaign.id });
          const campaign = publish({ slots: 2 });
          await post(sponsor, campaign);
          assert.deepEqual(
            (await board()).campaigns.find((c) => c.id === campaign.id)
              ?.targetAudience,
            campaign.brief.targetAudience,
          );
          await post(sponsor, apply(campaign.id), 409);
          const proposal = apply(
            campaign.id,
            8,
            "I can play a private encore.",
          );
          assert.equal((await post(hidden, proposal)).json().id, proposal.id);
          assert.equal((await post(hidden, proposal)).json().id, proposal.id);
          await post(hidden, { ...proposal, amount: 10 }, 409);
          await post(other, apply(campaign.id));
          const incoming = await deal(sponsor, proposal.id);
          assert.equal(incoming.creatorProfile.handle, hidden.handle);
          assert.equal(incoming.creatorProfile.listed, false);
          assert.deepEqual(
            incoming.creatorProfile.targetAudience,
            profile(hidden.handle).targetAudience,
          );
          assert.equal(incoming.offers[0].note, proposal.note);
          const privateProfile = await board(hidden);
          await post(hidden, {
            action: "profile",
            revision: privateProfile.profileRevision,
            profile: {
              ...profile(hidden.handle, false),
              pitch: "New show in September",
            },
          });
          assert.deepEqual(
            (await deal(sponsor, proposal.id)).creatorProfile,
            incoming.creatorProfile,
          );
          for (const viewer of [undefined, other]) {
            const data = JSON.stringify(await board(viewer));
            assert(!data.includes(proposal.note));
            assert(!data.includes(proposal.id));
            assert(!data.includes(incoming.creatorProfile.pitch));
          }
          await post(hidden, apply(campaign.id), 409);
          await post(hidden, respond(incoming, "decline"), 409);
          await post(sponsor, respond(incoming, "decline"));
          assert.equal((await deal(hidden, proposal.id)).status, "declined");
          const second = (await board(other)).deals.find(
            (d) => d.campaignId === campaign.id,
          )!;
          await post(other, respond(second, "withdraw"));
          assert.equal((await deal(sponsor, second.id)).status, "withdrawn");
        },
      );

      await t.test(
        "A first application saves one private profile with the bid, or neither when the brand is excluded",
        async () => {
          const newcomer = await register("synth");
          const initialProfile: Profile = {
            ...profile(newcomer.handle, false),
            excludedCategories: ["Alcohol", "Mobile games"],
          };
          const blocked = publish({ brandCategory: "  mobile   GAMES " });
          const open = publish({ brandCategory: "Technology" });
          await post(sponsor, blocked);
          await post(sponsor, open);
          const first = {
            ...apply(open.id, 9, "Thursday evening works"),
            profileRevision: 0,
            initialProfile,
          };
          await post(
            newcomer,
            { ...first, initialProfile: { ...initialProfile, listed: true } },
            400,
          );
          await post(newcomer, { ...first, profileRevision: 1 }, 400);
          await post(newcomer, { ...first, initialProfile: undefined }, 400);
          await post(newcomer, { ...first, campaignId: blocked.id }, 409);
          const refused = await board(newcomer);
          assert.equal(refused.profile, null);
          assert.equal(refused.profileRevision, 0);
          assert.equal(refused.deals.length, 0);

          const retries = await Promise.all([
            post(newcomer, first),
            post(newcomer, first),
          ]);
          for (const response of retries)
            assert.equal(response.json().id, first.id);
          await post(
            newcomer,
            {
              ...first,
              initialProfile: {
                ...initialProfile,
                pitch: "Changed pitch under the same ID",
              },
            },
            409,
          );
          const saved = await board(newcomer);
          assert.deepEqual(saved.profile, initialProfile);
          assert.equal(saved.profileRevision, 1);
          assert.equal(saved.deals.length, 1);
          const incoming = await deal(sponsor, first.id);
          assert.equal(incoming.creatorProfile.listed, false);
          assert.equal(incoming.creatorProfile.pitch, initialProfile.pitch);
          assert.equal(incoming.creatorProfile.revision, 1);
          assert.equal(incoming.offers.length, 1);
          for (const viewer of [undefined, other]) {
            const data = JSON.stringify(await board(viewer));
            assert(!data.includes(initialProfile.pitch));
            assert(!data.includes(first.id));
          }
          const next = publish({ brandCategory: "Gaming" });
          await post(sponsor, next);
          await post(
            newcomer,
            {
              ...first,
              id: randomUUID(),
              campaignId: next.id,
              initialProfile: {
                ...initialProfile,
                pitch: "Unexpected overwrite",
              },
            },
            409,
          );
          assert.deepEqual((await board(newcomer)).profile, initialProfile);
          await post(newcomer, {
            action: "profile",
            revision: saved.profileRevision,
            profile: { ...initialProfile, listed: true },
          });
          const revision = (await board(newcomer)).profileRevision;
          await post(
            sponsor,
            publish({ target: newcomer.handle, brandCategory: "alcohol" }),
            409,
          );
          await post(
            sponsor,
            inviteCreator(blocked.id, newcomer.handle, revision),
            409,
          );
          await post(
            newcomer,
            { ...apply(blocked.id), profileRevision: revision },
            409,
          );
          await post(
            sponsor,
            inviteCreator(next.id, newcomer.handle, revision),
          );
          assert.equal(
            (await deal(sponsor, first.id)).creatorProfile.listed,
            false,
          );
        },
      );

      await t.test(
        "An open brief accepts private invitations without changing its public terms or reserving seats early",
        async () => {
          const campaign = publish({ slots: 2 });
          await post(sponsor, campaign);
          const profiles = (await board(sponsor)).creators;
          const offerFor = (creator: Account) =>
            inviteCreator(
              campaign.id,
              creator.handle,
              profiles.find((c) => c.handle === creator.handle)!.revision,
            );
          const first = offerFor(host);
          const second = offerFor(other);
          await post(other, first, 404);
          await post(
            sponsor,
            inviteCreator(
              campaign.id,
              hidden.handle,
              (await board(hidden)).profileRevision,
            ),
            409,
          );
          await post(sponsor, { ...first, profileRevision: 0 }, 400);
          await post(sponsor, { ...first, amount: 0 }, 409);
          await post(sponsor, { ...first, amount: 101 }, 400);
          assert.equal((await post(sponsor, first)).json().id, first.id);
          assert.equal((await post(sponsor, first)).json().id, first.id);
          await post(sponsor, { ...first, amount: 14 }, 409);
          await post(sponsor, offerFor(host), 409);
          await post(
            host,
            { ...apply(campaign.id, first.amount, first.note), id: first.id },
            409,
          );
          const invited = await deal(host, first.id);
          assert.equal(invited.campaignId, campaign.id);
          assert.equal(invited.creator, host.handle);
          assert.equal(invited.creatorProfile.revision, first.profileRevision);
          assert.equal(invited.status, "negotiating");
          assert.equal(invited.offers.length, 1);
          assert.equal(invited.offers[0].by, sponsor.handle);
          assert.equal(invited.offers[0].amount, first.amount);
          assert.equal(invited.offers[0].note, first.note);
          for (const viewer of [undefined, other]) {
            const view = await board(viewer);
            const publicBrief = view.campaigns.find(
              (c) => c.id === campaign.id,
            );
            assert.equal(publicBrief?.remaining, 2);
            assert.equal(publicBrief?.amount, campaign.brief.amount);
            assert(!JSON.stringify(view).includes(first.id));
            assert(!JSON.stringify(view).includes(first.note));
          }
          await post(sponsor, respond(invited, "accept"), 409);
          await post(host, counter(invited, 16, "Extra song included"));
          const negotiated = await deal(sponsor, first.id);
          assert.equal(negotiated.offers.at(-1)?.by, host.handle);
          assert.equal(negotiated.offers.at(-1)?.amount, 16);
          await post(sponsor, respond(negotiated, "accept"));
          await post(sponsor, second);
          await post(other, respond(await deal(other, second.id), "accept"));
          const result = await board(sponsor);
          assert.equal(
            result.campaigns.find((c) => c.id === campaign.id)?.remaining,
            0,
          );
          assert.equal(
            result.deals.filter(
              (d) => d.campaignId === campaign.id && d.status === "booked",
            ).length,
            2,
          );
        },
      );

      await t.test(
        "Both sides must review changed creator profiles and invitations require an open spot",
        async () => {
          const campaign = publish();
          await post(sponsor, campaign);
          const before = (await board(host)).profileRevision;
          await post(host, {
            action: "profile",
            revision: before,
            profile: { ...profile(host.handle), schedule: "Thursday 7pm UTC" },
          });
          const offer = inviteCreator(campaign.id, host.handle, before);
          const proposal = {
            ...apply(campaign.id, offer.amount, offer.note),
            profileRevision: before,
          };
          await post(sponsor, offer, 409);
          await post(host, proposal, 409);
          const current = (await board(host)).profileRevision;
          await post(host, { ...proposal, profileRevision: current });
          await post(
            sponsor,
            { ...offer, id: proposal.id, profileRevision: current },
            409,
          );
          const incoming = await deal(sponsor, proposal.id);
          assert.equal(incoming.creatorProfile.revision, current);
          await post(sponsor, respond(incoming, "accept"));
          const next = inviteCreator(
            campaign.id,
            other.handle,
            (await board(other)).profileRevision,
          );
          await post(sponsor, next, 409);
          await post(host, respond(await deal(host, proposal.id), "cancel"));
          await post(sponsor, { action: "close", id: campaign.id });
          await post(sponsor, next, 409);
        },
      );

      await t.test(
        "A paid brief rejects a stale network choice before publishing or retrying, while a free spot is network-independent",
        async () => {
          const paid = publish({ target: host.handle });
          const stale = { ...paid, expectedNetwork: "pudge" as const };
          await request(
            "partners",
            sponsor,
            { ...paid, actor: sponsor.handle, expectedNetwork: "mainnet" },
            400,
          );
          const refused = await post(sponsor, stale, 409);
          assert.match(refused.json().message, /network/i);
          for (const who of [sponsor, host])
            assert(!JSON.stringify(await board(who)).includes(paid.id));

          await post(sponsor, { ...paid, expectedNetwork: "devnet" });
          assert.equal((await post(sponsor, paid)).json().id, paid.id);
          await post(sponsor, stale, 409);
          await post(host, respond(await deal(host, paid.id), "decline"));
          const free = publish({ target: host.handle, amount: 0 });
          await post(sponsor, { ...free, expectedNetwork: "pudge" });
          const freeOffer = await deal(host, free.id);
          assert.equal(freeOffer.offers[0].amount, 0);
          await post(host, respond(freeOffer, "decline"));
        },
      );

      await t.test(
        "A private discussion and proposed times stay between the two parties before and after booking",
        async () => {
          const campaign = publish({ slots: 2 });
          await post(sponsor, campaign);
          const proposal = apply(campaign.id);
          await post(host, proposal);
          await post(other, apply(campaign.id));
          const read = () => deal(sponsor, proposal.id);
          const start = await read();
          const slot = (minutes: number) =>
            new Date(
              Date.parse(campaign.brief.endsAt) - minutes * 60_000,
            ).toISOString();
          const question = "Could you announce the pedal before your solo?";
          await request(
            "partners",
            undefined,
            { ...discuss(start, question), actor: host.handle },
            401,
          );
          await post(other, discuss(start, question), 404);
          await post(other, schedule(start, slot(60)), 404);
          await post(host, discuss(start, " "), 400);
          await post(sponsor, discuss(start, "a".repeat(321)), 400);
          await post(sponsor, schedule(start, "Tuesday"), 400);
          await post(sponsor, schedule(start, slot(0)), 409);
          await post(sponsor, schedule(start, slot(1500)), 409);
          await post(host, respond(start, "confirmTime"), 409);
          await post(sponsor, discuss(start, question));
          const asked = await deal(host, proposal.id);
          assert.equal(asked.revision, start.revision + 1);
          const message = asked.messages?.[0];
          assert(message);
          assert.equal(message.by, sponsor.handle);
          assert.equal(message.note, question);
          assert(Number.isFinite(Date.parse(message.at)));
          await post(host, discuss(start, "Stale reply"), 409);
          await post(host, schedule(asked, slot(180)));
          const proposed = await read();
          assert.deepEqual(proposed.proposedTime, {
            by: host.handle,
            at: slot(180),
          });
          assert.equal(proposed.scheduledAt, undefined);
          await post(host, respond(proposed, "confirmTime"), 409);
          await post(other, respond(proposed, "confirmTime"), 404);
          await post(sponsor, schedule(proposed, slot(120)));
          const revised = await read();
          assert.deepEqual(revised.proposedTime, {
            by: sponsor.handle,
            at: slot(120),
          });
          await post(sponsor, respond(revised, "confirmTime"), 409);
          await post(sponsor, respond(proposed, "confirmTime"), 409);
          await post(host, respond(revised, "confirmTime"));
          const timed = await read();
          assert.equal(timed.scheduledAt, slot(120));
          assert.equal(timed.proposedTime, undefined);
          assert.equal(timed.status, "negotiating");
          assert.deepEqual(timed.offers, start.offers);
          await post(sponsor, respond(timed, "accept"));
          const booked = await read();
          assert.equal(booked.status, "booked");
          assert.equal(booked.scheduledAt, slot(120));
          const answer = "Yes, I can also start a little later.";
          await post(host, discuss(booked, answer));
          await post(host, schedule(await read(), slot(60)));
          const rescheduled = await read();
          assert.equal(rescheduled.scheduledAt, slot(120));
          assert.deepEqual(rescheduled.proposedTime, {
            by: host.handle,
            at: slot(60),
          });
          assert.deepEqual(
            rescheduled.messages?.map((m) => [m.by, m.note]),
            [
              [sponsor.handle, question],
              [host.handle, answer],
            ],
          );
          for (const viewer of [undefined, other]) {
            const data = JSON.stringify(await board(viewer));
            for (const item of [question, answer, slot(60), slot(120)])
              assert(!data.includes(item));
          }
          await post(sponsor, respond(rescheduled, "confirmTime"));
          const confirmed = await deal(host, proposal.id);
          assert.equal(confirmed.scheduledAt, slot(60));
          assert.equal(confirmed.proposedTime, undefined);
          assert.equal(confirmed.status, "booked");
          await post(sponsor, respond(confirmed, "cancel"));
          const closed = await read();
          await post(host, discuss(closed, "Too late"), 409);
          await post(sponsor, schedule(closed, slot(45)), 409);
          await post(host, respond(closed, "confirmTime"), 409);
        },
      );

      await t.test(
        "Each party can mark only visible messages read without changing the deal or acknowledging later replies",
        async () => {
          const offer = publish({ target: host.handle });
          await post(sponsor, offer);
          const { id } = offer;
          const path = "partners/deals/" + id + "/read";
          const mark = (who: Account, through: number, status = 200) =>
            request(path, who, { actor: who.handle, through }, status);
          const send = async (who: Account, text: string) =>
            post(who, discuss(await deal(who, id), text));
          const note = "Our private launch is after the encore.";
          await send(sponsor, note);
          await send(host, "Can I show the second banner?");
          await send(sponsor, "Yes, use the newer creative.");
          const initial = await deal(host, id);
          assert.equal(initial.unreadMessages, 2);
          assert.equal((await deal(sponsor, id)).unreadMessages, 1);
          const body = { actor: host.handle, through: 3 };
          await request(path, undefined, body, 401);
          await request(path, sponsor, body, 403);
          await mark(other, 3, 404);
          for (const invalid of [0, 1.5, 81]) await mark(host, invalid, 400);
          await mark(host, 4, 404);
          assert.deepEqual(await deal(host, id), initial);
          for (const viewer of [undefined, other]) {
            const data = JSON.stringify(await board(viewer));
            for (const privateValue of [id, note, "unreadMessages"])
              assert(!data.includes(privateValue));
          }

          assert.deepEqual((await mark(host, 1)).json(), { through: 1 });
          const partiallyRead = await deal(host, id);
          assert.deepEqual(partiallyRead, { ...initial, unreadMessages: 1 });
          assert.equal((await deal(sponsor, id)).unreadMessages, 1);
          await mark(sponsor, 3);
          assert.equal((await deal(sponsor, id)).unreadMessages, undefined);
          assert.deepEqual(await deal(host, id), partiallyRead);
          // A second tab still shows just the opening message. Its delayed
          // acknowledgement cannot move the cursor back or swallow message 4.
          await Promise.all([
            mark(host, 3),
            mark(host, 1),
            mark(sponsor, 2),
            post(sponsor, discuss(initial, "Please use the lower corner.")),
          ]);
          await mark(host, 1);
          const fresh = await deal(host, id);
          assert.equal(fresh.messages?.length, 4);
          assert.equal(fresh.unreadMessages, 1);
          assert.equal(fresh.revision, initial.revision + 1);
          assert.equal((await deal(sponsor, id)).unreadMessages, undefined);
          await mark(host, 4);
          const seen = await deal(host, id);
          assert.equal(seen.unreadMessages, undefined);
          assert.equal(seen.updatedAt, fresh.updatedAt);
          assert.equal(seen.revision, fresh.revision);
          await post(host, respond(fresh, "accept"));
          await post(host, respond(await deal(host, id), "cancel"));
        },
      );

      await t.test(
        "Two brands can negotiate the same time but only one can book the creator, even concurrently",
        async () => {
          const at = new Date(Date.now() + 3_600_000).toISOString();
          const offers = [
            await timedOffer(sponsor, host, at),
            await timedOffer(other, host, at),
          ];
          const race = await Promise.all(
            offers.map((d) => post(host, respond(d, "accept"), [200, 409])),
          );
          assert.deepEqual(race.map((r) => r.statusCode).sort(), [200, 409]);
          const winner = race.findIndex((r) => r.statusCode === 200);
          const booked = await deal(host, offers[winner].id);
          const pending = offers[1 - winner];
          assert.equal(booked.status, "booked");
          assert.deepEqual(race[1 - winner].json(), {
            message: "This time is already booked. Suggest another time.",
          });
          assert.deepEqual(await deal(host, pending.id), pending);

          const elsewhere = await timedOffer(sponsor, other, at);
          await post(other, respond(elsewhere, "accept"));
          await post(
            sponsor,
            respond(await deal(other, elsewhere.id), "cancel"),
          );
          await post(host, respond(booked, "cancel"));
          await post(host, respond(pending, "accept"));
          await post(host, respond(await deal(host, pending.id), "cancel"));
        },
      );

      await t.test(
        "A last-minute move and a new booking compete for the same creator slot",
        async () => {
          const current = new Date(Date.now() + 120_000).toISOString();
          const next = new Date(Date.now() + 180_000).toISOString();
          const first = await timedOffer(sponsor, host, current);
          await post(host, respond(first, "accept"));
          await post(host, schedule(await deal(host, first.id), next));
          const move = await deal(sponsor, first.id);
          const second = await timedOffer(other, host, next);
          const [moved, booked] = await Promise.all([
            post(sponsor, respond(move, "confirmTime"), [200, 409]),
            post(host, respond(second, "accept"), [200, 409]),
          ]);
          assert.deepEqual(
            [moved.statusCode, booked.statusCode].sort(),
            [200, 409],
          );
          const result = await deal(sponsor, first.id);
          const newOffer = await deal(host, second.id);
          if (moved.statusCode === 200) {
            assert.equal(result.scheduledAt, next);
            assert.deepEqual(newOffer, second);
            await post(host, respond(newOffer, "decline"));
          } else {
            assert.deepEqual(result, move);
            assert.equal(newOffer.status, "booked");
            await post(host, respond(newOffer, "cancel"));
          }
          await post(sponsor, respond(result, "cancel"));
        },
      );

      await t.test(
        "Declining a new suggestion leaves the negotiation open, but an elapsed time needs a replacement before booking",
        async (st) => {
          const now = Date.now() + 60_000;
          const at = new Date(now).toISOString();
          const later = new Date(now + 60_000).toISOString();
          const offer = await timedOffer(sponsor, host, at);
          const read = () => deal(host, offer.id);
          await post(sponsor, schedule(offer, later));
          await post(host, respond(await read(), "declineTime"));
          const unchanged = await read();
          assert.equal(unchanged.status, "negotiating");
          assert.equal(unchanged.scheduledAt, at);
          assert.equal(unchanged.proposedTime, undefined);
          st.mock.method(Date, "now", () => now);
          await post(host, respond(unchanged, "accept"), 409);
          await post(host, schedule(unchanged, later));
          await post(sponsor, respond(await read(), "confirmTime"));
          await post(host, respond(await read(), "accept"));
          await post(host, respond(await read(), "cancel"));
        },
      );

      await t.test(
        "Spot lengths include the cue, allow adjacent slots and preserve the original booking on conflict or refusal",
        async () => {
          const base = Date.now() + 7_200_000;
          const at = (ms: number) => new Date(base + ms).toISOString();
          const first = await timedOffer(sponsor, host, at(0), 9);
          await post(host, respond(first, "accept"));
          // A three-second cue, then nine seconds on screen.
          const next = await timedOffer(other, host, at(12_000), 17);
          await post(host, respond(next, "accept"));
          const read = () => deal(other, next.id);
          const original = await read();
          await post(host, schedule(original, at(11_999)));
          const earlier = await read();
          await post(other, respond(earlier, "confirmTime"), 409);
          assert.deepEqual(await read(), earlier);
          assert.equal(earlier.scheduledAt, at(12_000));
          // Check overlap from the other direction with a longer spot.
          await post(host, schedule(earlier, at(-19_999)));
          const revised = await read();
          await post(other, respond(revised, "confirmTime"), 409);
          await post(other, respond(earlier, "declineTime"), 409);
          await post(host, respond(revised, "declineTime"), 409);
          await post(sponsor, respond(revised, "declineTime"), 404);
          await post(other, respond(revised, "declineTime"));
          const kept = await read();
          assert.equal(kept.revision, revised.revision + 1);
          assert.equal(kept.status, "booked");
          assert.equal(kept.scheduledAt, original.scheduledAt);
          assert.equal(kept.proposedTime, undefined);
          assert.deepEqual(kept.offers, original.offers);
          await post(other, respond(kept, "declineTime"), 409);
          for (const offset of [-20_000, -20_001]) {
            await post(host, schedule(await read(), at(offset)));
            await post(other, respond(await read(), "confirmTime"));
            assert.equal((await read()).scheduledAt, at(offset));
          }
          await post(host, respond(await read(), "cancel"));
          await post(host, respond(await deal(host, first.id), "cancel"));
        },
      );

      await t.test(
        "Only the sponsor can signal or revoke five-minute readiness on a paid booking, without starting a ticket",
        async (st) => {
          const offer = publish({ target: host.handle });
          await post(sponsor, offer);
          const { id } = offer;
          const read = () => deal(host, id);
          const pending = await read();
          await post(sponsor, readiness(pending), 409);
          await post(host, respond(pending, "accept"));
          const booked = await read();
          await post(other, readiness(booked), 404);
          await post(host, readiness(booked), 403);
          const before = Date.now();
          await post(sponsor, readiness(booked));
          const ready = await read();
          assert(ready.sponsorReadyUntil);
          const until = Date.parse(ready.sponsorReadyUntil);
          await request("partners/host", undefined, undefined, 401);
          const hostQueue = async (viewer: Account) =>
            (await request("partners/host", viewer)).json();
          for (const viewer of [sponsor, other])
            assert.equal((await hostQueue(viewer)).next, undefined);
          const summary = await hostQueue(host);
          const tickets = (await request("inbox", host)).json<Ticket[]>();
          assert.deepEqual(summary, {
            handle: host.handle,
            now: summary.now,
            pending: tickets.filter((t) => t.status === "pending").length,
            next: { id, until },
          });
          assert(summary.now >= before && summary.now <= Date.now());
          await sql`UPDATE ff_partner_campaigns SET network='pudge' WHERE id=${id}`;
          assert.equal((await hostQueue(host)).next, undefined);
          await sql`UPDATE ff_partner_campaigns SET network='devnet' WHERE id=${id}`;
          assert(until >= before + 300_000 && until <= Date.now() + 300_000);
          assert.equal(ready.revision, booked.revision + 1);
          assert.equal(ready.status, "booked");
          assert.equal(ready.ticket, undefined);
          assert.equal(
            (await deal(sponsor, id)).sponsorReadyUntil,
            ready.sponsorReadyUntil,
          );
          for (const viewer of [undefined, other]) {
            const data = JSON.stringify(await board(viewer));
            assert(!data.includes(ready.sponsorReadyUntil));
            assert(!data.includes(id));
          }
          await post(host, readiness(ready, false), 403);
          await post(sponsor, readiness(booked, false), 409);
          await post(sponsor, readiness(ready, false));
          const revoked = await read();
          assert.equal((await hostQueue(host)).next, undefined);
          assert.equal(revoked.sponsorReadyUntil, undefined);
          assert.equal(revoked.revision, ready.revision + 1);
          await post(sponsor, readiness(revoked));
          const signalled = await read();
          assert(signalled.sponsorReadyUntil);
          const at = new Date(Date.now() + 3_600_000).toISOString();
          await post(host, schedule(signalled, at));
          const moving = await read();
          assert.equal(moving.sponsorReadyUntil, undefined);
          await post(sponsor, readiness(moving), 409);
          await post(sponsor, respond(moving, "confirmTime"));
          const confirmed = await read();
          assert.equal(confirmed.sponsorReadyUntil, undefined);
          await post(
            sponsor,
            schedule(confirmed, new Date(Date.now() + 15_000).toISOString()),
          );
          const rescheduled = await read();
          await post(host, respond(rescheduled, "withdrawTime"), 409);
          await post(sponsor, respond(rescheduled, "declineTime"), 409);
          await post(sponsor, readiness(rescheduled), 409);
          const fakeTime = Date.now() + 16_000;
          const late = st.mock.method(Date, "now", () => fakeTime);
          await post(sponsor, respond(rescheduled, "withdrawTime"));
          late.mock.restore();
          const restored = await read();
          assert.equal(restored.proposedTime, undefined);
          assert.equal(restored.scheduledAt, at);
          assert.equal(restored.status, "booked");
          assert.deepEqual(restored.offers, confirmed.offers);
          await post(sponsor, respond(rescheduled, "withdrawTime"), 409);
          await post(sponsor, readiness(restored));
          const final = await read();
          assert(final.sponsorReadyUntil);
          const expiry = Date.parse(final.sponsorReadyUntil);
          st.mock.method(Date, "now", () => expiry);
          const elapsed = await read();
          assert.equal((await hostQueue(host)).next, undefined);
          assert.equal(elapsed.sponsorReadyUntil, undefined);
          await post(
            host,
            {
              action: "prepare",
              id,
              revision: elapsed.revision,
              expectedReadyUntil: final.sponsorReadyUntil,
            },
            409,
          );
          assert.equal(elapsed.status, "booked");
          assert.equal(elapsed.ticket, undefined);
          assert.equal(
            (await sql`SELECT 1 FROM ff_tickets WHERE id=${id}`).length,
            0,
          );
          assert.equal((await sql`SELECT 1 FROM ff_payments`).length, 0);
          await post(host, respond(elapsed, "cancel"));
        },
      );

      await t.test(
        "Readiness never outlives the campaign deadline and is unavailable for free spots",
        async (st) => {
          const free = publish({ target: host.handle, amount: 0 });
          await post(sponsor, free);
          await post(host, respond(await deal(host, free.id), "accept"));
          const booked = await deal(sponsor, free.id);
          await post(sponsor, readiness(booked), 409);
          await post(sponsor, readiness(booked, false), 409);
          await post(sponsor, respond(booked, "cancel"));

          const deadline = Date.now() + 120_000;
          const endsAt = new Date(deadline).toISOString();
          const offer = publish({ target: host.handle, endsAt });
          await post(sponsor, offer);
          const { id } = offer;
          await post(host, respond(await deal(host, id), "accept"));
          await post(sponsor, readiness(await deal(sponsor, id)));
          assert.equal((await deal(host, id)).sponsorReadyUntil, endsAt);
          st.mock.method(Date, "now", () => deadline);
          const expired = await deal(sponsor, id);
          assert.equal(expired.status, "expired");
          assert.equal(expired.sponsorReadyUntil, undefined);
          await post(sponsor, readiness(expired), 409);
        },
      );

      await t.test(
        "A prepared spot holds its time until the sponsor withdraws",
        async () => {
          const at = new Date(Date.now() + 60_000).toISOString();
          const offer = await timedOffer(sponsor, host, at);
          await post(host, respond(offer, "accept"));
          const { id } = offer;
          await post(sponsor, readiness(await deal(sponsor, id)));
          await post(host, respond(await deal(host, id), "prepare"));
          const active = await deal(sponsor, id);
          assert.equal(active.status, "started");
          const pending = await timedOffer(other, host, at);
          await post(host, respond(pending, "accept"), 409);
          await post(sponsor, respond(active, "release"));
          await post(host, respond(pending, "accept"));
          await post(host, respond(await deal(host, pending.id), "cancel"));
        },
      );

      await t.test(
        "An 80-message conversation leaves the opening price and booking controls intact",
        async () => {
          const invitation = publish({ target: other.handle });
          await post(sponsor, invitation);
          const opened = await deal(other, invitation.id);
          const longest = "a".repeat(320);
          for (let index = 0; index < 80; index++) {
            const revision = opened.revision + index;
            await post(
              index % 2 ? sponsor : other,
              discuss(
                { id: opened.id, revision },
                index === 0 ? longest : `Line ${index}`,
              ),
            );
          }
          const full = await deal(sponsor, invitation.id);
          assert.equal(full.messages?.length, 80);
          assert.equal(full.messages?.[0].note, longest);
          assert.equal(full.messages?.at(-1)?.note, "Line 79");
          assert.deepEqual(full.offers, opened.offers);
          await post(other, discuss(full, "Line 80"), 409);
          await post(other, respond(full, "accept"));
          assert.equal((await deal(sponsor, invitation.id)).status, "booked");
        },
      );

      await t.test(
        "The deadline stops applications, negotiations and preparation of unplayed spots",
        async (st) => {
          const deadline = Date.now() + 120_000;
          const campaign = publish({
            slots: 2,
            endsAt: new Date(deadline).toISOString(),
          });
          await post(sponsor, campaign);
          const accepted = apply(campaign.id);
          const pending = apply(campaign.id);
          await post(host, accepted);
          await post(other, pending);
          await post(sponsor, respond(await deal(host, accepted.id), "accept"));
          const proposed = new Date(deadline - 30_000).toISOString();
          await post(host, schedule(await deal(host, accepted.id), proposed));
          let now = deadline - 10_000;
          st.mock.method(Date, "now", () => now);
          const missed = await deal(sponsor, accepted.id);
          assert.equal(missed.status, "booked");
          await post(sponsor, respond(missed, "confirmTime"), 409);
          now = deadline;
          const booked = await deal(host, accepted.id);
          const offer = await deal(sponsor, pending.id);
          assert.equal(booked.status, "expired");
          assert.equal(offer.status, "expired");
          await post(hidden, apply(campaign.id), 409);
          await post(sponsor, respond(offer, "accept"), 409);
          await post(other, discuss(offer, "Too late"), 409);
          await post(host, respond(booked, "prepare"), 409);
          assert.equal((await deal(host, accepted.id)).ticket, undefined);
        },
      );

      await t.test(
        "Twelve alternating offers form a bounded price history with the last price still acceptable",
        async () => {
          const invite = publish({ target: other.handle });
          await post(sponsor, invite);
          for (let i = 1; i < 12; i++) {
            const next = i % 2 ? other : sponsor;
            const current = await deal(next, invite.id);
            assert.equal(current.offers.length, i);
            await post(next, counter(current, i % 2 ? 100 : 1));
          }
          const final = await deal(sponsor, invite.id);
          assert.equal(final.offers.length, 12);
          await post(sponsor, counter(final, 50), 409);
          await post(sponsor, respond(final, "accept"));
          const booked = await deal(other, invite.id);
          assert.equal(booked.status, "booked");
          await post(other, respond(booked, "cancel"));
          assert.equal((await deal(sponsor, invite.id)).status, "cancelled");
        },
      );

      await t.test(
        "A creator accepting an invitation and a sponsor accepting a bid compete for the same last spot",
        async () => {
          const campaign = publish({ slots: 2 });
          await post(sponsor, campaign);
          const first = apply(campaign.id);
          const second = apply(campaign.id);
          const invitation = inviteCreator(
            campaign.id,
            other.handle,
            (await board(other)).profileRevision,
          );
          await post(host, first);
          await post(hidden, second);
          await post(sponsor, invitation);
          await post(sponsor, respond(await deal(sponsor, first.id), "accept"));
          const incoming = await deal(sponsor, second.id);
          const invited = await deal(other, invitation.id);
          const race = await Promise.all([
            post(sponsor, respond(incoming, "accept"), [200, 409]),
            post(other, respond(invited, "accept"), [200, 409]),
          ]);
          assert.deepEqual(race.map((r) => r.statusCode).sort(), [200, 409]);
          const awarded = await board(sponsor);
          const booked = awarded.deals.filter(
            (d) => d.campaignId === campaign.id && d.status === "booked",
          );
          assert.equal(booked.length, 2);
          assert.equal(
            awarded.campaigns.find((c) => c.id === campaign.id)?.remaining,
            0,
          );
          await post(sponsor, respond(booked[0], "cancel"));
          assert.equal(
            (await board(sponsor)).campaigns.find((c) => c.id === campaign.id)
              ?.remaining,
            1,
          );
        },
      );

      await t.test(
        "Closing applications preserves the agreed free spot through Host and a measured report",
        async (st) => {
          process.env.FANFOLD_PAYMENTS = "off";
          await post(sponsor, publish(), 409);
          const campaign = publish({ amount: 0, seconds: 5 });
          await post(sponsor, campaign);
          const proposal = apply(campaign.id, 0);
          await post(hidden, proposal);
          const pending = inviteCreator(
            campaign.id,
            other.handle,
            (await board(other)).profileRevision,
          );
          await post(sponsor, pending, 409);
          await post(sponsor, { ...pending, amount: 0 });
          const incoming = await deal(sponsor, proposal.id);
          await post(sponsor, counter(incoming, 3), 409);
          await post(sponsor, respond(incoming, "accept"));
          await post(sponsor, { action: "close", id: campaign.id });
          assert.equal((await deal(other, pending.id)).status, "cancelled");
          assert.equal(
            (await board()).campaigns.some((c) => c.id === campaign.id),
            false,
          );
          await post(host, apply(campaign.id, 0), 409);
          const booked = await deal(hidden, proposal.id);
          assert.equal(booked.status, "booked");
          await post(hidden, respond(booked, "prepare"));
          const ticket = await receipt(sponsor, proposal.id);
          assert.equal(ticket.roomStatus, "ready");
          const room = async () =>
            (
              await request("room?channel=" + hidden.handle, hidden)
            ).json<Room>();
          const ready = await room();
          assert.equal(ready.id, ticket.roomId);
          assert.equal(ready.mode, "free");
          const actor = randomUUID();
          function act(current: Room, action: "start" | "frame") {
            return request("action?channel=" + hidden.handle, hidden, {
              id: current.id,
              actor,
              stageId: current.run.stageId,
              action,
            });
          }
          let now = Date.now();
          st.mock.method(Date, "now", () => now);
          const cue = (await act(ready, "start")).json<Room>();
          now = cue.deadline;
          await tickRooms();
          const show = await room();
          assert.equal(show.status, "playing");
          assert.equal(show.deadline - now, 5000);
          for (let i = 0; i < 10; i++) {
            await act(show, "frame");
            now += 500;
          }
          await tickRooms();
          const complete = await receipt(sponsor, proposal.id);
          assert.equal(complete.roomStatus, "complete");
          assert.equal(complete.report?.seconds, 5);
          assert.equal(complete.report?.observedMs, 4500);
          assert.equal(complete.receipt, undefined);
          assert.deepEqual(
            (await deal(hidden, proposal.id)).ticket?.report,
            complete.report,
          );
          assert.equal((await sql`SELECT 1 FROM ff_payments`).length, 0);
        },
      );
      await t.test(
        "A late QR spot gives viewers a bounded visit window only once playback starts",
        async () => {
          const creator = await register("ensemble");
          await post(creator, {
            action: "profile",
            revision: 0,
            profile: profile(creator.handle, false),
          });
          const destination = "https://brand.example/spring";
          const campaign = publish({
            amount: 0,
            banner: await uploadBanner(),
            destination,
          });
          await post(sponsor, campaign);
          const path = "partners/visits/" + campaign.id;
          const offer = apply(campaign.id, 0);
          await post(creator, offer);
          await post(sponsor, respond(await deal(sponsor, offer.id), "accept"));
          await post(
            creator,
            respond(await deal(creator, offer.id), "prepare"),
          );
          const ticket = await receipt(sponsor, offer.id);
          assert(ticket.roomId);
          await sql`UPDATE ff_partner_campaigns SET ends=now()-interval '2 seconds' WHERE id=${campaign.id}`;
          await request(path, undefined, undefined, 404);
          await request(path, undefined, {}, 404);
          const room = (
            await request("room?channel=" + creator.handle, creator)
          ).json<Room>();
          await request("action?channel=" + creator.handle, creator, {
            id: room.id,
            actor: randomUUID(),
            stageId: room.run.stageId,
            action: "start",
          });
          assert.equal((await request(path)).json().destination, destination);
          await request(path, undefined, {});
          assert.equal(
            (await board(sponsor)).campaigns.find((c) => c.id === campaign.id)
              ?.clicks,
            1,
          );
          await sql`UPDATE ff_rooms SET state=jsonb_set(state,'{startedAt}', to_jsonb(${Date.now() - 601_000}::bigint)) WHERE id=${ticket.roomId}`;
          await request(path, undefined, undefined, 404);
          await request(path, undefined, {}, 404);
        },
      );
      await t.test(
        "Declining a private invitation releases exactly one of the sponsor’s 50 open briefs",
        async () => {
          const advertiser = await register("touring");
          const invite = () => publish({ target: host.handle, amount: 0 });
          const first = invite();
          await post(advertiser, first);
          for (let i = 1; i < 50; i++) await post(advertiser, invite());
          await post(advertiser, invite(), 429);
          await post(host, respond(await deal(host, first.id), "decline"));
          const race = await Promise.all([
            post(advertiser, invite(), [200, 429]),
            post(advertiser, invite(), [200, 429]),
          ]);
          assert.deepEqual(race.map((r) => r.statusCode).sort(), [200, 429]);
          const { deals } = await board(advertiser);
          assert.equal(
            deals.filter((d) => d.status === "negotiating").length,
            50,
          );
          assert.equal(
            deals.find((d) => d.id === first.id)?.status,
            "declined",
          );
        },
      );

      await t.test(
        "A repeated funding confirmation reserves one spot and only the confirming sponsor browser sees the invoice",
        async () => {
          process.env.FANFOLD_PAYMENTS = "on";
          process.env.FANFOLD_VIEWER_PAYER = "external";
          const page = await request("partners", sponsor);
          const account = {
            ...sponsor,
            cookie:
              sponsor.cookie +
              "; " +
              String(page.headers["set-cookie"]).split(";")[0],
          };
          const invitation = publish({ target: other.handle, amount: 13 });
          const { id } = invitation;
          await post(account, invitation);
          await post(other, respond(await deal(other, id), "accept"));
          await post(other, respond(await deal(other, id), "prepare"));
          const active = await deal(account, id);
          assert.equal(active.ticket?.externalPayer, true);
          assert.equal(active.ticket?.fundingRequested, undefined);
          const confirm = respond(active, "fund");
          await Promise.all([post(account, confirm), post(account, confirm)]);
          await post(sponsor, confirm, 409);
          await post(account, respond(active, "release"), 409);
          const payments =
            await sql`SELECT key, hash, external, beneficiary, amount FROM ff_payments`;
          assert.equal(payments.length, 1);
          const [payment] = payments;
          assert.equal(payment.amount, 13);
          assert.equal(payment.external, true);
          assert.equal(payment.beneficiary, other.handle);
          // Supply the pending invoice locally. No payment worker or Fiber node is started.
          const address = "fibd1example";
          await sql`UPDATE ff_payments SET invoice='Open', invoice_address=${address} WHERE key=${payment.key}`;
          const direct = await request(
            "partners/deals/" + id + "/receipt",
            account,
          );
          assert.match(String(direct.headers["cache-control"]), /no-store/);
          assert.deepEqual(direct.json<Ticket>().externalInvoice, {
            address,
            hash: payment.hash,
          });
          assert.equal((await receipt(sponsor, id)).externalInvoice, undefined);
          for (const who of [account, other, undefined]) {
            assert(!JSON.stringify(await board(who)).includes(address));
          }
          assert.equal(network.mock.callCount(), 0);
        },
      );
    } finally {
      await app.close();
      await sql.end();
    }
  },
);
