import { z } from "zod";
import { PlatformSnapshotSchema } from "../shared/platformStats.ts";
import { kickProvider } from "./oauthProviders.ts";
import type { PlatformAdapter } from "./platformStats.ts";

// GET /public/v1/channels without query parameters returns only the authorized
// broadcaster. Keep the API's active subscriber total, which includes gifts.
// https://docs.kick.com/apis/channels
const kick = kickProvider("channel:read");
const count = z.int().nonnegative();
const channelResponse = z.object({
  data: z.tuple([
    z.object({
      broadcaster_user_id: z.int().positive(),
      slug: z.string().regex(/^[A-Za-z0-9_-]{1,25}$/),
      active_subscribers_count: count.nullish(),
      category: z.object({ name: z.string().nullish() }).nullish(),
      stream: z.discriminatedUnion("is_live", [
        z.object({ is_live: z.literal(false) }),
        z.object({
          is_live: z.literal(true),
          viewer_count: count,
          language: z.string().nullish(),
        }),
      ]),
    }),
  ]),
});

export const kickAnalytics: PlatformAdapter = {
  configured: kick.configured,
  authorization: kick.authorization,
  async fetch(args) {
    try {
      const {
        data: [channel],
      } = channelResponse.parse(await kick.read(args));
      const { active_subscribers_count, stream, slug } = channel;
      return PlatformSnapshotSchema.parse({
        provider: "kick",
        channelId: String(channel.broadcaster_user_id),
        name: slug,
        url: `https://kick.com/${slug}`,
        ...(active_subscribers_count != null && {
          activeSubscribers: active_subscribers_count,
        }),
        live: stream.is_live
          ? {
              viewers: stream.viewer_count,
              category: channel.category?.name ?? "",
              language: stream.language ?? "",
            }
          : null,
      });
    } catch {
      throw Error(
        "Could not import Kick channel statistics. Reconnect and try again.",
      );
    }
  },
};
