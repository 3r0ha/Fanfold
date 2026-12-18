import { useEffect, useMemo, useRef, useState } from "react";
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
} from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { json, jsonLanguage } from "@codemirror/lang-json";
import {
  history,
  historyKeymap,
  defaultKeymap,
  undo,
  redo,
} from "@codemirror/commands";
import {
  foldGutter,
  foldKeymap,
  foldEffect,
  unfoldAll,
  syntaxHighlighting,
  defaultHighlightStyle,
  bracketMatching,
  indentOnInput,
} from "@codemirror/language";
import {
  autocompletion,
  type CompletionContext,
  closeBrackets,
  closeBracketsKeymap,
} from "@codemirror/autocomplete";
import {
  search,
  openSearchPanel,
  searchKeymap,
  highlightSelectionMatches,
} from "@codemirror/search";
import { setDiagnostics, type Diagnostic } from "@codemirror/lint";
import { z } from "zod";
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronDown,
  CodeXml,
  ListCollapse,
  Redo2,
  Search,
  Undo2,
} from "lucide-react";
import {
  type Scenario,
  validateScenario,
  StageSchema,
  LayerSchema,
} from "../shared/scenario.ts";
import { Art } from "./Art";
import "./code.css";

type Props = {
  scenario: Scenario;
  selected: string;
  onApply: (s: Scenario) => void;
  onClose: () => void;
};
type Span = { from: number; to: number };
type Analysis = {
  stages: Span[];
  layers: Span[];
  pieces: Span[][];
  issue?: Diagnostic;
  scene?: Scenario;
};
const serialize = (value: unknown) => JSON.stringify(value, null, 2);
type JsonNode = ReturnType<typeof jsonLanguage.parser.parse>["topNode"];
function property(node: JsonNode, name: string, text: string) {
  return node.getChildren("Property").find((prop) => {
    const key = prop.firstChild;
    return key && JSON.parse(text.slice(key.from, key.to)) === name;
  })?.lastChild;
}
function locate(root: JsonNode, path: PropertyKey[], text: string) {
  let node = root;
  for (const part of path) {
    const child: JsonNode | null | undefined =
      typeof part === "number"
        ? items(node)[part]
        : property(node, String(part), text);
    if (!child) break;
    node = child;
  }
  return node;
}
function items(array: JsonNode | null | undefined) {
  const values: JsonNode[] = [];
  if (array?.name === "Array")
    for (let cur = array.firstChild; cur; cur = cur.nextSibling) {
      if (cur.name !== "," && cur.name !== "[" && cur.name !== "]")
        values.push(cur);
    }
  return values;
}
// Keep completions available during partial edits, before the graph is valid.
const enums: Record<string, string[]> = {
  mode: StageSchema.shape.mode.options,
  sound: StageSchema.shape.sound.options,
  instrument: StageSchema.shape.cue.unwrap().shape.instrument.options,
  kind: LayerSchema.shape.kind.options,
  motion: LayerSchema.shape.motion.unwrap().options,
  font: LayerSchema.shape.font.unwrap().options,
};
function completions(context: CompletionContext, fallback: Scenario) {
  const { pos, state } = context;
  const before = state.sliceDoc(Math.max(0, pos - 256), pos);
  const field = before.match(/"([a-zA-Z][a-zA-Z0-9_]*)"\s*:\s*"([^"]*)$/);
  if (!field) return null;
  const [, key, value] = field;
  const word = value.match(/\$?[a-zA-Z0-9_-]*$/)?.[0] ?? "";
  const suffix =
    state.sliceDoc(pos, pos + 40).match(/^[a-zA-Z0-9_-]*/)?.[0] ?? "";
  const range = { from: pos - word.length, to: pos + suffix.length };
  if (Object.hasOwn(enums, key))
    return {
      ...range,
      options: enums[key].map((label) => ({ label, type: "enum" })),
    };
  let source = fallback;
  try {
    // Permit temporarily empty and unresolved destinations.
    const draft: unknown = JSON.parse(state.doc.toString());
    if (
      typeof draft === "object" &&
      draft &&
      "stages" in draft &&
      Array.isArray(draft.stages) &&
      draft.stages.every(
        (s) => typeof s?.id === "string" && typeof s?.title === "string",
      )
    )
      source = draft as Scenario;
  } catch {}
  if (key === "to" || key === "timeout")
    return {
      ...range,
      options: source.stages.slice(1).map((stage) => ({
        label: stage.id,
        detail: stage.title,
        type: "property",
      })),
    };
  const vars = Object.keys(source.variables ?? {}).slice(0, 12);
  if (key === "condition" || vars.includes(key)) {
    return {
      ...range,
      options: [...vars, "score", "count", "$previousCount", "target"].map((label) => ({
        label,
        type: "variable",
      })),
    };
  }
  if (key === "text" && /\{[a-zA-Z0-9_]*$/.test(value)) {
    const closing = state.sliceDoc(range.to, range.to + 1) === "}" ? "" : "}";
    return {
      ...range,
      options: [
        ...vars,
        "title",
        "score",
        "count",
        "target",
        "timer",
        "track",
      ].map((label) => ({ label, apply: label + closing, type: "variable" })),
    };
  }
  return null;
}
function inspect(text: string): Analysis {
  const result: Analysis = { stages: [], layers: [], pieces: [] };
  const fail = (message: string, span: Span = { from: 0, to: 1 }) => {
    const from = Math.min(text.length, span.from);
    const to = Math.min(
      text.length,
      Math.max(from + 1, Math.min(span.to, from + 80)),
    );
    result.issue = { severity: "error", message, from, to };
    return result;
  };
  if (text.length > 512 * 1024)
    return fail("Keep the formatted source under 512 KB.");
  const tree = jsonLanguage.parser.parse(text);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    let first: number | undefined;
    tree.iterate({
      enter(n) {
        if (n.type.isError && first === undefined) first = n.from;
      },
    });
    const message = e instanceof Error ? e.message : "Invalid JSON.";
    const from = first ?? Number(message.match(/position (\d+)/)?.[1] ?? 0);
    return fail(message, { from, to: from + 1 });
  }
  const root = tree.topNode.firstChild;
  if (!root) return fail("Start with a scenario object.");
  // JSON.parse silently accepts duplicate keys, making an apparently valid edit disappear.
  let duplicate: { message: string; span: Span } | undefined;
  tree.iterate({
    enter(n) {
      if (duplicate || n.name !== "Object") return;
      const seen = new Set<string>();
      for (const prop of n.node.getChildren("Property")) {
        const key = prop.firstChild;
        if (!key) continue;
        const name = JSON.parse(text.slice(key.from, key.to));
        if (seen.has(name)) {
          duplicate = {
            message: "Duplicate field “" + name + "”. Keep one copy.",
            span: key,
          };
          break;
        }
        seen.add(name);
      }
    },
  });
  if (duplicate) return fail(duplicate.message, duplicate.span);
  const stages = items(property(root, "stages", text));
  result.stages = stages;
  for (const stage of stages) {
    const layers = property(stage, "layers", text);
    result.pieces.push(items(layers));
    if (layers?.name === "Array" && layers.to - layers.from > 2)
      result.layers.push({ from: layers.from + 1, to: layers.to - 1 });
  }
  try {
    const scene = validateScenario(raw);
    if (
      new TextEncoder().encode(JSON.stringify(scene)).byteLength >
      128 * 1024 - 256
    )
      return fail(
        "The scenario exceeds the 128 KB draft limit. Trim layers or stage text.",
      );
    result.scene = scene;
    return result;
  } catch (e) {
    if (e instanceof z.ZodError) {
      const issue = e.issues[0];
      const path =
        issue.code === "unrecognized_keys"
          ? [...issue.path, issue.keys[0]]
          : issue.path;
      const label = path.join(".");
      return fail(
        label ? label + " — " + issue.message : issue.message,
        locate(root, path, text),
      );
    }
    const message =
      e instanceof Error ? e.message : "Check the scenario graph.";
    const id =
      message.match(/^([a-z][a-z0-9_-]*)(?: · |: )/)?.[1] ??
      message.match(/stage(?::)? ([a-z][a-z0-9_-]*)\./i)?.[1];
    const index = stages.findIndex((stage) => {
      const key = property(stage, "id", text);
      return key && JSON.parse(text.slice(key.from, key.to)) === id;
    });
    const focus = stages[index];
    if (!focus) return fail(message);
    const choice = message.match(/ · choice (\d+)/);
    if (choice)
      return fail(
        message,
        locate(focus, ["choices", Number(choice[1]) - 1, "set"], text),
      );
    return fail(
      message,
      property(
        focus,
        message.includes("condition") ? "condition" : "id",
        text,
      ) ?? focus,
    );
  }
}

// Distinct buffers for different versions of the same named scenario.
function bufferKey(source: string) {
  let hash = 2166136261;
  for (let i = 0; i < source.length; i++)
    hash = Math.imul(hash ^ source.charCodeAt(i), 16777619);
  return "fanfold-source-" + source.length + "-" + (hash >>> 0).toString(36);
}
function recovered(key: string, base: string) {
  try {
    return sessionStorage.getItem(key) ?? base;
  } catch {
    return base;
  }
}
function move(view: EditorView, pos: number, focus = true) {
  const anchor = Math.min(pos, view.state.doc.length);
  view.dispatch({
    selection: { anchor },
    effects: EditorView.scrollIntoView(anchor, { y: "start", yMargin: 24 }),
  });
  if (focus) view.focus();
}
function foldLayers(view: EditorView, analysis: Analysis) {
  view.dispatch({
    effects: analysis.layers.map((span) => foldEffect.of(span)),
  });
}
export function Code(props: Props) {
  const base = useMemo(() => serialize(props.scenario), [props.scenario]);
  const key = bufferKey(base);
  return <Buffer {...props} key={key} storageKey={key} base={base} />;
}
function Buffer({
  scenario,
  selected,
  onApply,
  onClose,
  storageKey,
  base,
}: Props & { storageKey: string; base: string }) {
  const mount = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const [initial] = useState(() => recovered(storageKey, base));
  const [text, setText] = useState(initial);
  const [caret, setCaret] = useState(0);
  const [stageId, setStageId] = useState(selected);
  const [showInfo, show] = useState(false);
  const [failedStorage, setFailedStorage] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [collapsed, setCollapsed] = useState(true);
  const current = useMemo(() => inspect(text), [text]);
  const dirty = base !== text;
  const scene = current.scene ?? scenario;
  const selectedIndex = current.stages.findIndex(
    (s) => caret >= s.from && caret < s.to,
  );
  const stage =
    scene.stages[selectedIndex] ??
    scene.stages.find((s) => s.id === stageId) ??
    scene.stages[0];
  const index = scene.stages.indexOf(stage);
  const error = current.issue;
  const pieces = error ? [] : (current.pieces[index] ?? []);
  const jump = (pos: number) => {
    show(false);
    const view = editor.current;
    if (!view) return;
    if (showInfo)
      requestAnimationFrame(() => {
        if (view === editor.current) move(view, pos);
      });
    else move(view, pos);
  };
  const leave = (next?: Scenario) => {
    try {
      sessionStorage.removeItem(storageKey);
    } catch {}
    if (next) onApply(next);
    else onClose();
  };
  function apply() {
    if (error) return jump(error.from);
    if (current.scene && dirty) leave(current.scene);
  }
  const [entry] = useState(() => ({ initial, selected, scenario }));
  useEffect(() => {
    if (!mount.current) return;
    const view = new EditorView({
      parent: mount.current,
      state: EditorState.create({
        doc: entry.initial,
        extensions: [
          lineNumbers(),
          highlightActiveLine(),
          highlightActiveLineGutter(),
          json(),
          syntaxHighlighting(defaultHighlightStyle),
          foldGutter(),
          history(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          autocompletion({
            override: [(context) => completions(context, entry.scenario)],
          }),
          search({ top: true }),
          highlightSelectionMatches(),
          keymap.of([
            ...closeBracketsKeymap,
            ...searchKeymap,
            ...historyKeymap,
            ...foldKeymap,
            ...defaultKeymap,
          ]),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({
            "aria-label": "Scenario JSON",
            spellcheck: "false",
            autocapitalize: "off",
            autocorrect: "off",
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              setText(update.state.doc.toString());
              setConfirm(false);
            }
            if (update.selectionSet || update.docChanged)
              setCaret(update.state.selection.main.head);
          }),
        ],
      }),
    });
    editor.current = view;
    const data = inspect(entry.initial);
    foldLayers(view, data);
    const idx = entry.scenario.stages.findIndex((s) => s.id === entry.selected);
    if (idx > 0 && data.stages[idx]) move(view, data.stages[idx].from, false);
    return () => {
      view.destroy();
      editor.current = null;
    };
  }, [entry]);
  useEffect(() => {
    const view = editor.current;
    if (view && view.state.doc.toString() === text)
      view.dispatch(setDiagnostics(view.state, error ? [error] : []));
    try {
      if (dirty) sessionStorage.setItem(storageKey, text);
      else sessionStorage.removeItem(storageKey);
      setFailedStorage(false);
    } catch {
      setFailedStorage(dirty);
    }
  }, [error, text, dirty, storageKey]);
  function replace(next: Scenario, jumpTo?: string) {
    const view = editor.current;
    if (!view) return;
    const source = serialize(next);
    const analysis = inspect(source);
    const token = jumpTo ? source.indexOf(JSON.stringify(jumpTo)) : undefined;
    const anchor =
      token !== undefined && token >= 0
        ? token
        : (analysis.stages[index]?.from ?? 0);
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: source },
      selection: { anchor },
    });
    if (collapsed) foldLayers(view, analysis);
    jump(anchor);
  }
  const variableNames = Object.keys(scene.variables ?? {});
  const counterName = Array.from({ length: 13 }, (_, i) =>
    i ? "combo" + i : "combo",
  ).find((v) => !variableNames.includes(v))!;
  function addCounter() {
    if (!current.scene || !stage.choices.length || variableNames.length >= 12)
      return;
    const edited = {
      ...stage,
      choices: stage.choices.map((choice, i) =>
        i === 0
          ? {
              ...choice,
              set: { ...choice.set, [counterName]: counterName + " + 1" },
            }
          : choice,
      ),
    };
    replace(
      {
        ...scene,
        variables: { ...scene.variables, [counterName]: 0 },
        stages: scene.stages.map((s) => (s === stage ? edited : s)),
      },
      counterName,
    );
  }
  return (
    <section
      className="ff-code"
      data-info={showInfo}
      aria-label="Scenario source"
      onKeyDown={(event) => {
        if (
          (event.metaKey || event.ctrlKey) &&
          event.key.toLowerCase() === "s"
        ) {
          event.preventDefault();
          event.stopPropagation();
          apply();
        }
      }}
    >
      <div className="fc-command">
        <select
          value={stage.id}
          aria-label="Jump to stage"
          onChange={(e) => {
            const dest = e.target.value;
            setStageId(dest);
            const spot =
              current.stages[scene.stages.findIndex((s) => s.id === dest)];
            if (spot) jump(spot.from);
          }}
        >
          {scene.stages.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title} · {s.id}
            </option>
          ))}
        </select>
        <div className="fc-tools">
          <button
            type="button"
            className="icon-btn"
            title="Find and replace"
            aria-label="Find and replace"
            onClick={() => {
              show(false);
              if (editor.current) openSearchPanel(editor.current);
            }}
          >
            <Search size={16} />
          </button>
          <button
            type="button"
            className="icon-btn fc-desktop"
            title="Undo source edit"
            aria-label="Undo source edit"
            onClick={() => {
              if (editor.current) undo(editor.current);
            }}
          >
            <Undo2 size={16} />
          </button>
          <button
            type="button"
            className="icon-btn fc-desktop"
            title="Redo source edit"
            aria-label="Redo source edit"
            onClick={() => {
              if (editor.current) redo(editor.current);
            }}
          >
            <Redo2 size={16} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Fold layer arrays"
            aria-label="Fold layer arrays"
            aria-pressed={collapsed}
            onClick={() => {
              const view = editor.current;
              if (!view) return;
              if (collapsed) unfoldAll(view);
              else foldLayers(view, current);
              setCollapsed(!collapsed);
            }}
          >
            <ListCollapse size={17} />
          </button>
          <button
            type="button"
            className="fc-format"
            disabled={!current.scene}
            onClick={() => current.scene && replace(current.scene)}
          >
            Format
          </button>
        </div>
        <button
          type="button"
          className="fc-mobile"
          aria-pressed={showInfo}
          onClick={() => show(!showInfo)}
        >
          {showInfo ? "Source" : "Preview"}
        </button>
      </div>
      <div className="fc-buffer" ref={mount} />
      <aside className="fc-insights">
        <div className="fc-title">
          <strong>{stage.title}</strong>
          <span>{stage.seconds}s</span>
        </div>
        <div className="ff-stage" data-scenario={scene.stages[0].id}>
          <Art
            key={stage.id}
            stage={stage}
            score={0}
            count={0}
            remaining={stage.seconds}
            elapsed={0}
            preview
            selected={pieces.findIndex((p) => caret >= p.from && caret < p.to)}
            onSelect={
              error
                ? undefined
                : (i) => {
                    const piece = pieces[i];
                    if (piece) requestAnimationFrame(() => jump(piece.from));
                  }
            }
            {...{ vars: scene.variables, track: stage.music?.tracks[0]?.title }}
          />
        </div>
        {error ? (
          <p>Preview shows the applied version until the source is valid.</p>
        ) : (
          pieces.length > 0 && (
            <small>Select artwork to jump to its layer.</small>
          )
        )}
        <p>{stage.prompt}</p>
        {[
          ...stage.choices,
          ...(stage.timeout
            ? [{ label: "Time runs out", to: stage.timeout }]
            : []),
        ].map((choice, i) => (
          <button
            type="button"
            className="fc-edge"
            // biome-ignore lint/suspicious/noArrayIndexKey: index is the branch identifier used by the scenario engine
            key={choice.label + "-" + choice.to + "-" + i}
            disabled={!!error}
            onClick={() =>
              jump(
                current.stages[
                  scene.stages.findIndex((s) => s.id === choice.to)
                ].from,
              )
            }
          >
            <span>{choice.label}</span>
            <ArrowRight size={14} />
            <code>{choice.to}</code>
          </button>
        ))}
        <details open>
          <summary>
            <CodeXml size={16} />
            Custom rules
            <ChevronDown size={16} />
          </summary>
          <p>
            Declare a number in the scenario, then update it on a choice. Use
            its name in braces to show it on a layer.
          </p>
          <pre>{'"variables": { "combo": 0 }'}</pre>
          <p>Put the update on the choice you want to count.</p>
          <pre>{'"set": { "combo": "combo + 1" }'}</pre>
          {stage.choices.length > 0 && variableNames.length < 12 && (
            <button
              type="button"
              className="btn fc-counter"
              disabled={!!error}
              onClick={addCounter}
            >
              Count “{stage.choices[0].label}” with {counterName}
            </button>
          )}
          <p>
            Score stages take the first path when the condition is true, the
            second otherwise.
          </p>
          <pre>{'"condition": "combo >= 1 && score >= 0"'}</pre>
        </details>
        <details>
          <summary>
            Source reference
            <ChevronDown size={16} />
          </summary>
          <p>
            Use <code>score</code>, <code>target</code> and up to 12 named
            numbers. <code>count</code> includes the latest vote or tap on
            this stage. <code>$previousCount</code> holds the previous
            stage’s total. Formulas use the values from before a choice.
          </p>
          <pre>{"+  -  *  /  %  ( )\n==  !=  >  >=  <  <=  !  &&  ||"}</pre>
          <p>
            The first stage opens the show. Give every stage a unique id and
            connect every branch to a later step or an ending. A show needs a
            reachable win.
          </p>
          <p>
            Press Ctrl + Space in a destination, formula or mode for
            suggestions. Type a left brace in a text layer for live values.
            Search with Ctrl or ⌘ F. Apply with Ctrl or ⌘ S. You can undo the
            result back in Studio.
          </p>
        </details>
      </aside>
      <footer className="fc-footer">
        <div className="fc-state" aria-live="polite">
          {error ? (
            <button
              type="button"
              className="fc-error"
              onClick={() => jump(error.from)}
            >
              <AlertCircle size={15} />
              Line {text.slice(0, error.from).split("\n").length} ·{" "}
              {error.message}
            </button>
          ) : (
            <span>
              <Check size={15} />
              {dirty
                ? "Ready to apply"
                : scene.stages.length + " stages · Valid JSON"}
            </span>
          )}
          {failedStorage ? (
            <small>Tab recovery unavailable. Apply before leaving.</small>
          ) : (
            dirty && (
              <small>
                {base !== initial && initial === text
                  ? "Restored from this tab"
                  : "Edits kept in this tab"}
              </small>
            )
          )}
        </div>
        <div className="fc-actions">
          {confirm ? (
            <>
              <span>Discard edits?</span>
              <button
                type="button"
                className="btn"
                onClick={() => setConfirm(false)}
              >
                Keep editing
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => leave()}
              >
                Discard
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn"
                onClick={() => (dirty ? setConfirm(true) : leave())}
              >
                {dirty ? "Discard" : "Close"}
              </button>
              <button
                type="button"
                className="btn accent"
                title="Apply changes and return to flow"
                disabled={!!error || !dirty}
                onClick={apply}
              >
                Apply to flow
                <ArrowRight size={15} />
              </button>
            </>
          )}
        </div>
      </footer>
    </section>
  );
}
