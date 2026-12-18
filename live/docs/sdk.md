# Build a show in TypeScript

[Midnight frequency](../tools/build-show.ts) turns a list of moves into a radio puzzle. The audience tunes an eight-station receiver in three votes per turn. Two correct frequencies unlock a 16-second broadcast of Orbit. Run the example from the repository root with Node.js 24+ and the project dependencies installed.

```sh
npm run --silent live:example > midnight.json
node --test live/tests/sdk.test.ts
```

The example checks the graph, rehearses the winning path, then writes a single JSON document to stdout. No running server is required. To create one new editable snapshot, start Studio on its default port and run the following command once.

```sh
npm run live:example -- --save
```

Open the printed editor URL. In **Test run**, cast three votes for **+2 stations**, then three for **+1 station**, then three for **-2 stations**. The dial moves from 7 to 1, 2 and 0. Try **+1**, **+2**, **-2** for a comeback after one miss. Let three turns expire to hear no broadcast.

## Make another episode

Copy `live/tools/build-show.ts` alongside the original. Change `defaultRoute` to `[-1, 2, 1, -2, 1]`, then run your file with `node live/tools/your-file.ts`. Each move generates a vote, a target station, a ring of numbers and four choices. Coordinates are percentages. The dial multiplies its vertical radius by 16/9 so it stays circular on the overlay.

The generator computes a solvable route before export. During a show, each choice updates `dial` and `locks` together. Both [expressions](expressions.md) read the previous dial. A missed vote leaves both values unchanged. The final score stage checks whether at least two thirds of the signals came through.

## Start with a smaller script

Save this as `live/tools/cue.ts` and run `node live/tools/cue.ts`.

```ts
import { choice, defineShow, dryRun, exportShow, stage, text } from "../sdk.ts";

const show = defineShow({
  name: "Roll credits",
  description: "The host cues the closing credit.",
  accent: "#73F0CE",
  stages: [
    stage("cue", "host", {
      title: "Ready to roll?",
      prompt: "Cue the credit within ten seconds.",
      choices: [choice("Roll", "credit")],
      timeout: "skip",
    }),
    stage("credit", "win", {
      title: "Thanks, crew",
      prompt: "Keep the credit visible.",
      layers: [text("{title}", { x: 50, y: 50, size: 10, color: "#FFF3DE" })],
    }),
    stage("skip", "cancel", {
      title: "Cue missed",
      prompt: "The credit window closed.",
    }),
  ],
});

const { run } = dryRun(show, [
  { type: "choose", index: 0 },
  { type: "timeout" },
]);
if (run.outcome !== "win") throw Error("Check the credit path.");
console.log(await exportShow(show, process.argv.slice(2)));
```

## What the SDK checks

- [stage](../sdk.ts) supplies a ten-second duration, target of one, no sound, empty choices and empty layers. All [stage and layer fields](../shared/scenario.ts) remain editable. The first stage opens the show.
- `defineShow` checks the same schema, expressions, destinations, reachability, cycle and duration limits as Studio. Branches may merge. The longest path must fit within 700 seconds.
- `dryRun` returns the final `run` and a `timeline` starting with the initial state. Each cue is a `choose` with a zero-based index, `tap`, `timeout` or `stop`. Set `actor` to reuse a viewer identity. Each cue otherwise gets a fresh identity. A random timeout accepts `draw` in [0, 1) and defaults to zero. Ignored cues throw with their position, including duplicate votes. A win needs a final timeout. Rehearsals skip playback, real time and payments.
- `exportShow` returns JSON by default. Only the exact argument list `["--save"]` sends a validated snapshot to `http://127.0.0.1:4320/api/draft` with source `studio`. Each save creates a new draft. If confirmation fails, check Studio before retrying.

Run only TypeScript you trust. It uses your local Node.js permissions. Studio receives declarative scenario data and never imports the generator. Review shared scenarios as JSON. Saving does not start a room, publish a component or authorize a payment.
