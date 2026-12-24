---
"@johnhenry/math": patch
---

`Symbolic.toString` and `Symbolic.toLatex` print a negative constant base in parentheses: `simplify("(-2)^x")` is `(-2)^x`, not `-2^x`, which reads back as `-(2^x)`. `simplify` compares terms by their text, so it could also cancel the two against each other (`sin((-2)^x) - sin(-(2^x))` gave `0`).
