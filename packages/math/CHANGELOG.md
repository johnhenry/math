# @johnhenry/math

## 0.7.0

### Minor Changes

- c3dc642: `MatrixMath.rank` has an option for rows and columns in very different units, and gives a matrix and its transpose the same rank.

  - **`rank(A, { scale: true })`** brings all rows and columns to a similar size first, by powers of two, which is exact: `rank([[1, 1], [0, 1e-20]], { scale: true })` is 2, and 1 without it. Do not use it for a matrix that was itself computed, by `lu`, `qr` or another elimination: a row that holds only rounding errors then counts, so the rank comes out too high.
  - **The default now looks at the rows as well as at the columns**, and takes the smaller rank. This corrects matrices such as the transposed `U` of `MatrixMath.lu`, whose rank was too high almost every time when the original matrix had a lower rank. It also happens less often now that the rank of a projection `I - QQᵀ` is too high. **Some results change:** `[[1, 0], [1, 1e-20]]` has rank 1 and had 2, like its transpose always did. `pseudoInverse` and `conditionNumber` still look at one side only, so they can disagree with `rank` for such a matrix. Rows or columns that are smaller than the others by a factor of about `1e15` or more now count as rounding errors more often; use `scale` if that is only their unit. A square matrix of lower rank takes about twice as long.

- 8c10fa4: `MatrixMath.rref` and `MatrixMath.nullSpace` measure "zero" against the largest entry of the matrix instead of using fixed thresholds, so they no longer depend on its scale. **Some results change:**

  - For a matrix of very small numbers every entry used to count as 0: `nullSpace([[1e-20, 0], [0, 2e-20]])` was `[[1, 0], [0, 1]]` and is now `[[0, 0]]`, the answer for a regular matrix.
  - For a matrix of large numbers rounding errors could count as entries, so vectors of the null space were missing. This also happened with ordinary integers, in about 1% of random products of small integers: `nullSpace([[28, 31, -28, 16], [33, 19, -3, 10], [20, 8, 4, 4], [-2, 14, -10, 30]])` was a row of zeros and is now one vector.
  - In a matrix with entries above 1, one that is smaller than `1e-12` times the largest now counts as 0. If your rows or columns have very different units, bring them to a similar size first.

  `Symbolic.solveSystem` decides as before which systems are singular.

- bfd6c80: `Symbolic.simplify` repeats its steps until nothing changes, so the result of one call is normally final. (There are at most 30 rounds; deeply nested input can need more.) Until now a second call changed the text of about 2% to 4% of random expressions. The first call now gives those results: some texts become shorter, many only have their factors in another order, and a few become longer because a fraction becomes a decimal. All other results are unchanged, and the values are the same up to rounding. **If you compare the texts of results, for example in tests, some need an update:**

  - `(x*z)/(x/y)` is `y*z` (was `z*y`), and `z/(5*(2/x))` is `x*z/10` (was `z*x/10`).
  - `(z*y)/(z/1.5)` is `1.5*y` (was `3*y/2`), and `1e-300 - x/x` is `-1` (was `1e-300 - 1`).
  - `5/(7/(x/3))` is `0.23809523809523808*x` (was `5*x/21`), because `simplify` folds constants to floats. With `{ exact: true }` it stays `5*x/21`.

  With `{ maxSteps }`, an expression that is simplified in more than one round needs more steps than before, so a limit that was only just enough can be too low. Input that is made for it can take up to about 30 times as long as before, so use `maxSteps` when the expressions come from people you do not trust.

## 0.6.0

### Minor Changes

- 5e50224: `MatrixMath.svd(A, { thin: true })` returns only the first `min(m, n)` terms of the decomposition of an `m x n` matrix: `U` is `m x k`, `S` has `k` values and `V` is `n x k`, with `k = min(m, n)`. They are the same numbers as in the full result, and `A` is still `U·Σ·Vᵀ`. For a matrix with many more columns than rows this is much faster, because the full `V` is an `n x n` matrix. The default is unchanged. New exported type: `SVDOptions`.

### Patch Changes

- 5e50224: `MatrixMath.rank` is fast again for a large matrix of full rank. It first makes a quick check that settles most such matrices, and computes the singular values only when the check does not. Results are unchanged, except for a matrix with columns of only a few times `5e-324` next to much larger ones, where the rank could be too low. A large matrix that does not have full rank takes as long as before. `MatrixMath.spectralNorm` of a matrix with many more columns than rows no longer builds the full `V`.

## 0.5.1

### Patch Changes

- 616baf2: `maxSteps` now limits long divisions and powers with long coefficients. `Symbolic.simplify` counted one step for an operation on two fractions however long they were; now it also counts the work of reducing the result: `((31*y)^67)^4*(84-z^5-26*y)/((((5/3)*y)^294)^11*(18*y-88-x/2-y^5))` ran for seconds within 25,000 steps, and `((5*x/7)^1000)^60` within 100,000. An input whose coefficients become fractions with more than about 40 digits both above and below the line can therefore need a larger `maxSteps` than before. Fractions of powers of 2 and 10 are quick to reduce and count as before. Results, and calls without `maxSteps`, are unchanged.
- 0d772b1: `maxSteps` now stops a call inside one very long reduction of a fraction, not only after it. With `exact: true` and constants of tens of thousands of digits, `Symbolic.simplify` could run far past the limit: `(((2/3)^384)^302+y)^8` with `maxSteps: 100_000` took more than a minute to stop, and now takes about a second. The steps counted for a call that finishes, results, and calls without `maxSteps` are unchanged.

## 0.5.0

### Minor Changes

- b956486: Add `Symbolic.evaluateInterval(expr, env)`: evaluates an expression over `Interval` arithmetic and returns an interval that encloses its value at every point of the box in `env`. A literal integer power uses `Interval.pow`, so `x^2` over `[-1, 1]` is `[0, 1]` (the lower bound of an even power is exactly 0); `sin`, `cos`, `exp`, `ln`, `sqrt` and `abs` are supported; constants that are not integers are widened by one ULP. Every other function, comparisons, `piecewise`, `sum`, `product` and division by an interval containing zero throw.
- 85c9bf5: **Breaking:** `Symbolic.evaluateExact` throws for `pi` and `e` instead of returning an approximation, and reads a constant that no small fraction converts back to as its shortest decimal (`1.234e-4` is `617/5000000`, was `11/89141`). `0.1` is still `1/10` and a `1/7` folded to a float is still `1/7`. For the old approximation, bind the constant yourself: `evaluateExact("2*p", { p: Rational.fromNumber(Math.PI) })`. `Rational.fromNumber` is unchanged.
- 5e09869: `Symbolic.expand(expr, { exact: true })` and `Symbolic.factor(expr, variable, { exact: true })` keep fractions of integers as fractions: `(x+1/2)^2` expands to `x^2 + x + 1/4` and `x^2 - 1/4` factors as `(x - 1/2)*(x + 1/2)`. Exact `factor` works over the rationals without a tolerance and finds every rational root, up to degree 6. The default output is unchanged.
- c3e13bc: `Symbolic.simplify(expr, { exact: true })` keeps fractions of integers as fractions instead of folding them to floats: `x/3 + 1/7` stays as it is and `1/2 + 1/3` is `5/6`. The default output is unchanged. New exported type `SimplifyOptions`.
- cc01f5e: `Symbolic.parse` and `Symbolic.fromLatex` take a `functions` option with functions of your own: with `{ functions: { f: { params: ["t"], body: Symbolic.parse("t^2 + x") } } }`, `f(2)` is read as `2^2 + x`. The call is replaced at parse time, so there is no new `Expr` node. A wrong number of arguments, a built-in name (`sin`, `pi`) and a `sum` index that would capture a variable of the body throw. New exported type `HostFunction`. `Symbolic.parse("toString(1)")`, or another name from `Object.prototype`, now throws like any unknown name instead of returning a malformed node.
- 5886e19: **Breaking:** `MatrixMath.svd` uses one-sided Jacobi rotations on `A` instead of the eigenvalues of `AᵀA`, so singular values below `1e-8` of the largest one are right too. `rank`, `pseudoInverse` and `conditionNumber` are built on it. What changes:

  - `conditionNumber` of a singular matrix is always `Infinity`; it could be a finite number near `1e8`. For an ill-conditioned matrix it goes up to about `1e15` instead of about `1e8`. For a matrix with more columns than rows it is the ratio over the first `min(m, n)` singular values; it used to be `Infinity` always.
  - `rank`, `pseudoInverse` and `eigenSymmetric` no longer depend on the scale of the matrix: a regular matrix of `1e-20`s had rank 0 and pseudo-inverse 0. A nearly singular matrix can get a higher rank than before, and then a pseudo-inverse with very large entries: for `[[1, 1], [1, 1 + 1e-13]]` the rank is 2 (was 1) and the entries of the pseudo-inverse are about `1e13` (were about `0.25`). For data with noise, round it or drop the small singular values from `svd` yourself.
  - `rank` is slower for large matrices, about 0.4 s for 200x200.
  - Singular vectors and eigenvectors can come out with the opposite sign, or in another order where values are equal.

- 09d398a: **Breaking:** `Symbolic.fromLatex` without `implicitMultiplication` throws for `\pi` directly beside a name or number. `a\pi` used to be read as the variable `api`, `\pi x` as `pix` and `\pi r` as `pir`. Write `a\cdot\pi`, or pass `{ implicitMultiplication: true }`, which reads both as products. `Symbolic.parse("a b")` is not changed: it is still the variable `ab`.
- b7b04c6: `MatrixMath.leastSquares` works by QR instead of the normal equations, so an ill-conditioned fit keeps its digits: the coefficients of a polynomial of degree 12 on `[0, 1]`, which used to come out wrong in the first or second digit, are now right to about 7 digits or more. Results of well-conditioned fits change in the last digits only. Linearly dependent columns are still answered with 0 in the free components, not with the least-norm solution (`pseudoInverse(A)` times `b`). Which components are free is now decided relative to the scale of each column: always the columns that depend on the ones before them. A column of very small numbers used to get 0 and now gets its coefficient.
- 187614e: **Breaking:** a function name is no longer put together across white space or a LaTeX command. With `implicitMultiplication`, `Symbolic.parse("a sin(x)")` is `a*sin(x)`; it used to be `asin(x)`, and `p i` is `p*i` instead of pi. Without it, `parse("a sin(x)")` and `fromLatex("a\sin(x)")` throw, as `x sin(x)` and `x\sin(x)` always did; both used to give `asin(x)`. `arc sin(x)` and `log 2(x)` are affected the same way: write `arcsin(x)` and `log2(x)`.
- 85c9bf5: **Breaking:** `Symbolic.toGLSL` / `toWGSL`, real mode: an integer power of a compound base is a call of a helper, `mx_powi`, instead of repeating the base text, so `(x + 1)^3` is `mx_powi((x + 1.0), 3)`. **If you paste `expression` into your own shader, paste `helpers` too**: it used to be always empty in real mode. Keep one copy of the definition when combining several results. Powers of a variable or a number are emitted as before.

  Complex mode: a zero base in `mx_cpow` gives what `ComplexNumber.power` gives: 1 for `0^0`, 0 when `Re(b) > 0`, NaN otherwise. It used to give NaN in all three cases.

- 85c9bf5: **Breaking:** `MatrixMath.solve` throws `SingularMatrixError` (new, exported) for a singular matrix instead of returning a vector with 0 in the undetermined components. For the old kind of answer use `MatrixMath.pseudoInverse(A)` times `b`, or `MatrixMath.leastSquares(A, b)`, which still sets free components to 0. The test is relative to the scale of the matrix, so a regular matrix of very small numbers is now solved instead of answered with zeros. `Symbolic.solveOde2ndOrderConstCoeff` therefore throws `SingularMatrixError` when `e^(r*x0)` underflows to 0.

  New: `MatrixMath.determinant`, `MatrixMath.transpose`, `MatrixMath.inverse`, and `Statistics.percentile(list, n, { type: 7 })` for NumPy's default quantile rule. The default percentile rule is unchanged.

- 8e1a56c: `Symbolic.simplify`, `expand`, `differentiate`, `integrate` and `solve` take an optional step budget, `{ maxSteps: n }`, and throw `StepLimitError` (new, exported) when it is spent. A step is about one visit to a node of an expression, so a given input always stops at the same point, on any machine. A value that is not a positive integer or `Infinity` throws a `RangeError`. By default there is no limit and results are unchanged. New exported type: `StepLimitOptions`.
- c3e13bc: `Symbolic.parse(src, { calls: "strict" })` (and `fromLatex`) throws the new `UnknownFunctionError`, with the name and its position, for a call of a name that is not a built-in function. Without the option `f(2)` is still `f*2` under `implicitMultiplication`. Docs: `Symbolic.evaluate` gives `NaN` for an unbound variable unless `declaredVariables` is passed.

### Patch Changes

- 70f61f0: - `Rational.fromNumber` with the default `maxDenominator` no longer returns 0 for a non-zero value: a value too small to approximate within the limit is read exactly as its shortest decimal (`1e-7` is `1/10000000`), which also fixes `Symbolic.evaluateExact` for small literals. An explicit `maxDenominator` behaves as before.
  - `Symbolic.solveOdeClosedForm` no longer returns `NaN` for `dy/dx = a*y + b` (for example `2*y`); it returns the explicit solution. `Symbolic.integrate` of `c/(b*x + c0)` is now a logarithm instead of an expression containing `NaN`.
  - Documented that `simplify`, `expand` and `factor` fold rational constants as floating-point numbers.
- f86996a: Docs: `Rational.fromNumber` states that a value is approximated without an error when it has no exact fraction within the denominator limit (`Math.PI`, `1.234e-4`), and how to detect it.
- 877193b: `Symbolic.expand` collects like terms before it multiplies long sums. `(((((3+x)+(y^2))^3)^2)^3)` used up all memory and ended the process; it now takes a fraction of a second. For a product of 10,000 terms or more, the order of the terms and the last digits of floats can differ from before, and with `exact` more coefficients can be fractions.
- 99832aa: `Symbolic.fromLatex` with `implicitMultiplication` reads `a\sin(x)` as `a*sin(x)`; it used to be read as `asin(x)`. The same goes for `a\operatorname{sech}(x)` and other pairs that spell a longer function name. `arc\sin(x)` is now a product too; write `\arcsin(x)`.
- 99832aa: `Symbolic.toString` and `Symbolic.toLatex` print a negative constant base in parentheses: `simplify("(-2)^x")` is `(-2)^x`, not `-2^x`, which reads back as `-(2^x)`. `simplify` compares terms by their text, so it could also cancel the two against each other (`sin((-2)^x) - sin(-(2^x))` gave `0`).
- f2a447e: `Symbolic.simplify` no longer doubles its work with each level of nested divisions by a constant, such as `sin(sin(sin(x/3)/3)/3)`: 23 levels took 3 to 20 seconds, depending on the machine, and now take a few milliseconds. The results are the same.
- b23112d: `MatrixMath.rank`, `conditionNumber` and `pseudoInverse` are right for a matrix whose norm is too large for a double. `[[1.7e308, 1.7e308], [1.7e308, -1.7e308]]` had rank 1 and a condition number and pseudo-inverse of `NaN`; the rank is 2. `svd` gives `Infinity` for a singular value that is too large for a double.
- 1f1af40: `Symbolic.toGLSL` / `toWGSL` emit `acot(x)` as `(1.5707963267948966 - atan(x))`, the formula `Symbolic.evaluate` uses. The previous `atan(1.0 / x)` was pi lower for negative `x` and divided by zero at `x = 0`.
- b956486: `Symbolic.toGLSL` / `Symbolic.toWGSL` emit `round(x)` as `floor(x + 0.5)`, so a `.5` tie goes toward +Infinity as in `Math.round` and `Symbolic.evaluate` (the builtin is implementation-defined on ties in GLSL and rounds ties to even in WGSL). Documented that complex `exp`, `sin`, `cos`, `sinh` and `cosh` overflow 32-bit floats once the relevant component passes about 88.7 in magnitude.
- bf012ed: `Symbolic.simplify` and `Symbolic.expand` no longer combine finite constants of one product or sum to `Infinity`, or nonzero ones to 0: `1e200*(1e200*x)` stays as it is instead of becoming `Infinity*x`, and `1e-200*(1e-200*x)` no longer becomes `0`. Constants that stand directly beside each other, as in `1e200*1e200*x`, are still folded to what they evaluate to.
- b4e88fe: `Symbolic.simplify` keeps an expression as it is when multiplying it out gives a coefficient that does not fit in a double. `((2*x)^1000)^1000` used to become `Infinity*x^1000000`, which is wrong for small `x`.
- c17eb1a: `Symbolic.simplify` gives up when a long division makes the coefficients too long, and keeps the expression: `(x^200)/(7^200-1e200*(x+1))` took half a minute or more and now takes less than a second. Cancelling a common factor of two polynomials of a high degree is much faster too. A common factor of all coefficients does not count, unless the coefficients have more than 10,000 hexadecimal digits together: `((2*x)^1000)^8*(x+1)/(((2*x)^1000)^8*(x+2))` is still `(x + 1)/(x + 2)`.
- 5e7e6fd: `Symbolic.simplify` gives up early when multiplying out a large power cannot give a shorter form, and keeps the expression. `((1e100-1e200)+(x+3))/((x^200)^200)` ran out of memory, and `x+((((2*x)^1000)^1000)^1000)^1000` threw "Maximum BigInt size exceeded". A coefficient of more than a million hexadecimal digits is no longer computed.
- 4733f29: `Symbolic.simplify` no longer gives a wrong value for two kinds of very small constants. A product below about 2.2e-308, where a double keeps fewer digits, is left as two factors when digits would be lost: `(2/3)*(y*5e-324)` was `5e-324*y`, which is 50% too large. And two constants whose product is 0 are not put beside each other any more, which could turn a denominator into 0.

## 0.4.0

### Minor Changes

- 8cd2fdb: Breaking: remove the deprecated enumerating generators `product`, `permutations`, `combinations` and `combinationsWithReplacement`, both the top-level exports and the `Combinatorics.product / permutations / combinations / combinationsWithReplacement` statics. They moved to `@johnhenry/combinatorics`.

  Migration: `import { permutations } from "@johnhenry/combinatorics"` (and likewise for the other three); `Combinatorics.permutations(x, r)` becomes `permutations(x, r)`. A few behaviors differ (`product(g, g)` with the same generator object, `product` laziness, tuple typing, `r` handling in edge cases): see [Migrating from `Combinatorics.*`](https://github.com/johnhenry/math/blob/main/packages/combinatorics/README.md#migrating-from-combinatorics-in-johnhenrymath).

  The counting functions stay: `Combinatorics.factorial`, `binomial`, `permutationsCount`, `multinomial`, `catalan`, `stirlingSecond`, `stirlingFirstUnsigned`, `bell`, `partitionCount`, `derangements`, and `GroupTheory.symmetricGroup`.

## 0.3.1

### Patch Changes

- d135aac: Fix `permutations`, `combinations` and `combinationsWithReplacement` for an invalid `r`. A non-integer `r` (`1.5`, `NaN`, `Infinity`) used to loop forever or yield garbage, and `combinationsWithReplacement` threw "Invalid array length". Now every invalid `r` (anything but a non-negative integer number up to `2**32 - 1`, the longest array) yields nothing, so a huge `r` no longer throws; `permutations` still treats `undefined`/`null` as full length. Also marks the four generators and their `Combinatorics` statics `@deprecated`: they will move to `@johnhenry/combinatorics`. Refs #131.
- 111bdd7: Ship the MIT `LICENSE` file in the npm tarball. `package.json` already declared `license: MIT`, but the package directory had no license file, so `npm pack` published none.
- 344e6e4: `require("@johnhenry/math")` works from CommonJS: the `exports` entry had only `types` and `import` conditions, so Node threw `ERR_PACKAGE_PATH_NOT_EXPORTED` even though `require(esm)` is supported; it now has a `default` condition pointing at the same file, so `require()` and `import()` return the same module instance. The `test:build` smoke test loads the package by name through `require()`, and a test fails if an `exports` entry lacks `import` or `default`.

## 0.3.0

### Minor Changes

- 31a346e: Add the mallory Wave 1b numerics.

  - **Graph**: `Graph#mst(algorithm?)` (Kruskal or Prim, weighted, disconnected graphs give a forest; returns edges, total weight and component count), `Graph#scc()` (Tarjan) and `Graph#condensation()` (component DAG plus `components`/`componentOf`).
  - **Linear algebra**: `MatrixMath.eigen` is a general-matrix eigen solver (Hessenberg reduction + shifted QR) returning complex eigenvalues and unit eigenvectors, as `scipy.linalg.eig`. `frobeniusNormalForm` is the block-triangular permutation normal form via strongly connected components; `rationalCanonicalForm` is the exact similarity form (invariant factors and companion blocks over ℚ).
  - **Statistics**: distributions gain `sf`, `ppf`/`quantile`, `std`, `rvs`, and a new `Distributions.fisherF`. Hypothesis tests gain `tTestIndependent` (pooled, SciPy's `ttest_ind` default), `welch`, `tTestPaired`, `chiSquareIndependence` (`chi2_contingency`, Yates correction by default), `alternative` options, a `ddof` argument and optional uniform `expected` for `chiSquareGoodnessOfFit`, and `confidenceIntervalDifference` / `confidenceIntervalProportion` alongside `confidenceIntervalMean`. Goldens come from SciPy 1.18.
  - **Regression**: new `Regression` class: `leastSquares` (Levenberg-Marquardt with SciPy's `huber`/`soft_l1`/`cauchy`/`arctan` robust losses), `curveFit` (covariance, standard errors, R²), `huberLinear` and `outlierIndices`.
  - **Monte Carlo**: new `Rng` (PCG32, bit-identical to `@johnhenry/math-plus-tensor-core`'s) and `MonteCarlo` (`estimatePi`, `integrate`, `histogram`, `centralLimit`, `randomWalk`, `bootstrap`).

  **Breaking (0.x)**:

  - `erf`, `erfc` and the normal CDF were Abramowitz-Stegun approximations good to about 1.5e-7; they are now accurate to about 1e-15, and `regularizedGammaQ` no longer computes `1 - P` in the tail, so `sf` and p-values keep full precision.
  - `ContinuousDistribution` / `DiscreteDistribution` have new required members (`sf`, `ppf`, `quantile`, `std`, `rvs`); only code that implements those interfaces itself is affected.
  - `HypothesisTests.chiSquareGoodnessOfFit` now throws when observed and expected totals differ, like `scipy.stats.chisquare`.
  - `Distributions.normalQuantile` returns `NaN` outside `[0, 1]`.

## 0.2.0

### Minor Changes

- cc5f837: Add `Symbolic.toGLSL` and `Symbolic.toWGSL`: compile an expression to a GLSL ES 3.0 / WGSL expression over float or complex numbers (`vec2`), with deterministic output and `ShaderUnsupportedError` for nodes with no shader form.

## 0.1.0

### Minor Changes

- a02c502: `Symbolic.parse(input, options)` and `Symbolic.fromLatex(latex, options)` take a new `ParseOptions` argument (exported type). `{ implicitMultiplication: true }` reads juxtaposition as multiplication, so `2x`, `x y`, `xy`, `2(x+1)`, `(x+1)(x-1)` and `3sin(x)` parse; with the option, `fromLatex` also reads Desmos-style input such as `\sin 2x`, `\sin x\cos x`, `3\left(x+1\right)` and `x^23` (TeX's one-token exponent). The default is off and behaves as before: `2x` is still an error and `xy` is one variable. With the option on, multi-letter variable names are unavailable (`theta` is `t*h*e*t*a`; use `x_1`), and a function name without parentheses is an error. Independently of the option, `fromLatex` now accepts TeX's single-token arguments (`\frac12`, `\frac1x`, `\sqrt2`, `\sin x` with a space) and a power on a function command (`\sin^{2}(x)` is `sin(x)^2`; a `-1` exponent such as `\sin^{-1}` throws as ambiguous between arcsin and the reciprocal, so write `\arcsin(x)` or `(\sin x)^{-1}`), `\dfrac`/`\tfrac`, and a `\text{if }` label in a `cases` row.

  `fromLatex` also no longer swallows the second backslash of a `\\` row separator followed by a space (`\begin{cases} 1 & x<0 \\ 2 & \text{otherwise} \end{cases}` used to fail).

- aaa0a0d: `Symbolic.simplify` now expands products and cancels common polynomial factors (johnhenry/math#92). `(x+1)^2 - x^2 - 2*x` simplifies to `1`, and `(x^2-1)/(x-1)` to `x + 1`. The expression is read as a rational function in its variables, with non-polynomial subexpressions such as `sin(x)` treated as opaque symbols; the expanded and cancelled form is used only when it is smaller than the form `simplify` already had, so shapes such as `(x+1)*2` are unchanged. Cancellation ignores the points where the original is undefined (`(x^2-1)/(x-1)` at `x = 1`), as a CAS does. `Symbolic.expand`, `differentiate`, `integrate`, `simplifyAssuming` and the other methods that simplify internally are unchanged (they keep the previous collected form). `Graph.topologicalSort` already returns `null` on a cyclic graph; a regression test now covers self-loops and cycles behind a DAG prefix.

### Patch Changes

- 142b75b: `GraphUtils.vectorToCurve` and `Graph3DUtils.pointMatrixToMesh3D` now handle non-finite values: a NaN or ±Infinity point splits the curve into separate `moveTo` segments (and a triangle touching one is dropped from the mesh) instead of drawing a line or face through it. `DualNumber.log` (and `sqrt`/`pow`) of an out-of-domain value now has a NaN derivative as well as a NaN value, instead of a finite-looking derivative such as `x.deriv / x.value` for `log(-1)`.

## 0.0.3

### Patch Changes

- 65ce864: `Structure.determinant` and `Structure.invertMatrix` now work over commutative rings such as `integersModulo(n)` with composite `n`, instead of throwing when a pivot is not a unit. When elimination hits a non-invertible pivot, `determinant` falls back to a division-free method (Berkowitz), and `invertMatrix` falls back to `det⁻¹ · adj(A)`. `invertMatrix` still throws `RangeError` when the determinant is zero (singular) or is not a unit. Field behaviour is unchanged.

## 0.0.2

### Patch Changes

- 869c974: `Structure.invertMatrix` no longer hangs or returns a bogus result. Over `integersModulo(n)` with composite `n`, `reciprocal(NaN)` used to loop forever; it now returns `NaN`, and `invertMatrix`/`determinant` choose an invertible pivot when one exists and otherwise throw a `RangeError` naming the element with no multiplicative inverse. Inverting a singular or non-square matrix now throws a `RangeError` instead of returning a matrix of zeros (so `powerMatrix` with a negative power throws too). Treated as a bug fix (the zero matrix was never a correct inverse); callers that relied on the zero-matrix result must catch the error.
