---
"@johnhenry/math": patch
---

`MatrixMath.rank`, `conditionNumber` and `pseudoInverse` are right for a matrix whose norm is too large for a double. `[[1.7e308, 1.7e308], [1.7e308, -1.7e308]]` had rank 1 and a condition number and pseudo-inverse of `NaN`; the rank is 2. `svd` gives `Infinity` for a singular value that is too large for a double.
