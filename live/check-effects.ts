// node live/check-effects.ts
// Real private Fiber transfers and Fanfold routes. The host, viewer and
// visibility signals are synthetic. No HTTP listener, camera or player.
import { randomUUID } from "node:crypto";
import { check, runPrivateCheck } from "./check-private.ts";
import type { Channel, RequestInput, Ticket } from "./shared/channel.ts";
import { extras } from "./shared/extras.ts";
const cases: RequestInput[] = [
  {
    kind: "mask",
    name: "Kit",
    message: "No face in frame",
    source: "Alley cat",
    amount: 1,
  },
  { kind: "challenge", name: "Luna", message: "Spin the wheel", amount: 1 },
  {
    kind: "video",
    name: "Alex",
    message: "Can you play this?",
    source: "https://youtu.be/abcdefghijk?t=42",
    amount: 1,
  },
];
const handle = "qa-effects-" + randomUUID().slice(0, 8);
if (import.meta.main)
  await runPrivateCheck("effects", async ({ call, play }) => {
    const registration = await call("account/register", "", {
      handle,
      password: randomUUID(),
      name: "Effect check",
    });
    const owner = String(registration.headers["set-cookie"]).split(";")[0];
    const channel = registration.json<Channel>();
    channel.page.challenge = extras.find((s) => s.name === "Spin cycle");
    check(channel.page.challenge, "Missing Spin cycle.");
    for (const offer of channel.page.offers) {
      if (cases.some((input) => input.kind === offer.kind)) {
        check(offer.amount === 1, "Expected a one-unit minimum.");
        offer.seconds = 5;
      }
    }
    const { revision } = (
      await call("account/page", owner, channel)
    ).json<Channel>();
    const route = "channel/" + handle;
    const guest = String((await call(route)).headers["set-cookie"]).split(
      ";",
    )[0];
    for (const input of cases) {
      const id = randomUUID();
      const ticket = async () =>
        (await call("tickets/" + id, guest)).json<Ticket>();
      await call(route + "/request", guest, { id, revision, input });
      const accepted = (
        await call("inbox/" + id + "/accept", owner, {})
      ).json<Ticket>();
      await call("tickets/" + id + "/fund", guest, {});
      const {
        hash,
        ticket: t,
        final,
        held,
        outcome,
      } = await play({
        accepted,
        owner,
        ticket,
        paid: input.kind !== "mask",
        ready(ready) {
          if (input.kind === "video")
            check(
              ready.scenario.stages.some(
                (s) =>
                  s.video?.youtube === "abcdefghijk" && s.video.start === 42,
              ),
              "The host did not receive the requested clip.",
            );
        },
        started(current) {
          if (input.kind === "video")
            check(
              !current.scenario.stages.some((s) => s.video),
              "A tip started a clip without host opt-in.",
            );
        },
        async signal(r, stage, send) {
          if (stage.mode === "random") {
            check(typeof r.draw === "number", "Expected an actual spin.");
            await send({ action: "effect", effect: "wheel" });
          } else if (stage.mode === "host") {
            await send({
              action: "event",
              event: { type: "choose", index: 0 },
            });
          } else if (stage.mode === "win") {
            // Report the donation alert alone. A missing mask must cancel,
            // whereas a video suggestion needs no player or watch time.
            await send({ action: "frame" });
          }
        },
      });
      const reading = t.report!.effects?.[0];
      if (input.kind === "mask")
        check(
          reading?.kind === "mask" &&
            reading.observedMs === 0 &&
            /mask/i.test(final.reason),
          "Missing mask did not cancel.",
        );
      if (input.kind === "challenge")
        check(
          reading?.kind === "wheel" && reading.observedMs >= reading.requiredMs,
          "Wheel did not meet its display threshold.",
        );
      if (input.kind === "video")
        check(
          !reading &&
            t.input.source === input.source &&
            t.input.message === input.message,
          "Unexpected video tip.",
        );
      console.info(
        JSON.stringify({
          kind: input.kind,
          amountTestCKB: input.amount,
          hash,
          held,
          status: final.status,
          final: outcome,
          syntheticAlertMs: final.observedMs,
          effect: reading,
        }),
      );
    }
  });
