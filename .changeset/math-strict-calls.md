---
"@johnhenry/math": minor
---

`Symbolic.parse(src, { calls: "strict" })` (and `fromLatex`) throws the new `UnknownFunctionError`, with the name and its position, for a call of a name that is not a built-in function. Without the option `f(2)` is still `f*2` under `implicitMultiplication`. Docs: `Symbolic.evaluate` gives `NaN` for an unbound variable unless `declaredVariables` is passed.
