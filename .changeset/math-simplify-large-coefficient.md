---
"@johnhenry/math": patch
---

`Symbolic.simplify` keeps an expression as it is when multiplying it out gives a coefficient that does not fit in a double. `((2*x)^1000)^1000` used to become `Infinity*x^1000000`, which is wrong for small `x`.
