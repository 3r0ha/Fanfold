import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { pcmSamples, renderVoice } from "../server/voice.ts";
import { AlertSchema, alertSettings } from "../shared/alerts.ts";
import { AlertDesignSchema } from "../shared/alertDesign.ts";
import { buildRequest } from "../shared/buildRequest.ts";
import {
  PageSchema,
  RequestSchema,
  checkRequest,
  defaultPage,
  type Page,
  type RequestInput,
} from "../shared/channel.ts";
import type { McpHelpers } from "./helpers.ts";

// Parse an edit separately. Cross-field rules are checked on the merged
// object so untouched fields and optional settings keep their exact values.
export const alertPatch = z
  .strictObject({
    ...AlertSchema.shape,
    design: z
      .strictObject({
        ...AlertDesignSchema.shape,
        asset: AlertDesignSchema.shape.asset.nullable(),
      })
      .nullable(),
    cue: AlertSchema.shape.cue.nullable(),
  })
  .partial();
export function mergeAlerts(page: Page, patch: z.infer<typeof alertPatch>) {
  const { design, cue, ...fields } = patch;
  const next = { ...alertSettings(page), ...fields };
  if (design === null) delete next.design;
  else if (design) {
    const { asset, ...edits } = design;
    next.design = { ...next.design, ...edits };
    if (asset === null) delete next.design.asset;
    else if (asset) next.design.asset = asset;
  }
  if (cue === null) delete next.cue;
  else if (cue) next.cue = cue;
  return next;
}

export function previewRequest(page: Page, input: RequestInput, trial = false) {
  const { seconds } = checkRequest(page, input);
  const scenario = buildRequest(
    {
      id: crypto.randomUUID(),
      handle: "preview",
      created: new Date().toISOString(),
      status: "pending",
      input,
      seconds,
      trial,
    },
    page,
  );
  if (input.kind !== "message")
    return {
      scenario,
      ...(input.requireObs && { requiredStreamMs: seconds * 750 }),
    };

  // Use the actual display layers, including line breaks and literal braces,
  // and the approved stage's exact speech rather than formatting a second copy.
  const [cue, card] = scenario.stages;
  const [heading, ...lines] = card.layers
    .slice(page.messageArt?.length ?? 0)
    .flatMap((layer) =>
      layer.kind === "text" && !layer.hidden && layer.text ? [layer.text] : [],
    );
  const { voice, voiceMinimum = 0, showAmount } = alertSettings(page);
  const silent =
    voice === "off"
      ? "disabled"
      : input.amount < voiceMinimum
        ? "below_minimum"
        : "filtered";
  return {
    scenario,
    donation: {
      name: input.name,
      amount: !trial && showAmount && input.amount > 0 ? input.amount : null,
      heading,
      lines,
      cueSound: cue.cue ? "custom" : cue.sound,
      ...(cue.cue && { cue: cue.cue }),
      accent: scenario.accent,
      seconds: card.seconds,
      announcement: card.announcement ?? null,
      ...(!card.announcement && { silentReason: silent }),
    },
  };
}

const donationInput = z.strictObject({
  page: PageSchema.optional(),
  alerts: alertPatch.optional(),
  name: RequestSchema.shape.name.optional(),
  message: RequestSchema.shape.message,
  amount: RequestSchema.shape.amount.optional(),
  trial: z.boolean().optional(),
  audio: z.boolean().optional(),
});

export function registerDonation(
  server: McpServer,
  { readOnly, result, error }: McpHelpers,
) {
  server.registerTool(
    "preview_donation",
    {
      description:
        "Preview an ordinary message donation using an optional page and temporary alert overrides. Name defaults to Anonymous and amount to the channel minimum. Set audio to true for a local WAV voice sample when speech is enabled. No request, charge, upload or device playback.",
      inputSchema: donationInput,
      annotations: readOnly,
    },
    async ({
      page = defaultPage("My channel"),
      alerts,
      name = "Anonymous",
      message,
      amount,
      trial,
      audio,
    }) => {
      try {
        const current = alerts
          ? { ...page, alerts: mergeAlerts(page, alerts) }
          : page;
        const price = current.offers.find((o) => o.kind === "message")?.amount;
        const input = RequestSchema.parse({
          kind: "message",
          name,
          message,
          amount: amount ?? price,
        });
        const preview = previewRequest(current, input, trial);
        if (!preview.donation) return error("Choose a message donation.");
        const line = preview.donation.announcement;
        const info = { ...preview, alerts: alertSettings(current) };
        if (!audio || !line)
          return result({
            ...info,
            audio: { status: audio ? "silent" : "not_requested" },
          });
        try {
          const wav = await renderVoice({ text: line.text, rate: line.rate });
          const samples = pcmSamples(wav);
          for (let i = 0; i < samples.length; i++)
            samples[i] = Math.round(samples[i] * line.volume);
          const durationMs = Math.ceil((samples.length * 1000) / 22050);
          const response = result({
            ...info,
            audio: {
              status: "ready",
              durationMs,
              exceedsScene: durationMs > preview.donation.seconds * 1000,
            },
          });
          response.content.push({
            type: "audio",
            data: wav.toString("base64"),
            mimeType: "audio/wav",
          });
          return response;
        } catch {
          return result({
            ...info,
            audio: {
              status: "unavailable",
              reason:
                "Local speech could not render this sample. Review the text and installed voice, then retry.",
            },
          });
        }
      } catch (issue) {
        return error(
          issue instanceof Error
            ? issue.message.slice(0, 500)
            : "Invalid donation.",
        );
      }
    },
  );
}
