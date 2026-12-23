---
"@johnhenry/math": patch
---

Docs: `Symbolic.evaluateExact` and `Rational.fromNumber` state that numeric constants are approximated without an error when they have no exact fraction within the denominator limit (`pi`, `e`, `1.234e-4`), and how to detect it.
