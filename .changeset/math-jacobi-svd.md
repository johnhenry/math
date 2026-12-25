---
"@johnhenry/math": minor
---

`MatrixMath.svd` uses one-sided Jacobi rotations on `A` instead of the eigenvalues of `AᵀA`, so singular values below `1e-8` of the largest one are right too. `rank`, `pseudoInverse` and `conditionNumber` are built on it. What changes:

- `conditionNumber` of a singular matrix is always `Infinity`; it could be a finite number near `1e8`. For an ill-conditioned matrix it goes up to about `1e15` instead of about `1e8`. For a matrix with more columns than rows it is the ratio over the first `min(m, n)` singular values; it used to be `Infinity` always.
- `rank`, `pseudoInverse` and `eigenSymmetric` no longer depend on the scale of the matrix: a regular matrix of `1e-20`s had rank 0 and pseudo-inverse 0. A nearly singular matrix can get a higher rank than before.
- Singular vectors and eigenvectors can come out with the opposite sign, or in another order where values are equal.
