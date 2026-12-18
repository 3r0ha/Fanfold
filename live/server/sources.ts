import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Handle } from "../shared/channel.ts";
import { current } from "./accounts.ts";

const ping = z.strictObject({
  channel: Handle.optional(),
  id: z.uuid(),
  state: z.enum(["standby", "active", "streaming", "camera", "screen"]),
});
type Report = z.infer<typeof ping> & { at: number };

// Short-lived diagnostics only. A pulse never contributes to a paid interval.
// OBS sources are separate browser contexts with no creator account cookie.
export function registerSources(
  app: FastifyInstance,
  now: () => number = Date.now,
) {
  const sources = new Map<string, Report>();
  function expire() {
    const cutoff = now() - 3500;
    for (const [id, source] of sources) {
      if (source.at > cutoff) break;
      sources.delete(id);
    }
  }
  app.post("/api/sources", { bodyLimit: 512 }, async (req, reply) => {
    const parsed = ping.safeParse(req.body);
    if (!parsed.success)
      return reply.code(400).send({ error: "Invalid browser source signal." });
    const item = parsed.data;
    const k = `${item.channel ?? ""}/${item.id}`;
    expire();
    sources.delete(k);
    if (sources.size >= 1024)
      return reply.code(429).send({ error: "Too many browser sources." });
    sources.set(k, { ...item, at: now() });
    return reply.code(204).send();
  });
  app.get("/api/sources", async (req) => {
    const channel = (await current(req))?.handle;
    expire();
    const counts: Record<Report["state"], number> = {
      streaming: 0,
      active: 0,
      standby: 0,
      camera: 0,
      screen: 0,
    };
    for (const source of sources.values())
      if (source.channel === channel) counts[source.state]++;
    const { camera, screen, ...obs } = counts;
    return {
      ...obs,
      ...(camera && { camera }),
      ...(screen && { screen }),
    };
  });
}
