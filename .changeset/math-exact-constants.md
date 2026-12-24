---
"@johnhenry/math": minor
---

**Breaking:** `Symbolic.evaluateExact` throws for `pi` and `e` instead of returning an approximation, and reads a constant that no small fraction converts back to as its shortest decimal (`1.234e-4` is `617/5000000`, was `11/89141`). `0.1` is still `1/10` and a `1/7` folded to a float is still `1/7`. For the old approximation, bind the constant yourself: `evaluateExact("2*p", { p: Rational.fromNumber(Math.PI) })`. `Rational.fromNumber` is unchanged.
