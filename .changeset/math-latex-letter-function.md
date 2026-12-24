---
"@johnhenry/math": patch
---

`Symbolic.fromLatex` with `implicitMultiplication` reads `a\sin(x)` as `a*sin(x)`; it used to be read as `asin(x)`. The same goes for `a\operatorname{sech}(x)` and other pairs that spell a longer function name. `arc\sin(x)` is now a product too; write `\arcsin(x)`.
