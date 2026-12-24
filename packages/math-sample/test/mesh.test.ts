import assert from "node:assert/strict";
import { test } from "node:test";
import {
  curve3Runs,
  sampleParametricSurface,
  sampleSpaceCurve,
  sampleSurface,
  sampleVectorField3,
} from "../src/index.ts";
import { SampleCancelledError } from "../src/sample.ts";

const D = { min: -1, max: 1 };

test("sampleSurface: plane z = x + y has exact positions, constant up normals, full triangulation", () => {
  const m = sampleSurface((x, y) => x + y, D, D, { columns: 5, rows: 4 });
  assert.equal(m.vertexCount, 20);
  assert.equal(m.indices.length, 4 * 3 * 2 * 3);
  assert.equal(m.positions[0], -1);
  assert.equal(m.positions[1], -1);
  assert.equal(m.positions[2], -2);
  const n = 1 / Math.sqrt(3);
  for (let v = 0; v < 20; v++) {
    assert.ok(Math.abs((m.normals[3 * v] as number) + n) < 1e-6);
    assert.ok(Math.abs((m.normals[3 * v + 1] as number) + n) < 1e-6);
    assert.ok(Math.abs((m.normals[3 * v + 2] as number) - n) < 1e-6);
  }
  assert.deepEqual(m.bounds, { min: [-1, -1, -2], max: [1, 1, 2] });
  assert.equal(m.progress.complete, true);
});

test("sampleSurface: triangles wind counter-clockwise seen from +z", () => {
  const m = sampleSurface(() => 0, D, D, { columns: 3, rows: 3 });
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]] as number[];
    const p = (i: number) => [m.positions[3 * i], m.positions[3 * i + 1]] as number[];
    const cross =
      ((p(b)[0] as number) - (p(a)[0] as number)) * ((p(c)[1] as number) - (p(a)[1] as number)) -
      ((p(b)[1] as number) - (p(a)[1] as number)) * ((p(c)[0] as number) - (p(a)[0] as number));
    assert.ok(cross > 0);
  }
});

test("sampleSurface: NaN/Infinity make holes, never spikes", () => {
  const m = sampleSurface((x, y) => 1 / (x * x + y * y), D, D, { columns: 5, rows: 5 }); // pole at the centre vertex
  const centre = 2 * 5 + 2;
  assert.equal(m.valid[centre], 0);
  assert.ok(Number.isNaN(m.positions[3 * centre + 2] as number));
  for (const i of m.indices) assert.notEqual(i, centre);
  for (const i of m.indices) assert.equal(m.valid[i], 1);
  for (const i of m.indices) assert.ok(Number.isFinite(m.positions[3 * i + 2] as number));
  // 8 triangles around the centre are gone or reduced, but the mesh is not empty
  assert.ok(m.indices.length > 0);
  assert.ok(m.indices.length < 4 * 4 * 2 * 3);
});

test("sampleSurface: zRange drops the huge finite shoulders of a pole", () => {
  const m = sampleSurface((x, y) => 1 / (x * x + y * y), D, D, { columns: 5, rows: 5, zRange: { min: -10, max: 10 } });
  assert.equal(m.valid[12], 0);
  for (const i of m.indices) assert.ok(Math.abs(m.positions[3 * i + 2] as number) <= 10);
});

test("sampleSurface: a single hole corner still keeps the other triangle of its quad", () => {
  const m = sampleSurface((x, y) => (x === -1 && y === -1 ? Number.NaN : 0), D, D, { columns: 2, rows: 2 });
  assert.equal(m.indices.length, 3);
  assert.deepEqual([...m.indices].sort(), [1, 2, 3]);
});

test("sampleSurface: cell budget stops at a row boundary and says where", () => {
  const m = sampleSurface((x, y) => x * y, D, D, { columns: 10, rows: 10, maxCells: 35 });
  assert.equal(m.rows, 3);
  assert.equal(m.vertexCount, 30);
  assert.deepEqual(m.progress, { rows: 3, of: 10, complete: false, reason: "cells" });
  assert.equal(m.indices.length, 2 * 9 * 2 * 3);
});

test("sampleSurface: time budget uses the injected clock", () => {
  let t = 0;
  const m = sampleSurface((x, y) => x + y, D, D, { columns: 4, rows: 8, maxMillis: 10, now: () => (t += 4) });
  assert.equal(m.progress.complete, false);
  assert.equal(m.progress.reason, "time");
  assert.ok(m.rows >= 1 && m.rows < 8);
});

test("sampleSurface: cancellation throws SampleCancelledError; bad input throws RangeError", () => {
  assert.throws(() => sampleSurface(() => 0, D, D, { isCancelled: () => true }), SampleCancelledError);
  assert.throws(() => sampleSurface(() => 0, { min: 1, max: 0 }, D), RangeError);
  assert.throws(() => sampleSurface(() => 0, D, D, { columns: 1 }), RangeError);
});

test("sampleParametricSurface: unit sphere has unit radius and outward-or-inward unit normals; poles stay finite", () => {
  const m = sampleParametricSurface(
    (u, v) => [Math.sin(v) * Math.cos(u), Math.sin(v) * Math.sin(u), Math.cos(v)],
    { min: 0, max: 2 * Math.PI },
    { min: 0.2, max: Math.PI - 0.2 },
    { columns: 33, rows: 17 },
  );
  for (let k = 0; k < m.vertexCount; k++) {
    const [x, y, z] = [m.positions[3 * k], m.positions[3 * k + 1], m.positions[3 * k + 2]] as number[];
    assert.ok(Math.abs(Math.hypot(x, y, z) - 1) < 1e-6);
    const [nx, ny, nz] = [m.normals[3 * k], m.normals[3 * k + 1], m.normals[3 * k + 2]] as number[];
    assert.ok(Math.abs(Math.hypot(nx, ny, nz) - 1) < 1e-5);
    // parallel to the position (n = +-p)
    assert.ok(Math.abs(Math.abs(nx * x + ny * y + nz * z) - 1) < 2e-2); // coarse grid: central difference tilt
  }
});

test("sampleParametricSurface: a hole in any coordinate removes the vertex", () => {
  const m = sampleParametricSurface((u, v) => [u, v, u === 0 ? Number.POSITIVE_INFINITY : 0], D, D, {
    columns: 3,
    rows: 3,
  });
  for (let j = 0; j < 3; j++) assert.equal(m.valid[j * 3 + 1], 0);
});

test("sampleSpaceCurve: helix samples are exact and ordered", () => {
  const c = sampleSpaceCurve((t) => [Math.cos(t), Math.sin(t), t], { min: 0, max: 2 * Math.PI }, { samples: 101 });
  assert.equal(c.count, 101);
  assert.equal(c.positions[3 * 100 + 2], 2 * Math.PI);
  assert.deepEqual(curve3Runs(c), [[0, 101]]);
  assert.ok(c.progress.complete);
});

test("sampleSpaceCurve: non-finite points become single gaps; no leading, trailing or doubled gaps", () => {
  const c = sampleSpaceCurve(
    (t) => [t, 0, t < 0.2 || (t > 0.4 && t < 0.5) || t > 0.9 ? Number.NaN : 0],
    { min: 0, max: 1 },
    { samples: 11 },
  );
  const runs = curve3Runs(c);
  assert.ok(runs.length >= 1);
  assert.ok(!Number.isNaN(c.positions[0] as number));
  assert.ok(!Number.isNaN(c.positions[3 * (c.count - 1)] as number));
  for (let k = 1; k < c.count; k++)
    assert.ok(!(Number.isNaN(c.positions[3 * k] as number) && Number.isNaN(c.positions[3 * k - 3] as number)));
});

test("sampleSpaceCurve: maxStep cuts a jump", () => {
  const c = sampleSpaceCurve((t) => [t < 0.5 ? 0 : 100, 0, 0], { min: 0, max: 1 }, { samples: 10, maxStep: 5 });
  assert.equal(curve3Runs(c).length, 2);
});

test("sampleSpaceCurve: budget stops early", () => {
  const c = sampleSpaceCurve((t) => [t, t, t], { min: 0, max: 1 }, { samples: 1000, maxCells: 300 });
  assert.equal(c.progress.complete, false);
  assert.equal(c.progress.rows, 256);
});

test("sampleVectorField3: rotation field has exact vectors; non-finite points are skipped and counted", () => {
  const f = sampleVectorField3(
    (x, y, z) => [-y, x, z === 0 ? Number.NaN : 0],
    D,
    D,
    { min: 0, max: 1 },
    { grid: [3, 3, 2] },
  );
  assert.equal(f.count + f.skipped, 18);
  assert.equal(f.skipped, 9);
  assert.equal(f.count, 9);
  assert.equal(f.maxMagnitude, Math.SQRT2);
  // origin of first kept point is z = 1
  assert.deepEqual([...f.origins.slice(0, 3)], [-1, -1, 1]);
  assert.deepEqual([...f.vectors.slice(0, 3)], [1, -1, 0]);
  assert.ok(f.progress.complete);
});

test("sampleVectorField3: slab budget", () => {
  const f = sampleVectorField3(() => [1, 0, 0], D, D, D, { grid: 4, maxCells: 40 });
  assert.deepEqual(f.progress, { rows: 2, of: 4, complete: false, reason: "cells" });
  assert.equal(f.count, 32);
});

test("sampleParametricSurface: pole vertices that are valid still get a unit normal from a neighbouring row", () => {
  const m = sampleParametricSurface(
    (u, v) => [Math.sin(v) * Math.cos(u), Math.sin(v) * Math.sin(u), Math.cos(v)],
    { min: 0, max: 2 * Math.PI },
    { min: 0, max: Math.PI },
    { columns: 9, rows: 5 },
  );
  for (let k = 0; k < m.vertexCount; k++) {
    assert.equal(m.valid[k], 1);
    assert.ok(
      Math.abs(
        Math.hypot(m.normals[3 * k] as number, m.normals[3 * k + 1] as number, m.normals[3 * k + 2] as number) - 1,
      ) < 1e-5,
      `vertex ${k}`,
    );
  }
});

test("sampleSurface: bounds are NaN when no vertex is valid", () => {
  const m = sampleSurface(() => Number.NaN, D, D, { columns: 3, rows: 3 });
  assert.ok(m.bounds.min.every(Number.isNaN));
  assert.ok(m.bounds.max.every(Number.isNaN));
});

test("sampleSurface: a gradient gives exact normals; without it the output is the finite-difference one", () => {
  const f = (x: number, y: number) => Math.sin(3 * x) + y * y * y;
  const gradient = (x: number, y: number): [number, number] => [3 * Math.cos(3 * x), 3 * y * y];
  const plain = sampleSurface(f, D, D, { columns: 7, rows: 6 });
  const exact = sampleSurface(f, D, D, { columns: 7, rows: 6, gradient });
  let worstPlain = 0;
  for (let j = 0; j < 6; j++) {
    for (let i = 0; i < 7; i++) {
      const [fx, fy] = gradient(-1 + (2 * i) / 6, -1 + (2 * j) / 5);
      const len = Math.hypot(fx, fy, 1);
      const k = 3 * (j * 7 + i);
      [-fx / len, -fy / len, 1 / len].forEach((want, c) => {
        assert.ok(Math.abs((exact.normals[k + c] as number) - want) < 1e-6);
        worstPlain = Math.max(worstPlain, Math.abs((plain.normals[k + c] as number) - want));
      });
    }
  }
  assert.ok(worstPlain > 0.05, "the finite differences are visibly off on this grid");
  assert.deepEqual({ ...exact, normals: null }, { ...plain, normals: null });
});

test("sampleSurface: where the gradient is not finite the normal is the finite-difference one; holes call nothing", () => {
  const f = (x: number, y: number) => (x === 1 ? Number.NaN : Math.abs(x) + y);
  const seen: number[] = [];
  const gradient = (x: number): [number, number] => {
    seen.push(x);
    return [x === 0 ? Number.NaN : 100, 0];
  };
  const plain = sampleSurface(f, D, D, { columns: 5, rows: 3 });
  const m = sampleSurface(f, D, D, { columns: 5, rows: 3, gradient });
  assert.ok(!seen.includes(1));
  for (let j = 0; j < 3; j++) {
    const row = 15 * j;
    assert.deepEqual([...m.normals.slice(row + 6, row + 9)], [...plain.normals.slice(row + 6, row + 9)]); // x = 0
    assert.notDeepEqual([...m.normals.slice(row, row + 3)], [...plain.normals.slice(row, row + 3)]);
    assert.deepEqual([...m.normals.slice(row + 12, row + 15)], [0, 0, 0]); // the hole
  }
});

test("sampleSurface: with a gradient a vertex costs two cells", () => {
  const options = { columns: 10, rows: 10, maxCells: 50 };
  assert.equal(sampleSurface((x, y) => x * y, D, D, options).rows, 5);
  assert.equal(sampleSurface((x, y) => x * y, D, D, { ...options, gradient: (x, y) => [y, x] }).rows, 2);
});

test("sampleParametricSurface: a supplied normal is normalised, and zero at the poles falls back", () => {
  const sphere = (u: number, v: number): [number, number, number] => [
    Math.sin(v) * Math.cos(u),
    Math.sin(v) * Math.sin(u),
    Math.cos(v),
  ];
  const m = sampleParametricSurface(
    sphere,
    { min: 0, max: 2 * Math.PI },
    { min: 0, max: Math.PI },
    {
      columns: 9,
      rows: 5,
      normal: (u, v) => sphere(u, v).map((c) => -5 * Math.round(1e9 * Math.sin(v)) * c) as [number, number, number],
    },
  );
  for (let k = 0; k < m.vertexCount; k++) {
    const p = [...m.positions.slice(3 * k, 3 * k + 3)];
    const n = [...m.normals.slice(3 * k, 3 * k + 3)];
    assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-6);
    const alongInward = -p.reduce((s, c, i) => s + c * (n[i] as number), 0);
    const pole = k < 9 || k >= 36;
    assert.ok(alongInward > (pole ? 0.5 : 1 - 1e-6), `vertex ${k}: ${alongInward}`);
  }
});

test("sampleSpaceCurve: adaptive puts points at the bend and none on straight stretches", () => {
  const t = { min: -1, max: 1 };
  const bend = (s: number): [number, number, number] => [s, Math.sqrt(s * s + 1e-4), 0]; // a rounded corner at s = 0
  const base = sampleSpaceCurve(bend, t, { samples: 20 });
  const fine = sampleSpaceCurve(bend, t, { samples: 20, adaptive: true });
  assert.ok(fine.count > base.count);
  const added = [...fine.t].filter((s) => ![...base.t].includes(s));
  assert.ok(added.every((s) => Math.abs(s) < 0.2));
  for (const s of base.t) assert.ok(fine.t.includes(s));
  for (let k = 1; k < fine.count; k++) assert.ok((fine.t[k] as number) > (fine.t[k - 1] as number));
  assert.deepEqual(fine.progress, { rows: 20, of: 20, complete: true });

  const line = sampleSpaceCurve((s) => [s, 2 * s, -s], t, { samples: 20, adaptive: true });
  assert.equal(line.count, 20);
});

test("sampleSpaceCurve: adaptive bounds the turn between segments, and maxDepth bounds the work", () => {
  const circle = (s: number): [number, number, number] => [Math.cos(s), Math.sin(s), 0];
  const t = { min: 0, max: 2 * Math.PI };
  const c = sampleSpaceCurve(circle, t, { samples: 9, adaptive: true, maxAngle: 0.1, maxDepth: 10 });
  // a chord spanning theta turns by theta / 2 at its midpoint: pi/4 is halved twice
  assert.equal(c.count, 8 * 4 + 1);
  let calls = 0;
  const counted = sampleSpaceCurve(
    (s) => {
      calls++;
      return circle(s);
    },
    t,
    { samples: 9, adaptive: true, maxAngle: 1e-9, maxDepth: 2 },
  );
  assert.equal(calls, 9 + 8 * 3);
  assert.equal(counted.count, 9 + 8 * 3);
});

test("sampleSpaceCurve: adaptive keeps the gap rules, maxStep and the budget", () => {
  const holed = sampleSpaceCurve(
    (s) => [s, s === 0.25 ? Number.NaN : s * s, 0],
    { min: 0, max: 1 },
    {
      samples: 3,
      adaptive: true,
    },
  );
  assert.equal(curve3Runs(holed).length, 2); // the midpoint of the first interval is a hole
  const jump = sampleSpaceCurve(
    (s) => [s < 0.3 ? 0 : 100, 0, 0],
    { min: 0, max: 1 },
    {
      samples: 10,
      adaptive: true,
      maxStep: 5,
    },
  );
  assert.equal(curve3Runs(jump).length, 2);

  let calls = 0;
  const cut = sampleSpaceCurve(
    (s) => {
      calls++;
      return [Math.cos(s), Math.sin(s), s];
    },
    { min: 0, max: 6 },
    { samples: 7, adaptive: true, maxCells: 40 },
  );
  assert.equal(calls, 40);
  assert.equal(cut.progress.complete, false);
  assert.equal(cut.progress.reason, "cells");
  assert.equal(cut.t[cut.count - 1], cut.progress.rows - 1);
  assert.throws(
    () => sampleSpaceCurve(() => [0, 0, 0], D, { adaptive: true, isCancelled: () => true }),
    SampleCancelledError,
  );
});

test("sampleSpaceCurve: adaptive options are checked, and ignored without adaptive", () => {
  const f = (s: number): [number, number, number] => [s, s * s, 0];
  assert.throws(() => sampleSpaceCurve(f, D, { adaptive: true, maxDepth: -1 }), RangeError);
  assert.throws(() => sampleSpaceCurve(f, D, { adaptive: true, maxAngle: 0 }), RangeError);
  const plain = sampleSpaceCurve(f, D, { samples: 10 });
  assert.deepEqual(sampleSpaceCurve(f, D, { samples: 10, adaptive: false, maxAngle: 1e-9 }), plain);
  assert.deepEqual(
    [...plain.t],
    Array.from({ length: 10 }, (_, k) => (k === 9 ? 1 : -1 + (2 * k) / 9)),
  );
});
