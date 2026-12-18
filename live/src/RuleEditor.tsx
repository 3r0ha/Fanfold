import { useState } from "react";
import { ChevronDown, Plus, Variable, X } from "lucide-react";
import { ruleScope, type Scenario, type Stage } from "../shared/scenario.ts";
import {
  evaluateRule,
  isVariableName,
  VARIABLE_LIMIT,
  EXPRESSION_LIMIT,
  VALUE_LIMIT,
} from "../shared/rules.ts";
import "./rule-editor.css";

type Props = {
  scenario: Scenario;
  stage: Stage;
  onChange: (s: Stage) => void;
  onScenario: (s: Scenario) => void;
};
type Choice = Stage["choices"][number];
type Values = Record<string, number>;
const operations = {
  "+": "Add",
  "-": "Subtract",
  "=": "Set to",
  formula: "Formula",
};
const comparisons = {
  ">=": "≥",
  "<=": "≤",
  "==": "=",
  "!=": "≠",
  ">": ">",
  "<": "<",
};

function Select({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  change: (value: string) => void;
}) {
  return (
    <label className="fi-field">
      <span className="fi-pick">
        <select
          aria-label={label}
          value={value}
          title={options[value]}
          onChange={(event) => change(event.target.value)}
        >
          {Object.entries(options).map(([v, name]) => (
            <option key={v} value={v}>
              {name}
            </option>
          ))}
        </select>
        <ChevronDown size={13} aria-hidden />
      </span>
    </label>
  );
}

// A partially typed minus sign or decimal point stays local until a number exists.
// Only emit plain decimals so small numbers never become unsupported exponent literals.
function Amount({
  label,
  value,
  change,
}: {
  label: string;
  value: number;
  change: (n: number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  function allowed(text: string) {
    return (
      !!text.trim() &&
      Math.abs(Number(text)) <= VALUE_LIMIT &&
      numberText(Number(text)).length <= EXPRESSION_LIMIT - 30
    );
  }
  const invalid = draft !== undefined && !allowed(draft);
  return (
    <label className="fi-field">
      <input
        type="number"
        step="any"
        min={-VALUE_LIMIT}
        max={VALUE_LIMIT}
        aria-label={label}
        title={label}
        aria-invalid={invalid}
        value={draft ?? value}
        onChange={(event) => {
          const el = event.target;
          setDraft(el.value);
          if (el.validity.valid && allowed(el.value)) change(el.valueAsNumber);
        }}
        onBlur={() => setDraft(undefined)}
      />
    </label>
  );
}
const numberText = (value: number) =>
  value.toLocaleString("en-US", {
    useGrouping: false,
    maximumSignificantDigits: 17,
  });
function Remove({ label, click }: { label: string; click: () => void }) {
  return (
    <button
      type="button"
      className="fi-icon"
      title={label}
      aria-label={label}
      onClick={click}
    >
      <X size={15} />
    </button>
  );
}

function variableUsage(scenario: Scenario, name: string) {
  const token = new RegExp("(?<!\\$)\\b" + name + "\\b");
  return scenario.stages.find(
    (s) =>
      token.test(s.condition ?? "") ||
      s.layers.some((l) => l.text?.includes("{" + name + "}")) ||
      s.choices.some(
        (c) =>
          c.set &&
          (Object.hasOwn(c.set, name) ||
            Object.values(c.set).some((expr) => token.test(expr))),
      ),
  );
}

function Variables({
  scenario,
  onScenario,
}: Pick<Props, "scenario" | "onScenario">) {
  const variables = scenario.variables ?? {};
  const names = Object.keys(variables);
  const [name, edit] = useState("");
  const [notice, explain] = useState("");
  const error = !name
    ? ""
    : Object.hasOwn(variables, name)
      ? "This variable already exists."
      : !isVariableName(name)
        ? "Use a unique name starting with a letter. Avoid spaces and reserved names like score."
        : "";
  function add() {
    if (!name || error || names.length >= VARIABLE_LIMIT) return;
    onScenario({ ...scenario, variables: { ...variables, [name]: 0 } });
    edit("");
    explain("");
  }
  function remove(key: string) {
    const used = variableUsage(scenario, key);
    if (used) {
      explain(
        "Remove " + key + " from “" + used.title + "” before deleting it.",
      );
      return;
    }
    const next = { ...variables };
    delete next[key];
    onScenario({
      ...scenario,
      variables: Object.keys(next).length ? next : undefined,
    });
    explain("");
  }
  return (
    <div className="fr-stack">
      <p>Keep a value across stages. Each round starts fresh.</p>
      {names.length > 0 && (
        <div className="fr-values fr-head">
          <span>Variable</span>
          <span>Starts at</span>
        </div>
      )}
      {names.map((key) => (
        <div className="fr-values" key={key}>
          <code title={key}>{key}</code>
          <Amount
            label={key + " starting value"}
            value={variables[key]}
            change={(value) =>
              onScenario({
                ...scenario,
                variables: { ...variables, [key]: value },
              })
            }
          />
          <Remove label={"Delete variable " + key} click={() => remove(key)} />
        </div>
      ))}
      {names.length < VARIABLE_LIMIT ? (
        <div className="fi-line">
          <label className="fi-field">
            <input
              aria-label="New variable name"
              placeholder="e.g. energy"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              value={name}
              maxLength={24}
              aria-invalid={!!error}
              onChange={(e) => {
                edit(e.target.value.trim());
                explain("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  add();
                }
              }}
            />
          </label>
          <button
            type="button"
            className="fi-action"
            disabled={!name || !!error}
            onClick={add}
          >
            <Plus size={14} />
            Add variable
          </button>
        </div>
      ) : (
        <p>All {VARIABLE_LIMIT} variables are in use.</p>
      )}
      {(error || notice) && (
        <p className="fi-alert" role="status">
          {error || notice}
        </p>
      )}
    </div>
  );
}

function Formula({
  label,
  value,
  scope,
  onChange,
  paths,
}: {
  label: string;
  value: string;
  scope: Values;
  onChange: (v: string) => void;
  paths?: Choice[];
}) {
  let error = "",
    result = "";
  try {
    const preview = evaluateRule(value, scope);
    result = paths ? paths[preview ? 0 : 1]?.label : String(preview);
  } catch (e) {
    error = e instanceof Error ? e.message : "Check the expression.";
  }
  return (
    <div className="fr-stack">
      <label className="fi-field">
        <input
          className="fr-expression"
          aria-label={label}
          value={value}
          autoCorrect="off"
          autoCapitalize="off"
          autoComplete="off"
          spellCheck={false}
          maxLength={EXPRESSION_LIMIT}
          aria-invalid={!!error}
          placeholder={paths ? "$previousCount >= 3" : "score + count * 2"}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      <p className={error ? "fi-alert" : undefined} aria-live="polite">
        {error || "With starting values → " + result}
      </p>
    </div>
  );
}

function Condition({
  stage,
  scope,
  onChange,
}: {
  stage: Stage;
  scope: Values;
  onChange: Props["onChange"];
}) {
  const [formula, setFormula] = useState(false);
  const raw = stage.condition;
  const match = raw
    ?.trim()
    .match(
      /^(\$previousCount|[A-Za-z][A-Za-z0-9_]*)\s*(>=|<=|==|!=|>|<)\s*(-?\d+(?:\.\d+)?)$/,
    );
  const advanced = formula || !match || !Object.hasOwn(scope, match[1]);
  const [, , op] = match ?? [];
  const variable = match?.[1] ?? "score";
  const amount = match ? Number(match[3]) : stage.target;
  const set = (condition?: string) => onChange({ ...stage, condition });
  const options = Object.fromEntries(
    Object.keys(scope)
      .filter((key) => key !== "count" || variable === key)
      .map((key) => [
        key,
        key === "$previousCount"
          ? "Previous count"
          : key === "count"
            ? "count (0)"
            : key,
      ]),
  );
  return (
    <div className="fi-path fr-condition">
      <div className="fi-line">
        <strong>Branch condition</strong>
        {raw === undefined ? (
          <button
            type="button"
            className="fi-action"
            onClick={() => {
              setFormula(false);
              set("score >= " + stage.target);
            }}
          >
            Customize
          </button>
        ) : (
          <button type="button" className="fi-action" onClick={() => set()}>
            Use score target
          </button>
        )}
      </div>
      {raw === undefined ? (
        <p>Checks whether the score reaches {stage.target}.</p>
      ) : (
        <>
          {advanced ? (
            <Formula
              label="Branch expression"
              value={raw}
              scope={scope}
              onChange={(v) => {
                setFormula(true);
                set(v);
              }}
              paths={stage.choices}
            />
          ) : (
            <div className="fr-comparison">
              <Select
                label="Compare variable"
                value={variable}
                options={options}
                change={(key) => set(key + " " + op + " " + numberText(amount))}
              />
              <Select
                label="Comparison"
                value={op}
                options={comparisons}
                change={(next) =>
                  set(variable + " " + next + " " + numberText(amount))
                }
              />
              <Amount
                label="Compare with"
                value={amount}
                change={(value) =>
                  set(variable + " " + op + " " + numberText(value))
                }
              />
            </div>
          )}
          {raw && /\bcount\b/.test(raw) && (
            <p className="fi-alert">
              A score check always starts with count at zero. Choose Previous
              count to check votes or taps from the stage just before it.
            </p>
          )}
          <p>
            Previous count includes all votes or taps on the preceding stage,
            even on timeout. It is zero after any other stage.
          </p>
          <p>
            If true → {stage.choices[0]?.label}. Otherwise →{" "}
            {stage.choices[1]?.label}.
          </p>
          <button
            type="button"
            className="fi-action fr-start"
            onClick={() => {
              if (advanced && !match) set("score >= " + stage.target);
              setFormula(!advanced);
            }}
          >
            {advanced
              ? match
                ? "Use visual controls"
                : "Reset to visual controls"
              : "Write a formula"}
          </button>
        </>
      )}
    </div>
  );
}

function Assignment({
  name,
  expr,
  names,
  scope,
  path,
  update,
}: {
  name: string;
  expr: string;
  names: string[];
  scope: Values;
  path: string;
  update: (name: string, expr?: string) => void;
}) {
  const [custom, setCustom] = useState(false);
  const match = expr
    .trim()
    .match(/^(?:([A-Za-z][A-Za-z0-9_]*)\s*([+-])\s*)?(-?\d+(?:\.\d+)?)$/);
  const op =
    custom || !match || (match[1] && match[1] !== name)
      ? "formula"
      : (match[2] ?? "=");
  const amount = match ? Number(match[3]) : 1;
  const write = (key: string, operation: string, value: number) =>
    update(
      key,
      (operation === "=" ? "" : key + " " + operation + " ") +
        numberText(value),
    );
  return (
    <div className="fr-stack">
      <div className={"fr-update" + (op === "formula" ? " fr-custom" : "")}>
        <Select
          label={path + " variable " + name}
          value={name}
          options={Object.fromEntries(names.map((v) => [v, v]))}
          change={(key) =>
            op === "formula" ? update(key, expr) : write(key, op, amount)
          }
        />
        <Select
          label={path + " operation for " + name}
          value={op}
          options={operations}
          change={(next) => {
            setCustom(next === "formula");
            if (next !== "formula") write(name, next, amount);
          }}
        />
        {op !== "formula" && (
          <Amount
            label={path + " amount for " + name}
            value={amount}
            change={(n) => write(name, op, n)}
          />
        )}
        <Remove
          label={"Remove " + name + " change from " + path}
          click={() => update(name)}
        />
      </div>
      {op === "formula" && (
        <Formula
          label={path + " formula for " + name}
          scope={scope}
          value={expr}
          onChange={(value) => {
            setCustom(true);
            update(name, value);
          }}
        />
      )}
    </div>
  );
}

function Path({
  index,
  choice,
  names,
  scope,
  change,
}: {
  index: number;
  choice: Choice;
  names: string[];
  scope: Values;
  change: (choice: Choice) => void;
}) {
  const current = choice.set ?? {};
  const available = names.filter((name) => !Object.hasOwn(current, name));
  const path = "Path " + (index + 1);
  const first = available[0];
  return (
    <div className="fi-path">
      <div className="fi-line">
        <b>{choice.label || path}</b>
        {first && (
          <button
            type="button"
            className="fi-action"
            aria-label={"Add variable change to " + path}
            onClick={() =>
              change({
                ...choice,
                set: { ...current, [first]: first + " + 1" },
              })
            }
          >
            <Plus size={14} />
            Change
          </button>
        )}
      </div>
      {Object.entries(current).map(([key, value]) => (
        <Assignment
          key={key}
          name={key}
          expr={value}
          scope={scope}
          names={[key, ...available]}
          path={path}
          update={(name, expr) => {
            const next = { ...current };
            if (key !== name || expr === undefined) delete next[key];
            if (expr !== undefined) next[name] = expr;
            change({
              ...choice,
              set: Object.keys(next).length ? next : undefined,
            });
          }}
        />
      ))}
    </div>
  );
}

export function RuleEditor({ scenario, stage, onChange, onScenario }: Props) {
  const names = Object.keys(scenario.variables ?? {});
  const scope = ruleScope(stage, scenario.variables);
  const actions = stage.choices.reduce(
    (n, choice) => n + Object.keys(choice.set ?? {}).length,
    stage.condition === undefined ? 0 : 1,
  );
  return (
    <details className="fr-editor">
      <summary>
        <Variable size={16} /> <strong>Variables &amp; rules</strong>
        {actions > 0 && (
          <span>
            {actions} {actions === 1 ? "rule" : "rules"}
          </span>
        )}
        <ChevronDown size={15} />
      </summary>
      <div className="fr-content">
        <Variables scenario={scenario} onScenario={onScenario} />
        {stage.mode === "score" && (
          <Condition stage={stage} scope={scope} onChange={onChange} />
        )}
        {names.length > 0 && stage.choices.length > 0 && (
          <div className="fr-stack">
            <strong>Path actions</strong>
            <p>Update values when the chosen path runs.</p>
            {stage.choices.map((choice, i) => (
              <Path
                // biome-ignore lint/suspicious/noArrayIndexKey: The path number is its identity while editing.
                key={i}
                index={i}
                choice={choice}
                scope={scope}
                names={names}
                change={(next) =>
                  onChange({
                    ...stage,
                    choices: stage.choices.map((c, j) => (i === j ? next : c)),
                  })
                }
              />
            ))}
          </div>
        )}
        <p>
          {names.length > 0 ? "Show {" + names[0] + "} in a text layer. " : ""}
          Use a Score check block to branch on a value.
        </p>
        {(stage.mode === "score" || names.length > 0) && (
          <details className="fr-hints">
            <summary>Formula examples</summary>
            <p>
              Use score before this path, count including the last vote or tap,
              and the current target. Each stage starts with count at zero. Use
              $previousCount for the preceding stage’s votes or taps.
            </p>
            <code>
              {names.length ? names[0] + " + count * 2" : "score + 5"}
            </code>
            <code>
              {names.length
                ? names[0] + " >= 3 && score > 0"
                : "score >= target"}
            </code>
            <p>
              Use &amp;&amp; for both conditions, || for either. Zero means
              false. Division by zero returns zero.
            </p>
          </details>
        )}
      </div>
    </details>
  );
}
