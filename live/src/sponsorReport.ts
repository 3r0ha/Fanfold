import type { Ticket } from "../shared/channel.ts";
import { tracks } from "../shared/music.ts";
import { measuredEffects, videoTerms } from "../shared/effectReport.ts";
import { witnessCheck, witnessNote } from "../shared/roundReport.ts";
import { verified } from "./receiptLinks.ts";

// Match the server's whole-millisecond comparison. Rounding to hundredths
// would make a placement one millisecond short look as if it qualified.
import { requiredMs } from "../shared/playback.ts";
export { requiredMs };
export const bannerTiming =
  "Visibility counts once the image loads and at least 95% of the banner is in view.";

export function playbackReport(ticket: Ticket) {
  const { report, input, roomStatus, receipt } = ticket;
  if (
    !report ||
    !input.amount ||
    ticket.trial ||
    (roomStatus !== "paid" && roomStatus !== "cancelled")
  )
    return null;
  const { seconds, observedMs, audioMs, obsMs, streamMs } = report;
  const effects = measuredEffects(report.effects);
  const { banner } = input;
  const requireObs = !!input.requireObs;
  const requireWitness = !!input.requireWitness;
  const hasObs = requireObs || obsMs !== undefined || streamMs !== undefined;
  const audio = input.kind === "music" || audioMs !== undefined;
  const track = audio
    ? (tracks.find((t) => t.id === input.source)?.title ?? "Live audio")
    : undefined;
  const minimum = requiredMs(seconds);
  const paid = verified(ticket);
  const status = paid
    ? "paid"
    : roomStatus === "cancelled"
      ? "cancelled"
      : "unverified";
  const settled =
    paid && receipt ? receipt.amount : status === "cancelled" ? 0 : null;
  const measurement =
    "The host preview or browser overlay reports visible time for the final scene." +
    (banner ? ` ${bannerTiming}` : "") +
    (audio ? " The host player reports advancing, unmuted audio." : "") +
    (input.kind === "video" ? " " + videoTerms : "") +
    (effects?.length
      ? " Each played effect scene has its own 75% minimum."
      : "") +
    (hasObs
      ? " The OBS browser source reports its own activity. Streaming time is included in active time."
      : "") +
    (requireWitness
      ? " " + witnessNote
      : " Browser reports cannot independently verify the broadcast or audience reach.");
  // Banner messages are notes for the host. Export only the on-air creative.
  // Never include the private ticket identifier, guest credentials or stream URL.
  return {
    network:
      ticket.fiberNetwork === "pudge"
        ? "CKB testnet Pudge"
        : "local Fiber devnet",
    channel: ticket.handle,
    round: ticket.roomId,
    submittedAt: ticket.created,
    startedAt: report.startedAt,
    firstVisibleAt: report.firstVisibleAt,
    status,
    reason: ticket.reason,
    type: input.kind,
    ...(input.kind === "video" &&
      ticket.videoChoice && {
        videoChoice: ticket.videoChoice,
        videoStopped: !!ticket.videoStopped,
      }),
    name: input.name,
    message: banner ? undefined : input.message,
    banner,
    bannerPath: banner && `/api/media/${banner.asset}`,
    track,
    quotedTestCkb: input.amount,
    settledTestCkb: settled,
    ...(ticket.externalPayer && {
      externalPayer: true,
      paymentEvidence:
        "Fanfold can check only the receiving invoice. The sender checks the external wallet separately.",
    }),
    receipt:
      paid && receipt
        ? { hash: receipt.hash, amount: receipt.amount, status: receipt.status }
        : undefined,
    ...(requireWitness && { witnessMs: report.witnessMs ?? null }),
    browserPlayback: {
      seconds,
      observedMs,
      audioMs,
      obsMs,
      streamMs,
      ...(effects && { effects }),
    },
    threshold: {
      percent: 75,
      requiredMs: minimum,
      visibilityMet: observedMs >= minimum,
      ...(effects && {
        effectsMet: effects.every((e) => e.observedMs >= e.requiredMs),
      }),
      audioMet: audio ? (audioMs ?? 0) >= minimum : undefined,
      requireObs,
      streamMet: requireObs ? (streamMs ?? 0) >= minimum : undefined,
      ...witnessCheck(requireWitness, report.witnessMs, minimum),
    },
    measurement,
  };
}
