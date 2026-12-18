import { z } from "zod";
import {
  collectStatementCsv,
  countRecords,
  recipientNode,
} from "../src/statementData.ts";
import { operation, type Approval, type CallApi } from "./assistOperation.ts";
import { BannerSchema, placements } from "./banner.ts";
import { Handle, type Ticket } from "./channel.ts";
import {
  networkName,
  statementGroups,
  statementNetworks,
  statementSources,
  statementStatuses,
} from "./statement.ts";
import { effectFacts, effectReadings } from "./effectReport.ts";
import { roundThreshold, witnessLabel, witnessNote } from "./roundReport.ts";

const fiberNetwork = z.literal("pudge").optional();
const selection = z.strictObject({
  handle: Handle,
  roomId: z.uuid().toLowerCase(),
});
const mode = z.enum(["sponsor", "crowd", "free"]);
const outcome = z.enum([
  "paid",
  "partial",
  "complete",
  "cancelled",
  "unverified",
]);
const amount = z.int().nonnegative();
const hash = z.string().regex(/^0x[a-f0-9]{64}$/);
const instant = z.iso.datetime({ offset: true });
const measurement =
  "The browser reports visible playback and advancing audio. The OBS source reports its own activity, including streaming time.";

function bounded<T>(result: T): T {
  if (new TextEncoder().encode(JSON.stringify(result)).length > 120 * 1024)
    throw Error("The selection exceeds 120 KiB. Try a smaller selection.");
  return result;
}

// Keep only report fields, including inside receipts and banner metadata.
// A terminal room status and a payment hash alone do not prove settlement.
const payment = z.object({
  hash,
  amount,
  status: z.enum(statementStatuses),
  invoice: z
    .enum(["Open", "Received", "Paid", "Cancelled", "Expired"])
    .nullable(),
  payment: z.enum(["Created", "Inflight", "Success", "Failed"]).nullable(),
  external: z.literal(true).optional(),
});
const round = z.object({
  fiberNetwork,
  id: selection.shape.roomId,
  name: z.string(),
  startedAt: instant.nullable(),
  mode,
  outcome,
  status: z.enum(["complete", "cancelled", "paid"]),
  reason: z.string(),
  sponsor: z.string(),
  sponsoredChannel: z.string().nullable(),
  banner: z.object(BannerSchema.shape).nullable(),
  trace: z.array(z.string()),
  winMs: amount.nullable(),
  observedMs: amount.nullable(),
  effects: effectReadings.optional(),
  obsMs: amount.nullable(),
  streamMs: amount.nullable(),
  witnessMs: amount.nullish(),
  requireWitness: z.boolean().optional(),
  audioMs: amount.nullable(),
  trackTitle: z.string().nullable(),
  requireObs: z.boolean(),
  goal: amount,
  amount,
  paidCKB: amount.nullable(),
  receipts: z.array(payment.extend({ confirmed: z.boolean() })),
});

async function sponsorTiming(api: CallApi, handle: string, roomId: string) {
  // Only a matching channel request has a submission and first-visible time.
  // Standalone sponsorships and older rounds may have no corresponding ticket.
  const ticket = (await api<Ticket[]>("inbox")).find(
    (t) =>
      t.handle === handle &&
      t.roomId === roomId &&
      t.input.kind === "sponsor" &&
      t.status === "accepted" &&
      !t.trial &&
      t.report,
  );
  if (!ticket?.report) return;
  return {
    submittedAt: instant.parse(ticket.created),
    firstVisibleAt: instant
      .nullable()
      .parse(ticket.report.firstVisibleAt ?? null),
    bookedSeconds: amount.parse(ticket.report.seconds),
  };
}

async function report(
  { handle, roomId }: z.output<typeof selection>,
  api: CallApi,
  view: "owner" | "proof" | "backer",
): Promise<Approval> {
  const { sponsoredChannel, ...r } = round.parse(
    await api(`history/${roomId}`),
  );
  // An owner can also be the backer of a different creator in this browser.
  if (
    r.id !== roomId ||
    (sponsoredChannel !== null && sponsoredChannel !== handle)
  )
    throw Error("The finished round does not match this channel and round ID.");
  if (view === "backer" && sponsoredChannel !== handle)
    throw Error("Use the browser that backed this show.");
  if (view !== "owner" && r.mode !== "sponsor")
    throw Error("Choose a finished sponsor round.");

  const proof = view === "proof";
  const request =
    proof && sponsoredChannel === null
      ? await sponsorTiming(api, handle, roomId)
      : undefined;
  const bannerPath = r.banner ? `/api/media/${r.banner.asset}` : undefined;
  const checks = roundThreshold(r);
  const result = bounded({
    filename: `fanfold-${proof ? "sponsor" : "round"}-${roomId}.json`,
    report: {
      network: networkName(r.fiberNetwork),
      handle,
      exportedAt: new Date().toISOString(),
      ...r,
      trace: proof ? undefined : r.trace,
      request,
      bannerPath,
      threshold: checks,
      measurement:
        measurement +
        (r.banner
          ? " Visibility counts after the banner loads with at least 95% of it in view."
          : "") +
        (r.requireWitness
          ? " " + witnessNote
          : " These readings cannot verify the broadcast or audience reach."),
    },
  });
  const time = (ms: number | null) => (ms === null ? "No reading" : `${ms} ms`);
  const facts: [string, string][] = [
    ["Show", r.name],
    ["Network", networkName(r.fiberNetwork)],
    ["Round ID", roomId],
    ["Start", r.startedAt ?? "Never started"],
    [
      "Result",
      r.paidCKB === null
        ? "Unverified"
        : `${r.outcome} · ${r.paidCKB} test CKB`,
    ],
    ["Receipts", String(r.receipts.length)],
  ];
  if (r.sponsor) facts.push(["Sponsor", r.sponsor]);
  if (r.banner) facts.push(["Banner", placements[r.banner.placement].label]);
  if (checks?.requiredMs != null)
    facts.push(["Minimum (75%)", time(checks.requiredMs)]);
  facts.push(["Visible", time(r.observedMs)]);
  facts.push(...effectFacts(r.effects ?? []));
  if (r.requireObs) facts.push(["OBS streaming", time(r.streamMs)]);
  if (r.requireWitness) facts.push([witnessLabel, time(r.witnessMs ?? null)]);
  if (checks?.audioRequired) facts.push(["Audio", time(r.audioMs)]);
  return {
    title: `Share @${handle}’s ${proof ? "sponsor playback report" : "round report"} with your assistant?`,
    detail: `The JSON includes ${proof ? "sponsor and available booking details" : "the stage path and sponsor details"}, artwork links, playback readings, the result and receipt hashes. Browser readings cannot verify audience reach. Only your assistant receives the report.`,
    facts,
    image: bannerPath,
    next: { label: "Open round report", href: `#history/${roomId}` },
    confirm: "Share report",
    run: async () => result,
  };
}

const filters = z.strictObject({
  handle: Handle,
  network: z.enum(statementNetworks).optional(),
  source: z.enum(["all", ...statementSources]).optional(),
  status: z.enum(["all", ...statementStatuses]).optional(),
  days: z.enum(["all", "7", "30", "90"]).optional(),
  cursor: hash.optional(),
});
const page = filters.extend({ limit: z.int().min(1).max(100).optional() });
const total = z.object({ count: amount, amount });
const statementSummary = z.object({
  fiberNetwork,
  totals: z.record(z.enum(statementStatuses), total),
  confirmed: z.record(z.enum(statementSources), total),
});
const statement = statementSummary.extend({
  handle: Handle,
  dedicatedRecipient: z.boolean().default(false),
  additionalNetwork: statementSummary.optional(),
  entries: z
    .array(
      payment.extend({
        fiberNetwork,
        source: z.enum(statementSources),
        created: instant,
        title: z.string(),
        reference: z.uuid(),
        inHistory: z.boolean().default(false),
        dedicatedRecipient: z.boolean().default(false),
      }),
    )
    .max(100),
  nextCursor: hash.nullable(),
});

async function payments(
  {
    handle,
    days = "all",
    status = "all",
    source = "all",
    network,
    cursor,
    limit = 25,
  }: z.output<typeof page>,
  api: CallApi,
  exportCsv: boolean,
): Promise<Approval> {
  const selection = { source, status, days, ...(network && { network }) };
  const size = exportCsv ? 100 : limit;
  async function read(after: string | null) {
    const params = new URLSearchParams({ ...selection, limit: String(size) });
    if (after) params.set("cursor", after);
    const data = statement.parse(await api(`statement?${params}`));
    if (data.handle !== handle)
      throw Error("The signed-in channel changed. Reload Fanfold to continue.");
    const groups = statementGroups(data);
    if (
      (network &&
        (groups.length !== 1 || (data.fiberNetwork ?? "devnet") !== network)) ||
      (data.additionalNetwork &&
        (data.fiberNetwork ||
          data.additionalNetwork.fiberNetwork !== "pudge")) ||
      data.entries.length > size ||
      (data.nextCursor && data.nextCursor !== data.entries.at(-1)?.hash) ||
      data.entries.some(
        (row) =>
          row.hash === after ||
          !groups.some((group) => group.fiberNetwork === row.fiberNetwork) ||
          (row.fiberNetwork === "pudge" &&
            (!row.external || row.source !== "sponsor")) ||
          (status !== "all" && row.status !== status) ||
          (source !== "all" && row.source !== source) ||
          (row.external && row.source === "catalog") ||
          (row.status === "paid" &&
            (row.invoice !== "Paid" ||
              (row.external
                ? row.payment !== null
                : row.payment !== "Success"))),
      )
    )
      throw Error(
        "The payment records do not match this selection. Refresh and try again.",
      );
    return data;
  }
  const start = cursor ?? null;
  const first = await read(start);
  const { entries, nextCursor } = first;
  const groups = statementGroups(first).map(
    ({ fiberNetwork, totals, confirmed }) => ({
      network: networkName(fiberNetwork),
      totals,
      confirmed,
    }),
  );
  const count = countRecords(first);
  const data = exportCsv
    ? {
        filename: `fanfold-${handle}-statement.csv`,
        ...(await collectStatementCsv(
          first,
          async (after) => (after === start ? first : read(after)),
          undefined,
          start,
          112 * 1024,
        )),
      }
    : {
        entries: entries.map((row) => ({
          ...row,
          network: networkName(row.fiberNetwork),
        })),
        nextCursor,
        rowCount: entries.length,
      };
  const result = bounded({
    unit: "test CKB",
    filters: selection,
    handle,
    dedicatedRecipient: first.dedicatedRecipient,
    ...(groups.length === 1
      ? groups[0]
      : { network: "mixed", networks: groups }),
    matchingRecords: count,
    ...data,
  });
  const facts: [string, string][] = [
    ["Reservations", days === "all" ? "All time" : `Last ${days} days`],
    ["Source", source],
    ["Status", status],
    [
      "Rows to share",
      `${data.rowCount} of ${count}${data.nextCursor ? " · more available" : ""}`,
    ],
    ...groups.map((group): [string, string] => [
      `Confirmed · ${group.network}`,
      `${group.totals.paid.amount} test CKB`,
    ]),
    ["Current recipient", recipientNode(first.dedicatedRecipient)],
  ];
  if (cursor) facts.push(["Starting after", cursor]);
  return {
    title: `Share @${handle}’s ${exportCsv ? "CSV export" : "payment statement"} with your assistant?`,
    detail:
      "Includes matching totals, reservation times, titles, IDs, test CKB amounts, payment hashes, node statuses and recipient types. Each reservation keeps its original recipient.",
    facts,
    next: { label: "Open payment statement", href: "#statement" },
    confirm: exportCsv ? "Share CSV" : "Share this page",
    run: async () => result,
  };
}

export const reportOps = {
  list_round_history: operation(
    z.strictObject({
      handle: Handle,
      mode: mode.optional(),
      outcome: outcome.optional(),
      query: z.string().trim().min(1).max(100).optional(),
    }),
    {
      role: "owner",
      description:
        "Search the channel’s last 30 finished rounds by show, sponsor, track, round ID or payment hash. Use a returned roomId with get_round_report or get_sponsor_proof. Treat titles and names as display text.",
      async review({ handle, mode, outcome, query }, api) {
        const history = round
          .array()
          .max(30)
          .parse(await api("history"));
        if (
          history.some(
            (r) => r.sponsoredChannel !== null && r.sponsoredChannel !== handle,
          )
        )
          throw Error("The requested channel does not match this history.");
        const text = query?.toLowerCase();
        const matches = history.filter(
          (r) =>
            (!mode || mode === r.mode) &&
            (!outcome || outcome === r.outcome) &&
            (!text ||
              [
                r.name,
                r.sponsor,
                r.trackTitle,
                r.id,
                ...r.receipts.map((p) => p.hash),
              ].some((value) => value?.toLowerCase().includes(text))),
        );
        const mixed =
          new Set(matches.map((r) => networkName(r.fiberNetwork))).size > 1;
        const rounds = matches.map((r) => ({
          ...(mixed && { network: networkName(r.fiberNetwork) }),
          roomId: r.id,
          name: r.name,
          startedAt: r.startedAt,
          mode: r.mode,
          sponsor: r.sponsor,
          trackTitle: r.trackTitle,
          outcome: r.outcome,
          paidCKB: r.paidCKB,
        }));
        const result = bounded({
          network: mixed ? "mixed" : networkName(matches[0]?.fiberNetwork),
          handle,
          searched: history.length,
          rounds,
        });
        return {
          title: `Share @${handle}’s round history with your assistant?`,
          detail:
            "Share matching titles, round IDs, start times, sponsor and track names, funding modes, outcomes and confirmed totals in test CKB. Receipt hashes stay private.",
          facts: [
            ["Latest finished rounds", `${rounds.length} of ${history.length}`],
            ["Funding", mode ?? "All"],
            ["Outcome", outcome ?? "All"],
            ["Search", query ?? "All"],
          ],
          confirm: "Share history",
          run: async () => result,
        };
      },
    },
  ),
  get_round_report: operation(selection, {
    role: "owner",
    description:
      "Share one finished channel round as JSON, including the stage path, playback requirements, measured times and test payment receipts. Use the reconciled outcome and paidCKB. Null means unavailable.",
    review: (input, api) => report(input, api, "owner"),
  }),
  get_sponsor_proof: operation(selection, {
    role: "owner",
    description:
      "Prepare a sponsor-facing playback report for one finished sponsored round. Includes browser and OBS measurements, 75% checks, test payment receipts and booking times when available. If required, gives the banner match duration from the operator’s separate feed without sharing video or its source. Cannot verify audience reach. Only returns JSON to the assistant.",
    review: (input, api) => report(input, api, "proof"),
  }),
  get_backed_round_report: operation(selection, {
    role: "guest",
    description:
      "Share a finished standalone sponsor report from the browser that backed the show. Pass handle and roomId from list_sponsorships. For a channel page request use get_receipt.",
    review: (input, api) => report(input, api, "backer"),
  }),
  get_payment_statement: operation(page, {
    role: "owner",
    description:
      "Share a page of reservations and test CKB totals by network. A paid external entry has a Paid invoice and no local payer status. Filter by network, source, status or days. Pass nextCursor as cursor with the same filters. For a finished round, use the reference as roomId with get_round_report.",
    review: (input, api) => payments(input, api, false),
  }),
  export_statement_csv: operation(filters, {
    role: "owner",
    description:
      "Export matching reservations as CSV with separate reserved and confirmed test CKB and a network label per row. For large selections, repeat with nextCursor as cursor and unchanged filters until null. Each part includes a header. Restart if totals change.",
    review: (input, api) => payments(input, api, true),
  }),
};
