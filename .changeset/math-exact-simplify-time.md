---
"@johnhenry/math": patch
---

`Symbolic.simplify(expr, { exact: true })`, and `expand` and `factor` with `exact`, take about the time they take without `exact`. The time doubled with each level of nested functions or powers: 13 levels could take 30 seconds. The results are the same. An expression such as `10000000000*(10000000000*x)*(1e300*y)` no longer throws an internal error and is kept as it is.
