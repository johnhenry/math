---
"@johnhenry/math": patch
---

`Symbolic.simplify` gives up when a long division makes the coefficients too long, and keeps the expression: `(x^200)/(7^200-1e200*(x+1))` took a minute and a half and now takes less than a second. Cancelling a common factor of two polynomials of a high degree is much faster too.
