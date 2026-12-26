---
"@johnhenry/math": minor
---

**Breaking:** `MatrixMath.svd` uses one-sided Jacobi rotations on `A` instead of the eigenvalues of `AᵀA`, so singular values below `1e-8` of the largest one are right too. `rank`, `pseudoInverse` and `conditionNumber` are built on it. What changes:

- `conditionNumber` of a singular matrix is always `Infinity`; it could be a finite number near `1e8`. For an ill-conditioned matrix it goes up to about `1e15` instead of about `1e8`. For a matrix with more columns than rows it is the ratio over the first `min(m, n)` singular values; it used to be `Infinity` always.
- `rank`, `pseudoInverse` and `eigenSymmetric` no longer depend on the scale of the matrix: a regular matrix of `1e-20`s had rank 0 and pseudo-inverse 0. A nearly singular matrix can get a higher rank than before, and then a pseudo-inverse with very large entries: for `[[1, 1], [1, 1 + 1e-13]]` the rank is 2 (was 1) and the entries of the pseudo-inverse are about `1e13` (were about `0.25`). For data with noise, round it or drop the small singular values from `svd` yourself.
- `rank` is slower for large matrices, about 0.4 s for 200x200.
- Singular vectors and eigenvectors can come out with the opposite sign, or in another order where values are equal.
