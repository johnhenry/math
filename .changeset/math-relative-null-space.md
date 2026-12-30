---
"@johnhenry/math": minor
---

`MatrixMath.rref` and `MatrixMath.nullSpace` measure "zero" against the largest entry of the matrix instead of using fixed thresholds, so they no longer depend on its scale. **Some results change:**

- For a matrix of very small numbers every entry used to count as 0: `nullSpace([[1e-20, 0], [0, 2e-20]])` was `[[1, 0], [0, 1]]` and is now `[[0, 0]]`, the answer for a regular matrix.
- For a matrix of large numbers rounding errors could count as entries, so vectors of the null space were missing. This also happened with ordinary integers, in about 1% of random products of small integers: `nullSpace([[28, 31, -28, 16], [33, 19, -3, 10], [20, 8, 4, 4], [-2, 14, -10, 30]])` was a row of zeros and is now one vector.
- In a matrix with entries above 1, one that is smaller than `1e-12` times the largest now counts as 0. If your rows or columns have very different units, bring them to a similar size first.

`Symbolic.solveSystem` decides as before which systems are singular.
