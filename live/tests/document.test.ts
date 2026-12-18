import assert from "node:assert/strict";
import { test } from "node:test";
import { examples } from "../shared/examples.ts";
import type { Scenario, Stage } from "../shared/scenario.ts";
import {
  exits,
  history,
  insert,
  issue,
  link,
  remove,
} from "../src/document.ts";

function block(
  id: string,
  mode: Stage["mode"],
  destinations: string[] = [],
  timeout?: string,
): Stage {
  return {
    id,
    title: id,
    prompt: "Pick the next scene",
    seconds: 4,
    target: 1,
    mode,
    choices: destinations.map((to, i) => ({
      label: `Option ${i + 1}`,
      to,
      points: 2 - i,
    })),
    ...(timeout ? { timeout } : {}),
    sound: "none",
    layers: [],
  };
}

function fixture(): Scenario {
  return {
    name: "Branching run",
    description: "Test a shared destination.",
    accent: "#345678",
    stages: [
      block("opening", "host", ["join", "detour"], "cancel"),
      block("detour", "host", ["join", "cancel"], "join"),
      block("join", "host", ["win", "cancel"], "cancel"),
      block("win", "win"),
      block("cancel", "cancel"),
    ],
  };
}

test("editing one exit leaves scores, labels, other exits and the original stage unchanged", () => {
  const opening = fixture().stages[0];
  const before = structuredClone(opening);
  assert.deepEqual(exits(opening), [
    { label: "Option 1", to: "join", exit: 0 },
    { label: "Option 2", to: "detour", exit: 1 },
    { label: "Time runs out", to: "cancel", exit: "timeout" },
  ]);
  const edited = link(opening, 1, "join");
  assert.deepEqual(edited.choices, [
    opening.choices[0],
    { label: "Option 2", to: "join", points: 1 },
  ]);
  assert.equal(edited.timeout, "cancel");
  assert.deepEqual(link(opening, "timeout", "detour"), {
    ...before,
    timeout: "detour",
  });
  assert.deepEqual(opening, before);
  assert.deepEqual(exits(block("done", "win")), []);
});

test("inserting then deleting a timer on every template branch restores the exact original graph", () => {
  for (const sample of examples) {
    const original = structuredClone(sample);
    assert.equal(issue(sample), "", sample.name);
    for (const [index, stage] of sample.stages.entries()) {
      for (const { to, exit } of exits(stage)) {
        const timer = block("interlude", "timer", [to]);
        const next = insert(sample, stage.id, exit, timer);
        const context = `${sample.name}: ${stage.id} / ${exit}`;
        assert.equal(next.stages.length, sample.stages.length + 1, context);
        assert.equal(next.stages[index + 1].id, timer.id, context);
        assert.deepEqual(
          exits(next.stages[index]),
          exits(stage).map((edge) =>
            edge.exit === exit ? { ...edge, to: timer.id } : edge,
          ),
          context,
        );
        assert.equal(issue(next), "", context);
        assert.deepEqual(remove(next, timer), original, context);
      }
    }
    assert.deepEqual(sample, original, sample.name);
  }
});

test("removing a shared block reconnects every incoming choice and timeout to its first destination", () => {
  const doc = fixture();
  const next = remove(doc, doc.stages[2]);
  assert.deepEqual(
    next.stages.map((node) => node.id),
    ["opening", "detour", "win", "cancel"],
  );
  assert.deepEqual(
    exits(next.stages[0]).map((edge) => edge.to),
    ["win", "detour", "cancel"],
  );
  assert.deepEqual(
    exits(next.stages[1]).map((edge) => edge.to),
    ["win", "cancel", "win"],
  );
  assert.equal(issue(next), "");
  assert.deepEqual(doc, fixture());
});

test("editor reports field locations and graph violations before a draft can run", () => {
  const doc = fixture();
  const check = (stage: Stage) =>
    issue({ ...doc, stages: [stage, ...doc.stages.slice(1)] });
  const first = doc.stages[0];
  assert.match(check({ ...first, seconds: 0 }), /opening.*seconds/);
  assert.match(check({ ...first, prompt: "<html>" }), /opening.*prompt/);
  assert.match(check(link(first, 0, "absent")), /unknown.*absent/i);
  assert.match(check(link(first, "timeout", "opening")), /cycle.*opening/i);
  assert.match(check(link(first, 1, "join")), /unreachable.*detour/i);
  assert.match(check({ ...first, id: "join" }), /duplicate.*join/i);
  assert.match(issue({ ...doc, name: "" }), /^name/);
});

type State = Parameters<typeof history>[0];
const start = (): State => ({ past: [], now: fixture(), future: [], at: 0 });
function edit(state: State, at: number, title: string, merge?: string) {
  const stages = state.now.stages.map((node, index) =>
    index === 0 ? { ...node, title } : node,
  );
  return history(state, {
    kind: "change",
    next: { ...state.now, stages },
    at,
    merge,
  });
}
const undo = (s: State) => history(s, { kind: "undo" });
const redo = (s: State) => history(s, { kind: "redo" });

test("one undo restores the entire typing burst, and redo restores the final keystroke", () => {
  const empty = start();
  assert.equal(undo(empty), empty);
  assert.equal(redo(empty), empty);
  const a = edit(empty, 100, "A", "opening.title");
  const b = edit(a, 799, "An", "opening.title");
  const c = edit(b, 1498, "Answer", "opening.title");
  assert.deepEqual(c.past, [empty.now]);
  assert.equal(undo(c).now, empty.now);
  assert.equal(redo(undo(c)).now, c.now);
  assert.equal(a.now.stages[0].title, "A");
  assert.equal(empty.now.stages[0].title, "opening");
});

test("700 ms of inactivity, a new merge key or a discrete edit each starts a new undo step", () => {
  const first = edit(start(), 10, "First", "title");
  const boundary = edit(first, 710, "Second", "title");
  const other = edit(boundary, 711, "Third", "other.title");
  const discrete = edit(other, 712, "Fourth");
  const last = edit(discrete, 713, "Fifth");
  assert.equal(undo(last).now, discrete.now);
  assert.equal(undo(discrete).now, other.now);
  assert.equal(undo(other).now, boundary.now);
  assert.equal(undo(boundary).now, first.now);
});

test("undo and redo stop merging, and a new branch discards the old future", () => {
  const original = start();
  const a = edit(original, 1, "One", "title");
  const b = edit(a, 2, "Two", "different");
  const undone = undo(b);
  const branch = edit(undone, 3, "New", "title");
  assert.equal(redo(branch), branch);
  assert.equal(undo(branch).now, a.now);
  assert.equal(redo(undone).now, b.now);
  const afterRedo = edit(redo(undone), 4, "Another", "different");
  assert.equal(undo(afterRedo).now, b.now);
});

test("undo and redo preserve an inserted stage with its connections and all artwork", () => {
  const state = { ...start(), now: examples[0] };
  const from = state.now.stages.find((stage) => stage.choices.length);
  assert.ok(from);
  const clip = block("pause", "timer", [from.choices[0].to]);
  const next = insert(state.now, from.id, 0, clip);
  const added = history(state, { kind: "change", next, at: 1 });
  const removed = history(added, {
    kind: "change",
    next: remove(next, clip),
    at: 2,
  });
  assert.deepEqual(removed.now, state.now);
  assert.deepEqual(undo(removed).now, next);
  assert.deepEqual(undo(undo(removed)).now, state.now);
  assert.deepEqual(redo(undo(removed)).now, removed.now);
});

test("bounded history keeps the latest sixty edits through a full undo and redo cycle", () => {
  let h = start();
  for (let i = 1; i <= 65; i++) h = edit(h, i, String(i));
  assert.equal(h.past.length, 60);
  for (let i = 0; i < 60; i++) h = undo(h);
  assert.equal(undo(h), h);
  assert.equal(h.now.stages[0].title, "5");
  for (let i = 0; i < 60; i++) h = redo(h);
  assert.equal(redo(h), h);
  assert.equal(h.now.stages[0].title, "65");
});

test("deletion keeps the minimum graph and never removes the last outcome of either kind", () => {
  const minimal = {
    ...fixture(),
    stages: [block("intro", "timer", ["win"]), block("win", "win")],
  };
  for (const stage of minimal.stages) {
    assert.throws(() => remove(minimal, stage), /at least two blocks/);
  }
  for (const sample of examples) {
    for (const mode of ["win", "cancel"] as const) {
      const endings = sample.stages.filter((stage) => stage.mode === mode);
      if (endings.length === 1 && sample.stages.length > 2)
        assert.throws(
          () => remove(sample, endings[0]),
          new RegExp(`another ${mode} block`),
          sample.name,
        );
    }
  }
});

test("deleting an extra ending keeps both timeout and choice outcomes unchanged", () => {
  for (const mode of ["win", "cancel"] as const) {
    const doc = fixture();
    const extra = block("second", mode);
    doc.stages.push(extra);
    const start = doc.stages[0];
    start.timeout = extra.id;
    start.choices.push({ label: "Exit", to: extra.id });
    assert.equal(issue(doc), "");
    const next = remove(doc, extra);
    assert.equal(next.stages[0].timeout, mode);
    assert.equal(next.stages[0].choices.at(-1)?.to, mode);
    assert.equal(issue(next), "");
  }
});

test("an unfinished cancel block cannot silently redirect its incoming paths to a win", () => {
  const doc = fixture();
  const bad = block("broken", "cancel", ["win"]);
  doc.stages.push(bad);
  doc.stages[0].timeout = bad.id;
  assert.throws(() => remove(doc, bad), /cancellation into a win/);
  assert.equal(doc.stages[0].timeout, bad.id);
});
