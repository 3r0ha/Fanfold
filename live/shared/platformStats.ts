import { z } from "zod";

const count = z.int().nonnegative();
const text = z.string().min(1).max(180);
const identity = {
  channelId: text,
  name: text,
  url: z.url({ protocol: /^https$/ }).max(500),
};
const live = z
  .strictObject({
    viewers: count,
    category: z.string().max(180),
    language: z.string().max(30),
  })
  .nullable();
export const PlatformSnapshotSchema = z.discriminatedUnion("provider", [
  z.strictObject({
    ...identity,
    provider: z.literal("youtube"),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    subscribers: count.optional(),
    views: count.optional(),
    demographics: z
      .array(
        z.strictObject({
          ageGroup: text,
          gender: text,
          viewerPercentage: z.number().min(0).max(100),
        }),
      )
      .max(80),
    countries: z.array(z.strictObject({ country: text, views: count })).max(12),
  }),
  z.strictObject({
    ...identity,
    provider: z.literal("twitch"),
    followers: count.optional(),
    live,
  }),
  z.strictObject({
    ...identity,
    provider: z.literal("kick"),
    activeSubscribers: count.optional(),
    live,
  }),
]);
export type PlatformSnapshot = z.infer<typeof PlatformSnapshotSchema>;
export type Provider = PlatformSnapshot["provider"];
export const channelPlatforms = {
  youtube: "YouTube",
  twitch: "Twitch",
  kick: "Kick",
} as const satisfies Record<Provider, string>;

export function reportTitle(configured: Record<Provider, boolean>) {
  const enabled = (Object.keys(channelPlatforms) as Provider[]).filter(
    (p) => configured[p],
  );
  return enabled.length === 1
    ? channelPlatforms[enabled[0]] + " statistics"
    : "Channel statistics";
}
export type StatsRecord = {
  snapshot: PlatformSnapshot;
  fetchedAt: string;
  expiresAt: string;
  shared: boolean;
};
export type StatsSettings = {
  actor: string;
  configured: Record<Provider, boolean>;
  records: StatsRecord[];
};
