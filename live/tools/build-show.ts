import {
  choice,
  defineShow,
  dryRun,
  exportShow,
  stage,
  text,
  tracks,
  type Cue,
  type Layer,
} from "../sdk.ts";

const ink = "#161331",
  ivory = "#FFF3DE",
  mint = "#73F0CE",
  pink = "#F684BA";
const stations = 8;
const steps = [-2, -1, 1, 2];
const start = 7;
const defaultRoute = [2, 1, -2];

function dial(goal: number): Layer[] {
  const layers: Layer[] = [
    { kind: "disc", x: 26, y: 50, size: 44, color: ink },
    { kind: "ring", x: 26, y: 50, size: 26, color: mint, opacity: 0.3 },
    text("{dial}", { x: 26, y: 50, size: 14, color: ivory, font: "mono" }),
  ];
  for (let i = 0; i < stations; i++) {
    // Width-based radii on a 16:9 canvas.
    const angle = (2 * Math.PI * i) / stations;
    const x = 26 + 17 * Math.sin(angle);
    const y = 50 - 17 * (16 / 9) * Math.cos(angle);
    if (i === goal)
      layers.push({
        kind: "disc",
        x,
        y,
        size: 7.7,
        color: mint,
        motion: "pulse",
      });
    layers.push(
      text(String(i), {
        x,
        y,
        size: 4.7,
        font: "mono",
        color: i === goal ? ink : ivory,
        stroke: 0,
      }),
    );
  }
  return layers;
}

// Generate only solvable frequencies. The sequence itself stays in this local file.
export function buildShow(route: readonly number[] = defaultRoute) {
  if (
    !route.length ||
    route.length > 21 ||
    route.some((move) => !steps.includes(move))
  )
    throw Error("Use 1 to 21 turns of +1, +2, -1 or -2.");
  const required = Math.ceil((route.length * 2) / 3);
  let goal = start;
  const votes = route.map((turn, i) => {
    goal = (goal + stations + turn) % stations;
    const to = i === route.length - 1 ? "decode" : `tune-${i + 2}`;
    return stage(`tune-${i + 1}`, "vote", {
      title: `Tune to ${goal}`,
      prompt: `Dial runs from 0 to 7, then back to 0. Vote for one turn to land on ${goal}. You need ${required} locks in ${route.length} turns.`,
      target: 3,
      seconds: 20,
      timeout: to,
      sound: "pluck",
      choices: steps.map((move) => {
        const next = `(dial + ${stations + move}) % ${stations}`;
        return choice(
          `${move > 0 ? "+" : ""}${move} ${Math.abs(move) === 1 ? "station" : "stations"}`,
          to,
          {
            set: { dial: next, locks: `locks + (${next} == ${goal})` },
          },
        );
      }),
      layers: [
        ...dial(goal),
        text(`BAND  /  ${i + 1} OF ${route.length}`, {
          x: 72,
          y: 22,
          size: 3.4,
          font: "mono",
          tracking: 0.1,
          color: pink,
        }),
        text("{title}", {
          x: 72,
          y: 40,
          size: 9.2,
          font: "condensed",
          color: ivory,
        }),
        text(`{locks} / ${required} LOCKS`, {
          x: 72,
          y: 58,
          size: 4.1,
          font: "mono",
          color: mint,
        }),
        { kind: "meter", x: 72, y: 71, size: 32, color: mint },
        { kind: "timer", x: 72, y: 82, size: 4.2, font: "mono", color: ivory },
      ],
    });
  });
  const orbit = tracks.find((track) => track.id === "orbit");
  if (!orbit) throw Error("Missing Orbit track.");
  return defineShow({
    name: "Midnight frequency",
    description: `Tune a pirate radio together. Lock onto ${required} signals in ${route.length} turns to bring Orbit on air.`,
    accent: mint,
    variables: { dial: start, locks: 0 },
    stages: [
      ...votes,
      stage("decode", "score", {
        title: "Scanning the band",
        prompt: "Did enough signals come through?",
        seconds: 3,
        target: required,
        condition: "locks >= target",
        choices: [choice("Broadcast", "air"), choice("Lost signal", "static")],
        layers: [
          text("{locks} SIGNALS", {
            x: 50,
            y: 50,
            size: 12,
            color: ivory,
            font: "condensed",
            motion: "pulse",
          }),
        ],
      }),
      stage("air", "win", {
        title: "Orbit is on air",
        prompt: "Keep the receiver tuned for the broadcast.",
        seconds: orbit.seconds,
        music: { tracks: [orbit], volume: 0.45, offset: 0 },
        layers: [
          { kind: "ring", x: 50, y: 50, size: 48, color: ink, opacity: 0.9 },
          { kind: "star", x: 50, y: 50, size: 32, color: mint, motion: "spin" },
          text("ON AIR", {
            x: 50,
            y: 50,
            size: 15,
            color: ivory,
            font: "condensed",
            outline: ink,
            stroke: 10,
          }),
          text("ORBIT  /  BAND {dial}", {
            x: 50,
            y: 72,
            size: 3.7,
            color: pink,
            font: "mono",
          }),
        ],
      }),
      stage("static", "cancel", {
        title: "Lost signal",
        prompt: "The frequency slipped away.",
        layers: [
          text("LOST SIGNAL", {
            x: 50,
            y: 50,
            size: 13,
            color: pink,
            font: "condensed",
          }),
        ],
      }),
    ],
  });
}

// Each generated station gets three independent votes, followed by the check and broadcast.
export function rehearsal(route: readonly number[]): Cue[] {
  return [
    ...route.flatMap((move) =>
      Array.from({ length: 3 }, (): Cue => ({
        type: "choose",
        index: steps.indexOf(move),
      })),
    ),
    { type: "timeout" },
    { type: "timeout" },
  ];
}

if (import.meta.main) {
  const route = defaultRoute;
  const show = buildShow(route);
  const { run } = dryRun(show, rehearsal(route));
  if (run.outcome !== "win" || run.vars?.locks !== route.length)
    throw Error("Rehearsal missed a station.");
  console.log(await exportShow(show, process.argv.slice(2)));
}
