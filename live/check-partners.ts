// node live/check-partners.ts
// Two real 1 test CKB private-devnet holds, one payout. Simulated display
// and OBS signals only. No live broadcast or platform API calls.
// FANFOLD_CHECK_WITNESS=on npm run --silent live:partners prints one
// shareable JSON document after both runs pass, including the frame check.
import { randomUUID } from "node:crypto";
import { PNG } from "pngjs";
import { bannerSample } from "./tests/bannerSample.ts";
import { bannerReader, frameBytes } from "./server/witness.ts";
import { check, runPrivateCheck } from "./check-private.ts";
import { invoiceCurrency } from "./server/fiberNetwork.ts";
import {
  placementSimulation,
  validatePlacementRuns,
} from "./shared/placementRuns.ts";
import { requiredMs } from "./shared/playback.ts";
import type { Ticket } from "./shared/channel.ts";
import type { Brief, PartnerBoard, PartnerCommand } from "./shared/partners.ts";

type WithoutActor<T> = T extends PartnerCommand ? Omit<T, "actor"> : never;

if (import.meta.main)
  await runPrivateCheck("partners", async ({ app, call, play }) => {
    const { registerPartners } = await import("./server/partners.ts");
    await registerPartners(app);
    const board = async (cookie = "") =>
      (await call("partners", cookie)).json<PartnerBoard>();

    async function account(name: string) {
      const handle = "qa-" + name + "-" + randomUUID().slice(0, 8);
      const register = await call("account/register", "", {
        handle,
        password: randomUUID(),
        name,
      });
      const session = String(register.headers["set-cookie"]).split(";")[0];
      const opened = await call("partners", session);
      const guest = String(opened.headers["set-cookie"]).split(";")[0];
      const current = opened.json<PartnerBoard>();
      check(
        current.actor === handle &&
          current.externalPayer &&
          guest.startsWith("fanfold_guest="),
        "Expected account and guest cookies in external payer mode.",
      );
      const cookie = session + "; " + guest;
      return {
        handle,
        cookie,
        session,
        post: (command: WithoutActor<PartnerCommand>) =>
          call("partners", cookie, { ...command, actor: handle }),
        board: () => board(cookie),
      };
    }

    const creator = await account("creator");
    const sponsor = await account("sponsor");
    await creator.post({
      action: "profile",
      revision: 0,
      profile: {
        listed: true,
        pitch: "Weekly gaming club",
        category: "Gaming",
        language: "English",
        platform: "Other",
        url: "https://stream.example.invalid/club",
        schedule: "Tuesday",
        targetAudience: {
          ages: ["25–34"],
          genders: [],
          regions: ["Europe"],
          interests: ["Gaming"],
        },
      },
    });
    const { png, frame } = bannerSample();
    const independent = process.env.FANFOLD_CHECK_WITNESS === "on";
    const seconds = 5;
    const minimum = requiredMs(seconds);
    const runs = [];
    const { witnessTarget, observeBanner } = await import("./server/room.ts");
    const { sql } = await import("./server/db.ts");
    if (independent) process.env.FANFOLD_WITNESS_CHANNELS = creator.handle;
    const reader = bannerReader(creator.handle, {
      target: witnessTarget,
      observe: observeBanner,
      image: async (asset) =>
        (await sql`SELECT body FROM ff_media WHERE id=${asset}`)[0]?.body,
    });
    const blank = Buffer.alloc(frameBytes);
    const upload = await call(
      "media/image",
      sponsor.cookie,
      PNG.sync.write(png),
    );
    const asset = upload.json<{ id: string }>().id;
    const placement = "lower";
    // Run the cancellation first. Only proceed to payout if both nodes
    // confirmed release and the campaign returned the reserved seat.
    for (const slots of [1, 2]) {
      const streaming = slots === 2;
      const campaignId = randomUUID();
      const id = randomUUID();
      const brief: Brief = {
        title: "Tournament break",
        brand: "QA Arcade",
        description: "Show the banner between matches.",
        message: "See you at the final.",
        banner: { asset, placement },
        requireObs: true,
        ...(independent && { requireWitness: true }),
        slots,
        category: "Gaming",
        language: "Any",
        targetAudience: {
          ages: ["25–34"],
          genders: [],
          regions: [],
          interests: ["Gaming"],
        },
        amount: 3,
        seconds,
        endsAt: new Date(Date.now() + 3600000).toISOString(),
      };
      const remaining = (b: PartnerBoard) =>
        b.campaigns.find((c) => c.id === campaignId)?.remaining;
      const deal = (b: PartnerBoard) => b.deals.find((d) => d.id === id);
      const path = "partners/deals/" + id + "/receipt";
      const ticket = async (cookie = sponsor.cookie) =>
        (await call(path, cookie)).json<Ticket>();

      await sponsor.post({ action: "publish", id: campaignId, brief });
      check(
        remaining(await board()) === slots,
        "Expected an open public brief.",
      );
      await creator.post({
        action: "apply",
        id,
        campaignId,
        amount: 2,
        note: "I can run this on Tuesday.",
      });
      await sponsor.post({
        action: "counter",
        id,
        revision: 1,
        amount: 1,
        note: "One spot at this rate.",
      });
      await creator.post({ action: "accept", id, revision: 2 });
      const reserved = await sponsor.board();
      const booking = deal(reserved);
      check(
        booking?.status === "booked" &&
          booking.offers.length === 2 &&
          booking.offers[0].by === creator.handle &&
          booking.offers[0].amount === 2 &&
          booking.offers[1].by === sponsor.handle &&
          booking.offers[1].amount === 1 &&
          remaining(reserved) === slots - 1,
        "Unexpected booking or negotiated price.",
      );
      await creator.post({ action: "prepare", id, revision: booking.revision });
      const started = deal(await sponsor.board());
      const accepted = await ticket();
      check(
        started?.status === "started" &&
          started.ticket?.id === id &&
          accepted.id === id &&
          accepted.handle === creator.handle &&
          accepted.status === "accepted" &&
          accepted.roomStatus === "funding" &&
          !accepted.fundingRequested &&
          !accepted.externalInvoice &&
          accepted.input.kind === "sponsor" &&
          accepted.input.name === brief.brand &&
          accepted.input.message === brief.message &&
          accepted.input.banner?.asset === asset &&
          accepted.input.banner.placement === placement &&
          accepted.input.requireObs &&
          !!accepted.input.requireWitness === independent &&
          accepted.input.amount === 1 &&
          accepted.seconds === brief.seconds,
        "The approved spot changed before funding.",
      );

      const fund = { action: "fund" as const, id, revision: started.revision };
      await sponsor.post(fund);
      const {
        hash,
        invoiceCreatedAt,
        ticket: result,
        final,
        held,
        outcome,
      } = await play({
        accepted,
        owner: creator.cookie,
        ticket,
        paid: streaming,
        async beforeSend(open) {
          // Lists and other sessions never supply payment instructions.
          await call(path, creator.cookie, undefined, 404);
          check(
            !(await ticket(sponsor.session)).externalInvoice &&
              !deal(await sponsor.board())?.ticket?.externalInvoice &&
              !deal(await creator.board())?.ticket?.externalInvoice,
            "Open invoice visible outside the requesting sponsor browser.",
          );
          await sponsor.post(fund);
          check(
            (await ticket()).externalInvoice?.hash ===
              open.externalInvoice?.hash,
            "Retry changed the open invoice.",
          );
        },
        ready(room) {
          const card = room.scenario.stages.find((s) => s.mode === "win");
          check(
            room.mode === "sponsor" &&
              room.requireObs &&
              room.sponsor === brief.brand &&
              room.banner?.asset === asset &&
              card?.banner?.asset === asset &&
              card.banner.placement === placement &&
              card.seconds === brief.seconds,
            "Host did not receive the booked banner.",
          );
        },
        async signal(_room, stage, send) {
          if (stage.mode === "win") {
            if (independent) await reader(streaming ? frame : blank);
            await send({
              action: "frame",
              obs: streaming || independent ? "streaming" : "active",
            });
          }
        },
      });
      const after = await sponsor.board();
      const receipt = deal(after)?.ticket;
      const publicBoard = await board();
      check(
        result.report?.streamMs === final.streamMs &&
          (!independent ||
            (result.report?.witnessMs === final.witnessMs &&
              (streaming
                ? (final.witnessMs ?? 0) >= minimum
                : final.witnessMs === 0))) &&
          (streaming
            ? final.streamMs === final.observedMs &&
              receipt?.receipt?.hash === hash &&
              receipt.receipt.amount === 1
            : (independent
                ? (final.streamMs ?? 0) >= minimum &&
                  /banner|independent/i.test(final.reason)
                : final.streamMs === 0 && /OBS.*75%/i.test(final.reason)) &&
              !receipt?.receipt) &&
          receipt?.roomStatus === final.status &&
          !receipt.externalInvoice &&
          remaining(publicBoard) === slots - Number(streaming) &&
          publicBoard.creators.find((c) => c.handle === creator.handle)
            ?.completed === Number(streaming),
        "Unexpected sponsor report, completed count or remaining seats.",
      );
      if (independent) {
        // Never serialize entire tickets, raw node replies or credentials.
        check(
          final.streamMs !== undefined &&
            final.witnessMs !== undefined &&
            result.report?.seconds === seconds,
          "Expected complete playback data.",
        );
        runs.push({
          hash,
          status: final.status,
          observedMs: final.observedMs,
          streamMs: final.streamMs,
          witnessMs: final.witnessMs,
          invoice: outcome[0],
          payment: outcome[1],
          heldInvoice: held[0],
          heldPayment: held[1],
          createdAt: invoiceCreatedAt,
        });
        continue;
      }
      console.info(
        JSON.stringify({
          slots,
          remaining: remaining(publicBoard),
          amountTestCKB: 1,
          hash,
          held,
          status: final.status,
          final: outcome,
          syntheticDisplayMs: final.observedMs,
          syntheticStreamMs: final.streamMs,
          syntheticBannerMs: final.witnessMs,
        }),
      );
    }
    if (independent) {
      console.info(
        JSON.stringify(
          validatePlacementRuns({
            network: "local Fiber devnet",
            currency: invoiceCurrency,
            amount: 1,
            durationMs: seconds * 1000,
            requiredMs: minimum,
            simulation: placementSimulation,
            runs,
          }),
          null,
          2,
        ),
      );
    }
  });
