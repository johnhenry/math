---
"@johnhenry/math": patch
---

`Symbolic.toGLSL` / `toWGSL` emit `acot(x)` as `(1.5707963267948966 - atan(x))`, the formula `Symbolic.evaluate` uses. The previous `atan(1.0 / x)` was pi lower for negative `x` and divided by zero at `x = 0`.
