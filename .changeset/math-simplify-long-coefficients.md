---
"@johnhenry/math": patch
---

`Symbolic.simplify` gives up when a long division makes the coefficients too long, and keeps the expression: `(x^200)/(7^200-1e200*(x+1))` took half a minute or more and now takes less than a second. Cancelling a common factor of two polynomials of a high degree is much faster too. A common factor of all coefficients does not count, unless the coefficients have more than 10,000 hexadecimal digits together: `((2*x)^1000)^8*(x+1)/(((2*x)^1000)^8*(x+2))` is still `(x + 1)/(x + 2)`.
