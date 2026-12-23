---
"@johnhenry/math": minor
---

Add `Symbolic.evaluateInterval(expr, env)`: evaluates an expression over `Interval` arithmetic and returns an interval that encloses its value at every point of the box in `env`. A literal integer power uses `Interval.pow`, so `x^2` over `[-1, 1]` is `[0, 1]` (the lower bound of an even power is exactly 0); `sin`, `cos`, `exp`, `ln`, `sqrt` and `abs` are supported; constants that are not integers are widened by one ULP. Every other function, comparisons, `piecewise`, `sum`, `product` and division by an interval containing zero throw.
