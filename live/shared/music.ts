import type { Scenario, Stage, Track } from "./scenario.ts";
import { isStream } from "./streams.ts";

export const tracks: Track[] = [
  { id: "drift", title: "Drift", seconds: 20 },
  { id: "orbit", title: "Orbit", seconds: 16 },
  { id: "hush", title: "Hush", seconds: 24 },
];

export function trackUrl(track: Pick<Track, "id" | "stream">): string {
  if (track.stream !== undefined) {
    if (!track.id.startsWith("stream-") || !isStream(track.stream))
      throw Error("Invalid stream link.");
    return track.stream;
  }
  if (tracks.some((item) => item.id === track.id))
    return `/tracks/${track.id}.mp3`;
  throw Error("Unknown track.");
}

export function requestStage(scenario: Scenario): Stage | undefined {
  return scenario.stages.find(
    (stage) => stage.mode === "win" && (stage.music?.tracks.length ?? 0) > 1,
  );
}

export function trackFor(stage: Stage, trackId?: string): Track | undefined {
  const available = stage.music?.tracks;
  return available?.find((item) => item.id === trackId) ?? available?.[0];
}
