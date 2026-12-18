import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { PageSchema } from "../shared/channel.ts";
import { masks, newPart } from "../shared/masks.ts";
import {
  Color,
  LayerSchema,
  MaskSchema,
  ScenarioSchema,
  StageSchema,
  validateScenario,
  type Scenario,
} from "../shared/scenario.ts";
import type { McpHelpers } from "./helpers.ts";

const part = MaskSchema.shape.parts.element.partial().required({ kind: true });
const maskInput = z.strictObject({
  name: PageSchema.shape.customMasks.element.shape.name,
  preset: z.enum(masks.map((item) => item.name)).optional(),
  parts: z
    .array(part)
    .max(12)
    .optional()
    .describe(
      "Add pieces over the preset in drawing order. Each kind has a default anchor, size and color.",
    ),
  page: PageSchema.optional(),
  scenario: ScenarioSchema.optional(),
  stageId: StageSchema.shape.id.optional(),
  replace: z
    .boolean()
    .optional()
    .describe(
      "Explicitly replace a matching custom mask or a stage's current mask.",
    ),
});

function findStage(scenario: Scenario, id: string) {
  const match = scenario.stages.find((stage) => stage.id === id);
  if (!match)
    throw Error(
      `Unknown scene ${id}. Choose one of ${scenario.stages.map((s) => s.id).join(", ")}.`,
    );
  return match;
}

function composeMask(input: z.infer<typeof maskInput>) {
  const { name, preset, parts = [], page, scenario, stageId, replace } = input;
  if (!!scenario !== !!stageId)
    throw Error("Supply both scenario and stageId to put a mask on a scene.");
  const base = masks.find((m) => m.name === preset)?.mask.parts ?? [];
  if (!base.length && !parts.length)
    throw Error("Choose a preset or add at least one piece.");
  if (base.length + parts.length > 12)
    throw Error("Use up to 12 pieces including the preset.");
  const extras = parts.map((p, i) => {
    if (p.kind === "image" && !p.asset)
      throw Error(`Piece ${i + 1} needs an uploaded image asset ID.`);
    if (p.kind !== "image" && p.asset)
      throw Error(`Use kind image for the asset on piece ${i + 1}.`);
    if (p.kind !== "text" && p.text)
      throw Error(`Use kind text for the label on piece ${i + 1}.`);
    return { ...newPart(p.kind), ...p };
  });
  const mask = MaskSchema.parse({ parts: [...base, ...extras] });
  const canonical = name.toLowerCase();
  if (masks.some((m) => m.name.toLowerCase() === canonical))
    throw Error("Choose a new name. Built-in mask names are reserved.");
  let resolvedName = name;
  if (page) {
    const index = page.customMasks.findIndex(
      (m) => m.name.toLowerCase() === canonical,
    );
    if (index >= 0) {
      if (!replace)
        throw Error(
          "That custom mask already exists. Choose a new name or set replace to true.",
        );
      // Request sources match the original name exactly, including its case.
      resolvedName = page.customMasks[index].name;
      page.customMasks[index].mask = mask;
    } else {
      if (page.customMasks.length >= 8)
        throw Error(
          "A page has room for eight custom masks. Replace one or remove it first.",
        );
      page.customMasks.push({ name, mask });
    }
  }
  if (scenario && stageId) {
    const stage = findStage(scenario, stageId);
    if (stage.mask && !replace)
      throw Error(
        "This scene already has a mask. Choose another scene or set replace to true.",
      );
    stage.mask = mask;
  }
  return {
    name: resolvedName,
    mask,
    ...(page && {
      page: PageSchema.parse(page),
      offerEnabled: page.offers.some((o) => o.kind === "mask" && o.enabled),
    }),
    ...(scenario && { scenario: validateScenario(scenario) }),
  };
}

const styleInput = z.strictObject({
  scenario: ScenarioSchema,
  stageId: StageSchema.shape.id
    .optional()
    .describe(
      "Limit edits to this scene. The show accent only changes in whole-show mode.",
    ),
  colors: z
    .array(z.strictObject({ from: Color, to: Color }))
    .min(1)
    .max(32)
    .optional()
    .describe(
      "Simultaneous, case-insensitive color swaps. Omit edits to inspect the palette.",
    ),
  font: LayerSchema.shape.font,
  weight: LayerSchema.shape.weight,
  protectContrast: z
    .boolean()
    .optional()
    .describe(
      "By default, keep edited text and its outline at least 4.5:1 apart in solid colors. A disabled outline stays off.",
    ),
});

function luminance(hex: string) {
  const rgb = [1, 3, 5].map(
    (i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255,
  );
  const [r, g, b] = rgb.map((c) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function protectOutline(color: string, outline?: string) {
  const fill = luminance(color) + 0.05;
  if (outline) {
    const edge = luminance(outline) + 0.05;
    if (Math.max(edge, fill) / Math.min(edge, fill) >= 4.5) return outline;
  }
  return fill / 0.05 >= 1.05 / fill ? "#000000" : "#ffffff";
}

function styleScenario(input: z.infer<typeof styleInput>) {
  const {
    scenario,
    stageId,
    colors = [],
    font,
    weight,
    protectContrast = true,
  } = input;
  const swaps = new Map(colors.map(({ from, to }) => [from.toLowerCase(), to]));
  if (swaps.size !== colors.length)
    throw Error("Choose one replacement per source color.");
  const stages = stageId ? [findStage(scenario, stageId)] : scenario.stages;
  const palette = new Map<string, number>(),
    fonts = new Map<string, number>();
  const missing = new Set(swaps.keys());
  const changes = { colors: 0, typography: 0, outlines: 0 };
  function count(table: Map<string, number>, key: string) {
    table.set(key, (table.get(key) ?? 0) + 1);
  }
  function swap(color: string) {
    const source = color.toLowerCase();
    missing.delete(source);
    const after = swaps.get(source) ?? color;
    if (after.toLowerCase() !== source) changes.colors++;
    return after;
  }
  function paint(color: string) {
    const next = swap(color);
    count(palette, next.toLowerCase());
    return next;
  }
  if (!stageId) scenario.accent = paint(scenario.accent);
  for (const stage of stages) {
    if (stage.wheel) {
      stage.wheel.ink = paint(stage.wheel.ink);
      stage.wheel.colors = stage.wheel.colors.map(paint);
    }
    for (const piece of stage.mask?.parts ?? []) {
      if (!piece.asset) piece.color = paint(piece.color);
    }
    for (const layer of stage.layers) {
      if (layer.asset || layer.locked) continue;
      const color = paint(layer.color);
      let outline = layer.outline && swap(layer.outline);
      if (["text", "score", "timer"].includes(layer.kind)) {
        if (
          (font && layer.font !== font) ||
          (weight && layer.weight !== weight)
        )
          changes.typography++;
        if (font) layer.font = font;
        if (weight) layer.weight = weight;
        count(fonts, layer.font ?? "archivo");
        if (
          protectContrast &&
          layer.stroke !== 0 &&
          (color !== layer.color || outline !== layer.outline)
        ) {
          const safe = protectOutline(color, outline);
          if (safe !== outline) changes.outlines++;
          outline = safe;
        }
      }
      layer.color = color;
      if (outline) {
        layer.outline = outline;
        count(palette, outline.toLowerCase());
      }
    }
  }
  if (missing.size)
    throw Error(
      `No editable match for ${[...missing].join(", ")}. Omit colors to inspect this palette.`,
    );
  return {
    scenario: validateScenario(scenario),
    palette: Object.fromEntries(palette),
    fonts: Object.fromEntries(fonts),
    changes,
  };
}

export function registerVisuals(
  server: McpServer,
  { readOnly, result, error }: McpHelpers,
) {
  function run(action: () => Record<string, unknown>) {
    try {
      return result(action());
    } catch (cause) {
      return error(
        cause instanceof Error
          ? cause.message.slice(0, 500)
          : "Check the visual settings.",
      );
    }
  }
  server.registerTool(
    "compose_mask",
    {
      description:
        "Make a named face mask from a preset and/or pieces with optional blink or open-mouth triggers. Supply page to offer it there, scenario plus stageId to apply it to a scene, or both. Returns complete drafts. Camera access and publishing stay in the app.",
      inputSchema: maskInput,
      annotations: readOnly,
    },
    (input) => run(() => composeMask(input)),
  );
  server.registerTool(
    "style_scenario",
    {
      description:
        "Inspect editable colors and fonts, or swap colors and change text, timer and score typography across one scene or the whole show. Keep locked layers, images and timing. Returns the complete scenario and updated palette.",
      inputSchema: styleInput,
      annotations: readOnly,
    },
    (input) => run(() => styleScenario(input)),
  );
}
