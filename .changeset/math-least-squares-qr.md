---
"@johnhenry/math": minor
---

`MatrixMath.leastSquares` works by QR instead of the normal equations, so an ill-conditioned fit keeps its digits: the coefficients of a polynomial of degree 12 on `[0, 1]`, which used to come out wrong in the first or second digit, are now right to about 7 digits or more. Results of well-conditioned fits change in the last digits only. Linearly dependent columns are still answered with 0 in the free components, not with the least-norm solution (`pseudoInverse(A)` times `b`). Which components are free is now decided relative to the scale of each column: always the columns that depend on the ones before them. A column of very small numbers used to get 0 and now gets its coefficient.
