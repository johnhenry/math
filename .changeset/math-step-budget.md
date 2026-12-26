---
"@johnhenry/math": minor
---

`Symbolic.simplify`, `expand`, `differentiate`, `integrate` and `solve` take an optional step budget, `{ maxSteps: n }`, and throw `StepLimitError` (new, exported) when it is spent. A step is about one visit to a node of an expression, so a given input always stops at the same point, on any machine. A value that is not a positive integer or `Infinity` throws a `RangeError`. By default there is no limit and results are unchanged. New exported type: `StepLimitOptions`.
