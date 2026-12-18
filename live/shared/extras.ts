import { tracks } from "./music.ts";
import type { Layer, Scenario, Stage } from "./scenario.ts";
import { defaultWheel } from "./wheel.ts";

// Layout units are percentages of a 16:9 player. Each primitive stays editable.
function piece(
  kind: Layer["kind"],
  x: number,
  y: number,
  size: number,
  color: string,
  style: Partial<Layer> = {},
): Layer {
  return { kind, x, y, size, color, ...style };
}
function type(
  text: string,
  x: number,
  y: number,
  size: number,
  color: string,
  style: Partial<Layer> = {},
): Layer {
  return piece("text", x, y, size, color, { text, stroke: 0, ...style });
}
function finish(
  id: string,
  mode: "cancel" | "win",
  title: string,
  prompt: string,
  layers: Layer[],
): Stage {
  return {
    id,
    mode,
    title,
    prompt,
    layers,
    seconds: 6,
    target: 1,
    choices: [],
    sound: mode === "win" ? "win" : "none",
  };
}
const black = "#121029",
  lime = "#DFEF53",
  hot = "#FF4899",
  paper = "#FFF7E9";

// The moving label is behind the fixed sleeve so the centre pin stays still.
function record(playing: boolean): Layer[] {
  const sleeve = { rotation: -7 };
  return [
    piece("disc", 37, 48, 38, paper),
    piece("disc", 37, 48, 37.5, black),
    ...[34, 30, 26, 22].map((d) =>
      piece("ring", 37, 48, d, "#6454A8", { opacity: 0.33 }),
    ),
    piece("disc", 37, 48, 17, hot),
    piece("star", 37, 48, 16, black, { motion: "spin" }),
    piece("disc", 37, 48, 3.8, lime),
    piece("disc", 37, 48, 1.4, black),
    piece("box", 21, 53, 32, black, sleeve),
    piece("box", 20, 50, 32, lime, sleeve),
    type("SIDE A", 18.6, 29, 2.4, black, {
      ...sleeve,
      font: "mono",
      tracking: 0.12,
    }),
    type(playing ? "ON AIR" : "NEEDLE", 19.4, 43, 8, black, {
      ...sleeve,
      font: "condensed",
    }),
    type(playing ? "{track}" : "DROP", 20.4, 58, playing ? 6 : 9, black, {
      ...sleeve,
      font: "condensed",
    }),
    piece("line", 21.2, 69, 24, black, sleeve),
    ...[4, 7, 5, 9, 6].map((size, i) =>
      piece("line", 43 + i * 2.35, 83, size, i % 2 ? hot : lime, {
        rotation: 90,
        motion: "pulse",
        delay: i * 0.08,
      }),
    ),
    piece("burst", 33, 23, 11, hot, { motion: "spin" }),
    piece("timer", 33, 23, 2.6, black, { font: "mono", stroke: 0 }),
  ];
}
const needle: Scenario = {
  name: "Needle drop",
  description:
    "Pick a track with a pledge. After the host approves, the record spins for 14 seconds.",
  accent: hot,
  stages: [
    {
      id: "jukebox",
      title: "Cue the record",
      prompt: "The track starts in three seconds. Keep the player on screen.",
      mode: "timer",
      seconds: 3,
      target: 1,
      choices: [{ label: "Drop the needle", to: "vinyl" }],
      sound: "pluck",
      layers: record(false),
    },
    {
      id: "vinyl",
      title: "Now playing",
      prompt: "Keep the player visible and let the track play to the end.",
      mode: "win",
      seconds: 14,
      target: 1,
      choices: [],
      sound: "none",
      music: { tracks, volume: 0.42, offset: 0 },
      layers: record(true),
    },
  ],
};

const grape = "#371769",
  candy = "#FFA1CA";
function showCard(top: string, bottom: string, clock = false): Layer[] {
  return [
    piece("box", 23, 50, 34, black, { rotation: 5 }),
    piece("box", 22, 48, 34, grape, { rotation: 5 }),
    piece("box", 21.3, 46, 34, paper, { rotation: 5 }),
    piece("star", 8.5, 15, 8, lime, {
      motion: "float",
      rotation: -20,
      outline: grape,
    }),
    piece("star", 38, 72, 8, candy, { motion: "pulse", rotation: 20 }),
    piece("diamond", 42, 24, 4.2, lime, { motion: "float" }),
    piece("diamond", 44, 32, 2.8, paper, { motion: "float" }),
    type(top, 22, 33, Math.min(9, 43 / top.length), grape, {
      font: "round",
      rotation: 5,
    }),
    type(bottom, 21, 50, Math.min(9, 43 / bottom.length), grape, {
      font: "round",
      rotation: 5,
    }),
    piece("line", 20, 61, 23, grape, { rotation: 5 }),
    ...(clock
      ? [
          piece("timer", 19.6, 68, 4, grape, {
            rotation: 5,
            font: "mono",
            stroke: 0,
          }),
        ]
      : [
          type("HOST DARE", 19.6, 68, 2.6, grape, {
            rotation: 5,
            font: "mono",
            tracking: 0.06,
          }),
        ]),
  ];
}
const dares = [
  [
    "opera",
    "Opera",
    "OPERA",
    "TIME",
    "Sing your last chat reply as an opera solo. Hold the final note for three seconds.",
  ],
  [
    "museum",
    "Museum",
    "MUSEUM",
    "GUIDE",
    "Choose a nearby object and present it as a priceless museum find. Give it a name and a date.",
  ],
  [
    "weather",
    "Forecast",
    "CHAT",
    "WEATHER",
    "Deliver a weather forecast for the chat. Describe today’s mood and tomorrow’s outlook.",
  ],
  [
    "robot",
    "Robot",
    "ROBOT",
    "MODE",
    "Describe your breakfast using only one-syllable words and a robot voice.",
  ],
] as const;
const spin: Scenario = {
  name: "Spin cycle",
  description:
    "A wheel picks one of four improv challenges. The host has 30 seconds to pull it off or pass.",
  accent: candy,
  stages: [
    {
      id: "wheel",
      title: "Spin for a challenge",
      prompt:
        "Watch the pointer. The winning slice gives the host a 30-second challenge.",
      mode: "random",
      seconds: 7,
      target: 1,
      sound: "drum",
      wheel: defaultWheel,
      choices: dares.map(([to, label]) => ({ label, to })),
      layers: showCard("SPIN", "CYCLE"),
    },
    ...dares.map(([id, title, top, bottom, prompt]): Stage => ({
      id,
      title,
      prompt,
      mode: "host",
      seconds: 30,
      target: 1,
      choices: [
        { label: "Did it", to: "encore" },
        { label: "Pass", to: "skip" },
      ],
      timeout: "skip",
      sound: "chime",
      layers: showCard(top, bottom, true),
    })),
    finish(
      "encore",
      "win",
      "Take a bow",
      "The host pulled it off. Take a bow!",
      showCard("TAKE A", "BOW!"),
    ),
    finish(
      "skip",
      "cancel",
      "Challenge passed",
      "No encore this time. The next spin brings a fresh challenge.",
      showCard("GOOD", "TRY"),
    ),
  ],
};

const frog = "#9EF193",
  sea = "#063F46",
  melon = "#FF835F";
function frogBand(title: string, rally = false): Layer[] {
  return [
    piece("disc", 24, 45, 34, sea),
    piece("disc", 24, 45, 32, frog),
    ...[15, 33].flatMap((x) => [
      piece("disc", x, 26, 14.4, sea),
      piece("disc", x, 26, 13, frog),
      piece("disc", x, 26, 10, paper),
      piece("disc", x, 26, 6, sea),
      piece("disc", x + 1, 24, 1.6, paper),
      piece("line", x, 40, 4.5, melon),
    ]),
    piece("line", 24, 40, 7, sea),
    piece("star", 43, 17, 6, melon, { rotation: 18, motion: "float" }),
    piece("star", 5, 26, 4, paper, { motion: "pulse" }),
    type(title, 24, 53, Math.min(6.5, 41 / title.length), sea, {
      font: "round",
    }),
    type("{beats} / 18", 24, 65, 3.6, sea, { font: "mono" }),
    ...(rally
      ? [
          piece("meter", 24, 78, 32, melon),
          type("{count} / {target} taps", 24, 88, 3.2, paper, {
            font: "mono",
            outline: sea,
            stroke: 7,
          }),
          piece("timer", 43, 39, 4.4, paper, {
            font: "mono",
            outline: sea,
            stroke: 7,
          }),
        ]
      : []),
  ];
}
// The smallest two full bars add to 18. An incomplete bar never scores.
const bars = [
  ["tempo", "Warm up", "WARM UP", 10, "sync"],
  ["sync", "Double time", "GO FAST", 14, "lastbeat"],
  ["lastbeat", "Final fill", "LAST BAR", 8, "judge"],
] as const;
const relay: Scenario = {
  name: "Boss relay",
  description:
    "Outdance the pond boss. Fill two of three tap bars as a team to bank at least 18 beats.",
  accent: frog,
  variables: { beats: 0 },
  stages: [
    ...bars.map(([id, title, label, target, to]): Stage => ({
      id,
      title,
      mode: "rally",
      seconds: 12,
      target,
      prompt: `Fill this bar with ${target} taps to bank ${target} beats. Incomplete bars score zero. Bank 18 beats across three bars to win.`,
      choices: [{ label: "Bank beats", to, set: { beats: "beats + count" } }],
      timeout: to,
      sound: "drum",
      layers: frogBand(label, true),
    })),
    {
      id: "judge",
      mode: "score",
      title: "Check the rhythm",
      prompt: "The pond boss counts the beats. You need 18 to win.",
      seconds: 3,
      target: 18,
      condition: "beats >= target",
      choices: [
        { label: "18 or more", to: "crown" },
        { label: "Below 18", to: "pond" },
      ],
      sound: "pluck",
      layers: frogBand("TALLY"),
    },
    finish(
      "crown",
      "win",
      "New dance champions",
      "Two full bars or more! The crowd takes the dance crown.",
      frogBand("YOU WIN"),
    ),
    finish(
      "pond",
      "cancel",
      "Pond boss wins",
      "Fewer than 18 beats. The pond boss keeps the crown.",
      frogBand("REMATCH?"),
    ),
  ],
};

const ocean = "#4EEADC",
  gold = "#FFD282",
  indigo = "#201437";
function flask(title: string, fill: string, caption: string): Layer[] {
  return [
    piece("box", 23, 24, 12, paper),
    piece("box", 23, 24, 10, indigo),
    piece("disc", 23, 56, 35, paper),
    piece("disc", 23, 56, 33, indigo),
    piece("disc", 23, 56, 30, fill),
    piece("line", 23, 14, 16, paper),
    piece("disc", 19, 34, 3, paper, { opacity: 0.7, motion: "float" }),
    piece("disc", 22, 37, 1.6, paper, { opacity: 0.7, motion: "float" }),
    piece("disc", 31, 41, 2, paper, { opacity: 0.7, motion: "float" }),
    piece("ring", 23, 7, 3.6, fill, { motion: "float" }),
    piece("ring", 29, 5, 2, paper, { motion: "float" }),
    piece("diamond", 6, 23, 5, gold, { motion: "pulse" }),
    piece("diamond", 42, 63, 5, paper, { motion: "pulse" }),
    piece("diamond", 44, 53, 2.5, gold, { motion: "pulse" }),
    type(title, 23, 51, Math.min(6.4, 43 / title.length), indigo, {
      font: "serif",
      tracking: -0.05,
    }),
    piece("line", 23, 60, 21, indigo),
    type(caption, 23, 68, 2.7, indigo, { font: "mono" }),
  ];
}
const brew: Scenario = {
  name: "Moonbrew",
  description:
    "Two crowd votes, one potion. Pair a seed and a spark to hit exactly three degrees of magic.",
  accent: ocean,
  variables: { heat: 0 },
  stages: [
    {
      id: "brew",
      title: "Choose a seed",
      prompt:
        "Pick a seed for the potion. Aim for exactly three degrees after a second vote adds zero or two.",
      mode: "vote",
      seconds: 22,
      target: 3,
      choices: [
        { label: "Moon seed · 1°", to: "stir", set: { heat: "1" } },
        { label: "Sun seed · 3°", to: "stir", set: { heat: "3" } },
      ],
      timeout: "flat",
      sound: "pluck",
      layers: flask("Moonbrew", ocean, "1° or 3°"),
    },
    {
      id: "stir",
      title: "Add the spark",
      prompt:
        "Check the heat on the bottle. Keep it at three degrees or add two to get there.",
      mode: "vote",
      seconds: 20,
      target: 3,
      choices: [
        { label: "Stardust · +0°", to: "taste", points: 0 },
        { label: "Firefly · +2°", to: "taste", points: 2 },
      ],
      timeout: "flat",
      sound: "chime",
      layers: flask("Stir", gold, "Heat {heat}°"),
    },
    {
      id: "taste",
      title: "Read the bottle",
      prompt:
        "The seed heat and spark points must add up to exactly three degrees.",
      mode: "score",
      seconds: 4,
      target: 3,
      condition: "heat + score == target",
      choices: [
        { label: "Exactly 3°", to: "glow" },
        { label: "Too hot or cold", to: "flat" },
      ],
      sound: "pluck",
      layers: flask("Taste", candy, "{heat}° + {score}°"),
    },
    finish(
      "glow",
      "win",
      "Perfect potion",
      "Exactly three degrees! The potion glows in the moonlight.",
      flask("Perfect", ocean, "{heat}° + {score}°"),
    ),
    finish(
      "flat",
      "cancel",
      "Potion fizzled",
      "The recipe was off or voting ran out of time. The bottle goes dark.",
      flask("Fizzled", "#BCAFE7", "Try again"),
    ),
  ],
};
export const extras: Scenario[] = [needle, spin, relay, brew];
