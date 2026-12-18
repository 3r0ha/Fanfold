import {
  ChoiceSchema,
  type Layer,
  type Scenario,
  type Stage,
  validateScenario,
} from "./scenario.ts";
import { parseVideo } from "./video.ts";

export type ClipInput = { link: string; title?: string };
export const defaultClipSeconds = 20;
export const defaultQuorum = 3;

const ink = "#161424",
  mint = "#DCFA65",
  paper = "#FFF9EC",
  lilac = "#BAABFF";
const layer = (
  kind: Layer["kind"],
  x: number,
  y: number,
  size: number,
  color: string,
  extra?: Partial<Layer>,
): Layer => ({ kind, x, y, size, color, ...extra });
const text = (
  value: string,
  x: number,
  y: number,
  size: number,
  color: string,
): Layer =>
  layer("text", x, y, size, color, {
    text: value,
    font: "condensed",
    weight: 800,
    stroke: 0,
  });
const labelSize = (value: string, width: number) =>
  Math.min(
    7,
    width /
      Math.max(
        1,
        Array.from(value).reduce(
          (sum, c) =>
            sum +
            (/[ilfIj1 .]/.test(c)
              ? 0.36
              : /[A-Za-z0-9]/.test(c) && !/[WMwm]/.test(c)
                ? 0.58
                : 1),
          0,
        ),
      ),
  );

function label(input: ClipInput, i: number) {
  return input.title?.trim() || `Clip ${i + 1}`;
}

export function clipBallot(clips: ClipInput[], target: number): Stage {
  const choices = clips.map((item, i) => ({
    label: label(item, i),
    to: `clip_${i + 1}`,
  }));
  return {
    id: "clip_vote",
    mode: "vote",
    title: "What plays next?",
    prompt: "Choose a clip. Voting stays open in a tie until time runs out.",
    seconds: 30,
    sound: "none",
    target,
    choices,
    timeout: "no_pick",
    layers: [
      layer("box", 20.8, 52, 33, lilac, { rotation: -6 }),
      layer("box", 20, 50, 33, mint, { rotation: -6 }),
      layer("triangle", 20, 31, 8, ink, { rotation: 84, motion: "pulse" }),
      { ...text("VOTE", 20.8, 51, 13, ink), rotation: -6 },
      layer("timer", 21.7, 69, 4.2, ink, {
        font: "mono",
        stroke: 0,
        rotation: -6,
      }),
      ...choices.flatMap(({ label }, i) => {
        const y = 44 + (i - (choices.length - 1) / 2) * 16;
        return [
          layer("disc", 45, y, 6, lilac),
          text(String(i + 1), 45, y, 4.5, ink),
          text(label, 73, y, labelSize(label, 44), paper),
        ];
      }),
      layer("meter", 69, 84, 48, mint),
    ],
  };
}

export function clipRange(link: string, seconds: number) {
  const cue = parseVideo(link);
  const end = cue.end ?? cue.start + seconds;
  const length = end - cue.start;
  if (!Number.isInteger(length) || length < 2 || length > 180)
    throw Error("Choose a clip between 2 and 180 seconds.");
  return { youtube: cue.youtube, start: cue.start, end };
}

export function clipVote(
  clips: ClipInput[],
  target = defaultQuorum,
  seconds = defaultClipSeconds,
  muted = true,
): Scenario {
  if (clips.length < 2 || clips.length > 4)
    throw Error("Enter two to four clips.");
  if (!Number.isInteger(target) || target < 1 || target > 10_000)
    throw Error("Choose a vote target from 1 to 10,000.");
  if (!Number.isInteger(seconds) || seconds < 2 || seconds > 180)
    throw Error("Choose a default length between 2 and 180 seconds.");
  const ballot = clipBallot(clips, target);
  const used = new Set<string>();
  const titles = new Set<string>();
  const stages = clips.map<Stage>((input, i) => {
    const { label: title, to: id } = ballot.choices[i];
    const prefix = `Clip ${i + 1} · `;
    if (
      title.length > 24 ||
      !ChoiceSchema.shape.label.safeParse(title).success ||
      /[{}]/.test(title)
    )
      throw Error(`${prefix}Use a plain title up to 24 characters.`);
    const normalized = title.normalize("NFC").toLowerCase();
    if (titles.has(normalized))
      throw Error(`${prefix}Give each option a different title.`);
    titles.add(normalized);
    let cue: ReturnType<typeof clipRange>;
    try {
      cue = clipRange(input.link, seconds);
    } catch (err) {
      throw Error(
        prefix + (err instanceof Error ? err.message : "Check the link."),
      );
    }
    const key = [cue.youtube, cue.start, cue.end].join("/");
    if (used.has(key))
      throw Error(`${prefix}This exact clip is already on the ballot.`);
    used.add(key);
    return {
      id,
      title,
      mode: "timer",
      seconds: cue.end - cue.start,
      prompt: "The audience picked this clip. Watch it on the stream.",
      target: 1,
      sound: "none",
      video: { ...cue, muted },
      choices: [{ label: "Close the vote", to: "outro" }],
      layers: [
        layer("line", 50, 84, 88, ink, { stroke: 0 }),
        layer("triangle", 10, 84, 2.4, mint, { rotation: 90 }),
        text(title, 47, 84, Math.min(3.9, labelSize(title, 61)), paper),
        layer("timer", 86, 84, 3.3, mint, { font: "mono", stroke: 0 }),
      ],
    };
  });
  const ending = (picked: boolean): Stage => ({
    id: picked ? "outro" : "no_pick",
    mode: picked ? "win" : "cancel",
    title: picked ? "Back to the show" : "No clear pick",
    prompt: picked ? "Thanks for voting." : "Voting closed without a winner.",
    seconds: 3,
    target: 1,
    sound: "none",
    choices: [],
    layers: [
      text(picked ? "BACK TO THE SHOW" : "NO CLEAR PICK", 50, 50, 9, paper),
      layer("line", 50, 62, 18, mint),
    ],
  });
  return validateScenario({
    name: "Clip vote",
    description:
      "Viewers choose one YouTube clip. Open Video screen and enable YouTube before the vote. Playback is free.",
    accent: lilac,
    stages: [ballot, ...stages, ending(true), ending(false)],
  });
}
