---
"@johnhenry/math": patch
---

`Symbolic.expand` collects like terms before it multiplies long sums. `(((((3+x)+(y^2))^3)^2)^3)` used up all memory and ended the process; it now takes a fraction of a second. For a product of more than 10,000 terms, the order of the terms and the last digits of floats can differ from before.
