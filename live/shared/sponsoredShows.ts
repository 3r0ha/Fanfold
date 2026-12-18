import { z } from "zod";
import { BannerSchema } from "./banner.ts";
import { masks } from "./masks.ts";
import {
  Color,
  type Layer,
  type Scenario,
  type Stage,
  validateScenario,
} from "./scenario.ts";

const line = (max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .regex(
      /^[^<>\p{Cc}\u202A-\u202E\u2066-\u2069]*$/u,
      "Use plain text on one line.",
    );

export const sponsoredShowSchema = z.strictObject({
  brand: line(32),
  message: line(120, 0).optional(),
  banner: BannerSchema.optional(),
  format: z.enum(["challenge", "poll", "break"]),
  prompt: line(60).optional(),
  choices: z.array(line(32)).length(2).optional(),
  target: z.int().min(1).max(500).optional(),
  seconds: z.int().min(5).max(90).optional(),
  pause: z.int().min(2).max(30).optional(),
  mask: line(48).optional(),
  accent: Color.optional(),
  art: z.enum(["all", "final"]).optional(),
});
export type SponsoredShowInput = z.input<typeof sponsoredShowSchema>;

export const showFormats = {
  challenge: {
    title: "Tap challenge",
    prompt: "Draw the mascot in ten strokes",
    target: 12,
    seconds: 30,
    help: "Viewers tap together to unlock a challenge. The host calls the result.",
  },
  poll: {
    title: "Audience poll",
    prompt: "Which design should we reveal?",
    target: 3,
    seconds: 20,
    help: "Each viewer gets one vote. A clear lead at the target chooses the ending.",
  },
  break: {
    title: "Timed break",
    prompt: "Stay for the next round",
    target: 1,
    seconds: 15,
    help: "A countdown runs between the intro and the return to the show. No clicks needed.",
  },
} as const;
export const pollChoices = ["Night sky", "First light"];
export const showAccent = "#DCFA65";

const paper = "#FFFDF6";
const ink = "#211C32";

// Studio replaces {tokens} at playback time. Keep supplied copy literal.
const literal = (text: string) =>
  text.replaceAll("{", "｛").replaceAll("}", "｝");

// Split a public line across at most two labels, each within LayerSchema's
// 72 UTF-16 unit limit. Avoid cutting through graphemes or emoji sequences.
function lines(text: string) {
  if (text.length <= 42) return [text];
  const boundaries = Array.from(
    new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text),
    (part) => part.index,
  ).filter((i) => i > 0 && i <= 72 && text.length - i <= 72);
  if (!boundaries.length) {
    if (text.length <= 72) return [text];
    throw Error("Use a shorter message with simpler character combinations.");
  }
  const score = (i: number) =>
    Math.abs(i - text.length / 2) + (/\s/u.test(text[i]) ? 0 : 10);
  const cut = boundaries.reduce((best, i) =>
    score(i) < score(best) ? i : best,
  );
  return [text.slice(0, cut).trim(), text.slice(cut).trim()].filter(Boolean);
}

function label(
  text: string,
  x: number,
  y: number,
  size: number,
  width: number,
  height: number,
  color = paper,
): Layer {
  return {
    kind: "text",
    text: literal(text),
    x,
    y,
    size,
    color,
    stroke: 0,
    font: "archivo",
    tracking: -0.02,
    weight: 690,
    fit: { width, height, align: "left" },
  };
}

export function buildSponsoredShow(input: SponsoredShowInput): Scenario {
  const values = sponsoredShowSchema.parse(input);
  const {
    brand,
    format,
    banner,
    art = "all",
    accent = showAccent,
    pause = 4,
  } = values;
  const defaults = showFormats[format];
  const {
    choices = pollChoices,
    target = defaults.target,
    seconds = defaults.seconds,
    prompt = defaults.prompt,
  } = values;
  const mask = masks.find((m) => m.name === values.mask)?.mask;
  if (values.mask && !mask) throw Error("Choose a mask from this studio.");
  if (values.choices && format !== "poll")
    throw Error("Only polls have two answers.");
  if (
    format === "poll" &&
    new Set(choices.map((name) => name.normalize("NFC").toLowerCase())).size !==
      2
  )
    throw Error("Give each answer a different name.");
  // A banner brief's message is a private note to the host. Never copy it
  // into a prompt, preview, serialized scenario or public graphic.
  const ending = banner ? "" : values.message;
  const stages: Stage[] = [];
  function add(
    stage: Pick<Stage, "id" | "title" | "mode" | "prompt" | "seconds"> &
      Partial<Pick<Stage, "choices" | "timeout" | "target">>,
  ) {
    const final = stage.mode === "win";
    // Stage.banner is reserved for an approved placement, never a free show.
    // The Studio image primitive fits the whole asset in an editable layer.
    const picture = banner && (final || art === "all");
    const start = picture ? 28 : 12;
    const width = 73 - start;
    const center = start + width / 2;
    const copy = lines(stage.prompt);
    const credit =
      final && format === "poll" && ending
        ? "Ad · " + brand + " · " + stage.title
        : "Ad · " + brand;
    const layers: Layer[] = [
      {
        kind: "box",
        x: 50,
        y: 76,
        size: 84,
        color: ink,
        plate: { radius: 10, ticket: false },
      },
      label(credit, center, 65, 3.2, width, 6, paper),
      ...copy.map((part, i) =>
        label(
          part,
          center,
          copy.length === 1 ? 80 : 75 + i * 9,
          5.2,
          width,
          copy.length === 1 ? 14 : 8,
        ),
      ),
    ];
    if (picture)
      layers.push({
        kind: "box",
        x: 19,
        y: 76,
        size: 15,
        color: paper,
        asset: banner.asset,
      });
    if (final) {
      layers.push({
        kind: "diamond",
        x: 82,
        y: 76,
        size: 9,
        color: accent,
        motion: "pulse",
      });
    } else {
      layers.push({
        kind: "timer",
        x: 82,
        y: 76,
        size: 4.2,
        color: paper,
        stroke: 0,
        font: "mono",
        fit: { width: 14, height: 11 },
      });
    }
    if (stage.mode === "vote" || stage.mode === "rally") {
      layers.push({
        kind: "meter",
        x: center,
        y: 91,
        size: width,
        color: accent,
      });
    }
    stages.push({
      choices: [],
      target: 1,
      sound: final ? "win" : "none",
      ...stage,
      layers,
      ...(final && mask && { mask }),
    });
  }
  const wait = (id: string, title: string, text: string, to: string) =>
    add({
      id,
      title,
      mode: "timer",
      seconds: pause,
      prompt: text,
      choices: [{ label: "Continue", to }],
    });
  const finish = (id: string, title: string) =>
    add({ id, title, mode: "win", seconds: 10, prompt: ending || title });
  if (format === "poll") {
    add({
      id: "poll",
      mode: "vote",
      title: "Choose an ending",
      seconds,
      prompt,
      target,
      choices: choices.map((name, i) => ({ label: name, to: "reveal_" + i })),
      timeout: "closed",
    });
    choices.forEach((name, i) => {
      wait("reveal_" + i, "Poll result", "Viewers chose " + name, "end_" + i);
      finish("end_" + i, name);
    });
  } else if (format === "challenge") {
    add({
      id: "unlock",
      mode: "rally",
      title: "Unlock the challenge",
      prompt: "Tap to unlock · " + prompt,
      seconds,
      target,
      choices: [{ label: "Unlocked", to: "ready" }],
      timeout: "closed",
    });
    wait("ready", "Get ready", "Challenge unlocked", "attempt");
    add({
      id: "attempt",
      title: "Host challenge",
      mode: "host",
      seconds,
      prompt,
      choices: [
        { label: "Completed", to: "success" },
        { label: "Pass", to: "closed" },
      ],
      timeout: "closed",
    });
    finish("success", "Challenge complete");
  } else {
    wait("intro", "Coming up", prompt, "intermission");
    add({
      id: "intermission",
      title: "Break",
      mode: "timer",
      seconds,
      prompt: "Back in a moment",
      choices: [{ label: "Resume", to: "return" }],
    });
    finish("return", "Welcome back");
  }
  if (format !== "break") {
    add({
      id: "closed",
      title: "Show closed",
      mode: "cancel",
      seconds: 2,
      prompt: format === "poll" ? "No result this time." : "Challenge skipped.",
    });
  }
  return validateScenario({
    name: brand + " · " + defaults.title,
    description: defaults.help,
    accent,
    stages,
  });
}
