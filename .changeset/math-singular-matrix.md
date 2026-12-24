---
"@johnhenry/math": minor
---

**Breaking:** `MatrixMath.solve` throws `SingularMatrixError` (new, exported) for a singular matrix instead of returning a vector with 0 in the undetermined components. For the old kind of answer use `MatrixMath.pseudoInverse(A)` times `b`, or `MatrixMath.leastSquares(A, b)`, which still sets free components to 0. The test is relative to the scale of the matrix, so a regular matrix of very small numbers is now solved instead of answered with zeros. `Symbolic.solveSystemNumeric` therefore throws `SystemDidNotConvergeError` when its Jacobian is singular, and `Symbolic.solveOde2ndOrderConstCoeff` throws `SingularMatrixError` when `e^(r*x0)` underflows to 0.

New: `MatrixMath.determinant`, `MatrixMath.transpose`, `MatrixMath.inverse`, and `Statistics.percentile(list, n, { type: 7 })` for NumPy's default quantile rule. The default percentile rule is unchanged.
