// The same bounded evaluator is used by Studio, MCP and the live state machine.
// There are no calls, property access, dynamic code or implicit globals.
export const VARIABLE_LIMIT = 12;
export const EXPRESSION_LIMIT = 160;
export const VALUE_LIMIT = 1_000_000_000;
const reserved = new Set([
  "score",
  "count",
  "target",
  "timer",
  "title",
  "track",
  "true",
  "false",
  "prototype",
]);
export function isVariableName(name: string) {
  return (
    /^[A-Za-z][A-Za-z0-9_]{0,23}$/.test(name) &&
    !reserved.has(name) &&
    !Object.hasOwn(Object.prototype, name)
  );
}

const levels = [
  ["||"],
  ["&&"],
  ["==", "!="],
  ["<", "<=", ">", ">="],
  ["+", "-"],
  ["*", "/", "%"],
];
const priorities = new Map(
  levels.flatMap((ops, i) => ops.map((op) => [op, i + 1] as const)),
);

function bounded(n: number) {
  // Clamp after every operation, including division by very small decimals.
  return Math.max(-VALUE_LIMIT, Math.min(VALUE_LIMIT, n)) || 0;
}
function binary(op: string, a: number, b: number) {
  switch (op) {
    case "+":
      return bounded(a + b);
    case "-":
      return bounded(a - b);
    case "*":
      return bounded(a * b);
    case "/":
      return b === 0 ? 0 : bounded(a / b);
    case "%":
      return b === 0 ? 0 : bounded(a % b);
    case "==":
      return Number(a === b);
    case "!=":
      return Number(a !== b);
    case ">":
      return Number(a > b);
    case "<":
      return Number(a < b);
    case "<=":
      return Number(a <= b);
    case ">=":
      return Number(a >= b);
    case "&&":
      return Number(Boolean(a && b));
    case "||":
      return Number(Boolean(a || b));
    default:
      throw Error("Unknown operator.");
  }
}

export function evaluateRule(
  source: string,
  scope: Readonly<Record<string, number>>,
): number {
  if (source.length > EXPRESSION_LIMIT)
    throw Error(
      `Expressions must be ${EXPRESSION_LIMIT} characters or shorter.`,
    );
  const tokens =
    source.match(
      /\$previousCount\b|[A-Za-z][A-Za-z0-9_]*|\d+(?:\.\d+)?|\.\d+|>=|<=|!=|==|&&|\|\||\S/g,
    ) ?? [];
  if (tokens.length > 64) throw Error("Use at most 64 tokens per expression.");
  let cursor = 0;
  function primary(depth: number): number {
    if (depth > 12)
      throw Error("Use at most 12 levels of grouping or unary signs.");
    const token = tokens[cursor++];
    if (!token) throw Error("Expected a value at the end of the expression.");
    if (token === "(") {
      const value = expression(1, depth + 1);
      if (tokens[cursor++] !== ")") throw Error("Missing closing parenthesis.");
      return value;
    }
    if (token === "!") return Number(!primary(depth + 1));
    if (token === "+") return primary(depth + 1);
    if (token === "-") return bounded(-primary(depth + 1));
    if (token === "true" || token === "false") return Number(token === "true");
    if (Number.isFinite(Number(token))) return bounded(Number(token));
    if (token !== "$previousCount" && !/^[A-Za-z]/.test(token))
      throw Error(`Expected a value at token ${cursor}.`);
    if (!Object.hasOwn(scope, token) || !Number.isFinite(scope[token]))
      throw Error(`Unknown variable "${token}".`);
    return bounded(scope[token]);
  }

  // Parse both sides even for boolean operators. No dormant invalid branch
  // can be hidden behind a truthy left operand when validating a draft.
  function expression(minimum: number, depth: number): number {
    let value = primary(depth);
    while (cursor < tokens.length) {
      const op = tokens[cursor],
        p = priorities.get(op);
      if (!p || p < minimum) break;
      cursor++;
      value = binary(op, value, expression(p + 1, depth));
    }
    return value;
  }

  const result = expression(1, 0);
  if (cursor !== tokens.length)
    throw Error(
      `Unexpected token at position ${cursor + 1}. Check the operators.`,
    );
  return result;
}
