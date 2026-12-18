import type { Scenario } from "../shared/scenario.ts";

// Count and apply through the same color traversal. The preview count
// includes exactly the editable properties replaced by the command.
export function projectColors(
  scenario: Scenario,
  stageId?: string,
  replacement?: { from: string; to: string },
) {
  const counts = new Map<string, number>();
  const paint = (color: string) => {
    const key = color.toUpperCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return replacement && key === replacement.from.toUpperCase()
      ? replacement.to
      : color;
  };
  const next: Scenario = {
    ...scenario,
    accent: stageId ? scenario.accent : paint(scenario.accent),
    stages: scenario.stages.map((stage) => {
      if (stageId && stage.id !== stageId) return stage;
      return {
        ...stage,
        layers: stage.layers.map((layer) => {
          if (layer.locked || layer.asset) return layer;
          return {
            ...layer,
            color: paint(layer.color),
            ...(layer.outline ? { outline: paint(layer.outline) } : {}),
          };
        }),
        ...(stage.wheel
          ? {
              wheel: {
                ...stage.wheel,
                ink: paint(stage.wheel.ink),
                colors: stage.wheel.colors.map(paint),
              },
            }
          : {}),
        ...(stage.mask
          ? {
              mask: {
                parts: stage.mask.parts.map((part) =>
                  part.asset ? part : { ...part, color: paint(part.color) },
                ),
              },
            }
          : {}),
      };
    }),
  };
  return { counts, next };
}
