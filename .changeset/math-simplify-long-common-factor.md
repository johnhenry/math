---
"@johnhenry/math": patch
---

`Symbolic.simplify` cancels a very long common factor of all coefficients again: `((2*x)^1000)^8*(x+1)/(((2*x)^1000)^8*(x+2))` is `(x + 1)/(x + 2)`. Since the limit on the length of coefficients it was returned as it is.
