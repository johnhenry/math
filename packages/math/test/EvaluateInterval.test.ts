// Symbolic.evaluateInterval (#108): interval evaluation of an Expr with the
// functions Interval has, and a tight integer power.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Interval, Symbolic } from "../src/index.ts";

const box = (lo: number, hi: number): Interval => Interval.of(lo, hi);

/** `actual` encloses [lo, hi] and is no wider than `slack` beyond it on each side. */
const assertEncloses = (actual: Interval, lo: number, hi: number, slack = 1e-12): void => {
  assert.ok(actual.lo <= lo && actual.hi >= hi, `${actual} does not enclose [${lo}, ${hi}]`);
  assert.ok(
    lo - actual.lo <= slack && actual.hi - hi <= slack,
    `${actual} is wider than [${lo}, ${hi}] by more than ${slack}`,
  );
};

test("#108 x^2 over [-1, 1] is [0, 1], not the [-1, 1] that x * x gives", () => {
  const tight = Symbolic.evaluateInterval("x^2", { x: box(-1, 1) });
  assert.equal(tight.lo, 0);
  assertEncloses(tight, 0, 1);
  // The same formula written as a product is sound but wide.
  const wide = Symbolic.evaluateInterval("x*x", { x: box(-1, 1) });
  assert.ok(wide.lo <= -1 && wide.hi >= 1);
});

test("#108 x^2 + y^2 away from the origin excludes 0; (x^2 + y^2 - 4)^2 is never negative", () => {
  const away = Symbolic.evaluateInterval("x^2 + y^2", { x: box(1, 2), y: box(-1, 1) });
  assert.ok(away.lo > 0);
  const squared = Symbolic.evaluateInterval("(x^2 + y^2 - 4)^2", { x: box(-3, 3), y: box(-3, 3) });
  assert.equal(squared.lo, 0);
});

test("#108 sin(x) over [0, pi] contains 0 and 1", () => {
  const s = Symbolic.evaluateInterval("sin(x)", { x: box(0, Math.PI) });
  assert.ok(s.contains(0));
  assert.ok(s.contains(1));
  assert.ok(s.hi <= 1 + 1e-12);
});

test("#108 cos, exp, ln, sqrt and abs use the Interval methods", () => {
  assertEncloses(Symbolic.evaluateInterval("cos(x)", { x: box(0, Math.PI) }), -1, 1);
  assertEncloses(Symbolic.evaluateInterval("exp(x)", { x: box(0, 1) }), 1, Math.E);
  assertEncloses(Symbolic.evaluateInterval("ln(x)", { x: box(1, Math.E) }), 0, 1);
  assertEncloses(Symbolic.evaluateInterval("sqrt(x)", { x: box(4, 9) }), 2, 3);
  const abs = Symbolic.evaluateInterval("abs(x)", { x: box(-2, 1) });
  assert.equal(abs.lo, 0);
  assert.equal(abs.hi, 2);
  assert.equal(Symbolic.evaluateInterval("|x|", { x: box(-3, -1) }).lo, 1);
});

test("#108 negative integer powers are the reciprocal of the tight power", () => {
  assertEncloses(Symbolic.evaluateInterval("x^-2", { x: box(1, 2) }), 0.25, 1);
  assertEncloses(Symbolic.evaluateInterval("x^(-1)", { x: box(2, 4) }), 0.25, 0.5);
  assert.throws(() => Symbolic.evaluateInterval("x^-2", { x: box(-1, 1) }), /zero/);
  const zeroth = Symbolic.evaluateInterval("x^0", { x: box(-5, 5) });
  assert.equal(zeroth.lo, 1);
  assert.equal(zeroth.hi, 1);
});

test("#108 a non-integer or variable exponent needs a positive base", () => {
  assertEncloses(Symbolic.evaluateInterval("x^(1/2)", { x: box(4, 9) }), 2, 3);
  assertEncloses(Symbolic.evaluateInterval("2^x", { x: box(0, 3) }), 1, 8);
  assert.throws(() => Symbolic.evaluateInterval("x^(1/2)", { x: box(0, 1) }), /positive base/);
  assert.throws(() => Symbolic.evaluateInterval("x^y", { x: box(-1, 1), y: box(1, 2) }), /positive base/);
});

test("#108 1/x over an interval containing zero throws", () => {
  assert.throws(() => Symbolic.evaluateInterval("1/x", { x: box(-1, 1) }), /containing zero/);
  assertEncloses(Symbolic.evaluateInterval("1/x", { x: box(2, 4) }), 0.25, 0.5);
});

test("#108 constants: integers are points, other literals and pi are widened to contain the written value", () => {
  const two = Symbolic.evaluateInterval("2");
  assert.equal(two.lo, 2);
  assert.equal(two.hi, 2);
  const tenth = Symbolic.evaluateInterval("0.1");
  assert.ok(tenth.lo < 0.1 && 0.1 < tenth.hi);
  const pi = Symbolic.evaluateInterval("pi");
  assert.ok(pi.lo < Math.PI && Math.PI < pi.hi);
  assert.ok(pi.width < 1e-15);
  // sin(pi) is not exactly 0 in floats; the enclosure still contains 0.
  assert.ok(Symbolic.evaluateInterval("sin(pi)").contains(0));
});

test("#108 nodes with no interval form throw a clear error", () => {
  const env = { x: box(0, 1) };
  assert.throws(() => Symbolic.evaluateInterval("tan(x)", env), /"tan" has no interval form/);
  assert.throws(() => Symbolic.evaluateInterval("atan2(x, 1)", env), /"atan2" has no interval form/);
  assert.throws(() => Symbolic.evaluateInterval("x < 1", env), /no interval form/);
  assert.throws(() => Symbolic.evaluateInterval("piecewise(x < 1, x, 2)", env), /no interval form/);
  assert.throws(() => Symbolic.evaluateInterval("sum(k, k, 1, 3)", env), /no interval form/);
  assert.throws(() => Symbolic.evaluateInterval("x + y", env), /No interval bound for "y"/);
  assert.throws(() => Symbolic.evaluateInterval("sqrt(x)", { x: box(-1, 1) }), /negative/);
  assert.throws(() => Symbolic.evaluateInterval("ln(x)", { x: box(0, 1) }), /non-positive/);
});

test("#108 accepts an Expr as well as a string, and does not change the Expr", () => {
  const expr = Symbolic.parse("x^2 - 1");
  const before = JSON.stringify(expr);
  const r = Symbolic.evaluateInterval(expr, { x: box(-1, 1) });
  assertEncloses(r, -1, 0);
  assert.equal(JSON.stringify(expr), before);
});

test("#108 the enclosure contains the float value at every sampled point of the box", () => {
  const formulas = [
    "x^2 + y^2 - 1",
    "(x^2 + y^2 - 4)^2",
    "sin(x) - y",
    "x^3 - 3*x*y^2",
    "exp(-x^2) * cos(y)",
    "sqrt(x^2 + 1) - abs(y)",
    "(x - y) / (x^2 + y^2 + 1)",
    "x^-2 + 0.1*y",
    "ln(x^2 + 1) * pi",
    "-(x + 0.3)^5",
  ];
  // Deterministic LCG so a failure is reproducible.
  let seed = 12345;
  const random = (): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  for (const formula of formulas) {
    const f = Symbolic.compile(formula);
    for (let trial = 0; trial < 40; trial++) {
      // x stays away from 0 so x^-2 is defined on the whole box.
      const x0 = 0.25 + random() * 3;
      const y0 = -3 + random() * 6;
      const xs = box(x0, x0 + random() * 2);
      const ys = box(y0, y0 + random() * 2);
      const enclosure = Symbolic.evaluateInterval(formula, { x: xs, y: ys });
      for (let i = 0; i < 25; i++) {
        const x = xs.lo + random() * xs.width;
        const y = ys.lo + random() * ys.width;
        const value = f({ x, y });
        assert.ok(enclosure.contains(value), `${formula}: ${value} at (${x}, ${y}) is outside ${enclosure}`);
      }
    }
  }
});
