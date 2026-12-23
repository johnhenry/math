---
"@johnhenry/math": patch
---

- `Rational.fromNumber` with the default `maxDenominator` no longer returns 0 for a non-zero value: a value too small to approximate within the limit is read exactly as its shortest decimal (`1e-7` is `1/10000000`), which also fixes `Symbolic.evaluateExact` for small literals. An explicit `maxDenominator` behaves as before.
- `Symbolic.solveOdeClosedForm` no longer returns `NaN` for `dy/dx = a*y + b` (for example `2*y`); it returns the explicit solution. `Symbolic.integrate` of `c/(b*x + c0)` is now a logarithm instead of an expression containing `NaN`.
- Documented that `simplify`, `expand` and `factor` fold rational constants as floating-point numbers.
