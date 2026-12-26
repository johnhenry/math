---
"@johnhenry/math": patch
---

`Symbolic.simplify` no longer doubles its work with each level of nested divisions by a constant, such as `sin(sin(sin(x/3)/3)/3)`: 18 levels took about half a second and 23 levels 11 seconds. The results are the same.
