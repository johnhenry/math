import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { Numerical } from "../src/Numerical.ts";
import { bgcd, gcdWork, Rational } from "../src/Rational.ts";
import { Structure } from "../src/Structure.ts";
import {
  DegenerateOdeError,
  type Expr,
  FUNCTION_NAMES,
  type HostFunction,
  InfiniteSolutionsError,
  IntegrationSingularityError,
  NoClosedFormError,
  NonLinearSystemError,
  NotIntegrableError,
  NotSeparableError,
  type ParseOptions,
  SeriesDivergesError,
  SingularSystemError,
  StepLimitError,
  type StepLimitOptions,
  Symbolic,
  SystemDidNotConvergeError,
  UndeclaredVariableError,
  UnknownFunctionError,
} from "../src/Symbolic.ts";

const evalAt = (expr: string, x: number) => Symbolic.evaluate(expr, { x });

test("parse and evaluate", () => {
  assert.equal(Symbolic.evaluate("2 + 3*4"), 14);
  assert.equal(Symbolic.evaluate("2^3^2"), 512, "right associative power");
  assert.ok(Math.abs(Symbolic.evaluate("sin(pi/2)") - 1) < 1e-12);
  assert.equal(Symbolic.evaluate("x^2 + 1", { x: 3 }), 10);
});

test("differentiate polynomials and products", () => {
  // d/dx x^3 = 3x^2
  assert.equal(Symbolic.toString(Symbolic.differentiate("x^3")), "3*x^2");
  // d/dx (x^2 + 2x + 1) = 2x + 2
  const d = Symbolic.differentiate("x^2 + 2*x + 1");
  assert.equal(Symbolic.evaluate(d, { x: 3 }), 8);
});

test("differentiate chain rule", () => {
  // d/dx sin(x^2) = 2x cos(x^2); at x=1 -> 2 cos 1
  const d = Symbolic.differentiate("sin(x^2)");
  assert.ok(Math.abs(Symbolic.evaluate(d, { x: 1 }) - 2 * Math.cos(1)) < 1e-9);
  // d/dx exp(2x) = 2 exp(2x); at 0 -> 2
  const d2 = Symbolic.differentiate("exp(2*x)");
  assert.ok(Math.abs(Symbolic.evaluate(d2, { x: 0 }) - 2) < 1e-9);
  // d/dx ln(x) = 1/x
  const d3 = Symbolic.differentiate("ln(x)");
  assert.ok(Math.abs(Symbolic.evaluate(d3, { x: 4 }) - 0.25) < 1e-9);
});

test("simplify applies identities", () => {
  assert.equal(Symbolic.toString(Symbolic.simplify("x + 0")), "x");
  assert.equal(Symbolic.toString(Symbolic.simplify("1*x + x*0")), "x");
  assert.equal(Symbolic.toString(Symbolic.simplify("x^1")), "x");
  assert.equal(Symbolic.toString(Symbolic.simplify("x^0")), "1");
});

test("simplify does not collapse 0/0 to 0 (indeterminate form)", () => {
  // (x-x)/(x-x) simplifies numerator and denominator to the constant 0 on
  // each side -- the div case must not then fall through to the ordinary
  // "numerator is 0" shortcut, since the denominator is 0 too. See issue #73.
  assert.notEqual(Symbolic.toString(Symbolic.simplify("(x-x)/(x-x)")), "0");
  // The ordinary "0 in numerator, nonzero denominator" case must still
  // simplify to 0 as before.
  assert.equal(Symbolic.toString(Symbolic.simplify("0/x")), "0");
  assert.equal(Symbolic.toString(Symbolic.simplify("(x-x)/x")), "0");
});

test("simplify folds a constant denominator into the surrounding term's coefficient", () => {
  // The motivating shape from the Bernoulli-ODE investigation: a constant
  // denominator used to be locked inside an opaque div atom, so the
  // surrounding 2 could never cancel it.
  assert.equal(Symbolic.toString(Symbolic.simplify("2*(x^2/2)")), "x^2");
  assert.equal(Symbolic.toString(Symbolic.simplify("3*(x/3)")), "x");
  assert.equal(Symbolic.toString(Symbolic.simplify("(2*x^2)/2")), "x^2");
  assert.equal(Symbolic.toString(Symbolic.simplify("(x*2)/2")), "x");
  assert.equal(Symbolic.toString(Symbolic.simplify("2*(sin(x)/2)")), "sin(x)");
  assert.equal(Symbolic.toString(Symbolic.simplify("6*(x/3)")), "2*x");
  assert.equal(Symbolic.toString(Symbolic.simplify("x/2 + x/2")), "x");
  // A leftover fractional coefficient with an integer reciprocal renders
  // back as a division, so already-conventional forms are stable...
  assert.equal(Symbolic.toString(Symbolic.simplify("2*(x/4)")), "x/2");
  assert.equal(Symbolic.toString(Symbolic.simplify("x^2/2")), "x^2/2");
  assert.equal(Symbolic.toString(Symbolic.simplify("-(x/2)")), "-(x/2)");
  // ...and one without an integer reciprocal stays a plain coefficient.
  assert.equal(Symbolic.toString(Symbolic.simplify("5*(x^2/2)")), "2.5*x^2");
});

test("integrate elementary forms (fundamental theorem check)", () => {
  // ∫ x^2 dx = x^3/3 ; derivative recovers x^2
  const F = Symbolic.integrate("x^2");
  assert.ok(Math.abs(Symbolic.evaluate(Symbolic.differentiate(F), { x: 2 }) - 4) < 1e-9);
  // ∫ cos(x) dx = sin(x)
  const G = Symbolic.integrate("cos(x)");
  assert.ok(Math.abs(Symbolic.evaluate(G, { x: Math.PI / 2 }) - 1) < 1e-9);
  // ∫ sin(2x) dx = -cos(2x)/2 ; linear-substitution
  const H = Symbolic.integrate("sin(2*x)");
  assert.ok(Math.abs(Symbolic.evaluate(Symbolic.differentiate(H), { x: 0.3 }) - Math.sin(0.6)) < 1e-9);
  // ∫ 1/x dx = ln|x| -- abs(), so the antiderivative is real for x < 0 too,
  // where the integrand 1/x is perfectly well-defined (issue #9)
  assert.equal(Symbolic.toString(Symbolic.integrate("1/x")), "ln(abs(x))");
  assert.ok(Math.abs(Symbolic.evaluate(Symbolic.integrate("1/x"), { x: -2 }) - Math.log(2)) < 1e-9);
});

test("integrate rejects non-elementary forms", () => {
  assert.throws(() => Symbolic.integrate("sin(x^2)"));
});

test("integrate via u-substitution: 2x*sin(x^2) -> -cos(x^2)", () => {
  const F = Symbolic.integrate("2*x*sin(x^2)");
  for (const x of [0.3, 1.1, -0.7]) {
    const d = Symbolic.evaluate(Symbolic.differentiate(F), { x });
    assert.ok(Math.abs(d - 2 * x * Math.sin(x * x)) < 1e-6);
  }
});

test("integrate via u-substitution: 3x^2*exp(x^3) -> exp(x^3)", () => {
  const F = Symbolic.integrate("3*x^2*exp(x^3)");
  for (const x of [0.2, 0.9, -0.5]) {
    const d = Symbolic.evaluate(Symbolic.differentiate(F), { x });
    assert.ok(Math.abs(d - 3 * x * x * Math.exp(x ** 3)) < 1e-6);
  }
});

test("u-substitution does not over-claim when no valid substitution exists", () => {
  // sin(x^2) alone (without the accompanying 2x factor) has no g(x) whose
  // derivative appears as a factor -- must still throw, not return a wrong answer.
  assert.throws(() => Symbolic.integrate("sin(x^2)"));
});

test("integrate covers ln/sqrt/tan/cot/sec/csc/sinh/cosh/tanh/asin/acos/atan of a linear argument", () => {
  const cases: [string, (x: number) => number][] = [
    ["ln(x)", Math.log],
    ["sqrt(x)", Math.sqrt],
    ["tan(x)", Math.tan],
    ["cot(x)", (x) => 1 / Math.tan(x)],
    ["sec(x)", (x) => 1 / Math.cos(x)],
    ["csc(x)", (x) => 1 / Math.sin(x)],
    ["sinh(x)", Math.sinh],
    ["cosh(x)", Math.cosh],
    ["tanh(x)", Math.tanh],
  ];
  for (const [src, f] of cases) {
    const F = Symbolic.integrate(src);
    for (const x of [0.3, 0.7, 1.4]) {
      const d = Symbolic.evaluate(Symbolic.differentiate(F), { x });
      assert.ok(Math.abs(d - f(x)) < 1e-6, `${src} at x=${x}: got ${d}, expected ${f(x)}`);
    }
  }
  const inverseTrig: [string, (x: number) => number][] = [
    ["asin(x)", Math.asin],
    ["acos(x)", Math.acos],
  ];
  for (const [src, f] of inverseTrig) {
    const F = Symbolic.integrate(src);
    for (const x of [-0.6, 0.2, 0.8]) {
      const d = Symbolic.evaluate(Symbolic.differentiate(F), { x });
      assert.ok(Math.abs(d - f(x)) < 1e-6, `${src} at x=${x}: got ${d}, expected ${f(x)}`);
    }
  }
  const Fatan = Symbolic.integrate("atan(x)");
  for (const x of [-2, 0.5, 3]) {
    const d = Symbolic.evaluate(Symbolic.differentiate(Fatan), { x });
    assert.ok(Math.abs(d - Math.atan(x)) < 1e-6);
  }
});

test("integrate 1/(x^2-1) via partial fractions (two distinct real roots)", () => {
  const F = Symbolic.integrate("1/(x^2-1)");
  for (const x of [2, 3, -2, -3, 5]) {
    const d = Symbolic.evaluate(Symbolic.differentiate(F), { x });
    assert.ok(Math.abs(d - 1 / (x * x - 1)) < 1e-6);
  }
  // matches the textbook closed form (1/2)ln|x-1| - (1/2)ln|x+1| in value too
  const definite = Symbolic.integrateDefinite("1/(x^2-1)", 3, 4);
  const expected = 0.5 * Math.log(3) - 0.5 * Math.log(5) - (0.5 * Math.log(2) - 0.5 * Math.log(4));
  assert.ok(Math.abs(definite - expected) < 1e-6);
});

test("integrate x/(x^2+1) via u-substitution on the whole denominator", () => {
  const F = Symbolic.integrate("x/(x^2+1)");
  for (const x of [0.5, 1.5, -2, 3]) {
    const d = Symbolic.evaluate(Symbolic.differentiate(F), { x });
    assert.ok(Math.abs(d - x / (x * x + 1)) < 1e-6);
  }
});

test("integrate c/x for a non-unit constant c", () => {
  assert.equal(Symbolic.toString(Symbolic.integrate("3/x")), "3*ln(abs(x))");
  assert.ok(Math.abs(Symbolic.evaluate(Symbolic.integrate("3/x"), { x: -2 }) - 3 * Math.log(2)) < 1e-9);
});

test("ln-based antiderivatives are real (not NaN) where the integrand is real but the ln argument is negative (issue #9)", () => {
  // Partial fractions BETWEEN the roots: x in (-1, 1) makes (x - 1) < 0, so a
  // naked ln returned NaN over the entire middle interval even though the
  // integrand 1/(x^2-1) is perfectly real there.
  const pf = Symbolic.integrate("1/(x^2-1)");
  for (const x of [-0.5, 0, 0.5, 2, -2]) {
    const d = Symbolic.evaluate(Symbolic.differentiate(pf), { x });
    assert.ok(Math.abs(d - 1 / (x * x - 1)) < 1e-6, `d/dx mismatch at x=${x}`);
    assert.ok(Number.isFinite(Symbolic.evaluate(pf, { x })), `antiderivative NaN at x=${x}`);
  }
  // tan/cot/sec/csc at arguments where the ln argument is negative but the
  // integrand itself is real -- each verified by differentiation round-trip.
  const cases: Array<[string, number, (x: number) => number]> = [
    ["tan(x)", 2, (x) => Math.tan(x)], // cos(2) < 0
    ["cot(x)", 4, (x) => 1 / Math.tan(x)], // sin(4) < 0
    ["sec(x)", 2.5, (x) => 1 / Math.cos(x)],
    ["csc(x)", 4, (x) => 1 / Math.sin(x)],
  ];
  for (const [expr, x, f] of cases) {
    const F = Symbolic.integrate(expr);
    assert.ok(Number.isFinite(Symbolic.evaluate(F, { x })), `${expr}: antiderivative NaN at x=${x}`);
    const d = Symbolic.evaluate(Symbolic.differentiate(F), { x });
    assert.ok(Math.abs(d - f(x)) < 1e-6, `${expr}: round-trip mismatch at x=${x}`);
  }
  // Deliberately NOT wrapped: the integrand ln(x) is itself undefined for
  // x <= 0, so its antiderivative legitimately shares that domain.
  assert.equal(Symbolic.toString(Symbolic.integrate("ln(x)")), "ln(x)*x - x");
});

test("integrateDefinite matches the closed-form antiderivative for elementary integrands", () => {
  // ∫[0,2] x^2 dx = 8/3
  assert.ok(Math.abs(Symbolic.integrateDefinite("x^2", 0, 2) - 8 / 3) < 1e-9);
});

test("integrateDefinite resolves a u-substitution integrand exactly rather than falling back numerically", () => {
  // ∫[0,1] 2x*sin(x^2) dx = 1 - cos(1)
  assert.ok(Math.abs(Symbolic.integrateDefinite("2*x*sin(x^2)", 0, 1) - (1 - Math.cos(1))) < 1e-9);
});

test("integrateDefinite falls back to numeric quadrature for non-elementary integrands", () => {
  // sin(x^2) alone is genuinely non-elementary; cross-check against Numerical directly
  const expected = Numerical.adaptiveSimpson((x) => Math.sin(x * x), 0, 1);
  assert.ok(Math.abs(Symbolic.integrateDefinite("sin(x^2)", 0, 1) - expected) < 1e-9);
});

test("integrateDefinite honors env for free constants, on both the symbolic and numeric-fallback paths", () => {
  assert.ok(Math.abs(Symbolic.integrateDefinite("k*x", 0, 2, "x", { k: 3 }) - 6) < 1e-9);
  const expected = Numerical.adaptiveSimpson((x) => Math.sin(2 * x * x), 0, 1);
  assert.ok(Math.abs(Symbolic.integrateDefinite("sin(k*x^2)", 0, 1, "x", { k: 2 }) - expected) < 1e-9);
});

test("integrateDefinite negates when lower > upper", () => {
  assert.ok(Math.abs(Symbolic.integrateDefinite("x^2", 2, 0) - -(8 / 3)) < 1e-9);
  const forward = Symbolic.integrateDefinite("sin(x^2)", 0, 1);
  const backward = Symbolic.integrateDefinite("sin(x^2)", 1, 0);
  assert.ok(Math.abs(backward + forward) < 1e-9);
});

test("integrateDefinite throws IntegrationSingularityError for a pole strictly inside the bounds", () => {
  assert.throws(() => Symbolic.integrateDefinite("1/x", -1, 1), IntegrationSingularityError);
  assert.throws(() => Symbolic.integrateDefinite("1/x^2", -1, 1), IntegrationSingularityError);
  assert.throws(() => Symbolic.integrateDefinite("1/(x-0.5)", 0, 1), IntegrationSingularityError);
});

test("integrateDefinite does not false-positive on a legitimate steep-but-bounded peak", () => {
  const expected = Numerical.adaptiveSimpson((x) => Math.exp(-100 * x * x), -2, 2);
  assert.ok(Math.abs(Symbolic.integrateDefinite("exp(-100*x^2)", -2, 2) - expected) < 1e-6);
});

test("integrateDefinite does not flag a singularity outside the integration bounds", () => {
  assert.ok(Math.abs(Symbolic.integrateDefinite("1/x", 1, 2) - Math.log(2)) < 1e-9);
});

test("solveSystem solves a 2x2 linear system", () => {
  const result = Symbolic.solveSystem(["2*x + y - 5", "x - y - 1"], ["x", "y"]);
  assert.ok(Math.abs(result.x - 2) < 1e-9);
  assert.ok(Math.abs(result.y - 1) < 1e-9);
});

test("solveSystem solves a 3x3 linear system", () => {
  const result = Symbolic.solveSystem(["x + y + z - 6", "2*x - y + z - 3", "x + 2*y - z - 2"], ["x", "y", "z"]);
  assert.ok(Math.abs(result.x - 1) < 1e-6);
  assert.ok(Math.abs(result.y - 2) < 1e-6);
  assert.ok(Math.abs(result.z - 3) < 1e-6);
});

test("solveSystem verifies every equation actually zeroes at the solution", () => {
  const eqs = ["3*x - 2*y - 4", "x + y - 7"];
  const result = Symbolic.solveSystem(eqs, ["x", "y"]);
  for (const eq of eqs) {
    assert.ok(Math.abs(Symbolic.evaluate(eq, result)) < 1e-6);
  }
});

test("solveSystem throws NonLinearSystemError for nonlinear equations", () => {
  assert.throws(() => Symbolic.solveSystem(["x*y - 1", "x + y - 2"], ["x", "y"]), NonLinearSystemError);
});

test("solveSystem throws SingularSystemError for a dependent/singular system", () => {
  assert.throws(() => Symbolic.solveSystem(["x + y - 1", "2*x + 2*y - 2"], ["x", "y"]), SingularSystemError);
});

test("solveSystem still judges a singular system by fixed thresholds, unlike rref (issue #236)", () => {
  assert.throws(() => Symbolic.solveSystem(["1e-20*x - 1", "2e-20*y - 1"], ["x", "y"]), SingularSystemError);
  assert.throws(() => Symbolic.solveSystem(["1e-13*x + y - 1", "y - 1"], ["x", "y"]), SingularSystemError);
  assert.deepEqual(Symbolic.solveSystem(["1e-8*x - 1", "1e8*y - 1"], ["x", "y"]), { x: 1e8, y: 1e-8 });
});

test("solveSystem rejects a non-square system", () => {
  assert.throws(() => Symbolic.solveSystem(["x + y - 1"], ["x", "y", "z"]));
});

test("sumSeries computes a finite partial sum", () => {
  // sum_{k=1}^{5} k^2 = 1+4+9+16+25 = 55
  assert.equal(Symbolic.sumSeries("n^2", 1, 5), 55);
});

test("sumSeries returns 0 for an empty range (from > to)", () => {
  assert.equal(Symbolic.sumSeries("n^2", 5, 1), 0);
});

test("sumSeries recognizes geometric series and matches a large finite partial sum", () => {
  // sum_{n=0}^infty 3*(0.5)^n = 3 / (1 - 0.5) = 6
  const closedForm = Symbolic.sumSeries("3*0.5^n", 0, Number.POSITIVE_INFINITY);
  assert.ok(Math.abs(closedForm - 6) < 1e-9);
  const partial = Symbolic.sumSeries("3*0.5^n", 0, 60);
  assert.ok(Math.abs(closedForm - partial) < 1e-12);
});

test("sumSeries geometric recognition handles shifted/scaled exponents", () => {
  // sum_{n=1}^infty (0.5)^(2n+1) = sum of a geometric series with ratio 0.25, first term 0.5^3=0.125
  // = 0.125 / (1 - 0.25) = 1/6
  const result = Symbolic.sumSeries("0.5^(2*n+1)", 1, Number.POSITIVE_INFINITY);
  assert.ok(Math.abs(result - 1 / 6) < 1e-9);
});

test("sumSeries falls back to numeric summation for a fast-converging non-geometric series", () => {
  // sum_{n=1}^infty n*(0.5)^n = 0.5/(1-0.5)^2 = 2 -- coeff "n" depends on the
  // variable so the geometric-closed-form matcher correctly declines this,
  // but it still converges fast (dominated by 0.5^n) so the numeric fallback
  // handles it accurately.
  const result = Symbolic.sumSeries("n*0.5^n", 1, Number.POSITIVE_INFINITY);
  assert.ok(Math.abs(result - 2) < 1e-6);
});

test("sumSeries throws SeriesDivergesError for a genuinely divergent series", () => {
  assert.throws(() => Symbolic.sumSeries("1/n", 1, Number.POSITIVE_INFINITY), SeriesDivergesError);
});

test("sumSeries confirms a slowly-decaying (polynomial-tail) convergent series via the integral-test tail estimate", () => {
  // Sum 1/n^2 genuinely converges to pi^2/6. The term-magnitude stopping
  // rule alone can't confirm this within the term budget (individual terms
  // shrink far slower than the tolerance requires) -- this is exactly what
  // estimateConvergentTail's doubling-interval integral test recovers.
  const result = Symbolic.sumSeries("1/n^2", 1, Number.POSITIVE_INFINITY);
  assert.ok(Math.abs(result - Math.PI ** 2 / 6) < 1e-8);
});

test("sum/product parse and evaluate a finite range", () => {
  // sum_{i=1}^{10} i^2 = 385
  assert.equal(Symbolic.evaluate("sum(i, 1, 10, i^2)"), 385);
  // product_{i=1}^{5} i = 5! = 120
  assert.equal(Symbolic.evaluate("product(i, 1, 5, i)"), 120);
});

test("sum as an Expr node delegates to sumSeries's geometric-closed-form/numeric-fallback logic for an infinite bound", () => {
  // sum_{k=0}^infty 0.5^k = 2, recognized via the same geometric closed form
  // Symbolic.sumSeries itself uses -- confirms the AST node is a thin
  // delegating wrapper, not a reimplementation. "to" is 1/0 (Infinity), not
  // a large finite number -- a large-but-finite bound would instead take
  // the finite-loop path and iterate that many times.
  const result = Symbolic.evaluate("sum(k, 0, 1/0, 0.5^k)");
  assert.ok(Math.abs(result - 2) < 1e-6, "infinite bound should match the geometric closed form");
});

test("product throws a clear error for an infinite bound (out of v1 scope)", () => {
  assert.throws(() => Symbolic.evaluate("product(i, 1, 1/0, i)"), /finite/);
});

test("differentiate sum is mechanical by linearity (differentiates the body, keeps bounds)", () => {
  // d/dx sum(i,1,3,i*x^2) = sum(i,1,3, 2*i*x) = 2x*(1+2+3) = 12x
  const d = Symbolic.differentiate("sum(i, 1, 3, i*x^2)", "x");
  assert.equal(Symbolic.evaluate(d, { x: 2 }), 24);
  assert.equal(Symbolic.evaluate(d, { x: 3 }), 36);
});

test("differentiate product via the logarithmic-derivative identity", () => {
  // product(i,1,3,i*x) = x * 2x * 3x = 6x^3, derivative = 18x^2. The
  // log-derivative construction won't simplify to that symbolic form, so
  // check numeric agreement at probe points instead.
  const d = Symbolic.differentiate("product(i, 1, 3, i*x)", "x");
  for (const x of [1, 2, 3, -1.5]) {
    assert.ok(Math.abs(Symbolic.evaluate(d, { x }) - 18 * x ** 2) < 1e-9);
  }
});

test("differentiate product is 0 when the body doesn't depend on the differentiation variable", () => {
  // product(i,1,4,i) = 4! = 24, constant in x -- each (dbody/dx)/body term
  // is 0/body = 0 as long as body is nonzero, so the sum -- and thus the
  // whole derivative -- is 0, with no NaN/division-by-zero artifact.
  const d = Symbolic.differentiate("product(i, 1, 4, i)", "x");
  assert.equal(Symbolic.evaluate(d, { x: 7 }), 0);
});

test("sum/product capture-avoidance: substituting the bound variable name is a no-op, substituting a free variable inside body works", () => {
  const expr = Symbolic.parse("sum(i, 1, 10, i*x)");
  // x -> 5: substitutes the free "x", must not touch the bound "i"
  const substX = Symbolic.evaluate(expr, { x: 5 });
  assert.equal(substX, ((10 * 11) / 2) * 5);
  // Structural check: differentiate w.r.t. x must still see the bound "i"
  // in the result's rendering (proving "i" was never substituted away by
  // an incorrect capture).
  const d = Symbolic.differentiate(expr, "x");
  assert.equal(Symbolic.toString(d), "sum(i, 1, 10, i)");
});

test("sum/product toLatex renders \\sum/\\prod with the bound variable, bounds, and body", () => {
  assert.equal(Symbolic.toLatex("sum(i, 1, 10, i^2)"), "\\sum_{i=1}^{10} i^{2}");
  assert.equal(Symbolic.toLatex("product(i, 1, 5, i)"), "\\prod_{i=1}^{5} i");
});

test("equal compares sum/product nodes structurally (variable, from, to, body)", () => {
  const a = Symbolic.simplify("sum(i, 1, 10, i^2)");
  const b = Symbolic.simplify("sum(i, 1, 10, i^2)");
  const differentBound = Symbolic.simplify("sum(i, 1, 11, i^2)");
  const differentVar = Symbolic.simplify("sum(j, 1, 10, j^2)");
  // simplify() runs equal() internally to detect its fixed point -- if two
  // syntactically-identical sum expressions didn't compare equal, simplify
  // would spin past its 30-iteration cap rather than converge; reaching a
  // stable, unchanged result here is itself the equal()-works assertion.
  assert.equal(Symbolic.toString(a), Symbolic.toString(b));
  assert.notEqual(Symbolic.toString(a), Symbolic.toString(differentBound));
  // A sum with a differently-named bound variable is structurally distinct
  // text (alpha-equivalence isn't attempted), but evaluates identically.
  assert.notEqual(Symbolic.toString(a), Symbolic.toString(differentVar));
  assert.equal(Symbolic.evaluate(a), Symbolic.evaluate(differentVar));
});

test("cmp evaluates to 1/0 boolean-as-number for all six operators", () => {
  assert.equal(evalAt("x<3", 1), 1);
  assert.equal(evalAt("x<3", 5), 0);
  assert.equal(evalAt("x<=3", 3), 1);
  assert.equal(evalAt("x<=3", 4), 0);
  assert.equal(evalAt("x>3", 5), 1);
  assert.equal(evalAt("x>3", 1), 0);
  assert.equal(evalAt("x>=3", 3), 1);
  assert.equal(evalAt("x>=3", 2), 0);
  assert.equal(evalAt("x==3", 3), 1);
  assert.equal(evalAt("x==3", 4), 0);
  assert.equal(evalAt("x!=3", 4), 1);
  assert.equal(evalAt("x!=3", 3), 0);
});

test("piecewise selects the first truthy branch, else otherwise", () => {
  const expr = "piecewise(x<0, -1, x==0, 0, 1)";
  assert.equal(evalAt(expr, -5), -1);
  assert.equal(evalAt(expr, 0), 0);
  assert.equal(evalAt(expr, 7), 1);
});

test("comparisons bind loosest in the parser", () => {
  // (x+1) < (2*x), not some other grouping
  assert.equal(evalAt("x + 1 < 2*x", 0), 0);
  assert.equal(evalAt("x + 1 < 2*x", 2), 1);
  // a parenthesized comparison can be used as an operand (boolean-as-number)
  assert.equal(evalAt("(x<3)*5", 1), 5);
  assert.equal(evalAt("(x<3)*5", 5), 0);
});

test("piecewise requires an odd argument count >= 3", () => {
  assert.throws(() => Symbolic.parse("piecewise(x<0, -1)"));
  assert.throws(() => Symbolic.parse("piecewise(x<0, -1, x>0, 1, 0, 5)"));
});

test("differentiate treats cmp as locally constant and piecewise branch-wise", () => {
  const d = Symbolic.differentiate("piecewise(x<0, x^2, x^3)");
  assert.equal(Symbolic.evaluate(d, { x: -2 }), -4); // 2x at x=-2
  assert.equal(Symbolic.evaluate(d, { x: 3 }), 27); // 3x^2 at x=3
});

test("simplify constant-folds cmp literals and recurses into piecewise branches", () => {
  assert.equal(Symbolic.toString(Symbolic.simplify("3<5")), "1");
  assert.equal(Symbolic.toString(Symbolic.simplify("3>5")), "0");
  // recurses into arithmetic inside each branch without crashing
  const simplified = Symbolic.simplify("piecewise(1<2, x+0, x*1)");
  assert.equal(Symbolic.evaluate(simplified, { x: 7 }), 7);
});

test("toLatex/fromLatex round-trip all six cmp operators", () => {
  const cases: Array<[string, string]> = [
    ["x<3", "<"],
    ["x<=3", "\\leq"],
    ["x>3", ">"],
    ["x>=3", "\\geq"],
    ["x==3", "="],
    ["x!=3", "\\neq"],
  ];
  for (const [expr, latexSymbol] of cases) {
    const latex = Symbolic.toLatex(expr);
    assert.ok(latex.includes(latexSymbol), `expected "${latex}" to include "${latexSymbol}"`);
    const roundTripped = Symbolic.fromLatex(latex);
    for (const x of [1, 3, 5]) {
      assert.equal(Symbolic.evaluate(roundTripped, { x }), Symbolic.evaluate(expr, { x }));
    }
  }
});

test("fromLatex accepts \\le/\\ge/\\ne short spellings as well as \\leq/\\geq/\\neq", () => {
  assert.equal(Symbolic.evaluate(Symbolic.fromLatex("x \\le 3"), { x: 3 }), 1);
  assert.equal(Symbolic.evaluate(Symbolic.fromLatex("x \\ge 3"), { x: 3 }), 1);
  assert.equal(Symbolic.evaluate(Symbolic.fromLatex("x \\ne 3"), { x: 3 }), 0);
  assert.equal(Symbolic.evaluate(Symbolic.fromLatex("x \\ne 3"), { x: 4 }), 1);
});

test("fromLatex round-trips bare LaTeX '=' as eq", () => {
  const parsed = Symbolic.fromLatex("x = 3");
  assert.equal(Symbolic.evaluate(parsed, { x: 3 }), 1);
  assert.equal(Symbolic.evaluate(parsed, { x: 4 }), 0);
});

test("toLatex/fromLatex round-trips piecewise via \\begin{cases}", () => {
  const expr = Symbolic.parse("piecewise(x<0, x^2, x^3)");
  const latex = Symbolic.toLatex(expr);
  assert.ok(latex.includes("\\begin{cases}"));
  assert.ok(latex.includes("\\text{otherwise}"));
  const roundTripped = Symbolic.fromLatex(latex);
  for (const x of [-2, 0, 3]) {
    assert.equal(Symbolic.evaluate(roundTripped, { x }), Symbolic.evaluate(expr, { x }));
  }
});

test("substitute/expand/collectLikeTerms recurse into cmp and piecewise", () => {
  const substituted = Symbolic.substitute("piecewise(x<0, x, -x)", "x", "y+1");
  assert.equal(Symbolic.evaluate(substituted, { y: -3 }), -2); // x=y+1=-2, x<0, so result=x=-2
  assert.equal(Symbolic.evaluate(substituted, { y: 3 }), -4); // x=y+1=4, x>=0, so result=-x=-4

  const expanded = Symbolic.expand("piecewise(x<0, (x+1)^2, x)");
  assert.equal(Symbolic.evaluate(expanded, { x: -2 }), 1); // (-2+1)^2 = 1

  const collected = Symbolic.simplify("piecewise(x<0, x+x, x)");
  assert.equal(Symbolic.evaluate(collected, { x: -3 }), -6); // x+x collected to 2x = -6
});

test("integrate treats cmp/piecewise not containing the integration variable as constant, and throws otherwise", () => {
  // no "x" anywhere in the piecewise -- treated as a constant multiplier
  const F = Symbolic.integrate("piecewise(k<0, 1, 2)", "x");
  assert.ok(Math.abs(Symbolic.evaluate(F, { x: 3, k: 5 }) - 6) < 1e-9); // 2*3
  assert.throws(() => Symbolic.integrate("x<3"));
});

test("taylor expansion of exp about 0", () => {
  // exp(x) ≈ 1 + x + x^2/2 + x^3/6 + x^4/24
  const t = Symbolic.taylor("exp(x)", "x", 0, 4);
  assert.ok(Math.abs(Symbolic.evaluate(t, { x: 1 }) - (1 + 1 + 0.5 + 1 / 6 + 1 / 24)) < 1e-12);
  void evalAt;
});

test("compile matches evaluate across expression shapes", () => {
  const cases: Array<[string, Record<string, number>]> = [
    ["2 + 3*4", {}],
    ["2^3^2", {}],
    ["sin(pi/2)", {}],
    ["x^2 + 1", { x: 3 }],
    ["sin(x^2) + 2*x - 1", { x: 1.7 }],
    ["-x / (y + 1)", { x: 4, y: 2 }],
    ["sqrt(x) + ln(x) + tan(x)", { x: 2.5 }],
  ];
  for (const [expr, env] of cases) {
    const compiled = Symbolic.compile(expr)(env);
    const evaluated = Symbolic.evaluate(expr, env);
    assert.ok(
      Math.abs(compiled - evaluated) < 1e-12 || (Number.isNaN(compiled) && Number.isNaN(evaluated)),
      `compile/evaluate mismatch for "${expr}": ${compiled} vs ${evaluated}`,
    );
  }
});

test("compile walks the AST once and can be reused across many envs", () => {
  const compiled = Symbolic.compile("x^2");
  assert.equal(compiled({ x: 3 }), 9);
  assert.equal(compiled({ x: 4 }), 16);
  assert.equal(compiled({ x: -2 }), 4);
});

test("differentiateSteps result matches differentiate", () => {
  const { result } = Symbolic.differentiateSteps("x^2 + 2*x + 1");
  assert.equal(Symbolic.toString(result), Symbolic.toString(Symbolic.differentiate("x^2 + 2*x + 1")));
});

test("differentiateSteps records one step per subexpression, innermost first", () => {
  const { steps } = Symbolic.differentiateSteps("x^2 + 3*x");
  const rules = steps.map((s) => s.rule);
  // x^2 and 3*x differentiate before the top-level sum combines them.
  assert.ok(rules.includes("Power Rule"));
  assert.ok(rules.includes("Product Rule"));
  assert.equal(rules[rules.length - 1], "Sum Rule");
});

test("differentiateSteps names the chain rule with the outer function", () => {
  const { steps } = Symbolic.differentiateSteps("sin(x^2)");
  const outer = steps[steps.length - 1];
  assert.equal(outer.rule, "Chain Rule (sin)");
  assert.equal(Symbolic.toString(outer.input), "sin(x^2)");
});

test("differentiateSteps on a bare constant/variable records a single leaf step", () => {
  const constSteps = Symbolic.differentiateSteps("5").steps;
  assert.equal(constSteps.length, 1);
  assert.equal(constSteps[0].rule, "Constant Rule");

  const varSteps = Symbolic.differentiateSteps("x").steps;
  assert.equal(varSteps.length, 1);
  assert.equal(varSteps[0].rule, "Variable Rule");
});

test("differentiate inverse trig and hyperbolic functions", () => {
  const cases: Array<[string, (x: number) => number]> = [
    ["asin(x)", (x) => 1 / Math.sqrt(1 - x * x)],
    ["acos(x)", (x) => -1 / Math.sqrt(1 - x * x)],
    ["atan(x)", (x) => 1 / (1 + x * x)],
    ["sinh(x)", (x) => Math.cosh(x)],
    ["cosh(x)", (x) => Math.sinh(x)],
    ["tanh(x)", (x) => 1 / Math.cosh(x) ** 2],
  ];
  for (const [expr, expected] of cases) {
    const d = Symbolic.differentiate(expr);
    assert.ok(Math.abs(Symbolic.evaluate(d, { x: 0.4 }) - expected(0.4)) < 1e-9, expr);
  }
});

test("evaluate and compile agree on the new elementary functions", () => {
  for (const expr of ["asin(x)", "acos(x)", "atan(x)", "sinh(x)", "cosh(x)", "tanh(x)"]) {
    const evaluated = Symbolic.evaluate(expr, { x: 0.3 });
    const compiled = Symbolic.compile(expr)({ x: 0.3 });
    assert.ok(Math.abs(evaluated - compiled) < 1e-12, expr);
  }
});

test("parses arcsin/arccos/arctan/arcsinh/arccosh/arctanh as aliases", () => {
  for (const [alias, canonical] of [
    ["arcsin", "asin"],
    ["arccos", "acos"],
    ["arctan", "atan"],
    ["arcsinh", "asinh"],
    ["arccosh", "acosh"],
    ["arctanh", "atanh"],
  ] as const) {
    assert.equal(
      Symbolic.toString(Symbolic.parse(`${alias}(x)`)),
      Symbolic.toString(Symbolic.parse(`${canonical}(x)`)),
    );
  }
});

test("evaluates reciprocal-trig and reciprocal/inverse-hyperbolic functions", () => {
  const cases: Array<[string, (x: number) => number]> = [
    ["cot(x)", (x) => 1 / Math.tan(x)],
    ["sec(x)", (x) => 1 / Math.cos(x)],
    ["csc(x)", (x) => 1 / Math.sin(x)],
    ["asinh(x)", (x) => Math.asinh(x)],
    ["acosh(x)", (x) => Math.acosh(x)],
    ["atanh(x)", (x) => Math.atanh(x)],
    ["coth(x)", (x) => 1 / Math.tanh(x)],
    ["sech(x)", (x) => 1 / Math.cosh(x)],
    ["csch(x)", (x) => 1 / Math.sinh(x)],
  ];
  for (const [expr, fn] of cases) {
    const x = expr === "acosh(x)" ? 2 : 0.7;
    assert.ok(Math.abs(evalAt(expr, x) - fn(x)) < 1e-9, expr);
    assert.ok(Math.abs(Symbolic.compile(expr)({ x }) - fn(x)) < 1e-9, `compile ${expr}`);
  }
});

test("differentiate reciprocal-trig and reciprocal/inverse-hyperbolic functions", () => {
  const cases: Array<[string, (x: number) => number]> = [
    ["cot(x)", (x) => -1 / Math.sin(x) ** 2],
    ["sec(x)", (x) => (1 / Math.cos(x)) * Math.tan(x)],
    ["csc(x)", (x) => -(1 / Math.sin(x)) * (1 / Math.tan(x))],
    ["asinh(x)", (x) => 1 / Math.sqrt(x * x + 1)],
    ["acosh(x)", (x) => 1 / Math.sqrt(x * x - 1)],
    ["atanh(x)", (x) => 1 / (1 - x * x)],
    ["coth(x)", (x) => -1 / Math.sinh(x) ** 2],
    ["sech(x)", (x) => -(1 / Math.cosh(x)) * Math.tanh(x)],
    ["csch(x)", (x) => -(1 / Math.sinh(x)) * (1 / Math.tanh(x))],
  ];
  for (const [expr, expected] of cases) {
    const x = expr === "acosh(x)" ? 2 : 0.4;
    const d = Symbolic.differentiate(expr);
    assert.ok(Math.abs(Symbolic.evaluate(d, { x }) - expected(x)) < 1e-9, expr);
  }
});

test("evaluates and differentiates inverse-reciprocal-trig/hyperbolic functions", () => {
  const cases: Array<[string, (x: number) => number, (x: number) => number]> = [
    ["acot(x)", (x) => Math.PI / 2 - Math.atan(x), (x) => -1 / (1 + x * x)],
    ["asec(x)", (x) => Math.acos(1 / x), (x) => 1 / (Math.abs(x) * Math.sqrt(x * x - 1))],
    ["acsc(x)", (x) => Math.asin(1 / x), (x) => -1 / (Math.abs(x) * Math.sqrt(x * x - 1))],
    ["acoth(x)", (x) => Math.atanh(1 / x), (x) => 1 / (1 - x * x)],
    ["asech(x)", (x) => Math.acosh(1 / x), (x) => -1 / (x * Math.sqrt(1 - x * x))],
    ["acsch(x)", (x) => Math.asinh(1 / x), (x) => -1 / (Math.abs(x) * Math.sqrt(1 + x * x))],
  ];
  for (const [expr, fn, dfn] of cases) {
    const x = expr === "asech(x)" ? 0.5 : 2;
    assert.ok(Math.abs(evalAt(expr, x) - fn(x)) < 1e-9, expr);
    assert.ok(Math.abs(Symbolic.compile(expr)({ x }) - fn(x)) < 1e-9, `compile ${expr}`);
    const d = Symbolic.differentiate(expr);
    assert.ok(Math.abs(Symbolic.evaluate(d, { x }) - dfn(x)) < 1e-9, `d/dx ${expr}`);
  }
});

test("evaluates and differentiates abs/log10/log2/cbrt/floor/ceil/round/sign", () => {
  assert.equal(evalAt("abs(x)", -3), 3);
  assert.equal(Symbolic.evaluate(Symbolic.differentiate("abs(x)"), { x: -3 }), -1);
  assert.equal(Symbolic.evaluate(Symbolic.differentiate("abs(x)"), { x: 3 }), 1);

  assert.ok(Math.abs(evalAt("log10(x)", 1000) - 3) < 1e-9);
  assert.ok(Math.abs(Symbolic.evaluate(Symbolic.differentiate("log10(x)"), { x: 2 }) - 1 / (2 * Math.LN10)) < 1e-9);

  assert.ok(Math.abs(evalAt("log2(x)", 8) - 3) < 1e-9);
  assert.ok(Math.abs(Symbolic.evaluate(Symbolic.differentiate("log2(x)"), { x: 2 }) - 1 / (2 * Math.LN2)) < 1e-9);

  assert.equal(evalAt("cbrt(x)", -8), -2);
  assert.ok(Math.abs(Symbolic.evaluate(Symbolic.differentiate("cbrt(x)"), { x: 8 }) - 1 / (3 * 8 ** (2 / 3))) < 1e-6);

  for (const [name, fn] of [
    ["floor", Math.floor],
    ["ceil", Math.ceil],
    ["round", Math.round],
    ["sign", Math.sign],
  ] as const) {
    assert.equal(evalAt(`${name}(x)`, 2.6), fn(2.6));
    assert.equal(Symbolic.evaluate(Symbolic.differentiate(`${name}(x)`), { x: 2.6 }), 0);
  }
});

test("evaluates and differentiates trunc/expm1/log1p/sigmoid/erf/relu", () => {
  assert.equal(evalAt("trunc(x)", -2.7), Math.trunc(-2.7));
  assert.equal(Symbolic.evaluate(Symbolic.differentiate("trunc(x)"), { x: 2.6 }), 0);

  assert.ok(Math.abs(evalAt("expm1(x)", 1) - Math.expm1(1)) < 1e-12);
  assert.ok(Math.abs(Symbolic.evaluate(Symbolic.differentiate("expm1(x)"), { x: 0.4 }) - Math.exp(0.4)) < 1e-9);

  assert.ok(Math.abs(evalAt("log1p(x)", 1) - Math.log1p(1)) < 1e-12);
  assert.ok(Math.abs(Symbolic.evaluate(Symbolic.differentiate("log1p(x)"), { x: 0.4 }) - 1 / 1.4) < 1e-9);

  const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
  assert.ok(Math.abs(evalAt("sigmoid(x)", 0) - 0.5) < 1e-12);
  assert.ok(
    Math.abs(Symbolic.evaluate(Symbolic.differentiate("sigmoid(x)"), { x: 0.4 }) - sigmoid(0.4) * (1 - sigmoid(0.4))) <
      1e-9,
  );
  assert.equal(
    JSON.stringify(Symbolic.parse("logistic(x)")),
    JSON.stringify(Symbolic.parse("sigmoid(x)")),
    "logistic is an alias for sigmoid",
  );

  assert.ok(Math.abs(evalAt("erf(x)", 1) - 0.8427007929497149) < 1e-6);
  assert.ok(
    Math.abs(
      Symbolic.evaluate(Symbolic.differentiate("erf(x)"), { x: 0.4 }) - (2 / Math.sqrt(Math.PI)) * Math.exp(-0.16),
    ) < 1e-9,
  );

  assert.equal(evalAt("relu(x)", -3), 0);
  assert.equal(evalAt("relu(x)", 3), 3);
  assert.equal(Symbolic.evaluate(Symbolic.differentiate("relu(x)"), { x: 3.2 }), 1);
  assert.equal(Symbolic.evaluate(Symbolic.differentiate("relu(x)"), { x: -3.2 }), 0);
});

test("toLatex/fromLatex round-trip abs/floor/ceil/log10/log2/cbrt and the new operatorname functions", () => {
  const barFloorCeilLog = [
    ["abs(x)", "\\left|x\\right|"],
    ["floor(x)", "\\left\\lfloor x\\right\\rfloor"],
    ["ceil(x)", "\\left\\lceil x\\right\\rceil"],
    ["log10(x)", "\\log_{10}\\left(x\\right)"],
    ["log2(x)", "\\log_{2}\\left(x\\right)"],
    ["cbrt(x)", "\\sqrt[3]{x}"],
  ];
  for (const [expr, expectedLatex] of barFloorCeilLog) {
    const latex = Symbolic.toLatex(expr);
    assert.equal(latex, expectedLatex, expr);
    assert.equal(JSON.stringify(Symbolic.fromLatex(latex)), JSON.stringify(Symbolic.parse(expr)), `round-trip ${expr}`);
  }

  for (const name of [
    "acot",
    "asec",
    "acsc",
    "acoth",
    "asech",
    "acsch",
    "round",
    "sign",
    "trunc",
    "expm1",
    "log1p",
    "sigmoid",
    "erf",
    "relu",
  ]) {
    const expr = `${name}(x)`;
    const latex = Symbolic.toLatex(expr);
    assert.ok(latex.startsWith("\\operatorname{"), `${expr} -> ${latex}`);
    assert.equal(JSON.stringify(Symbolic.fromLatex(latex)), JSON.stringify(Symbolic.parse(expr)), `round-trip ${expr}`);
  }
});

test("evaluates atan2/hypot/min/max/gcd/lcm, including N-ary folding for hypot/min/max/gcd/lcm", () => {
  assert.ok(Math.abs(Symbolic.evaluate("atan2(1,1)") - Math.atan2(1, 1)) < 1e-12);
  assert.ok(Math.abs(Symbolic.evaluate("atan2(-1,1)") - Math.atan2(-1, 1)) < 1e-12);
  assert.equal(Symbolic.evaluate("hypot(3,4)"), 5);
  assert.equal(Symbolic.evaluate("hypot(3,4,12)"), 13);
  assert.equal(Symbolic.evaluate("min(3,7)"), 3);
  assert.equal(Symbolic.evaluate("min(3,7,-2,5)"), -2);
  assert.equal(Symbolic.evaluate("max(3,7)"), 7);
  assert.equal(Symbolic.evaluate("max(3,7,-2,5)"), 7);
  assert.equal(Symbolic.evaluate("gcd(12,18)"), 6);
  assert.equal(Symbolic.evaluate("gcd(12,18,30)"), 6);
  assert.equal(Symbolic.evaluate("lcm(4,6)"), 12);
  assert.equal(Symbolic.evaluate("lcm(4,6,10)"), 60);

  assert.equal(
    JSON.stringify(Symbolic.parse("min(a,b,c,d)")),
    JSON.stringify(Symbolic.parse("min(min(min(a,b),c),d)")),
    "N-ary min folds pairwise, left to right",
  );
});

test("log(base, x) and clamp(x, lo, hi) desugar at parse time", () => {
  assert.equal(Symbolic.evaluate("log(2,8)"), 3);
  assert.equal(Symbolic.evaluate("log(10,100)"), 2);
  assert.equal(Symbolic.evaluate("clamp(5,0,10)"), 5);
  assert.equal(Symbolic.evaluate("clamp(-5,0,10)"), 0);
  assert.equal(Symbolic.evaluate("clamp(15,0,10)"), 10);
  assert.throws(() => Symbolic.parse("log(x)"), "log requires exactly 2 arguments");
  assert.throws(() => Symbolic.parse("clamp(x,0)"), "clamp requires exactly 3 arguments");
});

test("atan2 requires exactly 2 arguments; hypot/min/max/gcd/lcm require at least 2", () => {
  assert.throws(() => Symbolic.parse("atan2(x)"));
  assert.throws(() => Symbolic.parse("atan2(x,y,z)"));
  for (const name of ["hypot", "min", "max", "gcd", "lcm"]) {
    assert.throws(() => Symbolic.parse(`${name}(x)`), `${name} requires >= 2 arguments`);
  }
});

test("differentiates atan2/hypot/min/max via the multivariate chain rule; gcd/lcm are 0", () => {
  const numDeriv = (f: (x: number) => number, x0: number, h = 1e-6) => (f(x0 + h) - f(x0 - h)) / (2 * h);

  for (const [expr, at] of [
    ["atan2(x,3)", 2],
    ["atan2(3,x)", 2],
    ["hypot(x,4)", 3],
    ["min(x,5)", 2],
    ["min(x,5)", 8],
    ["max(x,5)", 2],
    ["max(x,5)", 8],
  ] as const) {
    const symbolic = Symbolic.evaluate(Symbolic.differentiate(expr), { x: at });
    const numeric = numDeriv((x) => Symbolic.evaluate(expr, { x }), at);
    assert.ok(Math.abs(symbolic - numeric) < 1e-4, `d/dx ${expr} at x=${at}: ${symbolic} vs ${numeric}`);
  }

  assert.equal(Symbolic.evaluate(Symbolic.differentiate("gcd(x,6)"), { x: 10 }), 0);
  assert.equal(Symbolic.evaluate(Symbolic.differentiate("lcm(x,6)"), { x: 10 }), 0);
});

test("simplify constant-folds call2 nodes; substitute/expand recurse into them", () => {
  assert.equal(
    Symbolic.toString(Symbolic.simplify("min(3,7) + max(2,9) + gcd(12,18) + lcm(4,6) + hypot(3,4)")),
    `${3 + 9 + 6 + 12 + 5}`,
  );
  assert.equal(Symbolic.toString(Symbolic.substitute("hypot(x,y)", "x", "3")), "hypot(3, y)");
  assert.equal(
    Symbolic.toString(Symbolic.expand("hypot((x+1),y)")),
    Symbolic.toString(Symbolic.parse("hypot(x + 1, y)")),
  );
});

test("toLatex/fromLatex round-trip atan2/hypot/min/max/gcd/lcm", () => {
  const expectedLatex: [string, string][] = [
    ["atan2(x,y)", "\\operatorname{atan2}\\left(x, y\\right)"],
    ["hypot(x,y)", "\\operatorname{hypot}\\left(x, y\\right)"],
    ["min(x,y)", "\\min\\left(x, y\\right)"],
    ["max(x,y)", "\\max\\left(x, y\\right)"],
    ["gcd(x,y)", "\\gcd\\left(x, y\\right)"],
    ["lcm(x,y)", "\\operatorname{lcm}\\left(x, y\\right)"],
  ];
  for (const [expr, latex] of expectedLatex) {
    assert.equal(Symbolic.toLatex(expr), latex, expr);
    assert.equal(JSON.stringify(Symbolic.fromLatex(latex)), JSON.stringify(Symbolic.parse(expr)), `round-trip ${expr}`);
  }
});

test("integrate by parts", () => {
  // ∫ x sin(x) dx = sin(x) - x cos(x)
  const F = Symbolic.integrate("x*sin(x)");
  const check1 = (x: number) => Math.sin(x) - x * Math.cos(x);
  assert.ok(
    Math.abs(Symbolic.evaluate(F, { x: 1.2 }) - Symbolic.evaluate(F, { x: 0 }) - (check1(1.2) - check1(0))) < 1e-9,
  );
  assert.ok(Math.abs(Symbolic.evaluate(Symbolic.differentiate(F), { x: 0.7 }) - 0.7 * Math.sin(0.7)) < 1e-9);

  // ∫ x^2 exp(x) dx ; derivative recovers x^2 exp(x)
  const G = Symbolic.integrate("x^2*exp(x)");
  assert.ok(Math.abs(Symbolic.evaluate(Symbolic.differentiate(G), { x: 1.1 }) - 1.1 ** 2 * Math.exp(1.1)) < 1e-8);
});

test("integrate arctan/arcsin forms", () => {
  // ∫ 1/(1+x^2) dx = atan(x)
  const F = Symbolic.integrate("1/(1+x^2)");
  assert.ok(Math.abs(Symbolic.evaluate(Symbolic.differentiate(F), { x: 0.5 }) - 1 / (1 + 0.25)) < 1e-9);

  // ∫ 1/sqrt(1-x^2) dx = asin(x)
  const G = Symbolic.integrate("1/sqrt(1-x^2)");
  assert.ok(Math.abs(Symbolic.evaluate(Symbolic.differentiate(G), { x: 0.3 }) - 1 / Math.sqrt(1 - 0.09)) < 1e-9);
});

test("substitute replaces a variable with an expression", () => {
  const result = Symbolic.substitute("x^2 + 1", "x", "y+1");
  assert.equal(Symbolic.evaluate(result, { y: 2 }), Symbolic.evaluate("x^2 + 1", { x: 3 }));
});

test("expand distributes products over sums", () => {
  assert.equal(Symbolic.toString(Symbolic.expand("(x+1)^2")), "x^2 + 2*x + 1");
  assert.equal(Symbolic.toString(Symbolic.expand("(x-1)*(x+1)")), "x^2 - 1");
});

test("simplify collects like terms", () => {
  assert.equal(Symbolic.toString(Symbolic.simplify("x + x")), "2*x");
  assert.equal(Symbolic.toString(Symbolic.simplify("x*x")), "x^2");
  assert.equal(Symbolic.toString(Symbolic.simplify("a*b + b*a")), "2*(a*b)");
  assert.equal(Symbolic.toString(Symbolic.simplify("2*x - x")), "x");
  assert.equal(Symbolic.toString(Symbolic.simplify("x + 2*x + 3")), "3*x + 3");
});

test("solve finds real roots of linear, quadratic, and higher-degree polynomials", () => {
  const rootsOf = (expr: string) =>
    Symbolic.solve(expr)
      .map((e) => Symbolic.evaluate(e))
      .sort((a, b) => a - b);
  assert.deepEqual(rootsOf("x - 3"), [3]);
  assert.deepEqual(rootsOf("x^2 - 5*x + 6"), [2, 3]);
  assert.deepEqual(rootsOf("x^3 - 6*x^2 + 11*x - 6"), [1, 2, 3]);
  // no real roots
  assert.deepEqual(Symbolic.solve("x^2 + 1"), []);
});

test("solve verifies every root actually zeroes the polynomial", () => {
  for (const expr of ["x^2 - 2*x - 3", "2*x^2 - 3*x - 2", "x^3 - 6*x^2 + 11*x - 6"]) {
    for (const root of Symbolic.solve(expr)) {
      const value = Symbolic.evaluate(expr, { x: Symbolic.evaluate(root) });
      assert.ok(Math.abs(value) < 1e-6, `${expr} at root ${Symbolic.toString(root)}`);
    }
  }
});

test("solve rejects non-polynomial expressions", () => {
  assert.throws(() => Symbolic.solve("sin(x)"));
});

// -- issue #52: rational-root search must handle a zero constant term -----
// The degree >= 3 path finds roots via the rational root theorem (candidate
// roots = divisors of the constant term over divisors of the leading
// coefficient). A zero constant term is the degenerate case for that search
// -- "divisors of 0" -- and previously wasn't special-cased, so `x = 0`
// (which trivially is a root whenever the constant term is zero) was never
// tried as a candidate and the search failed outright.
test("solve finds x=0 as a root of degree>=3 polynomials with a zero constant term (issue #52)", () => {
  const rootsOf = (expr: string) =>
    Symbolic.solve(expr)
      .map((e) => Symbolic.evaluate(e))
      .sort((a, b) => a - b);

  // Exact repro cases from the issue: x*(x+3)*(x-2), etc.
  assert.deepEqual(rootsOf("x^3 + x^2 - 6*x"), [-3, 0, 2]);
  assert.deepEqual(rootsOf("x^3 - 4*x"), [-2, 0, 2]);
  assert.deepEqual(rootsOf("x^3 - 9*x"), [-3, 0, 3]);
  assert.deepEqual(rootsOf("x^3 + 7*x^2 + 12*x"), [-4, -3, 0]);

  // Degree 4 and 5, single zero root.
  assert.deepEqual(rootsOf("x^4 - 2*x^3 - 3*x^2"), [-1, 0, 0, 3]); // x^2*(x+1)*(x-3): 0 has multiplicity 2
  assert.deepEqual(rootsOf("x^5 - 5*x^3 + 4*x"), [-2, -1, 0, 1, 2]); // x*(x^2-1)*(x^2-4)

  // 0 as a root with multiplicity > 1 (graphculator#254's excluded case,
  // generalized): x^2*(x-3)*(x+2) has a double root at 0.
  assert.deepEqual(rootsOf("x^4 - x^3 - 6*x^2"), [-2, 0, 0, 3]);
  // Triple root at 0: x^3*(x-5).
  assert.deepEqual(rootsOf("x^4 - 5*x^3"), [0, 0, 0, 5]);

  // Regression: degree 3/4/5 polynomials WITHOUT 0 as a root must still work.
  assert.deepEqual(rootsOf("x^3 - 6*x^2 + 11*x - 6"), [1, 2, 3]);
  assert.deepEqual(rootsOf("x^4 - 5*x^3 + 5*x^2 + 5*x - 6"), [-1, 1, 2, 3]);
  assert.deepEqual(rootsOf("x^5 - 15*x^4 + 85*x^3 - 225*x^2 + 274*x - 120"), [1, 2, 3, 4, 5]);

  // Stress test similar to the one that surfaced the bug: many random
  // degree 3-5 polynomials built from known integer roots that ALWAYS
  // include 0, verifying none of them throw and all roots come back exact.
  let seed = 52;
  const rand = () => {
    // Deterministic PRNG so the test is reproducible.
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (let i = 0; i < 1000; i++) {
    const degree = 3 + (i % 3); // 3, 4, or 5
    const nonZeroRoots = new Set<number>();
    while (nonZeroRoots.size < degree - 1) {
      const r = Math.floor(rand() * 13) - 6; // -6..6
      if (r !== 0) nonZeroRoots.add(r);
    }
    const roots = [0, ...nonZeroRoots];
    const expr = roots.map((r) => (r === 0 ? "x" : `(x-(${r}))`)).join("*");
    let result: number[] = [];
    assert.doesNotThrow(() => {
      result = rootsOf(expr);
    }, `solve threw on ${expr}`);
    assert.deepEqual(
      result,
      [...roots].sort((a, b) => a - b),
      `wrong roots for ${expr}`,
    );
  }
});

test("solve distinguishes identically-zero (infinite solutions) from genuinely unsolvable ([])", () => {
  // "0 = 0" is true for every x -- infinitely many solutions, not zero.
  // This must NOT be conflated with the [] that x^2+1 legitimately returns
  // (verified no real root exists).
  assert.throws(() => Symbolic.solve("0"), InfiniteSolutionsError);
  // Anything that simplifies to identically zero, not just the literal "0".
  assert.throws(() => Symbolic.solve("x - x"), InfiniteSolutionsError);
  assert.throws(() => Symbolic.solve("0*x"), InfiniteSolutionsError);
  // An algebraic identity that only simplifies to identically-zero (not
  // literally typed as "0") -- the case from issue #42.
  assert.throws(() => Symbolic.solve("(x+1)^2 - x^2 - 2*x - 1"), InfiniteSolutionsError);

  // Contrast: a nonzero constant ("5 = 0") has no solution at all -- still [].
  assert.deepEqual(Symbolic.solve("5"), []);
  // Contrast: genuinely no real root (complex roots only) -- still [].
  assert.deepEqual(Symbolic.solve("x^2 + 1"), []);
});

test("factor extracts linear factors and common terms", () => {
  const productAt = (expr: string, x: number) => Symbolic.evaluate(expr, { x });
  for (const expr of ["x^2 - 1", "x^2 - 5*x + 6", "2*x^2 + 4*x", "x^3 - 6*x^2 + 11*x - 6"]) {
    const factored = Symbolic.factor(expr);
    for (const x of [0.3, 1.7, -2.2]) {
      assert.ok(Math.abs(productAt(Symbolic.toString(factored), x) - productAt(expr, x)) < 1e-8, expr);
    }
  }
});

test("factor returns the simplified expression unchanged when not a polynomial", () => {
  assert.equal(Symbolic.toString(Symbolic.factor("sin(x)")), "sin(x)");
});

test("limit evaluates removable discontinuities via L'Hopital's rule", () => {
  assert.ok(Math.abs(Symbolic.limit("sin(x)/x", "x", 0) - 1) < 1e-6);
  assert.ok(Math.abs(Symbolic.limit("(x^2-1)/(x-1)", "x", 1) - 2) < 1e-6);
});

test("limit respects one-sided direction", () => {
  assert.ok(Symbolic.limit("1/x", "x", 0, "right") > 0);
  assert.ok(Symbolic.limit("1/x", "x", 0, "left") < 0);
});

test("limit at infinity resolves rational-function limits requiring multiple L'Hopital rounds without blowing up", () => {
  // Regression test: limitAt used to grow the expression tree without bound
  // across successive L'Hopital differentiations (no simplify() between
  // rounds), causing an OOM crash on any limit-at-infinity needing more than
  // ~2 rounds. Fixed by simplifying df/dg before each recursive step.
  assert.ok(Math.abs(Symbolic.limit("(x^2+1)/(2*x^2-3)", "x", Number.POSITIVE_INFINITY) - 0.5) < 1e-6);
  assert.ok(Math.abs(Symbolic.limit("1/x", "x", Number.POSITIVE_INFINITY)) < 1e-6);
  assert.ok(Math.abs(Symbolic.limit("exp(-x)", "x", Number.POSITIVE_INFINITY)) < 1e-6);
});

test("toLatex renders fractions, radicals, and named functions", () => {
  assert.equal(Symbolic.toLatex("x^2/2"), "\\frac{x^{2}}{2}");
  assert.equal(Symbolic.toLatex("sqrt(x+1)"), "\\sqrt{x + 1}");
  assert.equal(Symbolic.toLatex("sin(x)/cos(x)"), "\\frac{\\sin\\left(x\\right)}{\\cos\\left(x\\right)}");
});

test("fromLatex round-trips everything toLatex produces", () => {
  for (const src of [
    "x^2/2",
    "sqrt(x+1)",
    "sin(x)/cos(x)",
    "a*b + c",
    "x^2 - 5*x + 6",
    "sinh(x) + cosh(x)",
    "cot(x) + sec(x) + csc(x)",
    "sech(x) + csch(x) + coth(x)",
    "asinh(x) + acosh(x) + atanh(x)",
  ]) {
    const roundTripped = Symbolic.toString(Symbolic.fromLatex(Symbolic.toLatex(src)));
    assert.equal(roundTripped, Symbolic.toString(Symbolic.parse(src)));
  }
});

test("toLatex/fromLatex use \\operatorname for functions with no standard LaTeX command", () => {
  assert.equal(Symbolic.toLatex("sech(x)"), "\\operatorname{sech}\\left(x\\right)");
  assert.equal(Symbolic.toLatex("csch(x)"), "\\operatorname{csch}\\left(x\\right)");
  assert.equal(Symbolic.toLatex("asinh(x)"), "\\operatorname{arcsinh}\\left(x\\right)");
  assert.equal(Symbolic.toLatex("acosh(x)"), "\\operatorname{arccosh}\\left(x\\right)");
  assert.equal(Symbolic.toLatex("atanh(x)"), "\\operatorname{arctanh}\\left(x\\right)");
  assert.equal(Symbolic.toString(Symbolic.fromLatex("\\operatorname{sech}(x)")), "sech(x)");
  assert.throws(() => Symbolic.fromLatex("\\operatorname{bogus}(x)"));
});

test("fromLatex parses fractions, radicals, and named function commands", () => {
  assert.equal(Symbolic.toString(Symbolic.fromLatex("\\frac{a}{b}")), "a/b");
  assert.equal(Symbolic.toString(Symbolic.fromLatex("\\sqrt{x+1}")), "sqrt(x + 1)");
  assert.equal(Symbolic.toString(Symbolic.fromLatex("\\sin\\left(x\\right)")), "sin(x)");
  assert.equal(Symbolic.toString(Symbolic.fromLatex("\\arcsin(x)")), "asin(x)");
  assert.equal(Symbolic.evaluate(Symbolic.fromLatex("\\sqrt[3]{x}"), { x: 8 }), 2);
});

test("fromLatex handles \\cdot/\\times, \\pi, braced exponents, and subscripts", () => {
  assert.equal(Symbolic.toString(Symbolic.fromLatex("2 \\cdot x + 3 \\times y")), "2*x + 3*y");
  assert.equal(Symbolic.evaluate(Symbolic.fromLatex("\\pi \\cdot x"), { x: 1 }), Math.PI);
  assert.equal(Symbolic.evaluate(Symbolic.fromLatex("\\frac{x^{2}}{2}"), { x: 4 }), 8);
  assert.equal(Symbolic.toString(Symbolic.fromLatex("x^{2} + y_{1}")), "x^2 + y_1");
});

test("fromLatex throws on constructs with no Expr equivalent", () => {
  assert.throws(() => Symbolic.fromLatex("\\int_0^1 x\\,dx"));
  assert.throws(() => Symbolic.fromLatex("\\sum_{i=1}^n i"));
});

test("fromLatex parses bar notation, floor/ceil, and log with subscript base", () => {
  assert.equal(Symbolic.toString(Symbolic.fromLatex("\\left|x\\right|")), "abs(x)");
  assert.equal(Symbolic.evaluate(Symbolic.fromLatex("\\left|x\\right|"), { x: -3 }), 3);
  assert.equal(Symbolic.toString(Symbolic.fromLatex("\\left\\lfloor x\\right\\rfloor")), "floor(x)");
  assert.equal(Symbolic.toString(Symbolic.fromLatex("\\left\\lceil x\\right\\rceil")), "ceil(x)");
  assert.equal(Symbolic.evaluate(Symbolic.fromLatex("\\log_{2}(x)"), { x: 8 }), 3);
  assert.equal(Symbolic.evaluate(Symbolic.fromLatex("\\log(x)"), { x: 100 }), 2);
});

test("evaluateExact evaluates a plain fraction exactly", () => {
  assert.equal(Symbolic.evaluateExact("1/3").toString(), "1/3");
});

test("evaluateExact evaluates an expression with a bound exact variable", () => {
  assert.equal(Symbolic.evaluateExact("x+1/2", { x: new Rational(1n, 2n) }).toString(), "1");
});

test("evaluateExact evaluates integer powers exactly", () => {
  assert.equal(Symbolic.evaluateExact("(1/2)^3").toString(), "1/8");
});

test("evaluateExact evaluates negation exactly", () => {
  assert.equal(Symbolic.evaluateExact("-1/4").toString(), "-1/4");
});

test("evaluateExact throws on an irrational function node or non-integer exponent", () => {
  assert.throws(() => Symbolic.evaluateExact("sin(1)"));
  assert.throws(() => Symbolic.evaluateExact("2^(1/2)"));
  assert.throws(() => Symbolic.evaluateExact("x+1"));
});

test("evaluateExact evaluates cmp exactly to 1/0 and piecewise selects the first nonzero branch", () => {
  assert.equal(Symbolic.evaluateExact("1/3<1/2").toString(), "1");
  assert.equal(Symbolic.evaluateExact("1/2<1/3").toString(), "0");
  assert.equal(Symbolic.evaluateExact("piecewise(1/2<1/3, 1/2, 2/3)").toString(), "2/3");
  assert.throws(() => Symbolic.evaluateExact("piecewise(1<2, sin(1), 1/2)"));
});

test("evaluateOverStructure evaluates arithmetic over Z/7Z", () => {
  const gf7 = Structure.integersModulo(7);
  assert.equal(Symbolic.evaluateOverStructure("3+5", gf7), 1); // 8 mod 7
  assert.equal(Symbolic.evaluateOverStructure("x^2+1", gf7, { x: 5 }), 5); // 26 mod 7
  assert.equal(Symbolic.evaluateOverStructure("-3", gf7), 4); // -3 mod 7
  assert.equal(Symbolic.evaluateOverStructure("1/3", gf7), 5); // 3*5=15=1 mod 7
});

test("evaluateOverStructure throws on func/call2/non-integer-exponent pow/unbound var", () => {
  const gf7 = Structure.integersModulo(7);
  assert.throws(() => Symbolic.evaluateOverStructure("sin(1)", gf7));
  assert.throws(() => Symbolic.evaluateOverStructure("x^(1/2)", gf7, { x: 2 }));
  assert.throws(() => Symbolic.evaluateOverStructure("x+1", gf7));
});

test("evaluateOverStructure: eq/ne use the structure's own equality, ordering comparisons throw", () => {
  const gf7 = Structure.integersModulo(7);
  assert.equal(Symbolic.evaluateOverStructure("3==10", gf7), 1); // 3 mod 7 == 10 mod 7
  assert.equal(Symbolic.evaluateOverStructure("3!=10", gf7), 0);
  assert.throws(() => Symbolic.evaluateOverStructure("3<4", gf7));
});

test("evaluateOverStructure: piecewise branch selection uses structure.zero-equality", () => {
  const gf7 = Structure.integersModulo(7);
  assert.equal(Symbolic.evaluateOverStructure("piecewise(3==10, 5, 2)", gf7), 5);
  assert.equal(Symbolic.evaluateOverStructure("piecewise(3==4, 5, 2)", gf7), 2);
});

test("freeVariables collects every distinct variable name, sorted, deduplicated", () => {
  assert.deepEqual(Symbolic.freeVariables("a*x + b"), ["a", "b", "x"]);
  assert.deepEqual(Symbolic.freeVariables("x^2 + x"), ["x"]);
  assert.deepEqual(Symbolic.freeVariables("piecewise(x<0, -x, y)"), ["x", "y"]);
  assert.deepEqual(Symbolic.freeVariables("5"), []);
  assert.deepEqual(Symbolic.freeVariables("atan2(x, y)"), ["x", "y"]); // call2, exercises the default left/right branch
});

test("assertVariables throws UndeclaredVariableError listing offending names, passes when fully declared", () => {
  assert.throws(
    () => Symbolic.assertVariables("a*sin(x)", ["x"]),
    (err: unknown) => err instanceof UndeclaredVariableError && err.names.length === 1 && err.names[0] === "a",
  );
  assert.doesNotThrow(() => Symbolic.assertVariables("a*sin(x)", ["a", "x"]));
  assert.doesNotThrow(() => Symbolic.assertVariables("a*sin(x)", ["a", "x", "z"]), "extra declared names are fine");
});

test("evaluate/compile with declaredVariables: strict mode throws on an undeclared reference instead of silently producing NaN", () => {
  assert.throws(() => Symbolic.evaluate("a*x", { x: 2 }, { declaredVariables: ["x"] }), UndeclaredVariableError);
  assert.throws(() => Symbolic.compile("a*x", { declaredVariables: ["x"] }), UndeclaredVariableError);
  // Default (no options) behavior is unchanged: missing env entries silently resolve to NaN.
  assert.ok(Number.isNaN(Symbolic.evaluate("a*x", { x: 2 })));
  assert.equal(Symbolic.evaluate("a*x", { x: 2, a: 3 }, { declaredVariables: ["a", "x"] }), 6);
});

test("solveSystemNumeric solves a genuinely nonlinear system (circle x^2+y^2=25 meets line x-y=1)", () => {
  const result = Symbolic.solveSystemNumeric(["x^2+y^2-25", "x-y-1"], ["x", "y"], [4, 3]);
  // Exact intersection points: x-y=1 -> x=y+1; (y+1)^2+y^2=25 -> 2y^2+2y-24=0 -> y=3 or y=-4.
  // Starting near (4,3) should converge to (4,3).
  assert.ok(Math.abs(result.x - 4) < 1e-6);
  assert.ok(Math.abs(result.y - 3) < 1e-6);
  // Verify by substitution, not just proximity to the expected point.
  assert.ok(Math.abs(result.x ** 2 + result.y ** 2 - 25) < 1e-6);
  assert.ok(Math.abs(result.x - result.y - 1) < 1e-6);
});

test("solveSystemNumeric also solves a plain linear system (Newton reduces to one step)", () => {
  const result = Symbolic.solveSystemNumeric(["2*x + y - 5", "x - y - 1"], ["x", "y"]);
  assert.ok(Math.abs(result.x - 2) < 1e-9);
  assert.ok(Math.abs(result.y - 1) < 1e-9);
});

test("solveSystemNumeric solves a 3-variable nonlinear system", () => {
  // x=1, y=2, z=3 is the unique nearby root (nonsingular Jacobian there, verified
  // separately) of this triangular-chained system: x -> y via eq1, y -> z via
  // eq2, x&z tied together independently via eq3.
  const result = Symbolic.solveSystemNumeric(["x^2+y-3", "y^2-z-1", "x+z-4"], ["x", "y", "z"], [1.1, 1.9, 3.0]);
  assert.ok(Math.abs(result.x - 1) < 1e-6);
  assert.ok(Math.abs(result.y - 2) < 1e-6);
  assert.ok(Math.abs(result.z - 3) < 1e-6);
  // Verify by substitution, not just proximity to the expected point.
  assert.ok(Math.abs(result.x ** 2 + result.y - 3) < 1e-6);
  assert.ok(Math.abs(result.y ** 2 - result.z - 1) < 1e-6);
  assert.ok(Math.abs(result.x + result.z - 4) < 1e-6);
});

test("solveSystemNumeric throws SystemDidNotConvergeError for a system with no real solution", () => {
  assert.throws(() => Symbolic.solveSystemNumeric(["x^2+1"], ["x"]), SystemDidNotConvergeError);
});

test("solveSystemNumeric's damped step converges on the classic Newton-divergence case (atan(x)=0 from a distant guess)", () => {
  // Plain undamped Newton on atan(x) diverges/oscillates without bound from
  // any |x0| > ~1.39 (a textbook chaotic-Newton example) -- the backtracking
  // line search is what keeps this convergent instead.
  const result = Symbolic.solveSystemNumeric(["atan(x)"], ["x"], [2]);
  assert.ok(Math.abs(result.x) < 1e-6);
});

test("solveSystemNumeric rejects a non-square system", () => {
  assert.throws(() => Symbolic.solveSystemNumeric(["x + y - 1"], ["x", "y"]));
});

test("verifySolution accepts a genuine root and rejects a wrong candidate", () => {
  assert.ok(Symbolic.verifySolution("x^2-4", "x", 2));
  assert.ok(Symbolic.verifySolution("x^2-4", "x", -2));
  assert.ok(!Symbolic.verifySolution("x^2-4", "x", 3));
});

test("verifySolution honors env for free constants alongside the solved variable", () => {
  assert.ok(Symbolic.verifySolution("k*x-6", "x", 2, { k: 3 }));
  assert.ok(!Symbolic.verifySolution("k*x-6", "x", 2, { k: 4 }));
});

test("verifySystemSolution requires every equation to zero out, not just one", () => {
  const goodSolution = { x: 2, y: 1 };
  assert.ok(Symbolic.verifySystemSolution(["2*x + y - 5", "x - y - 1"], goodSolution));
  assert.ok(!Symbolic.verifySystemSolution(["2*x + y - 5", "x - y - 1"], { x: 2, y: 2 }));
});

test("simplifyAssuming reduces sqrt(x^2) to x when x is assumed positive/nonnegative", () => {
  assert.equal(Symbolic.toString(Symbolic.simplifyAssuming("sqrt(x^2)", { x: "positive" })), "x");
  assert.equal(Symbolic.toString(Symbolic.simplifyAssuming("sqrt(x^2)", { x: "nonnegative" })), "x");
});

test("simplifyAssuming reduces sqrt(x^2) to -x when x is assumed negative/nonpositive", () => {
  assert.equal(Symbolic.toString(Symbolic.simplifyAssuming("sqrt(x^2)", { x: "negative" })), "-x");
  assert.equal(Symbolic.toString(Symbolic.simplifyAssuming("sqrt(x^2)", { x: "nonpositive" })), "-x");
});

test("simplifyAssuming leaves sqrt(x^2) unchanged with no assumption (matches plain simplify)", () => {
  assert.equal(
    Symbolic.toString(Symbolic.simplifyAssuming("sqrt(x^2)", {})),
    Symbolic.toString(Symbolic.simplify("sqrt(x^2)")),
  );
});

test("simplifyAssuming reduces abs(x) to x or -x per the sign assumption", () => {
  assert.equal(Symbolic.toString(Symbolic.simplifyAssuming("abs(x)", { x: "positive" })), "x");
  assert.equal(Symbolic.toString(Symbolic.simplifyAssuming("abs(x)", { x: "negative" })), "-x");
});

test("simplifyAssuming applies its rewrite inside a larger expression, then re-simplifies", () => {
  // sqrt(x^2) + 3*x -> x + 3*x -> 4*x, once x is assumed positive.
  assert.equal(Symbolic.evaluate(Symbolic.simplifyAssuming("sqrt(x^2) + 3*x", { x: "positive" }), { x: 2 }), 8);
});

test("simplifyAssuming does not affect unrelated variables", () => {
  assert.equal(
    Symbolic.toString(Symbolic.simplifyAssuming("sqrt(y^2)", { x: "positive" })),
    Symbolic.toString(Symbolic.simplify("sqrt(y^2)")),
  );
});

test("solveOdeClosedForm solves a separable ODE (dy/dx = x*y, y(0)=1 -> y = e^(x^2/2))", () => {
  const r = Symbolic.solveOdeClosedForm("x*y", 0, 1);
  assert.equal(r.explicit, true);
  assert.ok(r.y);
  for (const x of [0, 0.5, 1, 2]) {
    assert.ok(
      Math.abs(Symbolic.evaluate(r.y as Parameters<typeof Symbolic.evaluate>[0], { x }) - Math.exp((x * x) / 2)) < 1e-9,
    );
  }
});

test("solveOdeClosedForm solves a trivial separable ODE (dy/dx = x, h(y)=1 degenerate case)", () => {
  const r = Symbolic.solveOdeClosedForm("x", 0, 5);
  assert.equal(r.explicit, true);
  assert.ok(r.y);
  assert.equal(Symbolic.evaluate(r.y as Parameters<typeof Symbolic.evaluate>[0], { x: 2 }), 7);
});

test("solveOdeClosedForm handles a NEGATIVE initial condition on the separable ln|y| path (issue #9)", () => {
  // dy/dx = y with y(0) = -2 -> y = -2*e^x. Before the ln|y| fix, H(y0) was
  // ln(-2) = NaN, poisoning the constant and the whole solve. The abs-wrapped
  // ln has two inverse branches (y = ±e^rhs); the initial condition's sign
  // pins the branch, since a separable solution can't cross y = 0.
  const r = Symbolic.solveOdeClosedForm("y", 0, -2);
  assert.equal(r.explicit, true);
  assert.ok(r.y);
  for (const x of [0, 0.5, 1, 2]) {
    const got = Symbolic.evaluate(r.y as Parameters<typeof Symbolic.evaluate>[0], { x });
    assert.ok(Math.abs(got - -2 * Math.exp(x)) < 1e-9, `mismatch at x=${x}: got ${got}`);
  }
  // The positive branch still works identically (regression check).
  const rp = Symbolic.solveOdeClosedForm("y", 0, 2);
  assert.equal(rp.explicit, true);
  assert.ok(Math.abs(Symbolic.evaluate(rp.y as Parameters<typeof Symbolic.evaluate>[0], { x: 1 }) - 2 * Math.E) < 1e-9);
});

test("solveOdeClosedForm solves a linear first-order ODE via integrating factor (dy/dx + y = x, y(0)=1)", () => {
  // dy/dx = x - y; exact solution y = x - 1 + 2*e^-x
  const r = Symbolic.solveOdeClosedForm("x - y", 0, 1);
  assert.equal(r.explicit, true);
  assert.ok(r.y);
  for (const x of [0, 0.5, 1, 2]) {
    const expected = x - 1 + 2 * Math.exp(-x);
    assert.ok(Math.abs(Symbolic.evaluate(r.y as Parameters<typeof Symbolic.evaluate>[0], { x }) - expected) < 1e-9);
  }
});

test("solveOdeClosedForm throws NotSeparableError for a Riccati-type equation (dy/dx = x + y^2)", () => {
  assert.throws(() => Symbolic.solveOdeClosedForm("x + y^2", 0, 1), NotSeparableError);
});

test("solveOdeClosedForm throws NoClosedFormError when separable structure matches but exp(x^2) isn't in integRules's coverage", () => {
  assert.throws(() => Symbolic.solveOdeClosedForm("exp(x^2)*y", 0, 1), NoClosedFormError);
});

test("solveOdeClosedForm throws NoClosedFormError when linear structure matches but p(x)=exp(x^2) isn't in integRules's coverage", () => {
  assert.throws(() => Symbolic.solveOdeClosedForm("1 - exp(x^2)*y", 0, 1), NoClosedFormError);
});

test("solveOdeClosedForm solves a homogeneous ODE via y=v*x substitution (dy/dx = (x+y)/x, y(1)=3 -> y = x*(ln(x)+3))", () => {
  // Cross-checked independently against a from-scratch RK4 numeric
  // integration of the original ODE (not just re-derived by hand), since
  // the log-derivative/back-substitution bookkeeping here is easy to get
  // subtly wrong in a way a single hand derivation wouldn't catch.
  const r = Symbolic.solveOdeClosedForm("(x+y)/x", 1, 3);
  assert.equal(r.explicit, true);
  assert.ok(r.y);
  for (const x of [1, 2, 3, 5]) {
    const expected = x * (Math.log(x) + 3);
    assert.ok(Math.abs(Symbolic.evaluate(r.y as Parameters<typeof Symbolic.evaluate>[0], { x }) - expected) < 1e-6);
  }
});

test("solveOdeClosedForm does not false-positive the homogeneous check on a non-homogeneous equation", () => {
  // (x+y^2)/x substituted with y=v*x gives (x+v^2x^2)/x = 1+v^2*x, which
  // still depends on x -- the homogeneous probe-point check must catch
  // this and return null rather than false-positively matching.
  assert.throws(() => Symbolic.solveOdeClosedForm("(x+y^2)/x", 1, 1), NotSeparableError);
});

test("solveOdeClosedForm solves a Bernoulli ODE via w=y^(1-n) substitution (dy/dx = x*y^2 - y, y(0)=1)", () => {
  // Cross-checked against a from-scratch RK4 numeric integration of the
  // original ODE, not a hand-derived closed form -- the symbolic result
  // this produces is an ugly but correct un-simplified expression (a
  // pre-existing Symbolic.simplify limitation around nested fraction
  // constants, unrelated to the Bernoulli logic itself), so a numeric
  // cross-check is the right verification tool here, not a symbolic-form
  // comparison.
  const r = Symbolic.solveOdeClosedForm("x*y^2 - y", 0, 1);
  assert.equal(r.explicit, true);
  assert.ok(r.y);
  function rk4(f: (x: number, y: number) => number, x0: number, y0: number, xEnd: number, steps: number): number {
    let x = x0;
    let y = y0;
    const h = (xEnd - x0) / steps;
    for (let i = 0; i < steps; i++) {
      const k1 = f(x, y);
      const k2 = f(x + h / 2, y + (h / 2) * k1);
      const k3 = f(x + h / 2, y + (h / 2) * k2);
      const k4 = f(x + h, y + h * k3);
      y += (h / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
      x += h;
    }
    return y;
  }
  const f = (x: number, y: number) => x * y * y - y;
  for (const x of [0, 0.3, 0.7, 1.2]) {
    const closed = Symbolic.evaluate(r.y as Parameters<typeof Symbolic.evaluate>[0], { x });
    const numeric = rk4(f, 0, 1, x, 5000);
    assert.ok(Math.abs(closed - numeric) < 1e-2);
  }
});

test("solveOdeClosedForm does not false-positive the Bernoulli check on a Riccati-type equation", () => {
  assert.throws(() => Symbolic.solveOdeClosedForm("x + y^2", 0, 1), NotSeparableError);
});

test("solveOdeClosedForm handles the Bernoulli ODE that originally exposed the constant-folding gap (dy/dx = x*y - x*y^3)", () => {
  // This exact equation used to fail end-to-end: an intermediate of the
  // shape 2*(x^2/2) never folded, which derailed the u-substitution
  // search inside integ. With simplify's constant-denominator folding
  // fixed, it solves cleanly -- RK4 cross-check, same convention as the
  // other Bernoulli test above.
  const r = Symbolic.solveOdeClosedForm("x*y - x*y^3", 0, 0.5);
  assert.equal(r.explicit, true);
  assert.ok(r.y);
  function rk4(f: (x: number, y: number) => number, x0: number, y0: number, xEnd: number, steps: number): number {
    let x = x0;
    let y = y0;
    const h = (xEnd - x0) / steps;
    for (let i = 0; i < steps; i++) {
      const k1 = f(x, y);
      const k2 = f(x + h / 2, y + (h / 2) * k1);
      const k3 = f(x + h / 2, y + (h / 2) * k2);
      const k4 = f(x + h, y + h * k3);
      y += (h / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
      x += h;
    }
    return y;
  }
  const f = (x: number, y: number) => x * y - x * y ** 3;
  for (const x of [0.3, 0.8, 1.5]) {
    const closed = Symbolic.evaluate(r.y as Parameters<typeof Symbolic.evaluate>[0], { x });
    const numeric = rk4(f, 0, 0.5, x, 5000);
    assert.ok(Math.abs(closed - numeric) < 1e-4, `mismatch at x=${x}: ${closed} vs ${numeric}`);
  }
});

test("solveOdeClosedForm solves an exact equation to an implicit relation (dy/dx = -(2xy^3+2)/(3x^2y^2+1), y(1)=1)", () => {
  // M = -(2xy^3+2), N = 3x^2y^2+1: dM/dy = -6xy^2 = dN/dx after the M/N
  // sign convention, so the equation is exact with potential
  // F = -(x^2y^3) - 2x - y and level set F(x,y) = F(1,1) = -4. Not
  // separable (div node), not linear (y^3/y^2), not homogeneous (mixed
  // degrees), not Bernoulli (div node) -- only the exact path solves it.
  // The result is genuinely implicit, so it's verified the only way an
  // implicit solution can be: integrate the ODE numerically (RK4) from the
  // initial point and check the returned relation evaluates to ~0 at every
  // trajectory point.
  const r = Symbolic.solveOdeClosedForm("-(2*x*y^3 + 2)/(3*x^2*y^2 + 1)", 1, 1);
  assert.equal(r.explicit, false);
  assert.ok(r.implicitRelation);
  function rk4(f: (x: number, y: number) => number, x0: number, y0: number, xEnd: number, steps: number): number {
    let x = x0;
    let y = y0;
    const h = (xEnd - x0) / steps;
    for (let i = 0; i < steps; i++) {
      const k1 = f(x, y);
      const k2 = f(x + h / 2, y + (h / 2) * k1);
      const k3 = f(x + h / 2, y + (h / 2) * k2);
      const k4 = f(x + h, y + h * k3);
      y += (h / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
      x += h;
    }
    return y;
  }
  const f = (x: number, y: number) => -(2 * x * y ** 3 + 2) / (3 * x ** 2 * y ** 2 + 1);
  for (const xEnd of [1.2, 1.5, 2]) {
    const yTraj = rk4(f, 1, 1, xEnd, 5000);
    const residual = Symbolic.evaluate(r.implicitRelation as Parameters<typeof Symbolic.evaluate>[0], {
      x: xEnd,
      y: yTraj,
    });
    assert.ok(Math.abs(residual) < 1e-4, `relation violated at x=${xEnd}: residual ${residual}`);
  }
});

test("solveOdeClosedForm does not false-positive the exact check on a non-exact quotient", () => {
  // (x + y^3)/(x^2 + y): dM/dy = 3y^2 vs dN/dx = -2x -- not exact, and it
  // matches none of the other four methods either, so the whole chain
  // correctly falls through to NotSeparableError.
  assert.throws(() => Symbolic.solveOdeClosedForm("(x + y^3)/(x^2 + y)", 1, 1), NotSeparableError);
});

test("solveOdeClosedForm throws NoClosedFormError for an exact equation whose potential isn't elementary", () => {
  // Same exact structure as the solvable case above but with exp(x^2) in M
  // (dM/dy = dN/dx still holds since the added term has no y): the
  // exactness match succeeds, but F0 = int M dx needs int exp(x^2) dx,
  // which isn't in integ's elementary coverage.
  assert.throws(() => Symbolic.solveOdeClosedForm("-(2*x*y^3 + exp(x^2))/(3*x^2*y^2 + 1)", 1, 1), NoClosedFormError);
});

test("solveOdeClosedForm still routes a separable-and-also-exact equation through the separable path", () => {
  // x*y is trivially separable; separable runs before exact in the method
  // chain, so the result must be the same explicit form as before exact
  // existed -- byte-identical, not just numerically equal.
  const r = Symbolic.solveOdeClosedForm("x*y", 0, 1);
  assert.equal(r.explicit, true);
  assert.equal(Symbolic.toString(r.y as Parameters<typeof Symbolic.toString>[0]), "exp(x^2/2)");
});

// -- solveOde2ndOrderConstCoeff -----------------------------------------

/** Checks a*y''+b*y'+c*y=0 numerically (finite-difference y'') and y(x0)=y0, y'(x0)=yPrime0. */
function checkSecondOrderOde(
  y: ReturnType<typeof Symbolic.parse>,
  a: number,
  b: number,
  c: number,
  x0: number,
  y0: number,
  yPrime0: number,
) {
  const yAt = (x: number) => Symbolic.evaluate(y, { x });
  const h = 1e-4;
  for (const x of [x0, x0 + 0.5, x0 + 1, x0 + 2]) {
    const yVal = yAt(x);
    const yPrime = (yAt(x + h) - yAt(x - h)) / (2 * h);
    const yDoublePrime = (yAt(x + h) - 2 * yAt(x) + yAt(x - h)) / (h * h);
    assert.ok(Math.abs(a * yDoublePrime + b * yPrime + c * yVal) < 1e-2, `ODE not satisfied at x=${x}`);
  }
  assert.ok(Math.abs(yAt(x0) - y0) < 1e-6, "y(x0) mismatch");
  const yPrimeAtX0 = (yAt(x0 + h) - yAt(x0 - h)) / (2 * h);
  assert.ok(Math.abs(yPrimeAtX0 - yPrime0) < 1e-3, "y'(x0) mismatch");
}

test("solveOde2ndOrderConstCoeff solves the real-distinct-roots case (y''-3y'+2y=0, y(0)=1, y'(0)=0)", () => {
  const y = Symbolic.solveOde2ndOrderConstCoeff(1, -3, 2, 0, 1, 0);
  checkSecondOrderOde(y, 1, -3, 2, 0, 1, 0);
});

test("solveOde2ndOrderConstCoeff solves the repeated-root case (y''-2y'+y=0, y(0)=1, y'(0)=0)", () => {
  const y = Symbolic.solveOde2ndOrderConstCoeff(1, -2, 1, 0, 1, 0);
  checkSecondOrderOde(y, 1, -2, 1, 0, 1, 0);
});

test("solveOde2ndOrderConstCoeff solves the complex-roots case (y''+y=0, y(0)=1, y'(0)=0 -> y=cos(x))", () => {
  const y = Symbolic.solveOde2ndOrderConstCoeff(1, 0, 1, 0, 1, 0);
  checkSecondOrderOde(y, 1, 0, 1, 0, 1, 0);
  for (const x of [0, 0.5, 1, 2]) {
    assert.ok(Math.abs(Symbolic.evaluate(y, { x }) - Math.cos(x)) < 1e-6);
  }
});

test("solveOde2ndOrderConstCoeff throws DegenerateOdeError when a === 0", () => {
  assert.throws(() => Symbolic.solveOde2ndOrderConstCoeff(0, 1, 1, 0, 1, 0), DegenerateOdeError);
});

// --- implicit multiplication (parse option) and Desmos-style LaTeX ---

const IM = { implicitMultiplication: true };
const parseIm = (src: string) => Symbolic.toString(Symbolic.parse(src, IM));
const latexIm = (src: string) => Symbolic.toString(Symbolic.fromLatex(src, IM));
const latex = (src: string) => Symbolic.toString(Symbolic.fromLatex(src));
/** The value of the parsed expression at a few points, so two spellings can be compared without caring about tree shape. */
const sameValue = (a: string, b: string, vars = ["x", "y"]) => {
  for (const x of [0.5, 1.7, -2.3]) {
    const env = Object.fromEntries(vars.map((v, i) => [v, x + i]));
    assert.ok(
      Math.abs(Symbolic.evaluate(a, env) - Symbolic.evaluate(b, env)) < 1e-9,
      `${a} vs ${b} at ${JSON.stringify(env)}`,
    );
  }
};

test("parse without the option keeps the strict grammar: 2x and 2(x+1) are errors, xy is one variable", () => {
  assert.throws(() => Symbolic.parse("2x"));
  assert.throws(() => Symbolic.parse("2(x+1)"));
  assert.throws(() => Symbolic.parse("(x+1)(x-1)"));
  assert.deepEqual(Symbolic.freeVariables("xy"), ["xy"]);
  assert.deepEqual(Symbolic.freeVariables(Symbolic.parse("xy", { implicitMultiplication: false })), ["xy"]);
});

test("implicitMultiplication: 2x, x y, xy, 2(x+1), (x+1)(x-1), x(x+1)", () => {
  assert.equal(parseIm("2x"), "2*x");
  assert.equal(parseIm("x y"), "x*y");
  assert.equal(parseIm("xy"), "x*y");
  assert.equal(parseIm("2(x+1)"), "2*(x + 1)");
  assert.equal(parseIm("(x+1)(x-1)"), "(x + 1)*(x - 1)");
  assert.equal(parseIm("x(x+1)"), "x*(x + 1)");
  assert.equal(parseIm("2x^2+3x+1"), "2*x^2 + 3*x + 1");
  assert.equal(parseIm("3sin(x)"), "3*sin(x)");
  assert.equal(parseIm("xsin(x)"), "x*sin(x)");
  assert.equal(parseIm("2 3"), "2*3");
  assert.equal(Symbolic.evaluate(Symbolic.parse("2x(x+1)", IM), { x: 3 }), 24);
});

test("implicitMultiplication: precedence matches * and / (left to right); ^ binds tighter", () => {
  assert.equal(Symbolic.evaluate(Symbolic.parse("1/2x", IM), { x: 4 }), 2);
  assert.equal(Symbolic.evaluate(Symbolic.parse("2x^2", IM), { x: 3 }), 18);
  assert.equal(Symbolic.evaluate(Symbolic.parse("-2x", IM), { x: 3 }), -6);
  assert.equal(Symbolic.evaluate(Symbolic.parse("2^3x", IM), { x: 2 }), 16);
  assert.equal(Symbolic.evaluate(Symbolic.parse("x-2y", IM), { x: 10, y: 3 }), 4);
});

test("implicitMultiplication: functions, pi, e and subscripts keep their meaning", () => {
  assert.equal(parseIm("asinh(x)y"), "asinh(x)*y");
  assert.equal(parseIm("max(a,b)c"), "max(a, b)*c");
  assert.equal(parseIm("exp(x)"), "exp(x)");
  assert.equal(Symbolic.evaluate(Symbolic.parse("2pi", IM), {}), 2 * Math.PI);
  assert.equal(Symbolic.evaluate(Symbolic.parse("2e", IM), {}), 2 * Math.E);
  assert.equal(Symbolic.evaluate(Symbolic.parse("2e3", IM), {}), 2000);
  assert.deepEqual(Symbolic.freeVariables(Symbolic.parse("x_1 y_2", IM)), ["x_1", "y_2"]);
  assert.equal(parseIm("piecewise(x<0, -x, 2x)"), "piecewise(x<0, -x, 2*x)");
  assert.equal(parseIm("sum(i, 1, 4, 2i)"), Symbolic.toString(Symbolic.parse("sum(i, 1, 4, 2*i)")));
});

test("implicitMultiplication: a function name without parentheses is an error, not s*i*n*x", () => {
  assert.throws(() => Symbolic.parse("sin x", IM), /needs parentheses/);
  assert.throws(() => Symbolic.parse("sinx", IM), /needs parentheses/);
});

test("implicitMultiplication: strict inputs parse the same with the option on", () => {
  for (const src of ["x^2 + 1", "sin(x)*cos(y)", "(x+1)/(x-1)", "2*x - 3", "abs(x) + sqrt(y)", "x<=3", "atan2(y, x)"]) {
    assert.equal(parseIm(src), Symbolic.toString(Symbolic.parse(src)), src);
  }
});

test("fromLatex reads TeX's one-token arguments: \\frac12, \\frac1x, \\sqrt2, \\sin x (no option needed)", () => {
  assert.equal(latex("\\frac12"), "1/2");
  assert.equal(latex("\\frac1x"), "1/x");
  assert.equal(latex("\\frac{x}2"), "x/2");
  assert.equal(latex("\\frac 12"), "1/2");
  assert.equal(latex("\\sqrt2"), "sqrt(2)");
  assert.equal(latex("\\sqrt x"), "sqrt(x)");
  assert.equal(latex("\\sin x"), "sin(x)");
  assert.equal(latex("\\ln x"), "ln(x)");
  assert.equal(latex("\\frac{\\pi}{2}"), latex("\\frac\\pi2"));
});

test("fromLatex accepts a power on a function command: \\sin^{2}(x), \\sin^2 x, \\log_{2}^{2}(x)", () => {
  assert.equal(latex("\\sin^{2}(x)"), "sin(x)^2");
  assert.equal(latex("\\sin^2 x"), "sin(x)^2");
  assert.equal(latex("\\sin^{2}\\left(x\\right)"), "sin(x)^2");
  assert.equal(latex("\\ln^2(x)"), "ln(x)^2");
  assert.equal(Symbolic.evaluate(Symbolic.fromLatex("\\cos^{2}(x)+\\sin^{2}(x)"), { x: 0.7 }), 1);
});

test("fromLatex without the option still rejects implicit multiplication", () => {
  assert.throws(() => Symbolic.fromLatex("2x"));
  assert.throws(() => Symbolic.fromLatex("\\sin 2x"));
  assert.throws(() => Symbolic.fromLatex("3\\left(x+1\\right)"));
  assert.equal(latex("x^23"), "x^23", "default exponent reading is unchanged");
});

test("fromLatex with implicitMultiplication: what MathLive writes while a person types", () => {
  assert.equal(latexIm("2x"), "2*x");
  assert.equal(latexIm("2x^2+3x+1"), "2*x^2 + 3*x + 1");
  assert.equal(latexIm("xy"), "x*y");
  assert.equal(latexIm("\\sin x"), "sin(x)");
  assert.equal(latexIm("\\sin 2x"), "sin(2*x)");
  assert.equal(latexIm("\\sin x\\cos x"), "sin(x)*cos(x)");
  assert.equal(latexIm("\\sin^{2}(x)"), "sin(x)^2");
  assert.equal(latexIm("\\sin^2 x"), "sin(x)^2");
  assert.equal(latexIm("\\frac12"), "1/2");
  assert.equal(latexIm("3\\left(x+1\\right)"), "3*(x + 1)");
  assert.equal(latexIm("\\left(x+1\\right)\\left(x-1\\right)"), "(x + 1)*(x - 1)");
  assert.equal(latexIm("x\\cdot y\\times z"), "x*y*z");
  assert.equal(latexIm("2\\sqrt x"), "2*sqrt(x)");
  assert.equal(latexIm("\\sin 2\\pi x"), Symbolic.toString(Symbolic.parse("sin(2*pi*x)")));
  assert.equal(latexIm("\\log_{2} 8x"), "log2(8*x)");
});

test("fromLatex with implicitMultiplication: exponents are one token, as TeX reads them", () => {
  assert.equal(latexIm("x^23"), "x^2*3");
  assert.equal(latexIm("x^{23}"), "x^23");
  assert.equal(latexIm("2^{3^x}"), "2^3^x");
  assert.equal(latexIm("e^{-x^2}"), Symbolic.toString(Symbolic.parse("e^(-x^2)")));
  assert.equal(latexIm("e^x"), Symbolic.toString(Symbolic.parse("e^x")));
});

test("fromLatex with implicitMultiplication: a bare argument stops at + - = and at the next command", () => {
  assert.equal(latexIm("\\sin x+1"), "sin(x) + 1");
  assert.equal(latexIm("\\sin x-\\cos x"), "sin(x) - cos(x)");
  assert.equal(latexIm("\\sin x = 1"), "sin(x)==1");
  assert.equal(latexIm("\\sin x \\cdot y"), "sin(x)*y");
  assert.equal(latexIm("\\sin x \\cos x"), "sin(x)*cos(x)");
});

test("fromLatex with implicitMultiplication still reads everything the strict reader does", () => {
  for (const src of [
    "\\frac{x^{2}}{2}",
    "\\sqrt[3]{x}",
    "\\sqrt[5]{x}",
    "\\left\\lfloor x\\right\\rfloor",
    "\\log_{2}(x)",
    "\\operatorname{sech}(x)",
    "x \\le 3",
    "\\left|x\\right|",
    "\\max(a,b)",
    "x \\cdot 2 + \\pi",
  ]) {
    assert.equal(latexIm(src), Symbolic.toString(Symbolic.fromLatex(src)), src);
  }
  // a row separator followed by a space is not the `\\ ` spacing command
  assert.equal(
    Symbolic.toString(Symbolic.fromLatex("\\begin{cases} 1 & x<0 \\\\ 2 & \\text{otherwise} \\end{cases}")),
    "piecewise(x<0, 1, 2)",
  );
  assert.equal(latexIm("\\begin{cases} 1 & x<0 \\\\ 2 & \\text{otherwise} \\end{cases}"), "piecewise(x<0, 1, 2)");
});

test("implicit-multiplication LaTeX is value-equivalent to the explicit spelling", () => {
  const pairs: [string, string][] = [
    ["2x", "2*x"],
    ["xy", "x*y"],
    ["\\sin 2x", "sin(2*x)"],
    ["\\frac12x", "1/2*x"],
    ["3\\left(x+1\\right)", "3*(x+1)"],
    ["x\\left(y+1\\right)", "x*(y+1)"],
  ];
  for (const [l, e] of pairs) sameValue(Symbolic.toString(Symbolic.fromLatex(l, IM)), e);
});

test("fromLatex reads \\dfrac, \\tfrac and a \\text{if } label in a cases row", () => {
  assert.equal(latex("\\dfrac{x}{2}"), "x/2");
  assert.equal(latex("\\tfrac12"), "1/2");
  assert.equal(
    latex("\\begin{cases} -x & \\text{if } x < 0 \\\\ x & \\text{otherwise} \\end{cases}"),
    "piecewise(x<0, -x, x)",
  );
});

// --- simplify expands products and cancels common factors (math#92) ---

const simp = (s: string) => Symbolic.toString(Symbolic.simplify(s));

test("simplify expands (x+1)^2 - x^2 - 2*x to 1 (math#92)", () => {
  assert.equal(simp("(x+1)^2 - x^2 - 2*x"), "1");
});

test("simplify cancels common polynomial factors: (x^2-1)/(x-1) is x+1 (math#92)", () => {
  assert.equal(simp("(x^2-1)/(x-1)"), "x + 1");
  assert.equal(simp("(x^3-1)/(x^2+x+1)"), "x - 1");
  assert.equal(simp("(x-1)/(x^2-1)"), "1/(x + 1)");
  assert.equal(simp("(x^2-y^2)/(x-y)"), "x + y");
  assert.equal(simp("(a*b)/b"), "a");
  assert.equal(simp("x/x"), "1");
  assert.equal(simp("x^2/x^3"), "1/x");
});

test("simplify treats non-polynomial subexpressions as opaque symbols", () => {
  assert.equal(simp("sin(x)*(x+1) - sin(x)*x"), "sin(x)");
  assert.equal(simp("(sin(x)^2 - 1)/(sin(x) - 1)"), "sin(x) + 1");
  assert.equal(simp("sin((x+1)^2 - x^2 - 2*x)"), simp("sin(1)"));
});

test("simplify only uses the expanded form when it is smaller; existing shapes are kept", () => {
  assert.equal(simp("(x+1)*2"), "2*(x + 1)");
  assert.equal(simp("(x+1)^2"), "(x + 1)^2");
  assert.equal(simp("a*b + b*a"), "2*(a*b)");
});

test("simplify keeps value: random spot checks of expand/cancel results", () => {
  for (const src of [
    "(x+1)^2 - x^2 - 2*x",
    "(x^2-1)/(x-1)",
    "(x^3-1)/(x^2+x+1)",
    "(x^2-y^2)/(x-y) + (x+y)^2 - x^2",
    "(2*x^2 - 2)/(4*x - 4)",
  ]) {
    const before = Symbolic.parse(src);
    const after = Symbolic.simplify(src);
    for (const [x, y] of [
      [2.5, 0.5],
      [-3.25, 1.75],
      [7, -2],
    ]) {
      const a = Symbolic.evaluate(before, { x, y });
      const b = Symbolic.evaluate(after, { x, y });
      assert.ok(Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(a)), `${src} at (${x},${y}): ${a} vs ${b}`);
    }
  }
});

test("simplify leaves division by zero alone", () => {
  assert.equal(simp("0/0"), "0/0");
  assert.equal(simp("x/0"), "x/0");
});

test("Symbolic.expand still expands without cancelling", () => {
  assert.equal(Symbolic.toString(Symbolic.expand("(x+1)^2")), "x^2 + 2*x + 1");
});

// --- simplify: property-style numeric checks (review of math#100) ---

/** Tiny deterministic PRNG so the property tests are reproducible. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function randomExprSource(rnd: () => number, depth: number): string {
  const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)] as T;
  if (depth === 0 || rnd() < 0.15) return pick(["x", "y", "x", "y", "1", "2", "3", "0.5", "sin(x)", "(x+1)", "(x-y)"]);
  const a = randomExprSource(rnd, depth - 1);
  const b = randomExprSource(rnd, depth - 1);
  const k = rnd();
  if (k < 0.2) return `(${a})+(${b})`;
  if (k < 0.35) return `(${a})-(${b})`;
  if (k < 0.6) return `(${a})*(${b})`;
  if (k < 0.8) return `(${a})/(${b})`;
  if (k < 0.92) return `(${a})^${pick([0, 1, 2, 3])}`;
  return `-(${a})`;
}

test("simplify preserves value on random rational expressions (property check, seeded)", () => {
  const rnd = lcg(20261031);
  let compared = 0;
  for (let i = 0; i < 400; i++) {
    const src = randomExprSource(rnd, 1 + Math.floor(rnd() * 4));
    const before = Symbolic.parse(src);
    const after = Symbolic.simplify(before);
    for (let k = 0; k < 4; k++) {
      const env = { x: (rnd() - 0.5) * 8, y: (rnd() - 0.5) * 8 };
      const a = Symbolic.evaluate(before, env);
      if (!Number.isFinite(a) || Math.abs(a) > 1e6) continue; // outside the original's domain / overflow
      const b = Symbolic.evaluate(after, env);
      compared++;
      assert.ok(
        Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b)),
        `${src} => ${Symbolic.toString(after)} at x=${env.x}, y=${env.y}: ${a} vs ${b}`,
      );
    }
  }
  assert.ok(compared > 500, `only ${compared} comparisons ran`);
});

test("simplify does not grow when applied to its own output", () => {
  const rnd = lcg(99);
  for (let i = 0; i < 100; i++) {
    const src = randomExprSource(rnd, 3);
    const once = Symbolic.toString(Symbolic.simplify(src));
    const twice = Symbolic.toString(Symbolic.simplify(once));
    assert.ok(twice.length <= once.length, `${src}: ${once} grew to ${twice}`);
  }
});

test("simplify with negative powers and nested fractions keeps value", () => {
  const cases = ["(x+1)^-8/(x+1)^-7", "1/(1/(1/(1/(x+1)+1)+1)+1)", "x^-1*x + y^-2*y^2", "(x^200-1)/(x^100-1)"];
  for (const src of cases) {
    const before = Symbolic.parse(src);
    const after = Symbolic.simplify(before);
    for (const x of [2.5, -3.25, 0.4]) {
      const a = Symbolic.evaluate(before, { x, y: 1.5 });
      const b = Symbolic.evaluate(after, { x, y: 1.5 });
      assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)), `${src} at ${x}: ${a} vs ${b}`);
    }
  }
});

test("simplify does not hang or throw on large expressions (falls back to the collected form)", () => {
  const big = [
    "(x+y+z+w+1)^8",
    "((x+1)^8)^8",
    "((x+y+1)^8)*((x-y+1)^8)",
    "(x+1)^1000",
    Array.from({ length: 60 }, (_, i) => `(x+${i})`).join("*"),
    "(x^50-1)/(x-1)",
  ];
  const t0 = Date.now();
  for (const src of big) assert.doesNotThrow(() => Symbolic.simplify(src), src);
  assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0}ms`);
});

test("simplify cancels only exact factors: x/(x+1) and sin(x)/(sin(x)+1) are left alone", () => {
  assert.equal(simp("x/(x+1)"), "x/(x + 1)");
  assert.equal(simp("sin(x)/(sin(x)+1)"), "sin(x)/(sin(x) + 1)");
  assert.equal(simp("(x+1)/(x+2)"), "(x + 1)/(x + 2)");
});

// --- review of math#101: ambiguity, option robustness, default grammar pinned ---

test("fromLatex refuses a -1 exponent on a function command (arcsin vs reciprocal is ambiguous)", () => {
  for (const src of [
    "\\sin^{-1}(x)",
    "\\sin^{-1}x",
    "\\cos^{ -1 }(x)",
    "\\ln^{-1}(x)",
    "\\operatorname{sech}^{-1}(x)",
  ]) {
    assert.throws(() => Symbolic.fromLatex(src), /Ambiguous LaTeX/, src);
    assert.throws(() => Symbolic.fromLatex(src, IM), /Ambiguous LaTeX/, `${src} (implicit)`);
  }
  // other negative powers are unambiguous, and the spelled-out forms work
  assert.equal(latex("\\sin^{-2}(x)"), "sin(x)^(-2)");
  assert.equal(latex("\\arcsin(x)"), "asin(x)");
  assert.equal(latex("\\left(\\sin x\\right)^{-1}"), "sin(x)^(-1)");
});

test("parse tolerates being passed as a bare callback (index/array arrive as `options`) and null options", () => {
  assert.deepEqual(["x+1", "2*y"].map(Symbolic.parse), [Symbolic.parse("x+1"), Symbolic.parse("2*y")]);
  assert.deepEqual(Symbolic.parse("x+1", null as unknown as undefined), Symbolic.parse("x+1"));
  assert.throws(() => ["2x"].map(Symbolic.parse));
});

test("default grammar is pinned: strict inputs parse to the same trees with options absent, {} or false", () => {
  for (const src of ["x^2 + 1", "sin(x)*cos(y)", "xy + theta_1", "2e3*x", "e^x", "piecewise(x<0, -x, x)", "a_b/c"]) {
    const base = Symbolic.parse(src);
    assert.deepEqual(Symbolic.parse(src, {}), base, src);
    assert.deepEqual(Symbolic.parse(src, { implicitMultiplication: false }), base, src);
  }
  for (const bad of ["2x", "2(x+1)", "(x+1)(x-1)", "3sin(x)"]) {
    assert.throws(() => Symbolic.parse(bad), undefined, bad);
  }
});

test("solveOdeClosedForm solves dy/dx = a*y + b without NaN (issue #125)", () => {
  const cases: Array<[string, number, number, (x: number) => number]> = [
    ["2*y", 0, 1, (x) => Math.exp(2 * x)],
    ["0.5*y", 0, 1, (x) => Math.exp(x / 2)],
    ["y/2", 0, 1, (x) => Math.exp(x / 2)],
    ["3*y", 0, 1, (x) => Math.exp(3 * x)],
    ["-y", 0, 1, (x) => Math.exp(-x)],
    ["2*y + 0*x", 0, 1, (x) => Math.exp(2 * x)],
    ["-3*y", 0, -2, (x) => -2 * Math.exp(-3 * x)],
    ["y + 1", 0, -3, (x) => -2 * Math.exp(x) - 1],
    ["2*y + 1", 1, 4, (x) => 4.5 * Math.exp(2 * (x - 1)) - 0.5],
    ["1 - y", 0, 3, (x) => 1 + 2 * Math.exp(-x)],
  ];
  for (const [dydx, x0, y0, exact] of cases) {
    const r = Symbolic.solveOdeClosedForm(dydx, x0, y0);
    assert.equal(r.explicit, true, dydx);
    for (const x of [x0, x0 + 0.5, x0 + 1]) {
      const got = Symbolic.evaluate(r.y as Parameters<typeof Symbolic.evaluate>[0], { x });
      assert.ok(Math.abs(got - exact(x)) < 1e-9 * Math.max(1, Math.abs(exact(x))), `${dydx} at x=${x}: got ${got}`);
    }
  }
});

test("integrate c/(b*x + c0) is a logarithm, not NaN (issue #125)", () => {
  for (const [integrand, exact] of [
    ["1/(2*x)", (x: number) => Math.log(Math.abs(x)) / 2],
    ["1/(2*x + 1)", (x: number) => Math.log(Math.abs(2 * x + 1)) / 2],
    ["3/(1 - x)", (x: number) => -3 * Math.log(Math.abs(1 - x))],
  ] as const) {
    const F = Symbolic.integrate(integrand, "x");
    const rise = Symbolic.evaluate(F, { x: 3 }) - Symbolic.evaluate(F, { x: 2 });
    assert.ok(Math.abs(rise - (exact(3) - exact(2))) < 1e-9, `${integrand}: got ${Symbolic.toString(F)}`);
  }
});

test("simplify, expand and factor fold rational constants as floats, as documented (issue #110)", () => {
  assert.equal(Symbolic.toString(Symbolic.simplify("x/3 + 1/7")), "x/3 + 0.14285714285714285");
  assert.equal(Symbolic.toString(Symbolic.expand("(x+1/2)^2")), "x^2 + x + 0.25");
  assert.equal(Symbolic.toString(Symbolic.factor("x^2-1/4", "x")), "(x - 0.5)*(x + 0.5)");
});

const exactText = (e: string) => Symbolic.toString(Symbolic.simplify(e, { exact: true }));

test("simplify with { exact: true } keeps rational constants as fractions (issue #110)", () => {
  for (const [input, expected] of [
    ["x/3 + 1/7", "x/3 + 1/7"],
    ["(1/2)+(1/3)", "5/6"],
    ["6/3", "2"],
    ["-(1/3)", "-1/3"],
    ["x - 1/3", "x - 1/3"],
    ["x*(2/3)", "2*x/3"],
    ["2*x/3 + x/3", "x"],
    ["x/(1/3)", "3*x"],
    ["y*x*1/2 + x*y/3", "5*(x*y)/6"],
    ["(x+1/2)^2 - x^2 - x", "1/4"],
    ["(x^2-1/4)/(x-1/2)", "x + 1/2"],
    ["2^-3", "1/8"],
    ["(-1)^2001", "-1"],
    ["x^(1/3)*x^(1/2)", "x^(5/6)"],
    ["sin(1/3 + 1/3)", "sin(2/3)"],
    ["min(1/3, 1/2)", "1/3"],
    ["gcd(4, 6)", "2"],
    ["piecewise(1/3 < x, 1/2 + 1/3, 2/4)", "piecewise(1/3<x, 5/6, 1/2)"],
  ]) {
    assert.equal(exactText(input), expected, input);
  }
});

test("simplify with { exact: true } leaves alone what has no exact result", () => {
  assert.equal(exactText("4^(1/2)"), "4^(1/2)");
  assert.equal(exactText("hypot(3, 4)"), "hypot(3, 4)");
  assert.equal(exactText("1/0"), "1/0");
  assert.equal(exactText("0^(-1)"), "0^-1");
  // 2^53 - 1 is the largest safe integer: the product has no exact number constant
  assert.equal(exactText("9007199254740991*3"), "9007199254740991*3");
  assert.equal(exactText("1/9007199254740991 + 1/3"), "1/9007199254740991 + 1/3");
  assert.equal(exactText("x + 2^60"), "x + 2^60");
  // decimals, pi and e are floats, and a float literal is not taken for the fraction it is close to
  assert.equal(exactText("0.5/3"), "0.16666666666666666");
  assert.equal(exactText("pi/2"), "1.5707963267948966");
  assert.equal(exactText("(x + 0.3333333333333333)^2 - x^2 - 2*0.3333333333333333*x").includes("1/9"), false);
  // two fractions whose doubles are equal are still ordered
  assert.equal(exactText("9007199254740990/9007199254740991 < 9007199254740989/9007199254740990"), "0");
});

test("simplify with { exact: true } does not double its work with each level of nesting (issue #218)", () => {
  const levels: [string, (inner: string) => string][] = [
    ["constants without an exact product", (t) => `sin(${t}*1234567891*(1234567891*x))`],
    ["constants with one", (t) => `sin(${t}*3*(2*x))`],
    ["a sum", (t) => `sin(${t} + 1234567891*(1234567891*x) + 1/3)`],
    ["a negation", (t) => `cos(-(${t} + x/3))`],
    ["a power", (t) => `(${t}*1234567891*(1234567891*x) + 1)^2`],
  ];
  for (const [name, level] of levels) {
    let text = "x";
    for (let i = 0; i < 30; i++) text = level(text);
    // about 5,000 to 70,000 steps; at 11 levels it was more than 4 million
    assert.doesNotThrow(() => Symbolic.simplify(text, { exact: true, maxSteps: 200_000 }), name);
  }
});

test("simplify does not double its work with each level of nested divisions (issue #222)", () => {
  const levels: [string, (inner: string) => string][] = [
    ["by a constant", (t) => `sin(${t}/3)`],
    ["by two constants", (t) => `sin(${t}/3/7)`],
    ["in a denominator", (t) => `sin(1/(${t}/3))`],
    ["by constants without an exact product", (t) => `sin(${t}/1234567891/1234567891)`],
  ];
  for (const [name, level] of levels) {
    let text = "x";
    for (let i = 0; i < 30; i++) text = level(text);
    for (const exact of [false, true]) {
      // at most about 15,000 steps; at 16 levels it was 700,000 to 3 million
      assert.doesNotThrow(() => Symbolic.simplify(text, { exact, maxSteps: 50_000 }), `${name}, exact: ${exact}`);
    }
  }
});

test("simplify with { exact: true } keeps a large integer beside a constant that overflows with it", () => {
  const text = "10000000000*(10000000000*x)*(1e+300*y)";
  assert.equal(exactText(text), text); // threw an internal error
  assert.equal(exactText(`sin(${text}) + 1`), `sin(${text}) + 1`);
});

test("simplify with { exact: true } agrees with evaluateExact on random rational expressions", () => {
  let state = 12345;
  const pick = (n: number) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * n);
  };
  const gen = (depth: number): string => {
    if (depth === 0) return ["x", "y", `${pick(9)}`, `(${pick(9)}/${1 + pick(8)})`][pick(4)];
    const [a, b] = [gen(depth - 1), gen(depth - 1)];
    return [`(${a}+${b})`, `(${a}-${b})`, `(${a}*${b})`, `(${a}/${b})`, `(${a})^${pick(4)}`, `(-${a})`][pick(6)];
  };
  const env = { x: new Rational(7, 11), y: new Rational(-13, 17) };
  let compared = 0;
  for (let i = 0; i < 1500; i++) {
    const source = gen(1 + pick(4));
    let expected: Rational;
    try {
      expected = Symbolic.evaluateExact(source, env);
    } catch {
      continue; // division by zero
    }
    const simplified = Symbolic.simplify(source, { exact: true });
    const got = Symbolic.evaluateExact(simplified, env);
    assert.equal(got.toString(), expected.toString(), `${source} -> ${Symbolic.toString(simplified)}`);
    compared++;
  }
  assert.ok(compared > 1000, `only ${compared} compared`);
});

test("simplify without exact, or with it off, folds to floats as before", () => {
  for (const input of ["x/3 + 1/7", "x*(2/3)", "x^(1/3)*x^(1/2)", "4^(1/2)", "hypot(3, 4)", "(x+1/2)^2 - x^2 - x"]) {
    const plain = Symbolic.toString(Symbolic.simplify(input));
    assert.equal(Symbolic.toString(Symbolic.simplify(input, {})), plain);
    assert.equal(Symbolic.toString(Symbolic.simplify(input, { exact: false })), plain);
  }
  assert.equal(Symbolic.toString(Symbolic.simplify("x*(2/3)")), "0.6666666666666666*x");
  assert.equal(Symbolic.toString(Symbolic.simplify("x^(1/3)*x^(1/2)")), "x^0.8333333333333333");
  // simplify is passed to map() as is; the index is not taken for options
  assert.deepEqual(["1/4", "1/4"].map(Symbolic.simplify), [
    { type: "const", value: 0.25 },
    { type: "const", value: 0.25 },
  ]);
});

test("parse with { calls: 'strict' } rejects a call of an unknown name (issue #111)", () => {
  const unknown = (source: string, implicitMultiplication: boolean): [string, number] => {
    try {
      Symbolic.parse(source, { calls: "strict", implicitMultiplication });
    } catch (err) {
      assert.ok(err instanceof UnknownFunctionError, `${source}: ${err}`);
      assert.equal(err.name, "UnknownFunctionError");
      return [err.functionName, err.position];
    }
    return assert.fail(`${source} parsed`);
  };
  for (const implicit of [false, true]) {
    assert.deepEqual(unknown("f(2)", implicit), ["f", 0]);
    assert.deepEqual(unknown("1 + foo (2)", implicit), ["foo", 4]);
    assert.deepEqual(unknown("g(1,2)", implicit), ["g", 0]);
    assert.deepEqual(unknown("sin(f(2))", implicit), ["f", 4]);
    assert.deepEqual(unknown("x(x+1)", implicit), ["x", 0]);
    assert.deepEqual(unknown("mymax(1, 2)", implicit), ["mymax", 0]);
  }
  assert.deepEqual(unknown("1 2 xy g(3)", true), ["g", 7]);
  assert.deepEqual(unknown("x_1(2)", true), ["x_1", 0]);

  const strict = (source: string) =>
    Symbolic.toString(Symbolic.parse(source, { calls: "strict", implicitMultiplication: true }));
  assert.equal(strict("2x + 3(x+1)(x-1)"), "2*x + 3*(x + 1)*(x - 1)");
  assert.equal(strict("x sin(x)"), "x*sin(x)");
  assert.equal(strict("pi(x+1)"), "3.141592653589793*(x + 1)");
  for (const name of FUNCTION_NAMES) {
    const args = { sum: "i,1,3,i", product: "i,1,3,i", clamp: "1,2,3", piecewise: "1,2,3", log: "2,8" }[name];
    const binary = ["atan2", "hypot", "min", "max", "gcd", "lcm"].includes(name);
    const source = `${name}(${args ?? (binary ? "1,2" : "1")})`;
    assert.deepEqual(Symbolic.parse(source, { calls: "strict" }), Symbolic.parse(source));
  }
});

test("without the calls option an unknown call parses as before (issue #111)", () => {
  assert.equal(Symbolic.toString(Symbolic.parse("f(2)", { implicitMultiplication: true })), "f*2");
  assert.equal(Symbolic.toString(Symbolic.parse("foo(2)", { implicitMultiplication: true })), "f*o*o*2");
  assert.equal(Symbolic.toString(Symbolic.parse("x(x+1)", { implicitMultiplication: true })), "x*(x + 1)");
  assert.throws(() => Symbolic.parse("f(2)"), /^Error: Unexpected token at 1: \(2\)$/);
});

test("fromLatex with { calls: 'strict' } still reads products LaTeX spells unambiguously", () => {
  const read = (latex: string) =>
    Symbolic.toString(Symbolic.fromLatex(latex, { calls: "strict", implicitMultiplication: true }));
  assert.equal(read("x\\sin(x)"), "x*sin(x)");
  assert.equal(read("x \\frac12"), "x*(1/2)");
  assert.equal(read("x|y|"), "x*abs(y)");
  assert.equal(read("x\\pi\\sqrt{x}"), "x*3.141592653589793*sqrt(x)");
  assert.equal(read("a\\operatorname{sech}(x)"), "a*sech(x)");
  assert.throws(() => read("f\\left(2\\right)"), UnknownFunctionError);
});

test("evaluate gives NaN for an unbound variable, and throws with declaredVariables (issue #111)", () => {
  assert.ok(Number.isNaN(Symbolic.evaluate("a+1", {})));
  assert.throws(() => Symbolic.evaluate("a+1", {}, { declaredVariables: [] }), UndeclaredVariableError);
});

test("#107 evaluateExact throws for pi and e", () => {
  for (const source of ["pi", "2*pi", "e", "x + e", "-pi", "x^pi"]) {
    assert.throws(
      () => Symbolic.evaluateExact(source, { x: Rational.One }),
      /"(pi|e)" is not exactly representable as a Rational/,
      source,
    );
  }
  assert.throws(() => Symbolic.evaluateExact({ type: "const", value: Math.PI }), /"pi"/);
  // a branch that is not taken is not evaluated
  assert.equal(Symbolic.evaluateExact("piecewise(1 < 2, 1/2, pi)").toString(), "1/2");
});

test("#107 evaluateExact reads a constant as a small fraction when that round-trips, else as its shortest decimal", () => {
  const exact = (value: number) => Symbolic.evaluateExact({ type: "const", value }).toString();
  assert.equal(exact(1.234e-4), "617/5000000");
  assert.equal(exact(1e-7), "1/10000000");
  assert.equal(exact(3.14159265), "62831853/20000000");
  assert.equal(exact(-1.234e-4), "-617/5000000");
  assert.equal(exact(1e21), "1000000000000000000000");
  // unchanged: these convert back to the same double as a small fraction
  assert.equal(exact(0.1), "1/10");
  assert.equal(exact(0.25), "1/4");
  assert.equal(exact(1 / 7), "1/7");
  assert.equal(Symbolic.evaluateExact(Symbolic.simplify("1/7")).toString(), "1/7"); // simplify folds it to a float (#110)
  assert.equal(Symbolic.evaluateExact("1.234e-4 * x", { x: new Rational(2n) }).toString(), "617/2500000");
  // Rational.fromNumber itself is unchanged
  assert.equal(Rational.fromNumber(1.234e-4).toString(), "11/89141");
  assert.equal(Rational.fromNumber(Math.PI).toString(), "1146408/364913");
});

test("#112 solveSystemNumeric reports a singular Jacobian as SystemDidNotConvergeError", () => {
  assert.throws(
    () => Symbolic.solveSystemNumeric(["x + y - 2", "x + y - 3"], ["x", "y"], [0, 0]),
    SystemDidNotConvergeError,
  );
});

test("#112 solveSystemNumeric leaves the singular Jacobian of a symmetric system at the default guess", () => {
  const cases: Array<[string[], Record<string, number>]> = [
    [["x+y-3", "x*y-2"], { x: 2, y: 1 }],
    [["x^2+y^2-5", "x*y-2"], { x: 2, y: 1 }],
    [["x+y-10", "x*y-21"], { x: 7, y: 3 }],
    [["x+y+z-6", "x*y+y*z+z*x-11", "x*y*z-6"], { x: 3, y: 2, z: 1 }],
  ];
  for (const [equations, want] of cases) {
    const got = Symbolic.solveSystemNumeric(equations, Object.keys(want));
    for (const [name, value] of Object.entries(want)) {
      assert.ok(Math.abs(got[name] - value) < 1e-6, `${equations}: ${JSON.stringify(got)}`);
    }
  }
  // no solution: x + y cannot be both 3 and 4, x*y = 5 has no real pair with sum 3
  for (const equations of [
    ["x+y-3", "x+y-4"],
    ["x+y-3", "x*y-5"],
  ]) {
    assert.throws(() => Symbolic.solveSystemNumeric(equations, ["x", "y"]), SystemDidNotConvergeError);
  }
});

test("#112 solveSystem keeps throwing SingularSystemError, and solves a badly scaled regular system", () => {
  assert.throws(() => Symbolic.solveSystem(["x + y - 2", "2*x + 2*y - 4"], ["x", "y"]), SingularSystemError);
  const { x, y } = Symbolic.solveSystem(["1000000*x + y - 1000001", "x - y"], ["x", "y"]);
  assert.ok(Math.abs(x - 1) < 1e-9 && Math.abs(y - 1) < 1e-9);
});

test("#112 solveOde2ndOrderConstCoeff solves initial conditions given far from 0", () => {
  // y'' - y = 0 with y(30) = 1, y'(30) = 0 is cosh(x - 30); the e^-30 column used to be dropped
  const y = Symbolic.solveOde2ndOrderConstCoeff(1, 0, -1, 30, 1, 0);
  for (const x of [28, 30, 31]) {
    assert.ok(Math.abs(Symbolic.evaluate(y, { x }) - Math.cosh(x - 30)) < 1e-9);
  }
});

test("fromLatex with implicitMultiplication keeps a letter apart from the function after it (issue #187)", () => {
  assert.equal(latexIm("a\\sin(x)"), "a*sin(x)");
  assert.equal(latexIm("a\\sin x"), "a*sin(x)");
  assert.equal(latexIm("a \\sin(x)"), "a*sin(x)");
  assert.equal(latexIm("a\\operatorname{sech}(x)"), "a*sech(x)");
  assert.equal(latexIm("a\\cos^{2}(x)"), "a*cos(x)^2");
  assert.equal(latexIm("a\\operatorname{arcsinh}(x)"), "a*asinh(x)");
  assert.equal(latexIm("\\frac{a\\tan(x)}{2}"), "a*tan(x)/2");
  assert.equal(latexIm("x_{a}\\sin(x)"), "x_a*sin(x)");
  // every function name LaTeX has, after every letter
  for (const name of FUNCTION_NAMES) {
    if (["piecewise", "sum", "product", "clamp", "log"].includes(name)) continue;
    const call = ["atan2", "hypot", "min", "max", "gcd", "lcm"].includes(name) ? `${name}(x, y)` : `${name}(x)`;
    for (const letter of "abcdfghijklmnopqrstuvwxyz") {
      const product = Symbolic.parse(`${letter}*${call}`);
      const source = `${letter}${Symbolic.toLatex(call)}`;
      assert.deepEqual(Symbolic.fromLatex(source, IM), product, source);
    }
  }
});

test("a function name is never joined across white space (issue #195)", () => {
  assert.equal(Symbolic.toString(Symbolic.parse("a sin(x)", IM)), "a*sin(x)");
  assert.equal(Symbolic.toString(Symbolic.parse("a\tsin (x)", IM)), "a*sin(x)");
  assert.equal(Symbolic.toString(Symbolic.parse("a sin(x)", { ...IM, calls: "strict" })), "a*sin(x)");
  assert.equal(Symbolic.toString(Symbolic.parse("a cos(x) sin(x)", IM)), "a*cos(x)*sin(x)");
  assert.equal(Symbolic.toString(Symbolic.parse("p i", IM)), "p*i");
  assert.equal(Symbolic.toString(Symbolic.parse("asin (x)", IM)), "asin(x)");
  const functions = { af: { params: ["t"], body: Symbolic.parse("t^2") } };
  assert.throws(() => Symbolic.parse("a f(x)", { functions }), /white space in "a f\("/);
  // for every function and letter, with and without implicit multiplication
  for (const name of FUNCTION_NAMES) {
    for (const letter of "abcdfghijklmnopqrstuvwxyz") {
      if (!FUNCTION_NAMES.includes(letter + name)) continue;
      const args = ["atan2", "hypot"].includes(name) ? "x, y" : "x";
      const source = `${letter} ${name}(${args})`;
      assert.deepEqual(Symbolic.parse(source, IM), Symbolic.parse(`${letter}*${name}(${args})`), source);
      assert.throws(() => Symbolic.parse(source), /white space/, source);
    }
  }
});

test("fromLatex without implicitMultiplication refuses a letter before a function (issue #195)", () => {
  assert.throws(() => latex("a\\sin(x)"), /white space in "a sin\("/);
  assert.throws(() => latex("x\\sin(x)"), /Unexpected token/);
  assert.throws(() => latex("a\\operatorname{sech}(x)"), /white space/);
  assert.throws(() => latex("\\frac{a\\tan(x)}{2}"), /white space/);
  assert.equal(latex("a\\cdot\\sin(x)"), "a*sin(x)");
  assert.equal(latex("\\arcsin(x)"), "asin(x)");
});

test("fromLatex with implicitMultiplication: a function name typed as letters still takes a braced argument", () => {
  assert.equal(latexIm("sin{x}"), "sin(x)");
  assert.equal(latexIm("sin\\frac{x}{2}"), "sin(x/2)");
  assert.equal(latexIm("sin\\left(x\\right)"), "sin(x)");
  assert.equal(latexIm("x\\frac12"), "x*(1/2)");
  assert.equal(latexIm("2\\sqrt[5]{x}"), "2*x^(1/5)");
  assert.equal(latexIm("1/2\\sin(x)"), "1/2*sin(x)");
});

test("toString and toLatex keep the parentheses of a negative constant base (issue #188)", () => {
  const power = Symbolic.simplify("(-2)^x");
  assert.equal(Symbolic.toString(power), "(-2)^x");
  assert.equal(Symbolic.toLatex(power), "(-2)^{x}");
  assert.equal(Symbolic.evaluate(Symbolic.toString(power), { x: 2 }), 4);
  assert.equal(Symbolic.evaluate(Symbolic.fromLatex(Symbolic.toLatex(power)), { x: 2 }), 4);
  assert.equal(Symbolic.toString(Symbolic.simplify("(-0.5)^x")), "(-0.5)^x");
  // no parentheses where the sign cannot be misread
  const minusTwo = { type: "const", value: -2 } as const;
  const x = { type: "var", name: "x" } as const;
  assert.equal(Symbolic.toString({ type: "pow", base: x, exp: minusTwo }), "x^-2");
  assert.equal(Symbolic.toLatex({ type: "pow", base: x, exp: minusTwo }), "x^{-2}");
  assert.equal(Symbolic.toString({ type: "mul", left: minusTwo, right: x }), "-2*x");
  assert.equal(Symbolic.toString({ type: "sub", left: x, right: minusTwo }), "x - -2");
  assert.equal(Symbolic.toString(Symbolic.parse("-2^x")), "-2^x");
});

test("simplify does not confuse (-2)^x with -(2^x) (issue #188)", () => {
  // terms are grouped by their text, so the two used to cancel to 0
  const e = Symbolic.simplify("sin((-2)^x) - sin(-(2^x))");
  assert.ok(Math.abs(Symbolic.evaluate(e, { x: 2 }) - 2 * Math.sin(4)) < 1e-12);
});

test("toString round-trips a negative constant in every operand position (issue #188)", () => {
  const minusTwo = { type: "const", value: -2 } as const;
  const three = { type: "const", value: 3 } as const;
  const ops = ["add", "sub", "mul", "div", "pow"] as const;
  const build = (op: (typeof ops)[number], l: Expr, r: Expr): Expr =>
    op === "pow" ? { type: "pow", base: l, exp: r } : { type: op, left: l, right: r };
  const leaves: Expr[] = [minusTwo, three, { type: "neg", arg: minusTwo }];
  for (const outer of ops)
    for (const inner of ops)
      for (const a of leaves)
        for (const b of leaves)
          for (const c of leaves)
            for (const e of [build(outer, build(inner, a, b), c), build(outer, a, build(inner, b, c))]) {
              const text = Symbolic.toString(e);
              assert.equal(Symbolic.evaluate(text), Symbolic.evaluate(e), text);
              const tex = Symbolic.toLatex(e);
              assert.equal(Symbolic.evaluate(Symbolic.fromLatex(tex)), Symbolic.evaluate(e), tex);
            }
});

const EXACT = { exact: true } as const;
const expandExact = (e: string) => Symbolic.toString(Symbolic.expand(e, EXACT));
const factorExactText = (e: string, variable = "x") => Symbolic.toString(Symbolic.factor(e, variable, EXACT));

test("expand with { exact: true } keeps rational constants as fractions (issue #185)", () => {
  assert.equal(expandExact("(x+1/2)^2"), "x^2 + x + 1/4");
  assert.equal(expandExact("(x/2+1/3)^3"), "x^3/8 + x^2/4 + x/6 + 1/27");
  assert.equal(expandExact("(x-1)*(x+1)/3 + 1/3"), "x^2/3");
  assert.equal(expandExact("sin((x+1/2)^2)"), "sin(x^2 + x + 1/4)");
  assert.equal(expandExact("(a/2+b/3)^2"), "a^2/4 + a*b/3 + b^2/9");
  // a constant denominator is distributed, whichever way the coefficient is written
  for (const e of ["3/2*(x+1)", "3*(x+1)/2", "(3*x+3)/2"]) assert.equal(expandExact(e), "3*x/2 + 3/2", e);
  assert.equal(expandExact("(2*x+1)/x"), "(2*x + 1)/x");
  assert.equal(expandExact("(x+1)/0"), "(x + 1)/0");
  // the default is as before
  assert.equal(Symbolic.toString(Symbolic.expand("(x+1)/2", {})), "(x + 1)/2");
  assert.equal(Symbolic.toString(Symbolic.expand("(x+1/2)^2", { exact: false })), "x^2 + x + 0.25");
});

test("factor with { exact: true } factors over the rationals (issue #185)", () => {
  assert.equal(factorExactText("x^2-1/4"), "(x - 1/2)*(x + 1/2)");
  assert.equal(factorExactText("y^2-1/9", "y"), "(y - 1/3)*(y + 1/3)");
  assert.equal(factorExactText("x^2/2+1/2"), "(x^2 + 1)/2");
  assert.equal(factorExactText("1-x^2"), "-((x - 1)*(x + 1))");
  assert.equal(factorExactText("2*x^3-x^2+2*x-1"), "2*((x - 1/2)*(x^2 + 1))");
  assert.equal(factorExactText("(x-1)^3*(x+2)^2"), "(x - 1)^3*(x + 2)^2");
  assert.equal(factorExactText("x^2*(x-1/3)"), "x^2*(x - 1/3)");
  // no float version of these: the coefficients are not integers
  assert.equal(factorExactText("(x-1/2)*(x-1/3)"), "(x - 1/2)*(x - 1/3)");
  assert.equal(factorExactText("(x-1/2)*(x-1/3)*(x-1/5)*(x+2/7)"), "(x - 1/2)*(x - 1/3)*(x - 1/5)*(x + 2/7)");
  assert.equal(factorExactText("x^2-0.25"), "(x - 1/2)*(x + 1/2)");
  // decimals are fractions before they are added up, not after (0.1 + 0.2 is 0.30000000000000004)
  assert.equal(factorExactText("0.1*x^2 + 0.2*x^2 - 0.3"), "3*((x - 1)*(x + 1))/10");
  assert.equal(factorExactText("x - 1.5 - 7/6"), "x - 8/3");
  assert.equal(factorExactText("6/4"), "3/2");
  assert.equal(factorExactText("x-x"), "0");
});

test("factor with { exact: true } leaves alone what has no rational factors", () => {
  assert.equal(factorExactText("x^2-2"), "x^2 - 2");
  assert.equal(factorExactText("x^7-1"), "x^7 - 1", "degree limit");
  assert.equal(factorExactText("sin(x)"), "sin(x)");
  assert.equal(factorExactText("x*y - y"), "x*y - y", "another variable");
  assert.equal(factorExactText("x^2 - sqrt(2)/3"), "x^2 - sqrt(2)/3");
  assert.equal(factorExactText("1/x + 1/3"), "1/x + 1/3");
  assert.equal(factorExactText("x^2/0"), "x^2/0");
  // two roots that differ by less than the float version's tolerance
  assert.equal(factorExactText("(x-1/100000)*(x-1/100001)"), "(x - 1/100000)*(x - 1/100001)");
  // 3^40 is not a safe integer, so the constant cannot be written
  const huge = "(x-1/12157665459056928801)*(x-1)";
  assert.doesNotThrow(() => factorExactText(huge));
});

test("factor with { exact: true } does not search the divisors of a large coefficient", () => {
  // the divisor search would test 1e15 candidates
  assert.equal(factorExactText("(x-10000019)*(x-10000079)*(x^2+1)"), "(x - 10000019)*(x - 10000079)*(x^2 + 1)");
  assert.equal(factorExactText("x^3 - 1000000000000037"), "x^3 - 1000000000000037");
});

test("factor and expand with { exact: true } preserve the value and find every rational root", () => {
  fc.assert(
    fc.property(
      fc.array(fc.tuple(fc.integer({ min: -30, max: 30 }), fc.integer({ min: 1, max: 12 })), {
        minLength: 1,
        maxLength: 4,
      }),
      fc.integer({ min: -9, max: 9 }).filter((n) => n !== 0),
      fc.constantFrom("", "*(x^2+x+1)", "*(x^2-2)"),
      (roots, scale, irreducible) => {
        const source = `${scale}/7${roots.map(([p, q]) => `*(x-(${p}/${q}))`).join("")}${irreducible}`;
        const expanded = Symbolic.expand(source, EXACT);
        const factored = Symbolic.factor(expanded, "x", EXACT);
        for (const x of [new Rational(2, 3), new Rational(-5), new Rational(7, 11)]) {
          const expected = Symbolic.evaluateExact(source, { x }).toString();
          assert.equal(Symbolic.evaluateExact(expanded, { x }).toString(), expected, source);
          assert.equal(Symbolic.evaluateExact(factored, { x }).toString(), expected, source);
        }
        assert.deepEqual(Symbolic.factor(source, "x", EXACT), factored, source);
        const text = Symbolic.toString(factored);
        for (const [p, q] of roots) {
          const root = new Rational(p, q);
          const factor = p === 0 ? /(^|[^a-z])x(?! [+-])/ : `x ${p < 0 ? "+" : "-"} ${root.abs()})`;
          assert.ok(typeof factor === "string" ? `${text})`.includes(factor) : factor.test(text), `${source}: ${text}`);
        }
      },
    ),
    { numRuns: 200, seed: 185 },
  );
});

const define = (params: string[], body: string, functions?: ParseOptions["functions"]): HostFunction => ({
  params,
  body: Symbolic.parse(body, { functions }),
});

test("parse with { functions } replaces a call by the body (issue #186)", () => {
  const f = define(["t"], "t^2 + x");
  const swap = define(["a", "b"], "a - 2*b");
  const functions = { f, swap, foo: define(["u"], "sin(u)"), zero: define([], "x + 1") };
  const read = (source: string, options: ParseOptions = {}) =>
    Symbolic.toString(Symbolic.parse(source, { functions, ...options }));
  assert.equal(read("f(2)"), "2^2 + x");
  assert.equal(read("3*f(y+1)^2"), "3*((y + 1)^2 + x)^2");
  assert.equal(read("f(f(1))"), "(1^2 + x)^2 + x");
  assert.equal(read("swap(b, a)"), "b - 2*a", "all parameters are replaced at once");
  assert.equal(read("f(t)"), "t^2 + x");
  assert.equal(read("zero()*2"), "(x + 1)*2");
  assert.equal(read("f + 1"), "f + 1", "without parentheses it is a variable");
  assert.equal(read("sin(f(0))"), "sin(0^2 + x)");
  assert.equal(read("piecewise(x < 1, f(1), f(2))"), "piecewise(x<1, 1^2 + x, 2^2 + x)");
  // with implicit multiplication, alone and with strict calls
  for (const calls of [undefined, "strict"] as const) {
    assert.equal(read("2f(3)", { implicitMultiplication: true, calls }), "2*(3^2 + x)");
    assert.equal(read("f(3)(x+1)", { implicitMultiplication: true, calls }), "(3^2 + x)*(x + 1)");
    assert.equal(read("x foo(2)", { implicitMultiplication: true, calls }), "x*sin(2)");
  }
  assert.equal(read("xf(2)", { implicitMultiplication: true }), "x*(2^2 + x)");
  assert.throws(() => read("xf(2)", { implicitMultiplication: true, calls: "strict" }), UnknownFunctionError);
  assert.throws(() => read("h(2)", { calls: "strict" }), UnknownFunctionError);
  assert.throws(() => read("foo + 1", { implicitMultiplication: true }), /Function foo needs parentheses/);
  // the definition is not changed
  assert.equal(Symbolic.toString(f.body), "t^2 + x");
  assert.equal(Symbolic.toString(Symbolic.parse("f(2)", { implicitMultiplication: true, functions: {} })), "f*2");
});

test("parse with { functions }: a function that uses another keeps that definition", () => {
  const f = define(["t"], "t^2");
  const g = define(["t"], "f(t) + 1", { f });
  const later = define(["t"], "t^3");
  assert.equal(Symbolic.toString(Symbolic.parse("g(x)", { functions: { f: later, g } })), "x^2 + 1");
  // there is no recursion: in its own body the name is not a function yet
  assert.throws(() => define(["n"], "n*r(n-1)"), /Unexpected token/);
});

test("parse with { functions } refuses a wrong argument count and bad definitions", () => {
  const body = Symbolic.parse("t");
  const functions = { f: { params: ["t"], body }, h: { params: ["a", "b"], body }, z: { params: [], body } };
  for (const [source, message] of [
    ["f()", "f() expects 1 argument (t), got 0"],
    ["f(1, 2)", "f() expects 1 argument (t), got 2"],
    ["h(1)", "h() expects 2 arguments (a, b), got 1"],
    ["z(1)", "z() expects 0 arguments, got 1"],
  ]) {
    assert.throws(() => Symbolic.parse(source, { functions }), { message });
  }
  assert.throws(() => Symbolic.parse("f(1", { functions }), /Expected '\)'/);
  // names are checked even if nothing calls them
  for (const name of [...FUNCTION_NAMES, "pi", "e"]) {
    assert.throws(() => Symbolic.parse("1", { functions: { [name]: { params: ["t"], body } } }), /is built in/, name);
  }
  for (const name of ["", "2f", "f g", "f(", "é"]) {
    assert.throws(() => Symbolic.parse("1", { functions: { [name]: { params: [], body } } }), /not a valid function/);
  }
  for (const params of [["t", "t"], ["e"], ["pi"], ["1"], [""]]) {
    assert.throws(() => Symbolic.parse("1", { functions: { f: { params, body } } }), /functions: /, `${params}`);
  }
  const untyped = { f: { params: ["t"], body: "t^2" } } as unknown as Record<string, HostFunction>;
  assert.throws(() => Symbolic.parse("f(1)", { functions: untyped }), /needs \{ params: string\[\], body: Expr \}/);
  // names of Object.prototype are ordinary names
  assert.throws(() => Symbolic.parse("toString(1)", { functions }), /Unexpected token/);
  const own = { toString: { params: ["t"], body } };
  assert.equal(Symbolic.toString(Symbolic.parse("toString(1)", { functions: own })), "1");
});

test("parse with { functions } does not let a sum index capture a variable", () => {
  // an index in the body, and an argument with a variable of the same name
  const total = define(["t"], "sum(i, 1, 3, i*t)");
  const read = (source: string, functions: ParseOptions["functions"]) => Symbolic.parse(source, { functions });
  const renamed = read("total(i)", { total });
  assert.equal(Symbolic.toString(renamed), "sum(i_1, 1, 3, i_1*i)");
  assert.equal(Symbolic.evaluate(renamed, { i: 10 }), 60);
  assert.equal(Symbolic.toString(read("total(i_1 + i)", { total })), "sum(i_2, 1, 3, i_2*(i_1 + i))");
  assert.equal(Symbolic.toString(read("total(x)", { total })), "sum(i, 1, 3, i*x)");
  // nested sums whose indices both clash, and total inside the sum over i
  const nested = define(["t"], "sum(i, 1, 2, product(j, 1, 2, i + j + t))");
  assert.equal(
    Symbolic.evaluate(read("nested(i*j)", { nested }), { i: 3, j: 5 }),
    Symbolic.evaluate("sum(a, 1, 2, product(b, 1, 2, a + b + 15))"),
  );
  assert.equal(Symbolic.evaluate(read("sum(i, 1, 2, total(i))", { total })), 18);
  // a parameter hidden by an index in the body
  const hidden = define(["i"], "i + sum(i, 1, i, i)");
  assert.equal(Symbolic.evaluate(read("hidden(3)", { hidden })), 9);
  // a free variable of the body under an index of the caller's
  const f = define(["t"], "t + x");
  assert.throws(() => read("sum(x, 1, 3, f(1))", { f }), /f\(\) uses the variable x, which is the index/);
  assert.throws(() => read("product(x, 1, 3, sum(k, 1, 2, f(k)))", { f }), /rename the index/);
  assert.equal(Symbolic.evaluate(read("sum(k, f(0), 3, f(k)) + f(1)", { f }), { x: 1 }), 11);
  assert.equal(Symbolic.evaluate(read("sum(t, 1, 3, f(t))", { f }), { x: 0 }), 6);
});

test("parse with { functions }: deeply nested calls parse in linear time", () => {
  const twice = define(["t"], "t + t");
  const depth = 60; // 2^60 leaves if every use were walked
  const e = Symbolic.parse(`${"twice(".repeat(depth)}x${")".repeat(depth)}`, { functions: { twice } });
  assert.equal(e.type, "add");
});

test("fromLatex with { functions }", () => {
  const functions = { f: define(["t"], "t^2 + x"), foo: define(["a", "b"], "a/b") };
  const read = (source: string, options: ParseOptions = {}) =>
    Symbolic.toString(Symbolic.fromLatex(source, { functions, ...options }));
  assert.equal(read("f\\left(2\\right)"), "2^2 + x");
  assert.equal(read("\\operatorname{foo}\\left(1, \\frac{x}{2}\\right)"), "1/(x/2)");
  assert.equal(read("\\frac{f(1)}{2}"), "(1^2 + x)/2");
  assert.equal(read("2\\operatorname{foo}(x,3)", IM), "2*(x/3)");
  assert.equal(read("a\\operatorname{foo}(x,3)", IM), "a*(x/3)");
  assert.equal(read("\\sin f(2)", IM), "sin(2^2 + x)");
  // only parentheses make a call
  assert.equal(read("f\\frac12", IM), "f*(1/2)");
  assert.equal(read("f{x}", IM), "f*x");
  assert.equal(read("sin\\frac{x}{2}", IM), "sin(x/2)");
  // a name at the end of a built-in one does not take its argument away
  const ends = { n: define(["t"], "t+1"), os: define(["t"], "t+2"), xsin: define(["t"], "t+3") };
  assert.equal(read("sin{x} + n(x)", { ...IM, functions: ends }), "sin(x) + x + 1");
  assert.equal(read("2cos\\frac{x}{2} + os(x)", { ...IM, functions: ends }), "2*cos(x/2) + x + 2");
  assert.equal(read("xn{x}", { ...IM, functions: ends }), "x*n*x");
  assert.throws(() => read("xsin{x}", { ...IM, functions: ends }), /Function xsin needs parentheses/);
  assert.throws(() => read("f\\frac12"), /Function f needs parentheses/);
  assert.throws(() => read("\\operatorname{foo}^{2}(x,3)"), /Function foo needs parentheses/);
  assert.throws(() => read("\\operatorname{bar}(x)"), /Unsupported LaTeX construct/);
});

// -- step budget (issue #192) -------------------------------------------------
const tower = (n: number): string => Array(n).fill("x").join("^");

test("maxSteps stops simplify, differentiate, integrate and solve with a StepLimitError (issue #192)", () => {
  const sum = "x^3*sum(i, 1, 1000000000, i) - 1"; // evaluated by a loop
  const runs: [string, (maxSteps: number) => unknown][] = [
    ["integrate a power tower", (maxSteps) => Symbolic.integrate(tower(60), "x", { maxSteps })],
    ["differentiate a power tower", (maxSteps) => Symbolic.differentiate(tower(60), "x", { maxSteps })],
    ["simplify", (maxSteps) => Symbolic.simplify(`(${tower(60)})^2 + sin(${tower(60)})`, { maxSteps })],
    ["simplify, exact", (maxSteps) => Symbolic.simplify(`(${tower(60)})^2`, { maxSteps, exact: true })],
    [
      "simplify, a coefficient of 100 million bits",
      (n) => Symbolic.simplify("(((2*x)^1000)^1000)^100", { maxSteps: n }),
    ],
    ["solve, divisors of a large coefficient", (maxSteps) => Symbolic.solve("x^3 + x + 1000000007", "x", { maxSteps })],
    ["solve, a long sum as a coefficient", (maxSteps) => Symbolic.solve(sum, "x", { maxSteps })],
    ["integrate, a long sum in the integrand", (maxSteps) => Symbolic.integrate(`1/(${sum})`, "x", { maxSteps })],
  ];
  for (const [name, run] of runs) {
    for (const maxSteps of [1, 500]) {
      assert.throws(
        () => run(maxSteps),
        (e: unknown) => e instanceof StepLimitError && e.name === "StepLimitError" && e.maxSteps === maxSteps,
        name,
      );
    }
  }
});

test("maxSteps: the same input stops at the same count, and the result is the one without a limit (issue #192)", () => {
  const cases: [string, (options?: StepLimitOptions) => unknown][] = [
    ["simplify", (o) => Symbolic.simplify("(x+1)^2 - x^2 - 2*x + sin(x)/2", o)],
    ["differentiate", (o) => Symbolic.differentiate("x^2*sin(x)/(1 + x)", "x", o)],
    ["integrate", (o) => Symbolic.integrate("2*x*sin(x^2) + 1/(x^2 - 1)", "x", o)],
    ["solve", (o) => Symbolic.solve("x^3 - 6*x^2 + 11*x - 6", "x", o)],
  ];
  for (const [name, run] of cases) {
    const stops = (maxSteps: number): boolean => {
      try {
        assert.deepEqual(run({ maxSteps }), run(), name);
        return false;
      } catch (e) {
        if (e instanceof StepLimitError) return true;
        throw e;
      }
    };
    // bisect for the exact number of steps
    let lo = 0;
    let hi = 1_000_000;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (stops(mid)) lo = mid;
      else hi = mid;
    }
    assert.ok(hi < 100_000, `${name} takes ${hi} steps`);
    for (let i = 0; i < 3; i++) {
      assert.ok(stops(hi - 1), name);
      assert.ok(!stops(hi), name);
    }
    assert.deepEqual(run({ maxSteps: Number.POSITIVE_INFINITY }), run());
    assert.deepEqual(run({}), run());
  }
});

test("expand collects like terms before it multiplies long sums, and takes maxSteps (issue #228)", () => {
  // was a sum of 3^18 products, more than the memory of Node can hold
  for (const exact of [false, true]) {
    const text = "(((((3+x)+(y^2))^3)^2)^3)";
    const expanded = Symbolic.expand(text, { exact, maxSteps: 1_000_000 });
    assert.equal(Symbolic.toString(expanded).split(" + ").length, 190);
    const at = { x: 0.5, y: 0.25 };
    assert.ok(Math.abs(Symbolic.evaluate(expanded, at) / 3.5625 ** 18 - 1) < 1e-12);
    // 22 million different terms: stopped before they fill the memory
    assert.throws(() => Symbolic.expand("(((x+y+z+1)^8)^8)^8", { exact, maxSteps: 200_000 }), StepLimitError);
  }
  // constants that are not folded yet do not keep like terms apart
  for (const text of ["((x/2^2+1)^8)^2", "((x/(-2)+1)^8)^2", "((x/(1+1)+1)^8)^2", "((x^(1+1)+1)^8)^2"]) {
    for (const exact of [false, true]) {
      const terms = Symbolic.toString(Symbolic.expand(text, { exact })).split(/ [+-] /);
      assert.equal(terms.length, 17, `${text}, exact: ${exact}`);
    }
  }
  assert.throws(() => Symbolic.expand("x", { maxSteps: 0 }), RangeError);
  assert.equal(Symbolic.toString(Symbolic.expand("(x+1)^2", { maxSteps: 1_000 })), "x^2 + 2*x + 1");
  assert.throws(() => Symbolic.expand("(x+1)^2", { maxSteps: 1 }), StepLimitError);
});

test("maxSteps counts long coefficients by their length (issue #230)", () => {
  // Without a limit these take seconds (or did); one step for each term made that 23,000 and 1,400 steps.
  for (const text of [
    "((31*y)^67)^4*(84-z^5-26*y)/((((5/3)*y)^294)^11*(18*y-88-x/2-y^5))",
    "(x^200)/(7^200-1e200*(x+1))",
    "((5*x/7)^1000)^60", // one power, stopped before it starts
  ]) {
    assert.throws(() => Symbolic.simplify(text, { maxSteps: 100_000 }), StepLimitError, text);
  }
  // Long coefficients of powers of 2 and 10 are reduced in a few rounds, so they cost no more than before.
  for (const text of ["x^100/(1024*x+0.5)", "(8*x^50+0.5*x)/(1e6*x+0.001)", "x^100*(x+1)/((2+1000*x)*(x+2))"]) {
    assert.doesNotThrow(() => Symbolic.simplify(text, { maxSteps: 10_000 }), text);
  }
  // Short coefficients cost no more than before. (The result is simplified once more, issue #221.)
  assert.doesNotThrow(() => Symbolic.simplify("(x+1)^8*(x^7+3*x+1)/((x+1)^7*(x^8-x+5))", { maxSteps: 3_000 }));
});

test("maxSteps stops inside one very long gcd (issue #234)", () => {
  // Watch what each gcd reports; the steps are compared, not the time.
  let count: ((steps: number) => void) | undefined;
  let reported = 0;
  Object.defineProperty(gcdWork, "count", {
    configurable: true,
    get: () =>
      count &&
      ((steps: number) => {
        reported += steps;
        count?.(steps);
      }),
    set: (value: typeof count) => {
      count = value;
    },
  });
  try {
    // Counted after the last round only, these reached 900,000 to 10 million steps.
    for (const text of ["((2/3)^384)^302+y", "(((2/3)^384)^302+y)^8", "(x+((2/3)^205)^544)^7"]) {
      reported = 0;
      assert.throws(() => Symbolic.simplify(text, { exact: true, maxSteps: 100_000 }), StepLimitError, text);
      assert.ok(reported < 300_000, `${text}: ${reported} steps`);
    }
    // The parts add up to the count of the whole.
    const [a, b] = [3n ** 9_000n, 2n ** 14_000n + 1n];
    let rounds = 0;
    for (let [x, y] = [a, b]; y; [x, y] = [y, x % y]) rounds++;
    assert.ok(rounds > 5_000);
    const parts: number[] = [];
    count = (steps) => parts.push(steps);
    bgcd(a, b);
    assert.equal(parts.length, Math.ceil(rounds / 1_000));
    assert.equal(
      parts.reduce((sum, part) => sum + part, 0),
      Math.floor((rounds * b.toString(16).length) / 2_340),
    );
  } finally {
    delete gcdWork.count;
  }
  assert.equal(gcdWork.count, undefined);
});

test("maxSteps: a spent budget does not leak into the next call, and a bad value throws (issue #192)", () => {
  assert.throws(() => Symbolic.integrate("sin(x)", "x", { maxSteps: 1 }), StepLimitError);
  assert.equal(Symbolic.toString(Symbolic.integrate("cos(x)")), "sin(x)");
  assert.throws(() => Symbolic.integrate("x^x", "x", { maxSteps: 100_000 }), NotIntegrableError);
  assert.equal(Symbolic.toString(Symbolic.differentiate("sin(x)")), "cos(x)");
  for (const maxSteps of [0, -1, 1.5, Number.NaN, "5" as unknown as number, null as unknown as number]) {
    assert.throws(() => Symbolic.simplify("x + x", { maxSteps }), RangeError, String(maxSteps));
  }
});

test("fromLatex without implicitMultiplication refuses \\pi next to a name or number (issue #207)", () => {
  for (const source of [
    "a\\pi",
    "a \\pi",
    "\\pi a",
    "\\pi\\, x",
    "\\pi\\pi",
    "\\pi 2",
    "x_{1}\\pi",
    "\\frac{a\\pi}{2}",
    "2\\pi",
  ]) {
    assert.throws(() => latex(source), /implicitMultiplication/, source); // was the variable api, pia, pix, ...
  }
  assert.equal(latexIm("a\\pi"), latex("a\\cdot\\pi"));
  assert.equal(latex("2\\cdot\\pi\\cdot x"), "2*3.141592653589793*x");
  assert.equal(latex("x^\\pi"), "x^3.141592653589793");
  assert.equal(latex("\\pi+a"), "3.141592653589793 + a");
  assert.equal(latex("\\pi\\le a"), Symbolic.toString(Symbolic.parse("pi<=a")));
  // a subscript belongs to the name, and plain text is not affected
  assert.equal(latex("\\pi_{1}"), "pi_1");
  assert.equal(Symbolic.toString(Symbolic.parse("a b")), "ab");
});

test("simplify gives up early on a division or a power that cannot give a shorter form (issue #214)", () => {
  // each used to need over a hundred million steps, or all memory
  for (const [text, want] of [
    ["((1e100-1e200)+(x+3))/((x^200)^200)", "(-1e+200 + x)/(x^200)^200"],
    ["(x+3)/((x^200)^200)", "(x + 3)/(x^200)^200"],
    ["(((2*x)^1000)^1000)^1000", "(((2*x)^1000)^1000)^1000"],
    ["x+((((2*x)^1000)^1000)^1000)^1000", "x + ((((2*x)^1000)^1000)^1000)^1000"], // was "Maximum BigInt size exceeded"
  ]) {
    assert.equal(Symbolic.toString(Symbolic.simplify(text, { maxSteps: 2_000_000 })), want, text);
  }
  // coefficients of 8,000 bits, all with a common factor (issue #221)
  for (const [text, want] of [
    ["((2*x)^1000)^8*(x+1)/(((2*x)^1000)^8*(x+2))", "(x + 1)/(x + 2)"],
    ["((2*x)^1000)^9*(x+1)/(((2*x)^1000)^9*(x^2-1))", "1/(x - 1)"],
    ["((2*x)^1000)^9*(x+y)/(((2*x)^1000)^9*(x+2*y))", "(x + y)/(x + 2*y)"],
    ["((2*x)^1000)^9*(3*x+3*y)/(((2*x)^1000)^9*(x+y))", "3"],
  ]) {
    assert.equal(Symbolic.toString(Symbolic.simplify(text, { maxSteps: 2_000_000 })), want, text);
  }
  // far longer ones without one are left alone: dividing them took 20 seconds that were not counted as steps
  const long = "(((3*x)^1000)^200*y+1)/(((7*x)^1000)^200*z+1)";
  assert.throws(() => Symbolic.simplify(long, { maxSteps: 100_000 }), StepLimitError);
  const start = process.cpuUsage().user;
  assert.equal(Symbolic.toString(Symbolic.simplify(long)), long.replaceAll("+", " + "));
  const seconds = (process.cpuUsage().user - start) / 1e6;
  assert.ok(seconds < 5, `${seconds} s`);
  // below that limit, but with nothing in common: each step of the division took 85 microseconds
  const apart = "(((29*y)^171)^8*y+((7*y)^171)^8+((31*y)^171)^8)/(z+2+x+y)";
  const began = process.cpuUsage().user;
  Symbolic.simplify(apart, { maxSteps: 200_000 });
  assert.ok((process.cpuUsage().user - began) / 1e6 < 2);
  // a quotient of up to 400 terms is still found
  assert.equal(Symbolic.toString(Symbolic.simplify("(x^300-1)*(x-1)/(x-1)", { maxSteps: 2_000_000 })), "x^300 - 1");
  assert.equal(Symbolic.toString(Symbolic.simplify("((2*x)^1000)^50/((2*x)^1000)^50")), "1");
});

test("simplify gives up early when a long division makes the coefficients too long (issue #217)", () => {
  const start = process.cpuUsage(); // not the clock, which other programs slow down
  for (const [text, want] of [
    ["(x^200)/(7^200-1e200*(x+1))", /^x\^200\//], // took 90 s
    ["(x^390)/(3^200*x^2-1e300*x+7^90)", /^x\^390\//],
  ] as const) {
    assert.match(Symbolic.toString(Symbolic.simplify(text)), want);
  }
  const { user, system } = process.cpuUsage(start);
  assert.ok(user + system < 20e6, "about half a second together");
});

test("simplify still finds a common factor of a high degree (issue #217)", () => {
  // The coefficients on the way to the common factor are much longer than those of the result.
  const factor = "(x^20 + 3*x^13 - 7*x^6 + 11*x - 5)";
  const text = `(x^19 + 7*x^3 + 11)*${factor}/((x^18 - 5*x^7 + 13)*${factor})`;
  const simplified = Symbolic.simplify(Symbolic.expand(text));
  assert.equal(Symbolic.toString(simplified), "(x^19 + 7*x^3 + 11)/(x^18 - 5*x^7 + 13)");
  assert.equal(Symbolic.toString(Symbolic.simplify("(x^300-7^300)/(x-7)*(x-7)")), "x^300 - 3.38385702007491e+253");
});

test("simplify keeps a form whose coefficients do not fit in a double (issue #206)", () => {
  const cases: [string, number][] = [
    ["((2*x)^1000)^1000", 0.5], // was Infinity*x^1000000
    ["((x/2)^1000)^1000", 2], // was x^1000000/Infinity
    ["((2*x)^1000)^2", 0.5], // was Infinity*x^2000
    ["((2*x)^1000*y)^2 + y - y", 0.5],
  ];
  for (const [text, x] of cases) {
    const simplified = Symbolic.simplify(text);
    assert.doesNotMatch(Symbolic.toString(simplified), /Infinity|NaN/, text);
    assert.equal(Symbolic.evaluate(simplified, { x, y: 1 }), 1, text);
    assert.equal(Symbolic.evaluate(text, { x, y: 1 }), 1, text);
  }
  // a coefficient that fits is still multiplied out
  assert.equal(Symbolic.toString(Symbolic.simplify("((2*x)^10)^10")), "1.2676506002282294e+30*x^100");
});

test("simplify keeps constants apart when their product would lose digits (issue #221)", () => {
  for (const [text, want] of [
    ["(2/3)*(y*5e-324)", "0.6666666666666666*(5e-324*y)"], // was 5e-324*y, 50% too large
    ["x*1e-160*(1.23456789e-160*x)", "x/1e+160*(x/8.10000007371e+159)"], // was 1.2347e-320*x^2
    ["y*1e-320/3", "1e-320*y/3"],
    ["1e-300*(5e-324*x)", "1e-300*(5e-324*x)"],
    // a product that keeps all its digits is still combined
    ["2*(5e-324*x)", "1e-323*x"],
    ["2^-1000*x*2^-60", "8.095e-320*x"],
    ["5e-324*x + 5e-324*x", "1e-323*x"],
  ]) {
    assert.equal(Symbolic.toString(Symbolic.simplify(text)), want, text);
  }
  const text = "x*1e-160*(1.23456789e-160*x)";
  const simplified = Symbolic.evaluate(Symbolic.simplify(text), { x: 1e20 });
  assert.ok(Math.abs(simplified / 1.23456789e-280 - 1) < 1e-14, String(simplified));
});

test("simplify does not put constants side by side whose product is 0 (issue #221)", () => {
  const cases: [string, Record<string, number>][] = [
    // was (x*y + 1e-310*z)/(1e-310*-1e-300), which divides by zero
    ["((y/z)/((-1e-300)/z))*((x/1e-310) + (z/y))", { x: 1e-300, y: 1e-20, z: 3 }],
    ["(((7/y)*(1e-160 + x))/((-z)/(1e200/x)))*(-((x/x)*(-1e-320)))", { x: 1e30, y: 2, z: 3 }],
  ];
  for (const [text, values] of cases) {
    const want = Symbolic.evaluate(text, values);
    assert.ok(Number.isFinite(want) && want !== 0, text);
    for (const exact of [false, true]) {
      const got = Symbolic.evaluate(Symbolic.simplify(text, { exact }), values);
      assert.ok(Math.abs(got / want - 1) < 1e-3, `${text}: ${got} instead of ${want}`);
    }
  }
});

test("simplify does not combine constants to Infinity or 0 (issue #211)", () => {
  for (const [text, want] of [
    ["1e200*(1e200*x)", "1e+200*(1e+200*x)"], // was Infinity*x, as were the next four
    ["(1e200*x)*(1e200*y)", "1e+200*x*(1e+200*y)"],
    ["1e308*x + 1e308*x", "1e+308*x + 1e+308*x"],
    ["x/1e-200/1e-200", "1e+200*x/1e-200"],
    ["sin(1e200*(1e200*x))", "sin(1e+200*(1e+200*x))"],
    ["1e-200*(1e-200*x)", "1e-200*(x/1e+200)"], // was 0
    ["x/1e200/1e200", "x/1e+200/1e+200"], // was 0
    ["x^1e308*x^1e308", "x^1e+308*x^1e+308"], // was x^Infinity
    // everything else is still combined
    ["1e308*x + 1e308*x + y + y", "1e+308*x + 1e+308*x + 2*y"],
    ["1e308*x + 1e308*x - 1e308*x", "1e+308*x"],
    ["2*(1e200*(1e200*x))*3", "6*(1e+200*(1e+200*x))"],
    ["1e200*(1e200*x) + 1e200*(1e200*x)", "2*(1e+200*(1e+200*x))"],
    ["1e200*x*1e-200", "x"],
    ["1e200*(1e200*x) - 1e200*(1e200*x)", "0"],
    ["0*(1e200*(1e200*x))", "0"],
    // Infinity, written or folded from constants alone, is what evaluating the text gives too
    ["1e400*(2*x)", "Infinity*x"],
    ["1e200*1e200*x", "Infinity*x"],
  ]) {
    for (const exact of [false, true]) {
      const simplified = Symbolic.simplify(text, { exact });
      assert.equal(Symbolic.toString(simplified), want, `${text}, exact: ${exact}`);
      assert.equal(Symbolic.toString(Symbolic.simplify(simplified, { exact })), want, `${text}, twice`);
    }
  }
  assert.equal(Symbolic.toString(Symbolic.expand("1e200*(1e200*x + y)")), "1e+200*(1e+200*x) + 1e+200*y");
  assert.equal(Symbolic.evaluate(Symbolic.simplify("1e200*(1e200*x)"), { x: 1e-300 }), 1e200 * (1e200 * 1e-300));
});

test("simplify folds and sorts the cancelled form too, so a second call changes nothing (issue #221)", () => {
  for (const [text, want, exact] of [
    ["(x*z)/(x/y)", "y*z", "y*z"], // was z*y
    ["(y*2)/(2/x)", "x*y", "x*y"], // was y*x
    ["z/(5*(2/x))", "x*z/10", "x*z/10"], // was z*x/10
    ["(z*y)/(z/1.5)", "1.5*y", "1.5*y"], // was 3*y/2
    ["5/(7/(x/3))", "0.23809523809523808*x", "5*x/21"], // the fraction becomes a float unless `exact`
    ["1e-300 - x/x", "-1", "-1"], // was 1e-300 - 1
  ]) {
    assert.equal(Symbolic.toString(Symbolic.simplify(text)), want, text);
    assert.equal(exactText(text), exact, `${text}, exact`);
  }
  assert.equal(exactText("x/(x/1.5)"), "1.5"); // was 1/0.6666666666666666
});

test("simplify gives a text that a second call does not change, on random expressions (issue #221)", () => {
  let state = 2212;
  const pick = (n: number) => {
    state = (state * 48271) % 2147483647;
    return state % n;
  };
  const source = (depth: number): string => {
    if (depth === 0) return pick(2) ? ["x", "y", "z"][pick(3)] : ["1", "2", "3", "5", "7", "1.5", "0.25"][pick(7)];
    return `(${source(depth - 1)}${["+", "-", "*", "/", "*", "/"][pick(6)]}${source(depth - 1)})`;
  };
  const at = { x: 1.37, y: -2.21, z: 0.83 };
  for (let t = 0; t < 1500; t++) {
    const text = source(2 + pick(2));
    for (const exact of [false, true]) {
      const once = Symbolic.simplify(text, { exact });
      const twice = Symbolic.simplify(once, { exact });
      assert.equal(Symbolic.toString(twice), Symbolic.toString(once), `${text}, exact: ${exact}`);
      const [got, value] = [Symbolic.evaluate(once, at), Symbolic.evaluate(text, at)];
      if (Number.isFinite(value) && Math.abs(value) > 1e-6 && Math.abs(value) < 1e6) {
        assert.ok(Math.abs(got / value - 1) < 1e-6, `${text}: ${got} instead of ${value}`);
      }
    }
  }
});

test("simplify stops after 30 rounds, which deeply nested input can exceed (issue #221)", () => {
  // Each level gets shorter only after the level inside it did, so it costs a round of its own.
  const nested = (levels: number) => {
    let text = "(sin((x*z)/(x/y))-sin(y*z))";
    for (let i = 0; i < levels; i++) text = `(sin((z*x)/(x^(${text}+1)/y))-sin(y*z))`;
    return text;
  };
  const isFinal = (levels: number) => {
    const once = Symbolic.simplify(nested(levels));
    return Symbolic.toString(Symbolic.simplify(once)) === Symbolic.toString(once);
  };
  assert.equal(isFinal(29), true);
  assert.equal(isFinal(30), false); // if this fails because the limit was raised, update the comment of `simplify`
  // `maxSteps` covers all rounds together.
  assert.throws(() => Symbolic.simplify(nested(30), { maxSteps: 5_000 }), StepLimitError);
});
