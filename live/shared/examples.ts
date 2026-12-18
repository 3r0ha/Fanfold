import {extras} from "./extras.ts"
import type { Layer, Scenario, Stage } from "./scenario.ts";

type Choice = Stage["choices"][number];
const choice = (label: string, to: string, points?: number): Choice =>
  points === undefined ? { label, to } : { label, to, points };

// Positions use the 16:9 stage. Both shape diameter and font size scale with width.
function shape(
  kind: Layer["kind"],
  x: number,
  y: number,
  size: number,
  color: string,
  style: Partial<Layer> = {},
): Layer {
  return { kind, x, y, size, color, ...style };
}
function label(
  text: string,
  x: number,
  y: number,
  size: number,
  color: string,
  rotation = 0,
): Layer {
  return shape("text", x, y, size, color, { text, rotation });
}
function ink(
  text: string,
  x: number,
  y: number,
  size: number,
  fill: string,
  shadow: string,
  rotation = 0,
): Layer[] {
  return [
    label(text, x + 0.65, y + 1.6, size, shadow, rotation),
    label(text, x, y, size, fill, rotation),
  ];
}

const plum = "#360C48",
  lemon = "#F7FF36",
  snow = "#FFFDF3",
  violet = "#9533DA";
function summit(
  top: string,
  bottom: string,
  tag: string,
  progress = false,
): Layer[] {
  return [
    shape("burst", 29.8, 51, 46, plum, { motion: "spin" }),
    shape("burst", 29, 49, 45, lemon, { motion: "spin" }),
    shape("disc", 29, 49, 38, snow),
    shape("disc", 29, 49, 36.5, plum),
    shape("ring", 29, 49, 33, violet, { opacity: 0.43 }),
    shape("star", 9, 23, 6, lemon, {
      rotation: -19,
      motion: "float",
    }),
    shape("star", 51, 69, 7, plum, { rotation: 14 }),
    shape("star", 50.5, 68, 6.2, snow, { rotation: 14 }),
    shape("burst", 52, 26, 6.4, plum, { motion: "spin" }),
    shape("star", 52, 26, 4, lemon, { rotation: 9, motion: "pop" }),
    shape("diamond", 6, 66, 2.4, snow, { motion: "pulse" }),
    shape("diamond", 47, 13, 2.1, snow, {
      motion: "pulse",
      delay: 0.35,
    }),
    label(tag, 27, 26, 1.9, snow, -9),
    ...ink(top, 28, 41, Math.min(10, 48 / top.length), snow, violet, -9),
    ...ink(
      bottom,
      30,
      58,
      Math.min(12.4, 48 / bottom.length),
      lemon,
      violet,
      -9,
    ),
    progress
      ? shape("meter", 31, 75, 18, snow, { rotation: -9 })
      : shape("star", 31, 75, 3.8, lemon, { rotation: -9 }),
  ];
}

const summitRush: Scenario = {
  name: "Summit rush",
  description:
    "Pick the next trick, build the crowd roar and let the host call the landing.",
  accent: lemon,
  stages: [
    {
      id: "trick",
      mode: "vote",
      title: "Pick the next trick",
      prompt:
        "Vote for a backflip or a 360. The first three viewers decide by majority.",
      seconds: 25,
      target: 3,
      choices: [choice("Backflip", "flip"), choice("360 spin", "spin")],
      timeout: "miss",
      sound: "pluck",
      layers: summit("SUMMIT", "RUSH", "FREESTYLE"),
    },
    {
      id: "flip",
      mode: "rally",
      title: "Backflip",
      prompt:
        "Tap to send the skier over the kicker. Twelve taps launch the flip.",
      seconds: 16,
      target: 12,
      choices: [choice("Launch", "landing")],
      timeout: "miss",
      sound: "drum",
      layers: summit("BACK", "FLIP", "TAP TO LAUNCH", true),
    },
    {
      id: "spin",
      mode: "rally",
      title: "360 spin",
      prompt: "Tap to wind up the rotation. Twelve taps launch the spin.",
      seconds: 16,
      target: 12,
      choices: [choice("Launch", "landing")],
      timeout: "miss",
      sound: "drum",
      layers: summit("360°", "SPIN", "TAP TO LAUNCH", true),
    },
    {
      id: "landing",
      mode: "host",
      title: "Did they land it?",
      prompt: "Watch the replay. The host calls the landing.",
      seconds: 20,
      target: 1,
      choices: [choice("Clean landing", "landed"), choice("Wipeout", "miss")],
      timeout: "miss",
      sound: "chime",
      layers: summit("STICK", "IT!", "IN THE AIR"),
    },
    {
      id: "landed",
      mode: "win",
      title: "Clean landing",
      prompt: "The crowd picked it. The skier stuck it.",
      seconds: 6,
      target: 1,
      choices: [],
      sound: "win",
      layers: summit("NAILED", "IT!", "CLEAN LANDING"),
    },
    {
      id: "miss",
      mode: "cancel",
      title: "Run over",
      prompt: "No confirmed landing this run.",
      seconds: 5,
      target: 1,
      choices: [],
      sound: "none",
      layers: summit("RUN", "OVER", "SUMMIT RUSH"),
    },
  ],
};

function ending(
  id: string,
  mode: "win" | "cancel",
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
const mint = "#60FFD7",
  arcade = "#140F35",
  pink = "#FF4076";
function arcadePanel(
  title: string,
  display: "score" | "timer" | null = null,
): Layer[] {
  return [
    shape("diamond", 25, 49, 39, pink),
    shape("diamond", 24, 47, 38, arcade),
    ...[0, 1, 2].map((n) =>
      shape("box", 20 + 4 * n, 27, 2.4, n === 0 ? pink : mint, {
        motion: "pulse",
        delay: n * 0.2,
      }),
    ),
    ...ink(title, 24, 46, Math.min(7, 42 / title.length), mint, pink),
    display
      ? shape(display, 24, 63, 4, snow)
      : label("ARCADE", 24, 63, 1.9, snow),
    shape("star", 8, 22, 4, mint, { motion: "spin" }),
    shape("box", 41, 68, 4, mint, {
      rotation: 45,
      motion: "float",
    }),
    shape("box", 46, 62, 2, pink, { rotation: 45 }),
  ];
}

const lastLife: Scenario = {
  name: "Last life",
  accent: mint,
  description:
    "A two-room dungeon for chat. Choose the loot and dodge a trap to reach three points.",
  stages: [
    {
      id: "loot",
      mode: "vote",
      title: "Choose your loot",
      prompt:
        "Take the crown for two points or the shield for one. You need three to escape.",
      seconds: 20,
      target: 3,
      choices: [choice("Crown +2", "trap", 2), choice("Shield +1", "trap", 1)],
      timeout: "lost",
      sound: "pluck",
      layers: arcadePanel("LAST LIFE", "timer"),
    },
    {
      id: "trap",
      mode: "vote",
      title: "The floor is falling",
      prompt:
        "Jump for two points or climb for one. The leading move wins after three votes.",
      seconds: 18,
      target: 3,
      choices: [choice("Jump +2", "total", 2), choice("Climb +1", "total", 1)],
      timeout: "lost",
      sound: "drum",
      layers: arcadePanel("JUMP?", "score"),
    },
    {
      id: "total",
      mode: "score",
      title: "Check the exit",
      prompt: "Three points open the door.",
      seconds: 4,
      target: 3,
      choices: [
        choice("Door opens", "escape"),
        choice("Door stays shut", "lost"),
      ],
      sound: "chime",
      layers: arcadePanel("SCORE", "score"),
    },
    ending(
      "escape",
      "win",
      "You escaped",
      "The last life was enough.",
      arcadePanel("CLEAR!", "score"),
    ),
    ending(
      "lost",
      "cancel",
      "Door locked",
      "The dungeon keeps its treasure.",
      arcadePanel("GAME OVER"),
    ),
  ],
};

const red = "#D82548",
  cream = "#FFF1DA";
function heart(title: string, meter = false): Layer[] {
  return [
    shape("heart", 29, 51, 44, red),
    shape("star", 10, 70, 6, cream, { motion: "float" }),
    shape("star", 47, 20, 5, cream, {
      motion: "float",
      delay: 0.5,
    }),
    label(title, 29, 44, Math.min(7.5, 50 / title.length), cream),
    meter
      ? shape("meter", 29, 60, 21, cream)
      : label("FOOD BANK", 29, 60, 2, cream),
    shape("star", 29, 73, 3, cream, { motion: "pulse" }),
  ];
}
const heartRelay: Scenario = {
  name: "Heart relay",
  accent: red,
  description:
    "Rally chat for a food bank drive. The host checks the donation link before it goes on air.",
  stages: [
    {
      id: "cheer",
      mode: "rally",
      title: "Cheer for the food bank",
      prompt:
        "Send 30 taps together to cue the appeal. Taps are free and do not count as donations.",
      seconds: 45,
      target: 30,
      choices: [choice("Cue appeal", "check")],
      timeout: "close",
      sound: "pluck",
      layers: heart("HEART RELAY", true),
    },
    {
      id: "check",
      mode: "host",
      title: "Is the link pinned?",
      prompt: "The host checks that the food bank link is visible in chat.",
      seconds: 35,
      target: 1,
      choices: [choice("Link pinned", "live"), choice("Skip appeal", "close")],
      timeout: "close",
      sound: "chime",
      layers: heart("LINK READY?"),
    },
    ending(
      "live",
      "win",
      "Food bank drive",
      "Find the food bank link in the pinned message.",
      heart("THANK YOU"),
    ),
    ending(
      "close",
      "cancel",
      "Appeal paused",
      "The appeal is off air.",
      heart("PAUSED"),
    ),
  ],
};

const blue = "#1734BC",
  melon = "#FFAE69";
function onAir(title: string): Layer[] {
  return [
    shape("box", 25, 48, 33, blue, { rotation: -5 }),
    shape("diamond", 34, 71, 12, blue),
    shape("disc", 11, 20, 10, melon, { motion: "pulse" }),
    label("?", 11, 20, 7, blue, 10),
    { ...label("LIVE Q&A", 25, 33, 2.4, melon, -5), motion: "slide" },
    label(title, 25, 48, Math.min(7.2, 38 / title.length), snow, -5),
    ...[0, 1, 2, 3, 4, 5, 6].map((n) =>
      shape("disc", 18 + 2.4 * n, 65 - n * 0.35, n % 2 ? 1.7 : 1, melon, {
        motion: "float",
        delay: n * 0.17,
      }),
    ),
  ];
}
const hotSeat: Scenario = {
  name: "Hot seat",
  accent: melon,
  description:
    "Let viewers interview a guest about a creative risk. Vote on the question and give the guest a minute.",
  stages: [
    {
      id: "topic",
      mode: "vote",
      title: "What should we ask?",
      prompt: "Choose a question for the guest. Four voters open the floor.",
      seconds: 25,
      target: 4,
      choices: [
        choice("What went wrong?", "mistake"),
        choice("Would you do it again?", "again"),
      ],
      timeout: "pass",
      sound: "chime",
      layers: onAir("HOT SEAT"),
    },
    ...(
      [
        ["mistake", "What went wrong?", "THE RISK"],
        ["again", "Would you do it again?", "AGAIN?"],
      ] as const
    ).map(([id, title, caption]): Stage => ({
      id,
      mode: "host",
      title,
      prompt:
        "The host marks the question answered or passes to the next segment.",
      seconds: 60,
      target: 1,
      choices: [choice("Answered", "thanks"), choice("Pass", "pass")],
      timeout: "pass",
      sound: "pluck",
      layers: onAir(caption),
    })),
    ending(
      "thanks",
      "win",
      "Answer in",
      "Thanks for taking the hot seat.",
      onAir("THANKS"),
    ),
    ending(
      "pass",
      "cancel",
      "Question passed",
      "Back to the conversation.",
      onAir("PASS"),
    ),
  ],
};

const tangerine = "#FF602C",
  inkBlue = "#161B44";
function sketch(title: string, count = false): Layer[] {
  return [
    shape("burst", 28, 49, 46, tangerine, { motion: "spin" }),
    shape("box", 28, 49, 29, cream, { rotation: 8 }),
    shape("line", 29, 42, 22, tangerine, { rotation: 8 }),
    shape("triangle", 46, 15, 5, lemon, { motion: "spin" }),
    shape("disc", 8, 72, 5, lemon, { motion: "float" }),
    label(title, 29, 35, Math.min(5.4, 32 / title.length), inkBlue, 8),
    count
      ? shape("timer", 27, 57, 6, inkBlue, { rotation: 8 })
      : label("SPRINT", 27, 56, 5.3, tangerine, 8),
    shape("line", 26, 65, 21, inkBlue, { rotation: 8 }),
  ];
}
const sketchSprint: Scenario = {
  name: "Sketch sprint",
  accent: tangerine,
  description:
    "Draw a surprise subject in 30 seconds. Show the sketch on camera when time runs out.",
  stages: [
    {
      id: "draw",
      mode: "random",
      title: "Choose a subject at random",
      prompt:
        "Get a pen ready. The artist has 30 seconds to draw the next prompt.",
      seconds: 5,
      target: 1,
      choices: [
        choice("Moon", "moon"),
        choice("Whale", "whale"),
        choice("Boot", "boot"),
      ],
      sound: "drum",
      layers: sketch("SKETCH"),
    },
    ...["moon", "whale", "boot"].map((item): Stage => ({
      id: item,
      mode: "timer",
      title: `Draw a ${item}`,
      prompt: "Start drawing now. Show your sketch when the clock hits zero.",
      seconds: 30,
      target: 1,
      choices: [choice("Time’s up", "reveal")],
      sound: "chime",
      layers: sketch(item.toUpperCase(), true),
    })),
    ending(
      "reveal",
      "win",
      "Pens down",
      "Hold your drawing up to the camera.",
      sketch("FINISH"),
    ),
  ],
};

const bronze = "#FFCD83",
  bean = "#402318";
function roast(title: string, sub: string): Layer[] {
  return [
    shape("ring", 41, 50, 16, bronze),
    shape("disc", 26, 50, 42, bronze),
    shape("disc", 26, 50, 39, bean),
    shape("ring", 26, 50, 35, bronze, { opacity: 0.4 }),
    shape("star", 26, 31, 5, bronze, { motion: "spin" }),
    label(title, 26, 48, Math.min(6.6, 42 / title.length), cream),
    label(sub, 26, 62, 2.1, bronze),
    shape("line", 26, 70, 10, bronze),
  ];
}
const nightRoast: Scenario = {
  name: "Night roast",
  accent: bronze,
  description:
    "A coffee sponsor break. Vote for a recipe and give the host a short window to show the winning cup.",
  stages: [
    {
      id: "menu",
      mode: "vote",
      title: "Choose the next brew",
      prompt:
        "Which Night Roast recipe should the host make? Three votes unlock the leading drink.",
      seconds: 25,
      target: 3,
      choices: [choice("Cold brew", "cold"), choice("Flat white", "white")],
      timeout: "skip",
      sound: "chime",
      layers: roast("NIGHT", "ROAST COFFEE"),
    },
    ...(
      [
        ["cold", "Cold brew"],
        ["white", "Flat white"],
      ] as const
    ).map(([id, title]): Stage => ({
      id,
      mode: "host",
      title,
      prompt: "Show the chosen drink on camera and confirm when it is on air.",
      seconds: 45,
      target: 1,
      choices: [choice("Cup on camera", "serve"), choice("Skip break", "skip")],
      timeout: "skip",
      sound: "pluck",
      layers: roast(title.toUpperCase(), "NIGHT ROAST"),
    })),
    ending(
      "serve",
      "win",
      "Coffee served",
      "Thanks to Night Roast for the coffee break.",
      roast("CHEERS", "NIGHT ROAST"),
    ),
    ending(
      "skip",
      "cancel",
      "Break skipped",
      "Back to the show.",
      roast("BACK", "TO THE SHOW"),
    ),
  ],
};

export const examples: Scenario[] = [
  summitRush,
  lastLife,
  heartRelay,
  hotSeat,
  sketchSprint,
  nightRoast,
  ...extras,
];
