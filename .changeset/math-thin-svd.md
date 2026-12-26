---
"@johnhenry/math": minor
---

`MatrixMath.svd(A, { thin: true })` returns only the first `min(m, n)` terms of the decomposition of an `m x n` matrix: `U` is `m x k`, `S` has `k` values and `V` is `n x k`, with `k = min(m, n)`. They are the same numbers as in the full result, and `A` is still `U·Σ·Vᵀ`. For a matrix with many more columns than rows this is much faster, because the full `V` is an `n x n` matrix. The default is unchanged. New exported type: `SVDOptions`.
