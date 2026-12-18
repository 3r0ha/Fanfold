import { effectIssue } from "./effectRules.ts";
import {
  cancelMediaHint,
  hasCancelMedia,
  validateScenario,
  type Scenario,
  type Stage,
} from "./scenario.ts";

// The viewer's card replaces the original win check. Effects on the route
// still count, and a creator's cancel exit skips the card entirely.
export function routeChallenge(
  source: Scenario,
  amount: number,
  seconds: number,
  intro?: Pick<Stage, "title" | "layers" | "prompt">,
  finish?: Pick<Stage, "title" | "layers" | "prompt">,
): Scenario {
  const show = validateScenario(source);
  if (show.stages.some(hasCancelMedia)) throw Error(cancelMediaHint);
  const purchased = show.stages.find((s) => s.layers.some((l) => l.sourcePack));
  if (purchased)
    throw Error(
      `Scene "${purchased.id}" contains purchased layers. Use your own or CC0 layers on a public page.`,
    );
  if (show.stages.some((s) => s.banner))
    throw Error("Remove sponsor banners before attaching this show.");
  if (show.stages.length > 22)
    throw Error(
      "Use up to 22 scenes. The request adds an intro and a final card.",
    );
  if (show.stages.some((s) => (s.music?.tracks.length ?? 0) > 1))
    throw Error("Choose one track per scene before attaching this show.");
  if (amount > 0)
    for (const stage of show.stages) {
      const issue = effectIssue(stage);
      if (issue) throw Error(issue);
    }
  const ids = new Set(show.stages.map((s) => s.id));
  function unique(base: string) {
    let candidate = base;
    for (let i = 1; ids.has(candidate); i++) candidate = base + i;
    return candidate;
  }
  const last = unique("request_finish");
  const card = { title: "Challenge", prompt: show.name, target: 1, layers: [] };
  return validateScenario({
    ...show,
    stages: [
      {
        ...card,
        ...intro,
        id: unique("request_intro"),
        mode: "timer",
        sound: "pluck",
        seconds: 3,
        choices: [{ label: "Start", to: show.stages[0].id }],
      },
      ...show.stages.map((s) =>
        s.mode === "win"
          ? { ...s, mode: "timer", choices: [{ label: "Complete", to: last }] }
          : s,
      ),
      {
        ...card,
        ...finish,
        id: last,
        mode: "win",
        sound: "none",
        seconds,
        choices: [],
      },
    ],
  });
}
