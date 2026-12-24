---
"@johnhenry/math": minor
---

`Symbolic.simplify(expr, { exact: true })` keeps fractions of integers as fractions instead of folding them to floats: `x/3 + 1/7` stays as it is and `1/2 + 1/3` is `5/6`. The default output is unchanged. New exported type `SimplifyOptions`.
