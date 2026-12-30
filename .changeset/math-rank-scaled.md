---
"@johnhenry/math": minor
---

`MatrixMath.rank` brings all rows and columns to a similar size first (by powers of two, which is exact), so rows and columns in very different units no longer make it too low: `rank([[1, 1], [0, 1e-20]])` is 2 and was 1. **Two things to know:**

- It can now disagree with `MatrixMath.pseudoInverse` and `MatrixMath.conditionNumber`, which do not scale. For this matrix the condition number is `Infinity`, and the pseudo-inverse is that of a matrix of rank 1.
- A row or column that should be 0 but holds rounding errors now counts, because it looks just like one in a small unit. The `U` of `MatrixMath.lu` for a matrix of rank 2 can have a last row of `1e-16`s, and then has rank 3. Take the rank of the original matrix, or count the values of `MatrixMath.svd` above a threshold of your own.
