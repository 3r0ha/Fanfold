// Consume a trusted operator's decoded video. Browser clients do not choose a
// video source, submit matches or send timestamps. Never store frames.
import type { Banner } from "../shared/banner.ts";
import { Handle } from "../shared/channel.ts";
import { createBannerDetector } from "./bannerVision.ts";
import { recordFrame } from "./witnessFeed.ts";

export const videoWidth = 640,
  videoHeight = 360;
export const frameBytes = videoWidth * videoHeight * 3;
const maxAgeMs = 400;
type Target = Banner & { roomId: string; deadline: number };
type Reader = {
  target: (handle: string) => Promise<Target | null>;
  image: (asset: string) => Promise<Uint8Array | undefined>;
  observe: (room: string, asset: string, match: boolean) => Promise<void>;
};

export function bannerReader(owner: string, source: Reader) {
  let active = "",
    matches: ((rgb: Uint8Array) => boolean) | undefined;
  return async (frame: Uint8Array, age = performance.now()) => {
    const target = await source.target(owner);
    if (!target) {
      active = "";
      matches = undefined;
      return false;
    }
    const { roomId, asset, placement } = target;
    const key = [roomId, asset, placement].join("/");
    let match = false;
    try {
      if (key !== active) {
        const bytes = await source.image(asset);
        matches = bytes
          ? createBannerDetector(bytes, placement, videoWidth, videoHeight)
          : undefined;
        active = bytes ? key : "";
      }
      match =
        frame.byteLength === frameBytes &&
        !!matches?.(frame) &&
        performance.now() - age < maxAgeMs;
    } finally {
      await source.observe(roomId, asset, match);
    }
    return match;
  };
}

// Keep at most one advisory write in flight. A slow or offline heartbeat
// must never hold up banner detection or count as a matching observation.
export function feedHeartbeat(
  write: (fresh: () => boolean) => Promise<void>,
  now: () => number = () => performance.now(),
) {
  let next = 0,
    pending: Promise<void> | undefined;
  return {
    frame(bytes: number, started: number) {
      if (bytes !== frameBytes || pending || now() < next) return;
      const fresh = () => {
        const age = now() - started;
        return age >= 0 && age < maxAgeMs;
      };
      if (!fresh()) return;
      next = now() + 1000;
      pending = write(fresh)
        .catch(() => {
          // A failed sample expires naturally. Keep processing the video.
        })
        .finally(() => {
          pending = undefined;
        });
    },
    flush: () => pending,
  };
}

// One partial buffer plus a single frame in analysis. Drop bursts rather than
// turning a decoder or database backlog into a new showing at wall-clock speed.
export async function readFrames(
  stream: AsyncIterable<Uint8Array>,
  processFrame: (frame: Uint8Array, age: number) => Promise<unknown>,
) {
  let frame = Buffer.allocUnsafe(frameBytes),
    filled = 0;
  let started = 0,
    inFlight: Promise<unknown> | undefined,
    failure: unknown;
  for await (const data of stream) {
    if (failure) throw failure;
    let pos = 0;
    while (pos < data.length) {
      if (!filled) started = performance.now();
      const n = Math.min(frameBytes - filled, data.length - pos);
      frame.set(data.subarray(pos, pos + n), filled);
      filled += n;
      pos += n;
      if (filled === frameBytes) {
        filled = 0;
        if (inFlight) continue;
        const complete = frame;
        frame = Buffer.allocUnsafe(frameBytes);
        inFlight = processFrame(complete, started)
          .catch((err) => {
            failure = err;
          })
          .finally(() => {
            inFlight = undefined;
          });
      }
    }
  }
  await inFlight;
  if (failure) throw failure;
  if (filled) throw Error("Video input stopped mid-frame.");
}

async function start() {
  const owner = Handle.parse(process.argv[2]);
  if (
    process.argv.length !== 3 ||
    process.stdin.isTTY ||
    !(process.env.FANFOLD_WITNESS_CHANNELS ?? "")
      .split(",")
      .map((x) => x.trim())
      .includes(owner)
  )
    throw Error("Provide an enabled channel and an operator video pipe.");
  const { sql } = await import("./db.ts");
  const { witnessTarget, observeBanner } = await import("./room.ts");
  try {
    const reader = bannerReader(owner, {
      target: witnessTarget,
      observe: observeBanner,
      image: async (asset) =>
        (
          await sql<
            { body: Buffer }[]
          >`SELECT body FROM ff_media WHERE id=${asset} AND mime='image/png'`
        )[0]?.body,
    });
    const heartbeat = feedHeartbeat((fresh) => recordFrame(sql, owner, fresh));
    await readFrames(process.stdin, (frame, started) => {
      heartbeat.frame(frame.byteLength, started);
      return reader(frame, started);
    });
    await heartbeat.flush();
  } finally {
    await sql.end({ timeout: 4 });
  }
}
if (import.meta.main)
  void start().catch(() => {
    console.error(
      "Independent video reader stopped. Check the channel, database and RGB24 input.",
    );
    process.exitCode = 1;
    process.stdin.destroy();
  });
