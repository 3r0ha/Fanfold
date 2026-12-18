# Branching with variables

A show can remember what happened in earlier scenes. Give each value a starting number in the scenario’s `variables`. Update one or more values on a choice with `set`. Put a `condition` on a score block to decide which path to take.

## Example · Keep the campfire lit

These are three excerpts from one scenario.

The team starts with a small fire and four logs.

```json
{
  "variables": { "fire": 1, "wood": 4, "supporters": 0 }
}
```

A successful audience vote sends the team to a score block called `check`. The winning choice uses two logs. It adds the original amount of wood to the fire strength and records the turnout.

```json
{
  "label": "Feed the fire",
  "to": "check",
  "points": 3,
  "set": {
    "wood": "wood - 2",
    "fire": "fire + wood",
    "supporters": "count"
  }
}
```

With three votes, this leaves two logs, fire strength five and three supporters. The score block takes its first path if the condition succeeds. It takes its second path otherwise.

```json
{
  "id": "check",
  "mode": "score",
  "title": "Check the fire",
  "prompt": "Is the camp warm enough?",
  "condition": "fire >= 5 && supporters >= 3 && score >= target",
  "seconds": 3,
  "target": 3,
  "choices": [
    { "label": "Stay warm", "to": "warm" },
    { "label": "Seek shelter", "to": "shelter" }
  ],
  "sound": "none",
  "layers": []
}
```

Include the `warm` and `shelter` stages in the full scenario. A complete example with an additional rally appears in [the engine tests](../tests/rules.test.ts).

## Timing

- Each round starts with a fresh copy of the scenario variables.
- Every assignment on a single choice reads the same values. Changing the order of the assignments has no effect.
- `score` is the total before this choice adds its points. The next block sees the new total.
- `count` counts this stage’s votes or taps, including the decisive vote or tap. It resets to zero on entering each block. Save it to a variable if you need it more than one scene later.
- In a **Score check** immediately after a vote or rally, choose **Previous count**. The formula `$previousCount >= 3` checks whether at least three votes or taps arrived. It includes the last action or the partial total at timeout. Other preceding scene types give zero.
- `target` is the current stage’s threshold. Choosing a timeout fallback preserves existing variables and skips all choice assignments.
- The score block evaluates its condition when its timer expires. In its absence the rule is `score >= target`. Zero means false. Any other number means true.

## Syntax

Use decimal numbers like `3`, `-1.25`, and `.5`. The two constants `true` and `false` evaluate to 1 and 0. Comparisons and logical operators also return 1 or 0.

| Precedence, strongest first | Operators |
| --- | --- |
| Grouping | `( )` |
| Unary | `!`, `-`, `+` |
| Product, quotient, remainder | `*`, `/`, `%` |
| Sum, difference | `+`, `-` |
| Ordering | `<`, `<=`, `>`, `>=` |
| Equality | `==`, `!=` |
| Both | `&&` |
| Either | `||` |

Binary operators of equal precedence run from left to right. Both sides of a logical expression must be valid. Division and remainder by zero return zero. Intermediate numbers and results stay between −1,000,000,000 and 1,000,000,000. Decimal calculations use floating point. Prefer whole numbers for exact equality checks.

## Authoring limits

Declare up to 12 variables. Names are case-sensitive, start with an English letter and may contain letters, digits and underscores. Each name may use up to 24 characters. Reserved names include `score`, `count`, `target`, `title`, `timer`, `track`, `true`, `false`, `prototype` and built-in object keys.

An expression may contain 160 characters, 64 tokens and 12 nested groups or unary signs. Enter each formula as a JSON string. The evaluator reads numbers from the scenario and current stage only. It has no functions, property access, loops, network access or payment operations.
