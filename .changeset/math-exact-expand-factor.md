---
"@johnhenry/math": minor
---

`Symbolic.expand(expr, { exact: true })` and `Symbolic.factor(expr, variable, { exact: true })` keep fractions of integers as fractions: `(x+1/2)^2` expands to `x^2 + x + 1/4` and `x^2 - 1/4` factors as `(x - 1/2)*(x + 1/2)`. Exact `factor` works over the rationals without a tolerance and finds every rational root, up to degree 6. The default output is unchanged.
