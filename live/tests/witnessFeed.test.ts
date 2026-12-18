import assert from "node:assert/strict";
import { test } from "node:test";
import { feedHeartbeat, frameBytes } from "../server/witness.ts";
import { attachWitnessFeeds } from "../server/witnessFeed.ts";
import { WITNESS_FRESH_MS } from "../shared/partners.ts";
import type { Ticket } from "../shared/channel.ts";

test("reader health samples only fresh, complete frames and throttles a busy pipe", async () => {
  let time = 2_000;
  const samples: number[] = [];
  const pulse = feedHeartbeat(
    async (fresh) => {
      if (fresh()) samples.push(time);
    },
    () => time,
  );
  pulse.frame(frameBytes - 1, time);
  pulse.frame(frameBytes, time + 1);
  pulse.frame(frameBytes, time - 400);
  assert.deepEqual(samples, []);
  pulse.frame(frameBytes, time - 399);
  await pulse.flush();
  time += 999;
  pulse.frame(frameBytes, time);
  await pulse.flush();
  time++;
  pulse.frame(frameBytes, time);
  await pulse.flush();
  assert.deepEqual(samples, [2_000, 3_000]);
});

test("a delayed write cannot mark stale input fresh or queue frames behind it", async () => {
  let time = 0,
    calls = 0,
    saved = 0;
  const pulse = feedHeartbeat(
    async (fresh) => {
      calls++;
      await Promise.resolve();
      if (calls === 2) throw Error("database unavailable");
      if (fresh()) saved++;
    },
    () => time,
  );
  pulse.frame(frameBytes, time);
  time += 1_000;
  pulse.frame(frameBytes, time);
  await pulse.flush();
  assert.equal(calls, 1);
  assert.equal(saved, 0);
  pulse.frame(frameBytes, time);
  await pulse.flush();
  time += 1_000;
  pulse.frame(frameBytes, time);
  await pulse.flush();
  assert.equal(calls, 3);
  assert.equal(saved, 1);
});

type Board = Parameters<typeof attachWitnessFeeds>[0];
type Deal = Board["deals"][number];
const enabled = new Set(["streamer"]);
function spot(changes: Partial<Deal> = {}): Deal {
  return {
    id: "spot",
    creator: "streamer",
    sponsor: "sponsor",
    campaignId: "brief",
    status: "booked",
    ...changes,
  };
}
function board(deals: Deal[], actor: string | null = "sponsor"): Board {
  return {
    actor,
    deals,
    campaigns: [
      { id: "brief", sponsor: "sponsor", requireWitness: true },
      { id: "ordinary", sponsor: "sponsor", requireWitness: false },
    ],
  };
}

test("a private booking shows the database age band without timestamps or video", async () => {
  for (const [age, expected] of [
    [0, "recent"],
    [WITNESS_FRESH_MS, "recent"],
    [WITNESS_FRESH_MS + 0.1, "stale"],
    [-1, "unknown"],
    [NaN, "unknown"],
    [Infinity, "unknown"],
  ] as const) {
    const booking = spot();
    await attachWitnessFeeds(
      board([booking], "streamer"),
      enabled,
      async () => [{ handle: "streamer", age }],
    );
    assert.deepEqual(booking, spot({ witnessFeed: expected }));
  }
});

test("disabled channels, missing rows and failed reads have distinct results", async () => {
  const bookings = [
    spot(),
    spot({ id: "next" }),
    spot({ id: "other", creator: "offline" }),
  ];
  let reads = 0;
  await attachWitnessFeeds(board(bookings), enabled, async (handles) => {
    reads++;
    assert.deepEqual(handles, ["streamer"]);
    return [];
  });
  assert.equal(reads, 1);
  assert.deepEqual(
    bookings.map((d) => d.witnessFeed),
    ["missing", "missing", "disabled"],
  );
  const booking = spot();
  await attachWitnessFeeds(board([booking]), enabled, async () => {
    throw Error("database unavailable");
  });
  assert.equal(booking.witnessFeed, "unknown");
});

function started(
  roomStatus: Ticket["roomStatus"],
  changes: Partial<Ticket> = {},
) {
  return spot({
    status: "started",
    ticket: {
      id: "spot",
      handle: "streamer",
      status: "accepted",
      roomStatus,
      seconds: 12,
      created: "2030-01-01T10:00:00Z",
      input: {
        kind: "sponsor",
        amount: 4,
        name: "Sponsor",
        message: "",
        requireObs: true,
        requireWitness: true,
      },
      ...changes,
    },
  });
}
test("only both parties to an active verified booking can see the feed", async () => {
  let reads = 0;
  const load = async () => {
    reads++;
    return [{ handle: "streamer", age: 150 }];
  };
  for (const actor of [null, "visitor"]) {
    const sample = board([spot(), started("playing")], actor);
    await attachWitnessFeeds(sample, enabled, load);
    assert.ok(sample.deals.every((d) => !("witnessFeed" in d)));
  }
  const past = board([
    spot({ status: "negotiating" }),
    spot({ status: "expired" }),
    spot({ status: "cancelled" }),
    spot({ campaignId: "ordinary" }),
    spot({ sponsor: "other" }),
    started("paid"),
    started("cancelled"),
    started("settling"),
    started("funding", { trial: true }),
    started("ready", { id: "different" }),
    started("playing", { handle: "other" }),
  ]);
  await attachWitnessFeeds(past, enabled, load);
  assert.equal(reads, 0);
  assert.ok(past.deals.every((d) => !("witnessFeed" in d)));
  for (const actor of ["sponsor", "streamer"]) {
    const sample = board(
      [spot(), started("funding"), started("ready"), started("playing")],
      actor,
    );
    await attachWitnessFeeds(sample, enabled, load);
    assert.ok(sample.deals.every((d) => d.witnessFeed === "recent"));
  }
  assert.equal(reads, 2);
});
