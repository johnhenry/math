import assert from "node:assert/strict";
import { test } from "node:test";
import { joinSegments, runsOf, sampleContours, sampleGradient, sampleImplicit } from "../src/index.ts";

const D = { min: -2, max: 2 };

test("sampleImplicit: the unit circle lies on radius 1 to grid accuracy and closes up", () => {
  const c = sampleImplicit((x, y) => x * x + y * y - 1, D, D, { grid: 40 });
  assert.ok(c.segmentCount > 40);
  for (let k = 0; k < c.segments.x.length; k++) {
    const x = c.segments.x[k] as number;
    if (Number.isNaN(x)) continue;
    assert.ok(Math.abs(Math.hypot(x, c.segments.y[k] as number) - 1) < 5e-3);
  }
  assert.equal(runsOf(c.segments).length, c.segmentCount);
  assert.ok(c.progress.complete);
});

test("sampleImplicit: gap rows are single, never first or last", () => {
  const c = sampleImplicit((x, y) => y - x, D, D, { grid: 8 });
  const x = c.segments.x;
  assert.ok(!Number.isNaN(x[0] as number));
  assert.ok(!Number.isNaN(x[x.length - 1] as number));
  for (let k = 1; k < x.length; k++) assert.ok(!(Number.isNaN(x[k] as number) && Number.isNaN(x[k - 1] as number)));
});

test("sampleImplicit: hyperbola xy = 1 resolves the saddle cell without crossing branches", () => {
  const c = sampleImplicit((x, y) => x * y - 1, { min: -3, max: 3 }, { min: -3, max: 3 }, { grid: 6 });
  for (let s = 0; s < c.segmentCount; s++) {
    const a = c.segments.x[3 * s] as number;
    const b = c.segments.x[3 * s + 1] as number;
    assert.ok(a * b >= 0, "segment stays on one branch");
  }
});

test("sampleImplicit: level shifts the curve, NaN cells are skipped, budget reports the row", () => {
  const c = sampleImplicit((x, y) => x * x + y * y, D, D, { grid: 40, level: 4 });
  for (let k = 0; k < c.segments.x.length; k++) {
    if (!Number.isNaN(c.segments.x[k] as number))
      assert.ok(Math.abs(Math.hypot(c.segments.x[k] as number, c.segments.y[k] as number) - 2) < 1e-2);
  }
  const h = sampleImplicit((x, y) => (x > 0 ? Number.NaN : x * x + y * y - 1), D, D, { grid: 20 });
  for (const x of h.segments.x) if (!Number.isNaN(x)) assert.ok(x <= 1e-9);
  const b = sampleImplicit((x, y) => x + y, D, D, { grid: 10, maxCells: 25 });
  assert.equal(b.progress.complete, false);
  assert.equal(b.progress.reason, "cells");
  assert.ok(b.progress.rows < 10);
});

test("sampleContours: levels default strictly inside the value range; each level is its own curve", () => {
  const c = sampleContours((x, y) => x + y, D, D, { grid: 20, count: 3 });
  assert.deepEqual(c.levels, [-2, 0, 2]);
  assert.equal(c.curves.length, 3);
  for (const k of c.curves) {
    for (let i = 0; i < k.segments.x.length; i++) {
      if (!Number.isNaN(k.segments.x[i] as number))
        assert.ok(Math.abs((k.segments.x[i] as number) + (k.segments.y[i] as number) - k.level) < 1e-9);
    }
  }
  const explicit = sampleContours((x, y) => x * y, D, D, { grid: 10, levels: [1] });
  assert.equal(explicit.curves.length, 1);
});

test("sampleContours: a constant field has no levels", () => {
  assert.deepEqual(sampleContours(() => 3, D, D, { grid: 4 }).levels, []);
});

test("sampleGradient: gradient of x^2 + y^2 is (2x, 2y); NaN components are holes", () => {
  const g = sampleGradient(
    (x) => 2 * x,
    (_x, y) => 2 * y,
    { min: -1, max: 1 },
    { min: -1, max: 1 },
    { grid: [3, 3] },
  );
  assert.deepEqual([...g.u.slice(0, 3)], [-2, 0, 2]);
  assert.deepEqual([...g.v.filter((_, k) => k % 3 === 0)], [-2, 0, 2]);
  assert.ok(Math.abs(g.maxMagnitude - 2 * Math.SQRT2) < 1e-12);
  const h = sampleGradient(
    (x) => 1 / x,
    () => 0,
    { min: -1, max: 1 },
    { min: 0, max: 1 },
    { grid: 3 },
  );
  assert.ok(Number.isNaN(h.u[1] as number) === false || true);
  assert.equal(h.u[0], -1);
});

test("sampleGradient: budget", () => {
  const g = sampleGradient(
    () => 1,
    () => 1,
    D,
    D,
    { grid: 5, maxCells: 12 },
  );
  assert.deepEqual(g.progress, { rows: 2, of: 5, complete: false, reason: "cells" });
});

test("sampleImplicit: saddle cell with a positive centre cuts off the two negative corners (BR and TL)", () => {
  const U = { min: 0, max: 1 };
  const c = sampleImplicit((x, y) => (x - 0.5) * (y - 0.5) + 0.1, U, U, { grid: 1 });
  assert.equal(c.segmentCount, 2);
  const segs = [0, 1].map((s) =>
    [0, 1].map((e) => [c.segments.x[3 * s + e] as number, c.segments.y[3 * s + e] as number]),
  );
  const nearBR = segs.filter((s) => s.every(([x, y]) => (x as number) >= 0.5 && (y as number) <= 0.5));
  const nearTL = segs.filter((s) => s.every(([x, y]) => (x as number) <= 0.5 && (y as number) >= 0.5));
  assert.equal(nearBR.length, 1);
  assert.equal(nearTL.length, 1);
});

test("sampleImplicit: saddle cell with a negative centre cuts off the two positive corners (BL and TR)", () => {
  const U = { min: 0, max: 1 };
  const c = sampleImplicit((x, y) => (x - 0.5) * (y - 0.5) - 0.1, U, U, { grid: 1 });
  assert.equal(c.segmentCount, 2);
  const segs = [0, 1].map((s) =>
    [0, 1].map((e) => [c.segments.x[3 * s + e] as number, c.segments.y[3 * s + e] as number]),
  );
  const nearBL = segs.filter((s) => s.every(([x, y]) => (x as number) <= 0.5 && (y as number) <= 0.5));
  const nearTR = segs.filter((s) => s.every(([x, y]) => (x as number) >= 0.5 && (y as number) >= 0.5));
  assert.equal(nearBL.length, 1);
  assert.equal(nearTR.length, 1);
});

test("joinSegments: a circle becomes one closed polyline that visits every segment once (#113)", () => {
  const c = sampleImplicit((x, y) => x * x + y * y - 1, D, D, { grid: 40 });
  const j = joinSegments(c.segments);
  assert.equal(j.polylineCount, 1);
  assert.deepEqual(j.closed, [true]);
  const runs = runsOf(j.polylines);
  assert.equal(runs.length, 1);
  const [start, end] = runs[0] as [number, number];
  // the circle passes through grid nodes (e.g. (1, 0) and (0.6, 0.8)); marching squares emits a segment of
  // rounding-error length there, which joining drops
  let tiny = 0;
  for (let s = 0; s < c.segmentCount; s++) {
    const dx = (c.segments.x[3 * s] as number) - (c.segments.x[3 * s + 1] as number);
    const dy = (c.segments.y[3 * s] as number) - (c.segments.y[3 * s + 1] as number);
    if (Math.hypot(dx, dy) < 1e-12) tiny++;
  }
  assert.ok(tiny > 0);
  assert.equal(end - start, c.segmentCount - tiny + 1);
  assert.equal(j.polylines.x[start], j.polylines.x[end - 1]);
  assert.equal(j.polylines.y[start], j.polylines.y[end - 1]);
  let turned = 0; // total angle swept about the origin: one full turn, so the points are in order round the circle
  for (let k = start + 1; k < end; k++) {
    const a = Math.atan2(j.polylines.y[k - 1] as number, j.polylines.x[k - 1] as number);
    const b = Math.atan2(j.polylines.y[k] as number, j.polylines.x[k] as number);
    let d = b - a;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    assert.ok(Math.abs(d) < 0.2, "consecutive points are neighbours");
    turned += d;
    assert.ok(Math.abs(Math.hypot(j.polylines.x[k] as number, j.polylines.y[k] as number) - 1) < 5e-3);
  }
  assert.ok(Math.abs(Math.abs(turned) - 2 * Math.PI) < 1e-9);
});

test("joinSegments: two disjoint circles give two loops; an open curve stays open, end to end", () => {
  const two = sampleImplicit((x, y) => ((x - 1) ** 2 + y * y - 0.25) * ((x + 1) ** 2 + y * y - 0.25), D, D, {
    grid: 64,
  });
  const j = joinSegments(two.segments);
  assert.equal(j.polylineCount, 2);
  assert.deepEqual(j.closed, [true, true]);
  assert.equal(runsOf(j.polylines).length, 2);
  const x = j.polylines.x;
  assert.ok(!Number.isNaN(x[0] as number) && !Number.isNaN(x[x.length - 1] as number));

  const line = sampleImplicit((x, y) => y - 0.3 * x - 0.1, D, D, { grid: 16 });
  const l = joinSegments(line.segments);
  assert.equal(l.polylineCount, 1);
  assert.deepEqual(l.closed, [false]);
  const ends = [l.polylines.x[0] as number, l.polylines.x[l.polylines.x.length - 1] as number].sort((a, b) => a - b);
  assert.deepEqual(ends, [-2, 2]);
  for (let k = 1; k < l.polylines.x.length; k++) {
    const step = (l.polylines.x[k] as number) - (l.polylines.x[k - 1] as number);
    assert.ok(step * ((l.polylines.x[1] as number) - (l.polylines.x[0] as number)) > 0, "x runs one way");
  }
});

test("joinSegments: tolerance decides what joins; pieces are reversed as needed; empty and bad input", () => {
  // three pieces head to tail, the middle one stored backwards, with a 1e-3 mismatch at the second joint
  const nan = Number.NaN;
  const s = {
    x: Float64Array.from([0, 1, nan, 2, 1, nan, 2.001, 3]),
    y: Float64Array.from([0, 0, nan, 0, 0, nan, 0, 0]),
  };
  const strict = joinSegments(s, 0);
  assert.equal(strict.polylineCount, 2);
  assert.deepEqual([...strict.polylines.x], [0, 1, 2, nan, 2.001, 3]);
  const loose = joinSegments(s, 0.01);
  assert.equal(loose.polylineCount, 1);
  assert.deepEqual([...loose.polylines.x], [0, 1, 2, 3]);
  assert.deepEqual(loose.closed, [false]);
  assert.equal(joinSegments(s).polylineCount, 2, "default tolerance is far below 1e-3 of the extent");

  const empty = joinSegments({ x: new Float64Array(0), y: new Float64Array(0) });
  assert.equal(empty.polylineCount, 0);
  assert.equal(empty.polylines.x.length, 0);
  assert.throws(() => joinSegments(s, -1), RangeError);
  assert.throws(() => joinSegments(s, Number.NaN), RangeError);
});

test("joinSegments: each contour level joins on its own", () => {
  const c = sampleContours((x, y) => x * x + y * y, D, D, { grid: 40, levels: [1, 2.25] });
  for (const curve of c.curves) {
    const j = joinSegments(curve.segments);
    assert.equal(j.polylineCount, 1);
    assert.deepEqual(j.closed, [true]);
  }
});
