# Cookbook

Task-oriented recipes across every domain @johnhenry/math covers. Each snippet is
self-contained, runnable, and pulled directly from the test suite (or verified
against it) — see the linked test file if you want the full context.

All examples assume:

```ts
import { /* ... */ } from "@johnhenry/math";
```

## Complex numbers & Euler's identity

```ts
import { ComplexNumber } from "@johnhenry/math";

const eulers = ComplexNumber.E.power(new ComplexNumber(0, Math.PI));
// eulers ≈ -1 + 0i
```

See [`test/ComplexNumber.test.ts`](../test/ComplexNumber.test.ts).

## Descriptive statistics

```ts
import { Statistics, Vector } from "@johnhenry/math";

const sample = Vector.fromArray([2, 4, 4, 4, 5, 5, 7, 9]);
Statistics.mean(sample); // => 5
Statistics.variance(sample); // sample variance (n-1 denominator)
Statistics.populationVariance(sample); // => 4
Statistics.percentile(sample, 0.9, { type: 7 }); // NumPy's default (linear) rule; omit the option for the original one
```

## Numeric linear algebra basics

For small dense matrices with a single number type, `Structure.realField()`
(or `complexField()`) provides direct matrix operations — the same generic
API used for arbitrary fields below:

```ts
import { Structure, Vector } from "@johnhenry/math";

const A = Vector.fromArray([Vector.fromArray([4, 3]), Vector.fromArray([6, 3])]);
const real = Structure.realField();
real.determinant(A); // => -6
const inv = real.invertMatrix(A); // partial pivoting, no divide-by-zero
real.multiplyMatrix(A, inv); // ≈ identity
```

## Linear algebra over an arbitrary algebraic structure

`Structure` generalizes the same matrix operations over any field/ring —
finite fields, rationals, quaternions, dual numbers — via one generic API:

```ts
import { Structure, Vector } from "@johnhenry/math";

const gf7 = Structure.integersModulo(7); // GF(7), a finite field
// 3 * 5 = 15 ≡ 1 mod 7:
gf7.reciprocal(3); // => 5

const a = Vector.fromArray([Vector.fromArray([2, 3]), Vector.fromArray([1, 4])]);
const inv = gf7.invertMatrix(a); // Gauss-Jordan over GF(7)
gf7.multiplyMatrix(a, inv); // identity matrix, entries mod 7
```

Swap in `Structure.rationalField()` for exact fraction arithmetic, or
`Structure.quaternionRing()`/`Structure.dualNumbers()` to do linear algebra
over those number types with no extra wiring. See
[`test/Structure.test.ts`](../test/Structure.test.ts) and
[`test/NumberTypes.test.ts`](../test/NumberTypes.test.ts).

## Numerical linear algebra (decompositions, least squares)

`MatrixMath` accepts either a `Matrix<number>` or a plain `number[][]`:

```ts
import { MatrixMath } from "@johnhenry/math";

const A = [
  [4, 3, 2],
  [6, 3, 4],
  [1, 2, 5],
];
MatrixMath.solve(A, [1, 2, 3]); // elimination with partial pivoting; SingularMatrixError when there is no unique solution
MatrixMath.determinant([[2, 1], [5, 3]]).toFixed(9); // => "1.000000000"
MatrixMath.transpose(A);
MatrixMath.inverse(A); // SingularMatrixError when there is none

const sym = [
  [2, 1],
  [1, 2],
];
MatrixMath.eigenSymmetric(sym); // { values, vectors }, descending order

MatrixMath.leastSquares(A, [1, 2, 3]); // by QR; a column that depends on the ones before it gets 0
MatrixMath.svd(A); // { U, S, V }, S descending
MatrixMath.svd(A, { thin: true }); // only the first min(rows, columns) columns of U and V; much faster for a long matrix
MatrixMath.rank(A); // => 3
MatrixMath.conditionNumber(A); // largest over smallest singular value; Infinity when the matrix is singular to working precision

// Rows or columns in very different units: a tiny one looks like a rounding error, unless you ask for scaling.
const units = [
  [1, 1],
  [0, 1e-20],
];
MatrixMath.rank(units); // => 1
MatrixMath.rank(units, { scale: true }); // => 2

// Not for a matrix that was computed: here the last row of U holds only rounding errors, and would count.
const U = MatrixMath.lu([
  [0.1, 0.2, 0.3],
  [0.4, 0.5, 0.6],
  [0.7, 0.8, 0.9],
]).U;
MatrixMath.rank(U); // => 2
MatrixMath.rank(U, { scale: true }); // => 3
```

See [`test/MatrixMath.test.ts`](../test/MatrixMath.test.ts).

## Evaluating math expression strings

```ts
import { StringEvaluator } from "@johnhenry/math";

const env = StringEvaluator.mathEnvironment(); // pi, e, sin, cos, sqrt, ...
StringEvaluator.evaluate("sin(pi/2) + 2^3", env); // ComplexNumber ≈ 9
```

Custom variables can be added via `new Environment("x", 3)` (see
[`src/Environment.ts`](../src/Environment.ts)) and passed instead of/merged
with `mathEnvironment()`.

## Polynomials

Real-number polynomials are `PolynomialRing(Structure.realField())`, plus two
real-only helpers for the `"3*x^2-2*x+1"` string notation:

```ts
import { PolynomialRing, Structure, parsePolynomial, polynomialToString } from "@johnhenry/math";

const R = new PolynomialRing(Structure.realField());
const p = parsePolynomial("x^2 + 2x + 1"); // parses polynomialToString's own format
R.evaluate(p, 3); // => 16
R.evaluate(R.derivative(p), 3); // => 8
R.divmod(p, parsePolynomial("x + 1")); // long division: { quotient, remainder }
polynomialToString(p); // => "1*x^2+2*x+1"
```

## Counting mathematics (combinatorics)

```ts
import { Combinatorics } from "@johnhenry/math";

Combinatorics.factorial(5); // => 120n
Combinatorics.binomial(10, 3); // => 120n
Combinatorics.permutationsCount(5, 3); // => 60n
Combinatorics.multinomial(10, [2, 3, 5]); // => 2520n

// catalan: balanced parenthesizations, binary trees, ...
Combinatorics.catalan(5); // => 42n
// stirlingSecond: partitions of a 4-set into 2 unlabeled subsets
Combinatorics.stirlingSecond(4, 2); // => 7n
// bell: total partitions of a 4-set
Combinatorics.bell(4); // => 15n
// partitionCount: integer partitions of 5
Combinatorics.partitionCount(5); // => 7n
// derangements: permutations of 4 with no fixed point
Combinatorics.derangements(4); // => 9n
```

Everything is `bigint`-based (matching `NumberTheory`'s convention), since
factorial-scale values exceed `Number.MAX_SAFE_INTEGER` well before `n`
reaches 20. See
[`test/CombinatoricsCounting.test.ts`](../test/CombinatoricsCounting.test.ts).

## Arbitrary-precision decimals

```ts
import { Decimal, Structure } from "@johnhenry/math";

// Exact decimal arithmetic — no float drift:
Decimal.from("0.1").add(Decimal.from("0.2")).toString(); // => "0.3"

// Division is inherently approximate; precision (significant digits) is configurable:
Decimal.from(1).divide(Decimal.from(3), 10).toString(); // => "0.3333333333"

// Also a Structure preset, for linear algebra over exact decimals:
const decimals = Structure.decimalField();
decimals.multiply(Decimal.from("1.5"), Decimal.from("2.5")).toString(); // => "3.75"
```

See [`test/Decimal.test.ts`](../test/Decimal.test.ts).

## Polynomials over arbitrary algebraic structures

`PolynomialRing` works over any `Structure` — finite fields, the rationals,
real numbers (as in the recipe above), and so on — mirroring `GroupTheory`'s
idiom of taking the algebra as a constructor parameter:

```ts
import { PolynomialRing, Structure } from "@johnhenry/math";

const gf7 = Structure.integersModulo(7); // GF(7), a finite field
const R = new PolynomialRing(gf7);

const p1 = [2, 4, 1]; // (x-1)(x-2) mod 7
const p2 = [3, 3, 1]; // (x-1)(x-3) mod 7
// monic (x - 1), the shared root at x=1:
R.gcd(p1, p2); // => [6, 1]

R.toString(p1); // => "1*x^2+4*x+2"
R.evaluate(p1, 5); // Horner's method, using gf7's field operations
```

Swap in `Structure.rationalField()` for exact polynomial division over the
rationals. See
[`test/PolynomialRing.test.ts`](../test/PolynomialRing.test.ts).

## Symbolic calculus

```ts
import { Symbolic } from "@johnhenry/math";

Symbolic.toString(Symbolic.differentiate("x^3")); // => "3*x^2"
Symbolic.toString(Symbolic.integrate("cos(x)")); // => "sin(x)"
// integration by parts (≡ sin(x) - x*cos(x)):
Symbolic.toString(Symbolic.integrate("x*sin(x)")); // => "-(cos(x)*x) + sin(x)"
Symbolic.toString(Symbolic.taylor("exp(x)", "x", 0, 4)); // Taylor series about 0
Symbolic.evaluate("x^2 + 1", { x: 3 }); // => 10

// Algebraic simplification collects like terms, not just identities:
Symbolic.toString(Symbolic.simplify("a*b + b*a")); // => "2*(a*b)"
Symbolic.toString(Symbolic.expand("(x+1)^2")); // => "x^2 + 2*x + 1"
// ...and it expands products and cancels common factors when that makes the result smaller
// (cancellation ignores points where the original is undefined, e.g. x = 1 below):
Symbolic.toString(Symbolic.simplify("(x+1)^2 - x^2 - 2*x")); // => "1"
Symbolic.toString(Symbolic.simplify("(x^2-1)/(x-1)")); // => "x + 1"
// Constants fold to floats; `exact: true` keeps fractions of integers as fractions:
Symbolic.toString(Symbolic.simplify("x/3 + 1/7")); // => "x/3 + 0.14285714285714285"
Symbolic.toString(Symbolic.simplify("x/3 + 1/7", { exact: true })); // => "x/3 + 1/7"
Symbolic.toString(Symbolic.simplify("x + 1/2 + 1/3", { exact: true })); // => "x + 5/6"
Symbolic.toString(Symbolic.expand("(x+1/2)^2", { exact: true })); // => "x^2 + x + 1/4"
Symbolic.toString(Symbolic.substitute("x^2 + 1", "x", "y+1")); // in terms of y

// simplify, expand, differentiate, integrate and solve take `{ maxSteps }`, which throws a StepLimitError when the
// work gets too large. The count is the same on every machine; there is no limit by default.
Symbolic.toString(Symbolic.differentiate("x^3", "x", { maxSteps: 10_000 })); // => "3*x^2"
// Symbolic.integrate("x^x^x^x^x^x^x^x^x^x^x^x^x^x^x^x", "x", { maxSteps: 10_000 }) throws a StepLimitError

// Polynomial solving/factoring (degree <= 6; real roots only):
Symbolic.solve("x^2 - 5*x + 6").map(Symbolic.toString); // => ["3", "2"]
Symbolic.toString(Symbolic.factor("x^2 - 1")); // => "(x - 1)*(x + 1)"
Symbolic.toString(Symbolic.factor("x^2 - 1/4", "x", { exact: true })); // => "(x - 1/2)*(x + 1/2)"

// via L'Hopital's rule:
Symbolic.limit("sin(x)/x", "x", 0); // => 1
Symbolic.toLatex("x^2/2"); // => "\\frac{x^{2}}{2}"

// fromLatex is the reverse of toLatex, for LaTeX-emitting math-field input:
Symbolic.toString(Symbolic.fromLatex("\\frac{x^{2}}{2}")); // => "x^2/2"
Symbolic.toString(Symbolic.fromLatex("\\sqrt[3]{x}")); // "cbrt(x)" — not a fractional power,
// since Math.cbrt(-8) = -2 but (-8)^(1/3) is NaN under JS's `**`.
Symbolic.toString(Symbolic.fromLatex("\\sqrt[5]{x}")); // "x^(1/5)" — any other root stays a fractional power

// What people type into a math field is looser than the strict grammar. With
// `implicitMultiplication`, juxtaposition multiplies (default off: `2x` is an error):
Symbolic.toString(Symbolic.parse("2x + 3(x+1)", { implicitMultiplication: true })); // => "2*x + 3*(x + 1)"
Symbolic.toString(Symbolic.parse("x y", { implicitMultiplication: true })); // => "x*y"
// ...and fromLatex then reads Desmos-style LaTeX: bare arguments and one-token exponents.
Symbolic.toString(Symbolic.fromLatex("\\sin 2x", { implicitMultiplication: true })); // => "sin(2*x)"
Symbolic.toString(Symbolic.fromLatex("3\\left(x+1\\right)", { implicitMultiplication: true })); // => "3*(x + 1)"
// `calls: "strict"` throws UnknownFunctionError for a call of a name that is not a built-in function,
// which is otherwise a product:
Symbolic.toString(Symbolic.parse("f(2)", { implicitMultiplication: true })); // => "f*2"
// Symbolic.parse("f(2)", { implicitMultiplication: true, calls: "strict" }) throws: Unknown function f at 0
// `functions` supplies functions of your own. A call becomes the body, with the arguments put in:
const f = { params: ["t"], body: Symbolic.parse("t^2 + x") };
Symbolic.toString(Symbolic.parse("3*f(y+1)", { functions: { f } })); // => "3*((y + 1)^2 + x)"
// a function that uses another one gets it when its own body is parsed:
const g = { params: ["a", "b"], body: Symbolic.parse("f(a) - f(b)", { functions: { f } }) };
Symbolic.toString(Symbolic.parse("g(3, 2)", { functions: { f, g } })); // => "3^2 + x - (2^2 + x)"
// \frac12, \sqrt2 and \sin^{2}(x) need no option:
Symbolic.toString(Symbolic.fromLatex("\\frac12")); // => "1/2"
Symbolic.toString(Symbolic.fromLatex("\\sin^{2}(x)")); // => "sin(x)^2"
// \sin^{-1} throws as ambiguous (arcsin or 1/sin?): spell it \arcsin(x) or (\sin x)^{-1}.

// arcsin/arccos/arctan/arcsinh/arccosh/arctanh are accepted as aliases for
// asin/acos/atan/asinh/acosh/atanh — both spellings parse identically:
Symbolic.toString(Symbolic.parse("arctan(x)")); // => "atan(x)"
// logistic is an alias for sigmoid:
Symbolic.toString(Symbolic.parse("logistic(x)")); // => "sigmoid(x)"

// |x| bar notation and \lfloor/\lceil round-trip too:
Symbolic.toLatex("abs(x)"); // "\\left|x\\right|"
Symbolic.toString(Symbolic.fromLatex("\\left\\lfloor x\\right\\rfloor")); // "floor(x)"
Symbolic.evaluate(Symbolic.fromLatex("\\log_{2}(x)"), { x: 8 }); // 3 — \log defaults to base 10, or reads a subscript

// Functions with no standard bare LaTeX command (sech, csch, arcsinh, arccosh,
// arctanh, and the newer inverse-reciprocal/programmatic functions below)
// round-trip through \operatorname{...}, matching KaTeX/MathJax:
Symbolic.toLatex("sech(x)"); // "\\operatorname{sech}\\left(x\\right)"
Symbolic.toString(Symbolic.fromLatex("\\operatorname{sech}(x)")); // "sech(x)"

// N-ary functions (atan2/hypot/min/max/gcd/lcm) fold pairwise into nested
// binary call2 nodes, so N >= 2 arguments all work:
Symbolic.evaluate("hypot(3,4)", {}); // => 5
Symbolic.evaluate("min(3,7,-2,5)", {}); // => -2
Symbolic.evaluate("atan2(1,1)", {}); // => 0.7853981633974483

// log(base, x) and clamp(x, lo, hi) desugar into existing constructs at parse
// time — they're not their own Expr node type:
// desugars to ln(x)/ln(base):
Symbolic.evaluate("log(2,8)", {}); // => 3
// desugars to min(max(x,lo),hi):
Symbolic.evaluate("clamp(15,0,10)", {}); // => 10

// min/max/gcd round-trip through standard LaTeX commands; atan2/hypot/lcm
// (no standard command) use \operatorname{...}, same as sech/csch above:
Symbolic.toLatex("min(x,y)"); // "\\min\\left(x, y\\right)"
Symbolic.toLatex("atan2(y,x)"); // "\\operatorname{atan2}\\left(y, x\\right)"
```

`Symbolic.parse` recognizes 41 unary elementary functions:

- `sin/cos/tan`, `asin/acos/atan` (+ `arcsin/arccos/arctan` aliases)
- `sinh/cosh/tanh`, `asinh/acosh/atanh` (+ `arcsinh/arccosh/arctanh` aliases)
- reciprocal-trig `cot/sec/csc` and reciprocal-hyperbolic `coth/sech/csch`
- inverse-reciprocal-trig `acot/asec/acsc` (+ `arccot/arcsec/arccsc` aliases)
  and inverse-reciprocal-hyperbolic `acoth/asech/acsch` (+ `arccoth/arcsech/arccsch` aliases)
- `exp/ln/sqrt/cbrt/log10/log2`
- `abs` (also via `|x|` bar syntax), `floor/ceil/round/trunc/sign` (+ `sgn` alias)
- `expm1/log1p` (precision-preserving `e^x - 1` / `ln(1+x)`) and
  `sigmoid` (+ `logistic` alias), `erf`, `relu` — common in numerical/ML code

Plus six N-ary `BinaryFuncName`s (user-facing arity N >= 2, pairwise-folded
into nested binary `call2` nodes at parse time; `atan2` alone requires exactly
2 arguments) and two functions that desugar entirely into existing constructs:

- `atan2(y, x)`, `hypot(x1, x2, ...)` — differentiate via the multivariate
  chain rule
- `min(a, b, ...)`, `max(a, b, ...)` — differentiate via a `sign`-based
  formula, correct on both sides of the kink
- `gcd(a, b, ...)`, `lcm(a, b, ...)` — integer-valued, derivative is `0`
  (same convention as `floor`/`ceil`/`round`/`sign`/`trunc`)
- `log(base, x)` desugars to `ln(x)/ln(base)`; `clamp(x, lo, hi)` desugars to
  `min(max(x, lo), hi)` — neither is its own `Expr` node type

`FUNCTION_NAMES` (exported alongside `Symbolic`) lists every recognized name —
canonical and alias — for consumers that need to know what counts as a known
function identifier without hand-duplicating this list (e.g. a UI's
implicit-multiplication preprocessor deciding whether `arctan` is one
identifier or four). Every one of these differentiates, evaluates, compiles,
and round-trips through `toLatex`/`fromLatex`.

Integration covers the elementary rules (power rule, `1/x`, linear-substitution
`sin`/`cos`/`exp`, integration by parts for a polynomial times `sin`/`cos`/`exp`,
and arctan/arcsin forms) plus a u-substitution fallback that searches for an
inner function `g(x)` such that the integrand is `h(g(x))·g'(x)` (e.g.
`2x·sin(x²)` integrates via `u = x²`); anything outside that combined set
throws `NotIntegrableError` rather than returning a wrong answer — e.g.
`Symbolic.integrate("sin(x^2)")` (no accompanying factor to substitute with).

```ts
import { Symbolic } from "@johnhenry/math";

// u-substitution: 2x*sin(x^2) -> -cos(x^2), 3x^2*exp(x^3) -> exp(x^3)
Symbolic.toString(Symbolic.integrate("2*x*sin(x^2)")); // => "-cos(x^2)"

// Definite integrals: closed form first, adaptive-quadrature fallback otherwise
Symbolic.integrateDefinite("x^2", 0, 2); // => 8 / 3
Symbolic.integrateDefinite("sin(x^2)", 0, 1); // numeric (sin(x^2) has no elementary antiderivative)

// Linear systems of equations (each equation implicitly "= 0", same convention
// as solve() -- no "=" operator needed):
Symbolic.solveSystem(["2*x + y - 5", "x - y - 1"], ["x", "y"]); // => { x: 2, y: 1 }

// Finite and infinite series -- geometric series get an exact closed form;
// other convergent series fall back to numeric partial summation:
// finite partial sum:
Symbolic.sumSeries("n^2", 1, 5); // => 55
// geometric closed form, exact:
Symbolic.sumSeries("3*0.5^n", 0, Infinity); // => 6
// not pure geometric, numeric fallback:
Symbolic.sumSeries("n*0.5^n", 1, Infinity); // => 2

// Comparisons (boolean-as-number, 1/0) and piecewise functions:
Symbolic.evaluate("x < 3", { x: 1 }); // => 1
Symbolic.toString(Symbolic.differentiate("piecewise(x<0, x^2, x^3)")); // branch-wise: 2x for x<0, 3x^2 otherwise
Symbolic.toLatex("piecewise(x<0, -x, x)"); // "\\begin{cases}-x & x < 0\\\\x & \\text{otherwise}\\end{cases}"
```

`solveSystem` is linear-systems-only (v1) -- it throws `NonLinearSystemError`
for a genuinely nonlinear system, and `SingularSystemError` for a
dependent/rank-deficient one. `sumSeries` recognizes geometric series in
closed form (including shifted/scaled exponents like `r^(2n+1)`); anything
else falls back to numeric partial summation with a convergence check, and
throws `SeriesDivergesError` if it can't confirm convergence within its term
budget -- note this means a genuinely convergent but slowly-decaying series
like `Σ 1/n²` will throw too (the term-magnitude stopping rule isn't a valid
tail-error proxy for polynomial decay), which is safe (never silently wrong)
but incomplete.

`cmp`/`piecewise` add two new `Expr` variants: `cmp` evaluates to `1`/`0` for
`<`/`<=`/`>`/`>=`/`==`/`!=`; `piecewise(cond1, expr1, ..., otherwise)` picks
the first branch whose condition is truthy. Comparisons bind loosest of all
operators (`x + 1 < 2*x` parses as `(x+1) < (2*x)`) and are non-chaining.
`cmp` differentiates to `0` (matching the existing `floor`/`sign`/`round`
"locally constant" convention); `piecewise` differentiates branch-wise.

```ts
import { Rational, Structure, Symbolic } from "@johnhenry/math";

// Exact evaluation over Rational arithmetic instead of floats -- throws for
// anything not exactly representable (func/call2 nodes, non-integer pow
// exponents), so callers should fall back to Symbolic.evaluate on catch.
// A numeric constant is a small fraction when one converts back to the same
// double (0.1 is 1/10), otherwise its shortest decimal; pi and e throw.
Symbolic.evaluateExact("1/3").toString(); // => "1/3"
Symbolic.evaluateExact("x+1/2", { x: new Rational(1n, 2n) }).toString(); // => "1"
Symbolic.evaluateExact("1.234e-4").toString(); // => "617/5000000"

// Folds an Expr through an arbitrary Structure's own algebra instead of
// native JS math, e.g. plotting over Z/7Z instead of the reals:
// 8 mod 7:
Symbolic.evaluateOverStructure("3+5", Structure.integersModulo(7)); // => 1
```

`Symbolic.evaluateInterval` evaluates over `Interval` arithmetic: bind each variable to an interval and the
result encloses the expression's value at every point of that box. A literal integer power is tight, and
`sin`, `cos`, `exp`, `ln`, `sqrt` and `abs` are supported.

```ts
import { Interval, Symbolic } from "@johnhenry/math";

// x^2 over [-1, 1] is [0, 1] (to one rounding step); written as x*x it is the wider [-1, 1]:
const square = Symbolic.evaluateInterval("x^2", { x: Interval.of(-1, 1) });
square.lo; // => 0
square.hi < 1 + 1e-12; // => true

// A box that cannot contain a point of the curve x^2 + y^2 = 1 has an enclosure that excludes 0:
Symbolic.evaluateInterval("x^2 + y^2 - 1", { x: Interval.of(2, 3), y: Interval.of(-1, 1) }).contains(0); // => false

Symbolic.evaluateInterval("sin(x)", { x: Interval.of(0, Math.PI) }).contains(1); // => true
```

What it does not do: dividing by an interval that contains zero throws (there is no unbounded result);
`tan`, `atan2` and every other function, comparisons, `piecewise`, `sum` and `product` throw; an exponent
that is not a literal integer needs a base that is positive on the whole interval. The enclosure is sound
but not always tight: a variable that appears more than once is treated as independent at each place.

### Compile to a shader

`Symbolic.toGLSL` / `Symbolic.toWGSL` turn an expression into shader source. Real mode is `float` / `f32`;
`{ complex: true }` works over `vec2` (re, im) and returns the helper functions it needs (emitted once,
deterministically), which is what domain colouring wants. Real mode needs one helper, `mx_powi`, for an integer
power of anything but a single variable or number, so paste `helpers` along with `expression` in either mode. If
you combine several results in one shader, keep one copy of each helper definition.

```ts
import { Symbolic } from "@johnhenry/math";

Symbolic.toGLSL("sin(x) * 2 + 1").expression; // => "((sin(x) * 2.0) + 1.0)"
Symbolic.toWGSL("x > 1").expression; // => "select(0.0, 1.0, x > 1.0)"

const c = Symbolic.toGLSL("z^2 + 1/z", { complex: true, functionName: "f" });
c.expression; // => "(mx_cpowi(z, 2) + mx_cdiv(vec2(1.0, 0.0), z))"
c.variables; // => ["z"]
c.source.includes("vec2 f(vec2 z)"); // => true

Symbolic.toGLSL("x^3").expression; // => "(x * x * x)"
const p = Symbolic.toGLSL("(x + 1)^3");
p.expression; // => "mx_powi((x + 1.0), 3)"
p.helpers.startsWith("float mx_powi(float x, int n)"); // => true
```

Unsupported nodes (`sum`, `product`, `erf`, `gcd`, `lcm`, and anything with no complex form in complex mode)
throw `ShaderUnsupportedError`. Shader `pow` of a negative base with a non-integer exponent is undefined,
where JavaScript gives `NaN`.

Two more places where 32-bit shader floats and `Symbolic.evaluate` differ:

- `round(x)` is emitted as `floor(x + 0.5)`, so a `.5` tie goes toward +Infinity as in `Math.round` (the
  builtin `round` is implementation-defined on ties in GLSL and rounds ties to even in WGSL).
- Complex `exp`, `sinh` and `cosh` overflow to infinity once the real part passes about 88.7 in magnitude,
  and complex `sin` and `cos` once the imaginary part does; JavaScript's limit is about 709.8. Nothing is
  range-reduced, so keep the plotted domain inside the limit or clamp before calling.

```ts
import { Symbolic } from "@johnhenry/math";

Symbolic.toGLSL("round(x)").expression; // => "floor(x + 0.5)"
Symbolic.toWGSL("round(x)").expression; // => "floor(x + 0.5)"
```

## Multivariable calculus

```ts
import { DualNumber, VectorCalculus } from "@johnhenry/math";

// f(x, y) = x^2*y + y^3
const f = (xs: DualNumber[]) => xs[0].pow(2).multiply(xs[1]).add(xs[1].pow(3));

// exact, via DualNumber autodiff:
VectorCalculus.gradient(f, [1, 2]); // => [4, 13]
// direction need not be a unit vector:
VectorCalculus.directionalDerivative(f, [1, 2], [3, 4]); // => 12.8
VectorCalculus.hessian(f, [1, 2]); // [[4, 2], [2, 12]] — central differences of the exact gradient

// F: R^2 -> R^2
const F = (xs: DualNumber[]) => [xs[0].pow(2).multiply(xs[1]), xs[0].add(xs[1].pow(2))];
VectorCalculus.jacobian(F, [1, 2]); // [[4, 1], [1, 4]]

// a rotational field F(x,y,z) = (-y, x, 0)
const rot = (xs: DualNumber[]) => [xs[1].negate(), xs[0], DualNumber.constant(0)];
VectorCalculus.curl3D(rot, [0, 0, 0]); // [0, 0, 2]

// exact multivariable partials from a string expression, via Symbolic:
VectorCalculus.symbolicGradient("x^2*y + y^3", ["x", "y"], { x: 1, y: 2 }); // => [4, 13]
```

`gradient`/`jacobian`/`divergence`/`curl3D` are exact (forward-mode autodiff);
`hessian` is the one approximate method — central differences of the *exact*
gradient, not of `f` itself. See
[`test/VectorCalculus.test.ts`](../test/VectorCalculus.test.ts).

## Exact and specialized number types

```ts
import { Rational, Quaternion, DualNumber, Interval } from "@johnhenry/math";

// Exact fractions (no floating-point drift)
Rational.from(1).divide(new Rational(3n)).add(Rational.from(1).divide(new Rational(6n))); // 1/2 exactly

// 3D rotation via quaternions (no gimbal lock)
const q = Quaternion.fromAxisAngle([0, 0, 1], Math.PI / 2);
q.rotateVector([1, 0, 0]); // ≈ [0, 1, 0]

// Forward-mode automatic differentiation — exact derivatives, no finite differences
DualNumber.derivative((x) => DualNumber.sin(x.multiply(x)), 1); // d/dx sin(x²) at x=1

// Rigorous numeric bounds
Interval.of(-2, 3).pow(2); // [0, 9] — correctly handles the range straddling zero
```

See [`test/NumberTypes.test.ts`](../test/NumberTypes.test.ts).

## Number theory

```ts
import { NumberTheory } from "@johnhenry/math";

// a Mersenne prime:
NumberTheory.isProbablePrime(2n ** 61n - 1n); // => true
// a Carmichael number — not a false positive:
NumberTheory.isProbablePrime(561n); // => false
NumberTheory.factorize(360n); // => [[2n,3],[3n,2],[5n,1]]
NumberTheory.crt([2n, 3n, 2n], [3n, 5n, 7n]); // => { x: 23n, modulus: 105n }
```

Everything here is `bigint`-based, so it's exact for arbitrarily large inputs
(no `Number.MAX_SAFE_INTEGER` ceiling).

## Group theory

```ts
import { Structure, GroupTheory } from "@johnhenry/math";

// GroupTheory composes with any Structure preset:
const gf7 = Structure.integersModulo(7);
const units = [1, 2, 3, 4, 5, 6];
// GF(7)'s multiplicative group:
GroupTheory.isGroup(units, gf7.multiply, gf7.equality); // => true

const { op, identity } = GroupTheory.cyclicGroup(4);
GroupTheory.elementOrder(1, op, (a, b) => a === b, identity); // => 4

GroupTheory.symmetricGroup(3); // all 6 permutations of {0,1,2} as a group
```

See [`test/NumberTheory.test.ts`](../test/NumberTheory.test.ts) for the S₃
non-abelian example and the Lagrange's-theorem cosets/index check.

## Root-finding, quadrature, and ODEs

```ts
import { Numerical } from "@johnhenry/math";

// √2, quadratic convergence:
Numerical.newton((x) => x * x - 2, 1); // => Math.SQRT2
Numerical.brent((x) => x * x - 2, 0, 2); // hybrid bisection/secant/inverse-quadratic

Numerical.simpson(Math.sin, 0, Math.PI); // => 2
Numerical.gaussLegendre((x) => x ** 4, 0, 1); // exact for low-degree polynomials

Numerical.rk4((_t, y) => [y[0]], [1], 0, 1, 0.01); // y' = y, y(0)=1 -> y(1) ≈ e
```

## Special functions & probability

```ts
import { SpecialFunctions, Distributions, HypothesisTests } from "@johnhenry/math";

SpecialFunctions.gamma(5); // => 24
SpecialFunctions.regularizedIncompleteBeta(0.5, 2, 3);

const normal = Distributions.normal(0, 1);
normal.cdf(0); // => 0.5
normal.sample(); // draw from N(0,1)

HypothesisTests.tTestOneSample([5.1, 4.9, 5.0, 5.2, 4.8], 5); // { statistic, pValue, ... }
```

Every distribution exposes the same shape: `pdf`/`pmf`, `cdf`, `mean`,
`variance`, `sample` — backed by `SpecialFunctions`' exact closed forms
rather than numeric integration.

## FFT and convolution

```ts
import { FFT } from "@johnhenry/math";

FFT.fft([1, 0, 0, 0]); // flat spectrum (power-of-two length required)
FFT.fftPadded([1, 2, 3]); // zero-pads to the next power of two
FFT.convolve([1, 2, 3], [4, 5, 6]); // ≈ [4, 13, 28, 27, 18] as ComplexNumbers, via FFT
```

## Computational geometry

```ts
import { Geometry, Transform2D, type Point } from "@johnhenry/math";

const cloud: Point[] = [[0,0],[1,1],[2,2],[2,0],[0,2],[1,0.5]];
Geometry.convexHull(cloud); // the 4 outer corners; interior/collinear points drop out

const square: Point[] = [[0,0],[4,0],[4,4],[0,4]];
Geometry.pointInPolygon([2, 2], square); // => true

const t = Transform2D.translation(1, 2).multiply(Transform2D.rotation(Math.PI / 2));
// rotate then translate:
t.apply([1, 0]); // => [1, 3]
```

## Graph algorithms

```ts
import { Graph } from "@johnhenry/math";

const g = new Graph<string>(true); // directed
g.addEdge("a", "b", 1).addEdge("b", "c", 2).addEdge("a", "c", 10);

// Dijkstra:
g.shortestPath("a", "c"); // => { distance: 3, path: ["a","b","c"] }
g.minimumSpanningTree(); // Kruskal, on an undirected Graph
g.topologicalSort(); // null if the graph has a cycle
g.floydWarshall(); // { distances, order } — all-pairs shortest paths
```

## Permutations and cycles

```ts
import { Permutation, Cycle } from "@johnhenry/math";

const sigma = new Permutation([0, 1, 2], [1, 2, 0]); // 0->1, 1->2, 2->0
Permutation.compose(sigma, sigma); // apply sigma twice
```

`Cycle` and `GroupTheory.symmetricGroup` build on `Permutation` for
cycle-notation and full symmetric-group enumeration respectively.
