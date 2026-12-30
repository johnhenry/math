---
"@johnhenry/math": minor
---

`MatrixMath.rank` has an option for rows and columns in very different units, and gives a matrix and its transpose the same rank.

- **`rank(A, { scale: true })`** brings all rows and columns to a similar size first, by powers of two, which is exact: `rank([[1, 1], [0, 1e-20]], { scale: true })` is 2, and 1 without it. Do not use it for a matrix that was itself computed, by `lu`, `qr` or another elimination: a row that holds only rounding errors then counts, so the rank comes out too high.
- **The default now looks at the rows as well as at the columns**, and takes the smaller rank. This corrects matrices such as the transposed `U` of `MatrixMath.lu`, whose rank was too high almost every time when the original matrix had a lower rank. **A few results change:** `[[1, 0], [1, 1e-20]]` has rank 1 and had 2, like its transpose always did. `pseudoInverse` and `conditionNumber` still look at one side only, so they can disagree with `rank` for such a matrix. A square matrix of lower rank takes about twice as long.
