---
"@johnhenry/math": patch
---

`maxSteps` now stops a call inside one very long reduction of a fraction, not only after it. With `exact: true` and constants of tens of thousands of digits, `Symbolic.simplify` could run far past the limit: `(((2/3)^384)^302+y)^8` with `maxSteps: 100_000` took more than a minute to stop, and now takes about a second. The steps counted for a call that finishes, results, and calls without `maxSteps` are unchanged.
