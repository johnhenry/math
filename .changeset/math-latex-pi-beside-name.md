---
"@johnhenry/math": minor
---

**Breaking:** `Symbolic.fromLatex` without `implicitMultiplication` throws for `\pi` directly beside a name or number. `a\pi` used to be read as the variable `api`, `\pi x` as `pix` and `\pi r` as `pir`. Write `a\cdot\pi`, or pass `{ implicitMultiplication: true }`, which reads both as products. `Symbolic.parse("a b")` is not changed: it is still the variable `ab`.
