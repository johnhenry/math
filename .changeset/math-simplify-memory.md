---
"@johnhenry/math": patch
---

`Symbolic.simplify` gives up early when multiplying out a large power cannot give a shorter form, and keeps the expression. `((1e100-1e200)+(x+3))/((x^200)^200)` ran out of memory, and `x+((((2*x)^1000)^1000)^1000)^1000` threw "Maximum BigInt size exceeded". A coefficient of more than a million hexadecimal digits is no longer computed.
