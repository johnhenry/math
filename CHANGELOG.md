# Changelog

Notable changes to the `math` monorepo (`@johnhenry/math`, `@johnhenry/iteration`,
`@johnhenry/math-prototype-patch`, `@johnhenry/math-sample`, `@johnhenry/combinatorics`). The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Per-package release history is on npm;
versions were reset to `0.0.0` when the packages moved under the `@johnhenry` scope.

## [Unreleased]

### Breaking

- `@johnhenry/math`: `MatrixMath.solve` throws the new `SingularMatrixError` for a singular matrix instead of returning a
  vector with 0 in the undetermined components (#112). For the old kind of answer use `MatrixMath.pseudoInverse(A)` times
  `b`, or `MatrixMath.leastSquares(A, b)`, which still sets free components to 0. The test is relative to the scale of the
  matrix, so a regular matrix of very small numbers is now solved instead of answered with zeros.
  `Symbolic.solveOde2ndOrderConstCoeff` therefore throws `SingularMatrixError` when `e^(r*x0)` underflows to 0.
- `@johnhenry/math`: `Symbolic.evaluateExact` throws for `pi` and `e`, and reads a constant that no small fraction converts
  back to as its shortest decimal (`1.234e-4` is `617/5000000`, was `11/89141`) (#107). For the old approximation, bind the
  constant yourself: `evaluateExact("2*p", { p: Rational.fromNumber(Math.PI) })`. `Rational.fromNumber` is unchanged.
- `@johnhenry/math`: `Symbolic.fromLatex` without `implicitMultiplication` throws for `\pi` directly beside a name or number
  (#207). `a\pi` used to be the variable `api`, and `\pi r` the variable `pir`. Write `a\cdot\pi`, or pass the option.

### Added

- `@johnhenry/math`: `MatrixMath.determinant`, `transpose` and `inverse`, `SingularMatrixError`, and
  `Statistics.percentile(list, n, { type: 7 })` for NumPy's default quantile rule (#112).
- `@johnhenry/math`: `Symbolic.simplify(expr, { exact: true })` keeps fractions of integers as fractions (#110);
  `Symbolic.parse(src, { calls: "strict" })` throws `UnknownFunctionError` for a call of an unknown name (#111). Defaults unchanged.
- `@johnhenry/math`: `Symbolic.expand(expr, { exact: true })` and `Symbolic.factor(expr, variable, { exact: true })` keep
  fractions of integers as fractions: `(x+1/2)^2` is `x^2 + x + 1/4` and `x^2-1/4` is `(x - 1/2)*(x + 1/2)`. Exact `factor`
  finds every rational root of a polynomial with rational coefficients up to degree 6. Defaults unchanged (#185).
- `@johnhenry/math-sample/expr`: `sampleImplicitRobust(expr, xDomain, yDomain, { depth })` finds the isolated points and thin
  curves of `expr = 0` that `sampleImplicit` steps over, with interval arithmetic (#114). Needs `Symbolic.evaluateInterval`.
- `@johnhenry/math`: `Symbolic.parse(src, { functions: { f: { params: ["t"], body } } })` (and `fromLatex`) reads calls of your
  own functions, replacing `f(2)` by the body with 2 for `t`. New exported type `HostFunction` (#186).
- `@johnhenry/math`: `Symbolic.simplify`, `differentiate`, `integrate` and `solve` take `{ maxSteps: n }` and throw the new
  `StepLimitError` when the work exceeds it. The count is the same on every machine. No limit by default (#192).
- `@johnhenry/math-sample`: `gradient` / `normal` options for exact mesh normals and `adaptive: true` for `sampleSpaceCurve` (#113);
  `repeated: "star" | "degenerate"` on classified fixed points (#120).

### Fixed

- `@johnhenry/math-sample`: `sampleSurfaceAdaptive` samples `z = f(x, y)` with small triangles where the surface bends, as a new
  `IndexedMesh` type without cracks between large and small cells (#113). `Mesh` is unchanged.
- `@johnhenry/math`: `Symbolic.fromLatex` with `implicitMultiplication` reads `a\sin(x)` as `a*sin(x)`, not `asin(x)`; likewise
  for a letter before `\operatorname{sech}` and the like. `arc\sin(x)` is therefore a product too: write `\arcsin(x)` (#187).
- `@johnhenry/math`: a function name is no longer put together across white space or a LaTeX command (#195). With
  `implicitMultiplication`, `Symbolic.parse("a sin(x)")` is `a*sin(x)`, not `asin(x)`, and `p i` is `p*i`. Without it,
  `parse("a sin(x)")` and `fromLatex("a\sin(x)")` throw, as `x sin(x)` and `x\sin(x)` do; they used to give `asin(x)`.
- `@johnhenry/math`: `Symbolic.simplify("((2*x)^1000)^1000")` keeps the power; it returned `Infinity*x^1000000`, because
  the multiplied-out coefficient does not fit in a double (#206).
- `@johnhenry/math`: `Symbolic.simplify` and `expand` leave constants apart that would combine to `Infinity` or 0:
  `1e200*(1e200*x)` stays as it is instead of `Infinity*x`, and `1e-200*(1e-200*x)` is no longer `0` (#211).
- `@johnhenry/math`: `Symbolic.toString` and `toLatex` print a negative constant base in parentheses, `(-2)^x`, not `-2^x`,
  which means `-(2^x)`. `simplify` groups terms by that text and could cancel the two against each other (#188).
- `@johnhenry/math`: `Symbolic.simplify` gives up early on a large power instead of running out of memory, as it did for
  `((1e100-1e200)+(x+3))/((x^200)^200)` (#214).
- `@johnhenry/math`: `Symbolic.simplify` also gives up when a long division makes the coefficients too long, as in
  `(x^200)/(7^200-1e200*(x+1))`, which took a minute and a half (#217). Cancelling a common factor of a high degree is faster.
- `@johnhenry/math`: `Symbolic.parse("toString(1)")`, or any other name from `Object.prototype`, throws like every unknown
  name instead of returning a malformed node (#186).
- `@johnhenry/math`: the shader helper `mx_cpow` handles a zero base as `ComplexNumber.power` does: `0^0` is 1, `0^b` is 0
  for `Re(b) > 0`, and NaN otherwise. It used to give NaN in all three cases (#117).
- `@johnhenry/math`: `Rational.fromNumber` with the default limit (and so `Symbolic.evaluateExact`) no longer turns a tiny
  non-zero value such as `1e-7` into 0 (#107). `solveOdeClosedForm("2*y", ...)` and other `dy/dx = a*y + b` inputs, and
  `integrate` of `c/(b*x + c0)`, no longer produce `NaN` (#125). `simplify` documents that constants are folded as floats (#110).
- `@johnhenry/iteration`: `prefetchAsync`, `AsyncChannel`'s `limit` and `mapConcurrentAsync`'s `concurrency` throw a
  `RangeError` for invalid values; `withEmitter` accepts an `EventTarget`; error events are described instead of becoming
  `[object Event]`.
- `@johnhenry/combinatorics`: a very large `r`/`n` yields nothing (limit `2**24`) instead of crashing the process; the
  `dependentProduct` README example type-checks under `--strict`.

All of the above: #178.

### Changed

- `@johnhenry/math`: `MatrixMath.leastSquares` works by QR instead of the normal equations, which lost about twice as many
  digits as needed (#190). Linearly dependent columns are still answered with 0 in the free components, not with the
  least-norm solution, but the free ones are now found relative to the scale of each column: always the columns that depend
  on the ones before them. A column of very small numbers (below about `1e-6`) used to get 0 and now gets its coefficient.
- `@johnhenry/math`: `MatrixMath.svd` uses one-sided Jacobi rotations instead of the eigenvalues of `AᵀA`, so singular
  values below `1e-8` of the largest are right too, and `rank`, `pseudoInverse` and `conditionNumber` are built on it (#191).
  Results that change: `conditionNumber` of a singular matrix is always `Infinity` (it could be a finite number near `1e8`), of
  an ill-conditioned one it goes up to about `1e15`, and of a matrix with more columns than rows it is no longer always `Infinity`;
  `rank`, `pseudoInverse` and `eigenSymmetric` no longer depend on the scale of the matrix (a regular matrix of `1e-20`s had
  rank 0 and pseudo-inverse 0). Singular and eigenvectors can come out with the opposite sign.
- `@johnhenry/math`: real-mode `Symbolic.toGLSL` / `toWGSL` emit an integer power of a compound base as a call of a helper,
  `mx_powi`, instead of repeating the base text (#118). `(x + 1)^3` is now `mx_powi((x + 1.0), 3)`, so code that pastes
  `expression` must also paste `helpers`, which used to be always empty in real mode. Powers of a variable or a number are
  emitted as before.
- `@johnhenry/iteration` tests: the 200k-item `flatMap` test no longer has a 10 s wall-clock limit, which failed on a loaded
  machine with nothing wrong and made `turbo` cancel the other packages' tests (reported as a cancelled
  `SympyOracle.test.ts`). It now counts `shift()` calls on large buffers, with a CPU-time backstop, like `drain.test.ts` (#180).
- `@johnhenry/math-sample` docs: the `Float32Array` / `Float64Array` convention is written down in the README and on each
  return type (#121).
- `@johnhenry/math` docs: `Rational.fromNumber` says that values such as `Math.PI` and
  `1.234e-4` are approximated without an error (#107); the README says that `simplify` folds constants as floats (#110).

## Released up to 2026-12-20

The entries below are already on npm; each package's own `CHANGELOG.md` says in which version.

### Added

- New package `@johnhenry/combinatorics`: `product` (tuple-typed, lazy first input), `diagonalProduct`, `dependentProduct`,
  `cartesianPower`, `permutations`, `combinations`, `combinationsWithReplacement`, `powerSet`, multiset enumerators, exact `bigint`
  counts and `nth*` random access; invalid `r` yields nothing. Refs #136.
- `@johnhenry/math-sample` parts 2 and 3: 3D samplers (surface, parametric surface, space curve, vector field) returning
  typed-array meshes with holes instead of spikes; complex raster, conformal grid, zeros and poles; ODE slope field,
  RK4/adaptive integration, solution curves, phase portrait with fixed-point classification; Taylor, series and
  Fourier partial sums; implicit/contour/gradient (marching squares); a shared cell/time budget that reports where
  it stopped. Closes the sampler part of #109.
- `Symbolic.toGLSL` / `Symbolic.toWGSL`: compile an `Expr` to shader source over float or complex (`vec2`).

- New package `@johnhenry/math-sample` (part 1: 1D): adaptive/uniform sampling with NaN gaps and jump
  detection, viewport model, nice ticks, SVG path/axes output, root and intersection finders. SciPy/SymPy/NumPy
  goldens committed as JSON. See `packages/math-sample/README.md`. Refs viaframe#753.

### Fixed

- `@johnhenry/math`: `permutations`/`combinations` never terminated for a non-integer `r`, and
  `combinationsWithReplacement` threw "Invalid array length"; every invalid `r` now yields nothing.
  The four generators and `Combinatorics` statics are `@deprecated` (moving to `@johnhenry/combinatorics`). Refs #131.

### Changed

- `@johnhenry/iteration` (next minor): `chunkedSync(iterable, size)` / `chunkedAsync` take the iterable first (the 0.2.x
  `chunkedSync(size, iterable)` still works, `@deprecated`); `nthSync` / `nthAsync` return the default value for any index that is not a
  non-negative integer, without pulling from the source (0.2.1 returned the item at the next integer up for `1.5`); the license file is
  `LICENSE`. Both iteration and combinatorics READMEs now state the same "Argument conventions". See
  [`packages/iteration/docs/migration/0.3.0.md`](./packages/iteration/docs/migration/0.3.0.md).
- `@johnhenry/combinatorics` README: bounded first example, a "Migrating from `Combinatorics.*`" section with a table of behaviour differences from `@johnhenry/math` 0.3.0, Node floor 26, License and Related packages sections (#166).
- Publishing migrated from `scripts/publish-workspaces.mjs` (a `readdir`-over-`packages/` script
  with a per-package `npm view` idempotency guard) to
  [Changesets](https://github.com/changesets/changesets), matching the `math-plus` model — see
  `.github/workflows/release.yml`'s header comment for what changed in dist-tag (`rc`/`latest`)
  handling. JSR dual-publishing is unaffected.

### `@johnhenry/iteration` 0.2.0 (breaking, 0.x)

Full upgrade note with before and after: [`packages/iteration/docs/migration/0.2.0.md`](./packages/iteration/docs/migration/0.2.0.md).

- Breaking: `zipSync` / `zipAsync` take `zipSync([a, b], { mode, padding })`; the old positional call throws and a
  one-argument call is re-read as a list of inputs. Closing one `teeSync` / `teeAsync` branch no longer closes the
  source until every branch has closed. `take(n)` stops after its nth item (new `HALT_AFTER`), and
  `transducePush(...).halted` turns `true` on that push. Sizes and counts (`take`, `drop`, `group`, `windowed`, `chunked`,
  `count`, `range`, `islice`, `repeat`, `tee`) throw a `RangeError` at the call.
- Added: `chunked`, `scan`, `intersperse`, `tap`, `reject`, `roundRobin`, `interleave`, `partition`, `range`, `zipKeyed`,
  `mapAsync` / `filterAsync` / `flatMapAsync`, the transducers `takeWhile`, `dropWhile`, `flatMap`, `cat`, `window`,
  `distinct`, `enumerate`, `scan`, `fromTransducer`, and `isIterable` / `isAsyncIterable` (`isIterator` /
  `isAsyncIterator` are deprecated aliases).
- Fixed: `require("@johnhenry/iteration")` works from CommonJS; `first`, `nth`, `islice`, `dropWhile` and `groupBy` close
  their source; the eager time and combine pumps yield to the event loop so timers fire; `reduceSync` / `reduceAsync`
  drain emissions in linear time.
- Documentation: migration note, one table of native Iterator Helpers status as of Node 26.12, an "Argument validation"
  section, "Related packages", a vocabulary page (chunk, window, partition, scan), the argument-order inconsistency
  stated plainly, a corrected "Releasing" section, and a generated reference with a freshness test.

### Documentation

- Root README: added the CI/license badge row and a literal `Full
  documentation:` line, upgraded `## Which package do I want?` from a bullet
  list to the family-wide intent-first table (matching `math-plus`'s
  structure), split the package inventory into its own `## Packages`
  heading, added `## Adding a new package` (using `@johnhenry/math-prototype-patch`'s
  split from core as the real worked example), and moved the family
  relationship (math-plus, math-grapher) out of `## Philosophy` into its own
  `## Family` section. Added `## Contents` now that the README is over 8 KB.
  Fixed a stale "Node ≥22" claim in `## Philosophy` that disagreed with
  `engines.node`'s `>=26.0.0`.
- Added root `AGENTS.md` (with `CLAUDE.md` symlinked to it) — previously
  this repo had none.
- `package.json`: added the `homepage` field (`opensource.johnhenry.me/math/`),
  which had never been set.

## [0.0.1] - 2026-08-27

### Added

- Root `examples/` with five runnable walkthroughs (symbolic calculus, algebra over arbitrary
  structures, exact numbers + forward-mode autodiff, iteration pipelines, the prototype patch),
  an `npm run examples` loop, and a CI smoke step that runs them against the built packages.
- Root README rewritten as a family map with routing guidance and docs links.
- This changelog.

### Fixed

- `@johnhenry/math`, `@johnhenry/math-sample`, `@johnhenry/math-prototype-patch`: the npm tarballs now include the MIT `LICENSE` file; a test checks every package's pack listing (#167).
- `@johnhenry/math`: `0/0` no longer silently simplifies to `0` — `simplifyOnce`'s division case
  checked only whether the numerator was zero, so the indeterminate form `0/0` fell through to
  the same shortcut as an ordinary `0/x` and collapsed to `0`; a zero denominator is now checked
  first and left unevaluated. `DualNumber.pow(0)` no longer returns `NaN` at `value === 0` — the
  general derivative formula `n * value**(n-1) * deriv` degenerates to `0 * Infinity` there;
  `n === 0` is now special-cased to `{value: 1, deriv: 0}` (#73, #74, #75).

## [0.0.0] - 2026-08-25

Provenance entry — the state of the monorepo when this changelog was introduced, not a release
cut on this date.

- `@johnhenry/math`: TypeScript port of a Mallory-era ActionScript 3 library (~40 bugs found and
  fixed during the port), extended well past it: symbolic CAS, `Structure<T>` linear algebra,
  number theory, group theory, special functions, FFT, geometry, `CellGraph`. Documented by an
  executable `docs/COOKBOOK.md`.
- `@johnhenry/iteration`: third name for a long-shipping library (`async-itertools` →
  `mallory-iteration` → `@johnhenry/iteration`, full git history preserved). Transducers,
  itertools parity, consumers, bounded concurrency, cancellation, `AsyncChannel`.
- `@johnhenry/math-prototype-patch`: opt-in `Number.prototype` patch split out of core by design
  (johnhenry/math#28); all-or-nothing collision checking, fully reversible, separate `/global`
  ambient-types opt-in.
- Publishing: release-triggered `publish.yml` (npm with provenance + JSR for `math` and
  `iteration`).
