---
"@johnhenry/math": patch
---

`Symbolic.simplify` no longer doubles its work with each level of nested divisions by a constant, such as `sin(sin(sin(x/3)/3)/3)`: 23 levels took 3 to 20 seconds, depending on the machine, and now take a few milliseconds. The results are the same.
