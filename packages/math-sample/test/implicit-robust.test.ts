import assert from "node:assert/strict";
import { test } from "node:test";
import { Symbolic } from "@johnhenry/math";
import { compileExpression, sampleImplicitRobust } from "../src/expr.ts";
import { joinSegments, SampleCancelledError, sampleImplicit } from "../src/index.ts";

const even = { min: -3, max: 3 };
const uneven = { min: -3.1, max: 2.7 }; // no grid line through 0
const zeros = (c: { dots: { x: Float64Array; y: Float64Array } }) =>
  Array.from(c.dots.x, (x, k) => [x, c.dots.y[k] as number] as [number, number]);

test("an isolated point is one dot: x^2 + y^2 = 0", () => {
  for (const expr of ["x^2 + y^2", "-(x^2 + y^2)"]) {
    for (const domain of [even, uneven]) {
      const c = sampleImplicitRobust(expr, domain, domain);
      assert.equal(c.segmentCount, 0);
      const dots = zeros(c);
      assert.equal(dots.length, 1);
      const [x, y] = dots[0] as [number, number];
      assert.ok(Math.hypot(x, y) <= 0.03, `${x}, ${y}`);
    }
  }
  // the plain grid sees nothing
  assert.equal(sampleImplicit((x, y) => x * x + y * y, uneven, uneven).segmentCount, 0);
});

test("a curve the function only touches is a ring of dots: (x^2 + y^2 - 4)^2 = 0", () => {
  const c = sampleImplicitRobust("(x^2 + y^2 - 4)^2", uneven, uneven);
  assert.equal(c.segmentCount, 0);
  const cell = 5.8 / 256;
  const angles = zeros(c).map(([x, y]) => {
    assert.ok(Math.abs(Math.hypot(x, y) - 2) < cell, `${x}, ${y} is not on the circle`);
    return Math.atan2(y, x);
  });
  angles.sort((a, b) => a - b);
  angles.forEach((a, k) => {
    const next = angles[k + 1] ?? (angles[0] as number) + 2 * Math.PI;
    assert.ok((next - a) * 2 < 3 * cell, "no gap in the ring");
  });
});

test("an ordinary curve gives the segments of the plain grid, and no dots", () => {
  const c = sampleImplicitRobust("x^2 + y^2 - 4", even, even, { depth: 7 });
  const plain = sampleImplicit((x, y) => x ** 2 + y ** 2 - 4, even, even, { grid: 128 });
  assert.equal(c.dots.x.length, 0);
  assert.equal(c.unbounded, 0);
  assert.equal(c.segmentCount, plain.segmentCount);
  assert.deepEqual(joinSegments(c.segments).closed, [true]);
  assert.deepEqual(c.progress, { rows: 7, of: 7, complete: true });
});

test("a circle much smaller than a cell of the default plain grid is found", () => {
  const plain = sampleImplicit((x, y) => x * x + y * y - 1e-4, uneven, uneven);
  assert.equal(plain.segmentCount, 0);
  const c = sampleImplicitRobust("x^2 + y^2 - 0.0001", uneven, uneven, { depth: 11 });
  const joined = joinSegments(c.segments);
  assert.deepEqual(joined.closed, [true]);
  joined.polylines.x.forEach((x, k) => {
    assert.ok(Math.abs(Math.hypot(x, joined.polylines.y[k] as number) - 0.01) < 1e-3);
  });
});

test("a function that is never zero gives nothing", () => {
  const c = sampleImplicitRobust("x^2 + y^2 + 1", even, even);
  assert.deepEqual([c.segmentCount, c.dots.x.length, c.unbounded], [0, 0, 0]);
});

test("a pole is kept, counted, and not marked", () => {
  const c = sampleImplicitRobust("1/x", uneven, uneven, { depth: 5 });
  assert.equal(c.dots.x.length, 0);
  assert.equal(c.unbounded, 32);
  // zeros on both sides of a pole are still found
  const h = sampleImplicitRobust("y - 1/x", even, even, { depth: 6 });
  const xs = [...h.segments.x].filter((x) => !Number.isNaN(x));
  assert.ok(xs.some((x) => x < -1) && xs.some((x) => x > 1));
});

test("a function with no interval form falls back to the plain grid", () => {
  const c = sampleImplicitRobust("tan(x) - y", uneven, uneven, { depth: 5 });
  const plain = sampleImplicit((x, y) => compileExpression("tan(x)")(x) - y, uneven, uneven, { grid: 32 });
  assert.equal(c.segmentCount, plain.segmentCount);
  assert.equal(c.unbounded, 32 * 32);
  assert.equal(c.dots.x.length, 0);
});

test("params, variable names, parsed expressions and implicit multiplication", () => {
  const a = sampleImplicitRobust("u^2 + v^2 - r", even, even, { variables: ["u", "v"], params: { r: 4 }, depth: 6 });
  const b = sampleImplicitRobust(Symbolic.parse("x^2 + y^2 - 4"), even, even, { depth: 6 });
  assert.deepEqual(a.segments, b.segments);
  const c = sampleImplicitRobust("2x - y", even, even, { depth: 4, implicitMultiplication: true });
  assert.ok(c.segmentCount > 0);
  assert.throws(() => sampleImplicitRobust("x + q", even, even), /q/);
});

test("a spent budget returns a coarser but whole picture", () => {
  const c = sampleImplicitRobust("x^2 + y^2 - 4", even, even, { maxCells: 200 });
  assert.equal(c.progress.complete, false);
  assert.equal(c.progress.reason, "cells");
  assert.ok(c.progress.rows > 2 && c.progress.rows < 8);
  assert.deepEqual(joinSegments(c.segments).closed, [true]);
  let clock = 0;
  const timed = sampleImplicitRobust("x^2 + y^2 - 4", even, even, { maxMillis: 50, now: () => clock++ });
  assert.equal(timed.progress.reason, "time");
});

test("cancellation throws, and bad arguments are refused", () => {
  assert.throws(() => sampleImplicitRobust("x - y", even, even, { isCancelled: () => true }), SampleCancelledError);
  assert.throws(() => sampleImplicitRobust("x - y", even, even, { depth: 0 }), RangeError);
  assert.throws(() => sampleImplicitRobust("x - y", even, even, { depth: 13 }), RangeError);
  assert.throws(() => sampleImplicitRobust("x - y", { min: 1, max: 1 }, even), RangeError);
});

test("a depth that would leave too many cells is refused early, with a clear error", () => {
  // tan has no interval form, so all 4^12 cells would be left: more corner values than a Map can hold
  assert.throws(() => sampleImplicitRobust("tan(x) - y", even, even, { depth: 12 }), {
    name: "RangeError",
    message: /depth 12 leaves too many cells.*sampleImplicit/,
  });
  // an ordinary curve is fine at that depth, and a budget still ends with a result
  assert.ok(sampleImplicitRobust("x^2 + y^2 - 4", even, even, { depth: 12 }).progress.complete);
  // so is one that oscillates so fast that a third of the cells is still there after 8 halvings: most go later
  assert.ok(sampleImplicitRobust("sin(8*(x^2 + y^2))", even, even, { depth: 12 }).progress.complete);
  const budget = { depth: 12, maxCells: 100_000 };
  assert.equal(sampleImplicitRobust("0*x", even, even, budget).progress.reason, "cells");
});

test("an older @johnhenry/math, without evaluateInterval, is named with the version that is needed", () => {
  const symbolic = Symbolic as { evaluateInterval?: unknown };
  const { evaluateInterval } = symbolic;
  symbolic.evaluateInterval = undefined;
  try {
    assert.throws(() => sampleImplicitRobust("x - y", even, even), /needs @johnhenry\/math 0\.5\.0 or later/);
    assert.equal(compileExpression("2*x")(3), 6);
  } finally {
    symbolic.evaluateInterval = evaluateInterval;
  }
});
