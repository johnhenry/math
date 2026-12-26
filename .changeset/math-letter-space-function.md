---
"@johnhenry/math": minor
---

**Breaking:** a function name is no longer put together across white space or a LaTeX command. With `implicitMultiplication`, `Symbolic.parse("a sin(x)")` is `a*sin(x)`; it used to be `asin(x)`, and `p i` is `p*i` instead of pi. Without it, `parse("a sin(x)")` and `fromLatex("a\sin(x)")` throw, as `x sin(x)` and `x\sin(x)` always did; both used to give `asin(x)`. `arc sin(x)` and `log 2(x)` are affected the same way: write `arcsin(x)` and `log2(x)`.
