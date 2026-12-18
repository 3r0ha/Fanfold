import { strict as assert } from "node:assert";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { validateScenario } from "./shared/scenario.ts";
import { PageSchema } from "./shared/channel.ts";
import { pcmSamples } from "./server/voice.ts";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { parseArgs } from "node:util";

const {
  values: { offline, audio },
} = parseArgs({
  options: { offline: { type: "boolean" }, audio: { type: "boolean" } },
});

const client = new Client({ name: "fanfold-workshop", version: "1.0.0" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("./mcp.ts", import.meta.url))],
    env: { FANFOLD_PORT: process.env.FANFOLD_PORT ?? "4320" },
  }),
);
async function tool(name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  assert(!result.isError, JSON.stringify(result.content));
  assert(result.structuredContent);
  return result.structuredContent as Record<string, unknown>;
}
try {
  const seed = await tool("compose_page", {
    preset: "Lido",
    fields: {
      name: "Radio Luna",
      bannerSlots: ["upper"],
      alerts: { volume: 0.6, sound: "drum", voiceMinimum: 3 },
    },
  });
  const edited = await tool("compose_page", {
    ...seed,
    fields: { alerts: { rate: 1.15 } },
  });
  const page = PageSchema.parse(edited.page);
  assert.deepEqual(page.bannerSlots, ["upper"]);
  assert.equal(page.alerts?.volume, 0.6);
  assert.equal(page.alerts?.rate, 1.15);
  const request = { name: "Мира", message: "Привет из студии!", amount: 3 };
  const prepared = await tool("preview_request", {
    page,
    input: { kind: "message", ...request },
  });
  const sample = CallToolResultSchema.parse(
    await client.callTool({
      name: "preview_donation",
      arguments: { page, ...request, audio: !!audio },
    }),
  );
  assert(!sample.isError && sample.structuredContent);
  assert.deepEqual(sample.structuredContent.donation, prepared.donation);
  const [cue, show] = validateScenario(prepared.scenario).stages;
  assert.equal(cue.sound, "drum");
  assert.equal(
    show.announcement?.text,
    "Мира, 3 тестовых си кей би. Привет из студии!",
  );
  if (audio) {
    const clip = sample.content.find((block) => block.type === "audio");
    assert(clip, JSON.stringify(sample.structuredContent.audio));
    const samples = pcmSamples(Buffer.from(clip.data, "base64"));
    assert(samples.some((value) => Math.abs(value) > 32));
    console.log(
      "Local voice sample verified (%d ms).",
      Math.ceil((samples.length * 1000) / 22050),
    );
  }
  console.log("Donation preview verified.");
  const original = validateScenario(
    (await tool("get_template", { id: 3 })).scenario,
  );
  const scenario = {
    ...original,
    name: "Hot seat · Studio cut",
    description:
      "Let three people choose a question. Give the guest a minute to answer or pass.",
  };
  const entry = scenario.stages[0];
  entry.target = 3;
  entry.prompt = "Three votes open the floor. Pick a question for the guest.";
  entry.speak = true;
  const layers = [{ kind: "timer", color: "#ffffff", x: 87, y: 90, size: 5 }];
  await tool("validate_component", { layers });
  const result = await tool("apply_component", {
    scenario,
    mode: "append",
    stageId: entry.id,
    layers,
  });
  const next = validateScenario(result.scenario);
  await tool("validate_scenario", { scenario: next });
  const votes = Array.from({ length: 3 }, () => ({ type: "choose", index: 0 }));
  for (const [index, outcome] of ["win", "cancel"].entries()) {
    const { simulation } = await tool("dry_run", {
      scenario: next,
      events: [...votes, { type: "choose", index }, { type: "timeout" }],
    });
    assert.equal((simulation as { outcome: string }).outcome, outcome);
  }
  if (offline) console.log("Both endings verified offline. No drafts saved.");
  else {
    const saved = await tool("submit_draft", { scenario: next });
    const port = Number(process.env.FANFOLD_PORT ?? 4320);
    const response = await fetch(
      `http://127.0.0.1:${port}/api/draft/${saved.id}`,
      { redirect: "error" },
    );
    assert(response.ok);
    assert.deepEqual(validateScenario(await response.json()), next);
    console.log("Both endings verified. Open draft:", saved.url);
  }
} finally {
  await client.close();
}
