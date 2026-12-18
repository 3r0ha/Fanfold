import { z } from "zod";
import { Handle } from "./channel.ts";
import { operation } from "./assistOperation.ts";
import { ScenarioSchema } from "./scenario.ts";
import { localKey } from "../src/document.ts";

export type HostSetup = {
  handle: string;
  audioOutput: "host" | "obs";
  autoPlay: boolean;
};
export const studioOps = {
  get_workspace: operation(z.strictObject({ handle: Handle }), {
    role: "owner",
    description:
      "Review and share the last automatically saved scenario from this studio’s browser. Includes its layers, public media links and branching logic. Changes nothing.",
    async review({ handle }) {
      let raw: string | null;
      try {
        raw = localStorage.getItem(localKey + "-" + handle);
      } catch {
        throw Error(
          "Browser storage isn’t available. Save a private draft instead.",
        );
      }
      if (!raw)
        throw Error(
          "No saved scenario in this browser. Open Studio here or select a private draft.",
        );
      if (new TextEncoder().encode(raw).length > 120 * 1024)
        throw Error(
          "This scenario is too large to share. Save a smaller copy.",
        );
      const scenario = ScenarioSchema.parse(JSON.parse(raw));
      return {
        title: "Share your current scenario?",
        detail:
          "This sends the last copy saved in this browser, including all scenes, rules and media links. Edits still open in another tab may be newer.",
        previewScenario: structuredClone(scenario),
        facts: [
          ["Scenario", scenario.name],
          ["Scenes", String(scenario.stages.length)],
        ],
        confirm: "Share this copy",
        next: { label: "Open Studio", href: "#studio" },
        run: async () => ({ handle, scenario }),
      };
    },
  }),
  configure_host: operation(
    z.strictObject({
      handle: Handle,
      audioOutput: z.enum(["host", "obs"]),
      autoPlay: z.boolean(),
    }),
    {
      role: "owner",
      description:
        "Prepare the next Host tab for audio and optional automatic playback of approved donation messages. The creator must choose Open Host after review. Leaves other tabs unchanged.",
      async review(settings) {
        const obs = settings.audioOutput === "obs";
        const auto = settings.autoPlay;
        return {
          title: "Set up this Host tab?",
          detail:
            (auto
              ? "Approved messages can start after three seconds in a visible Host tab. Paid messages also need the viewer’s hold. "
              : "You start each message manually. ") +
            (obs
              ? "Enable Control audio via OBS and check the mixer. "
              : "Capture this tab’s audio in OBS. ") +
            "These settings last until you leave Host.",
          facts: [
            ["Play audio in", obs ? "OBS Browser Source" : "This tab"],
            ["Approved messages", auto ? "Auto-play" : "Manual start"],
          ],
          confirm: "Prepare Host",
          next: { label: "Open Host", href: "#host" },
          run: async () => ({
            settings,
            applied: false,
            next: "Choose Open Host in this review to use these settings in that tab.",
          }),
        };
      },
    },
  ),
};
