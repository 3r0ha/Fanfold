import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  ChoiceSchema,
  LayerSchema,
  ScenarioSchema,
  StageSchema,
  validateScenario,
  type Scenario,
  type Stage,
} from "../shared/scenario.ts";
import { exits, insert, link, remove, type Exit } from "../src/document.ts";
import type { McpHelpers } from "./helpers.ts";

const stageId = StageSchema.shape.id;
const choiceIndex = z.int().min(0).max(4);
const layerIndex = z.int().min(0).max(23);
const exit = z.union([choiceIndex, z.literal("timeout")]);
const at = z
  .union([z.literal("start"), z.strictObject({ stageId, exit })])
  .optional()
  .describe(
    "Replace the start or one existing exit. Omit to append a stage and connect it with another operation in this batch.",
  );
const destination = z
  .union([stageId, z.literal("$next")])
  .describe(
    "Use $next for the previous destination or start at this insertion point.",
  );
const newStage = StageSchema.extend({
  choices: z.array(ChoiceSchema.extend({ to: destination })).max(5),
  timeout: destination.optional(),
});

export const graphOperations = z
  .array(
    z.discriminatedUnion("op", [
      z.strictObject({ op: z.literal("insert_stage"), stage: newStage, at }),
      z.strictObject({
        op: z.literal("duplicate_stage"),
        stageId,
        newId: stageId,
        title: StageSchema.shape.title.optional(),
        at,
      }),
      z.strictObject({
        op: z.literal("rename_stage"),
        stageId,
        newId: stageId,
      }),
      z
        .strictObject({ op: z.literal("remove_stage"), stageId })
        .describe(
          "Reconnect incoming paths to the first destination. Endings require another ending of the same kind.",
        ),
      z.strictObject({ op: z.literal("redirect"), stageId, exit, to: stageId }),
      z.strictObject({ op: z.literal("set_start"), stageId }),
      z.strictObject({
        op: z.literal("insert_choice"),
        stageId,
        index: choiceIndex.optional(),
        choice: ChoiceSchema,
      }),
      z.strictObject({
        op: z.literal("remove_choice"),
        stageId,
        index: choiceIndex,
      }),
      z.strictObject({
        op: z.literal("move_choice"),
        stageId,
        index: choiceIndex,
        toIndex: choiceIndex,
      }),
      z.strictObject({
        op: z.literal("insert_layer"),
        stageId,
        index: layerIndex.optional(),
        layer: LayerSchema,
      }),
      z.strictObject({
        op: z.literal("duplicate_layer"),
        stageId,
        index: layerIndex,
        toStageId: stageId.optional(),
        toIndex: layerIndex.optional(),
      }),
      z.strictObject({
        op: z.literal("remove_layer"),
        stageId,
        index: layerIndex,
      }),
      z.strictObject({
        op: z.literal("move_layer"),
        stageId,
        index: layerIndex,
        toStageId: stageId.optional(),
        toIndex: layerIndex,
      }),
    ]),
  )
  .min(1)
  .max(64);

type Edit = z.infer<typeof graphOperations>[number];

function find(doc: Scenario, id: string) {
  const stage = doc.stages.find((s) => s.id === id);
  if (!stage) throw Error(`Unknown stage ID: ${id}.`);
  return stage;
}

function target(stage: Stage, path: Exit) {
  const edge = exits(stage).find((e) => e.exit === path);
  if (!edge) throw Error(`No exit ${path} on ${stage.id}.`);
  return edge.to;
}

function requireFreeId(doc: Scenario, id: string) {
  if (doc.stages.some((s) => s.id === id))
    throw Error(`Duplicate stage ID: ${id}.`);
}

function setStart(doc: Scenario, stage: Stage) {
  doc.stages.splice(doc.stages.indexOf(stage), 1);
  doc.stages.unshift(stage);
}

function put<T>(items: T[], item: T, index = items.length) {
  if (index > items.length)
    throw Error(`Index ${index} is past the end. Use 0–${items.length}.`);
  items.splice(index, 0, item);
}

function edit(doc: Scenario, op: Edit): Scenario {
  if (op.op === "insert_stage" || op.op === "duplicate_stage") {
    let stage: Stage;
    if (op.op === "duplicate_stage") {
      stage = structuredClone(find(doc, op.stageId));
      stage.id = op.newId;
      if (op.title) stage.title = op.title;
    } else stage = op.stage;
    requireFreeId(doc, stage.id);
    const point = op.at;
    const previous =
      point === "start"
        ? doc.stages[0].id
        : point && target(find(doc, point.stageId), point.exit);
    for (const edge of exits(stage)) {
      if (edge.to !== "$next") continue;
      if (!previous) throw Error("Specify at to use $next.");
      stage = link(stage, edge.exit, previous);
    }
    if (point === "start") doc.stages.unshift(stage);
    else if (point) return insert(doc, point.stageId, point.exit, stage);
    else doc.stages.push(stage);
    return doc;
  }

  const stage = find(doc, op.stageId);
  switch (op.op) {
    case "rename_stage":
      requireFreeId(doc, op.newId);
      stage.id = op.newId;
      doc.stages = doc.stages.map((s) =>
        exits(s)
          .filter((edge) => edge.to === op.stageId)
          .reduce((next, edge) => link(next, edge.exit, op.newId), s),
      );
      break;
    case "remove_stage": {
      const next = remove(doc, stage);
      // The first destination may be anywhere in the document.
      if (stage === doc.stages[0] && stage.choices.length)
        setStart(next, find(next, stage.choices[0].to));
      return next;
    }
    case "redirect":
      target(stage, op.exit);
      doc.stages[doc.stages.indexOf(stage)] = link(stage, op.exit, op.to);
      break;
    case "set_start":
      setStart(doc, stage);
      break;
    case "insert_choice":
      put(stage.choices, op.choice, op.index);
      break;
    case "remove_choice":
    case "move_choice": {
      const [choice] = stage.choices.splice(op.index, 1);
      if (!choice)
        throw Error(`No choice at index ${op.index} on ${stage.id}.`);
      if (op.op === "move_choice") put(stage.choices, choice, op.toIndex);
      break;
    }
    case "insert_layer":
      put(stage.layers, op.layer, op.index);
      break;
    case "duplicate_layer":
    case "remove_layer":
    case "move_layer": {
      const layer = stage.layers[op.index];
      if (!layer) throw Error(`No layer at index ${op.index} on ${stage.id}.`);
      if (layer.locked)
        throw Error(`Unlock layer ${op.index} on ${stage.id} first.`);
      if (op.op !== "duplicate_layer") stage.layers.splice(op.index, 1);
      if (op.op !== "remove_layer") {
        const to = op.toStageId ? find(doc, op.toStageId) : stage;
        put(to.layers, { ...layer }, op.toIndex);
      }
      break;
    }
  }
  return doc;
}

export function registerGraph(
  server: McpServer,
  { readOnly, result, error }: McpHelpers,
) {
  server.registerTool(
    "edit_graph",
    {
      description:
        "Reshape a scenario offline in 1–64 ordered edits. Insert or copy stages at an exit or the start, rename IDs with all incoming links, reroute choices and timeouts, change the start, or edit choices and unlocked layers. Use current zero-based indexes in JSON order. Inserts and copies append by default. Moves use the final index. Returns the complete scenario only if the resulting graph validates.",
      inputSchema: z.strictObject({
        scenario: ScenarioSchema,
        operations: graphOperations,
      }),
      annotations: readOnly,
    },
    ({ scenario, operations }) => {
      let where = "";
      try {
        // IDs must be unambiguous throughout. Other graph rules apply to the
        // final state so a batch can temporarily disconnect a branch.
        const ids = new Set<string>();
        for (const { id } of scenario.stages) {
          if (ids.has(id)) throw Error(`Duplicate stage ID: ${id}.`);
          ids.add(id);
        }
        let next = structuredClone(scenario);
        for (const [i, op] of operations.entries()) {
          where = `Operation ${i + 1}: `;
          next = edit(next, op);
        }
        where = "Result: ";
        return result({ scenario: validateScenario(next) });
      } catch (issue) {
        const message =
          issue instanceof z.ZodError
            ? z.prettifyError(issue)
            : issue instanceof Error
              ? issue.message
              : "Invalid graph edit.";
        return error(where + message.slice(0, 500));
      }
    },
  );
}
