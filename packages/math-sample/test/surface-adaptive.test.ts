import assert from "node:assert/strict";
import { test } from "node:test";
import { type IndexedMesh, SampleCancelledError, sampleSurface, sampleSurfaceAdaptive } from "../src/index.ts";

const D = { min: -3, max: 3 };
const bump = (x: number, y: number) => Math.exp(-4 * (x * x + y * y));

const vertexAt = (m: IndexedMesh, v: number) => Array.from(m.positions.subarray(3 * v, 3 * v + 3));
/** Triangles per edge, keyed by the two vertex ids. */
function edges(m: IndexedMesh): Map<string, number> {
  const count = new Map<string, number>();
  for (let t = 0; t < m.indices.length; t += 3) {
    const ids = Array.from(m.indices.subarray(t, t + 3));
    ids.forEach((a, k) => {
      const b = ids[(k + 1) % 3] as number;
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      count.set(key, (count.get(key) ?? 0) + 1);
    });
  }
  return count;
}
/** Every edge is in two triangles, except those on the border of the domain, which are in one. */
function assertNoCracks(m: IndexedMesh, d = D): void {
  for (const [key, triangles] of edges(m)) {
    const [a, b] = key.split(",").map((v) => vertexAt(m, Number(v))) as [number[], number[]];
    const onBorder = [0, 1].some((c) => a[c] === b[c] && (a[c] === d.min || a[c] === d.max));
    assert.equal(triangles, onBorder ? 1 : 2, `edge ${a} - ${b}`);
  }
}
/** Signed area of each triangle seen from +z. */
const areas = (m: IndexedMesh) =>
  Array.from({ length: m.indices.length / 3 }, (_, t) => {
    const [a, b, c] = [0, 1, 2].map((k) => vertexAt(m, m.indices[3 * t + k] as number)) as [
      number[],
      number[],
      number[],
    ];
    const [ax, ay] = a as [number, number];
    return (((b[0] as number) - ax) * ((c[1] as number) - ay) - ((b[1] as number) - ay) * ((c[0] as number) - ax)) / 2;
  });
const total = (values: number[]) => values.reduce((s, v) => s + v, 0);

/** Largest distance in z between a triangle's centroid and the surface. */
function worstError(m: { positions: Float32Array; indices: Uint32Array }, f: (x: number, y: number) => number): number {
  let worst = 0;
  for (let t = 0; t < m.indices.length; t += 3) {
    const [x, y, z] = [0, 1, 2].map(
      (c) => total([0, 1, 2].map((k) => m.positions[3 * (m.indices[t + k] as number) + c] as number)) / 3,
    ) as [number, number, number];
    worst = Math.max(worst, Math.abs(z - f(x, y)));
  }
  return worst;
}

test("a plane stays on the base grid", () => {
  const m = sampleSurfaceAdaptive((x, y) => 2 * x - y, D, D, { columns: 5, rows: 4 });
  assert.equal(m.vertexCount, 20);
  assert.equal(m.indices.length, 4 * 3 * 2 * 3);
  assert.deepEqual(m.bounds, { min: [-3, -3, -9], max: [3, 3, 9] });
  assert.deepEqual(m.progress, { rows: 5, of: 5, complete: true });
  for (let v = 0; v < 20; v++) assert.ok(Math.abs((m.normals[3 * v + 2] as number) - 1 / Math.sqrt(6)) < 1e-6);
});

test("the mesh is fine where the surface bends, has no cracks and covers the domain once", () => {
  for (const f of [
    bump,
    (x: number, y: number) => Math.sin(3 * x) * y,
    (x: number, y: number) => Math.abs(x - 0.3 * y),
  ]) {
    const m = sampleSurfaceAdaptive(f, D, D);
    assertNoCracks(m);
    const a = areas(m);
    assert.ok(
      a.every((v) => v > 0),
      "counter-clockwise from +z",
    );
    assert.ok(Math.abs(total(a) - 36) < 1e-3);
    assert.ok(Math.max(...a) / Math.min(...a) >= 16, "sizes differ");
  }
});

test("neighbouring cells differ by at most one halving", () => {
  // one sharp peak in a flat plane (close to a base vertex, so that it is seen) forces deep splitting in one place
  const m = sampleSurfaceAdaptive((x, y) => Math.exp(-900 * ((x - 0.51) ** 2 + (y - 0.02) ** 2)), D, D, {
    columns: 13,
    rows: 13,
    maxDepth: 6,
  });
  assertNoCracks(m);
  // a triangle that shares an edge is at most one level (4 in area) and one fan split (2) smaller
  const a = areas(m);
  const byEdge = new Map<string, number[]>();
  a.forEach((area, t) => {
    const ids = Array.from(m.indices.subarray(3 * t, 3 * t + 3));
    ids.forEach((p, k) => {
      const q = ids[(k + 1) % 3] as number;
      const key = p < q ? `${p},${q}` : `${q},${p}`;
      byEdge.set(key, [...(byEdge.get(key) ?? []), area]);
    });
  });
  for (const pair of byEdge.values()) if (pair.length === 2) assert.ok(Math.max(...pair) / Math.min(...pair) < 8.1);
  assert.ok(Math.max(...a) / Math.min(...a) > 1000);
});

test("for the same number of vertices it is closer to the surface than the even grid", () => {
  const m = sampleSurfaceAdaptive(bump, D, D);
  const side = Math.ceil(Math.sqrt(m.vertexCount));
  const even = sampleSurface(bump, D, D, { columns: side, rows: side });
  assert.ok(worstError(m, bump) < worstError(even, bump) / 3);
});

test("normals: averaged from the triangles, or exact with gradient", () => {
  const f = (x: number, y: number) => Math.sin(x) * Math.cos(y);
  const gradient = (x: number, y: number) => [Math.cos(x) * Math.cos(y), -Math.sin(x) * Math.sin(y)] as const;
  const worst = (m: IndexedMesh) => {
    let least = 1;
    for (let v = 0; v < m.vertexCount; v++) {
      const [x, y] = vertexAt(m, v) as [number, number];
      const [fx, fy] = gradient(x, y);
      const [a, b, c] = Array.from(m.normals.subarray(3 * v, 3 * v + 3)) as [number, number, number];
      assert.ok(Math.abs(Math.hypot(a, b, c) - 1) < 1e-6);
      least = Math.min(least, (-fx * a - fy * b + c) / Math.hypot(fx, fy, 1));
    }
    return Math.acos(Math.min(1, least));
  };
  assert.ok(worst(sampleSurfaceAdaptive(f, D, D)) < 0.1);
  assert.ok(worst(sampleSurfaceAdaptive(f, D, D, { gradient })) < 1e-3);
  // a gradient that is not finite falls back to the triangles
  const m = sampleSurfaceAdaptive(f, D, D, { gradient: () => [Number.NaN, 0] });
  assert.ok(worst(m) < 0.1);
});

test("holes have no vertices, and their rim is at the finest level", () => {
  const f = (x: number, y: number) => Math.sqrt(4 - x * x - y * y);
  const m = sampleSurfaceAdaptive(f, D, D, { maxDepth: 5 });
  assert.ok(m.positions.every(Number.isFinite) && m.normals.every(Number.isFinite));
  assert.equal(new Set(m.indices).size, m.vertexCount);
  const cell = 6 / 16 / 32;
  let reach = 0;
  for (let v = 0; v < m.vertexCount; v++) {
    const [x, y] = vertexAt(m, v) as [number, number];
    reach = Math.max(reach, Math.hypot(x, y));
  }
  assert.ok(reach <= 2 + 1e-6 && reach > 2 - 2 * cell);
  assert.ok(Math.abs(total(areas(m)) - 4 * Math.PI) < 4 * Math.PI * 2 * cell);
  for (const triangles of edges(m).values()) assert.ok(triangles <= 2);
});

test("zRange cuts the shoulders of a pole", () => {
  const m = sampleSurfaceAdaptive((x, y) => 1 / Math.hypot(x, y), D, D, { zRange: { min: 0, max: 5 } });
  assert.ok(m.bounds.max[2] <= 5 && m.bounds.max[2] > 4);
  for (let v = 0; v < m.vertexCount; v++)
    assert.ok(Math.hypot(...(vertexAt(m, v).slice(0, 2) as [number, number])) > 0.19);
});

test("nothing finite gives an empty mesh", () => {
  const m = sampleSurfaceAdaptive(() => Number.NaN, D, D);
  assert.deepEqual([m.vertexCount, m.indices.length, m.positions.length], [0, 0, 0]);
  assert.ok(m.bounds.min.every(Number.isNaN));
  assert.equal(m.progress.complete, true);
});

test("a spent budget gives a coarser mesh of the whole domain without cracks", () => {
  for (const maxCells of [289, 400, 700, 1200]) {
    const m = sampleSurfaceAdaptive(bump, D, D, { maxCells });
    assert.equal(m.progress.complete, false);
    assert.equal(m.progress.reason, "cells");
    assert.ok(m.progress.rows >= 1);
    assertNoCracks(m);
    assert.ok(Math.abs(total(areas(m)) - 36) < 1e-3);
  }
  // inside the base grid: the finished rows
  const part = sampleSurfaceAdaptive(bump, D, D, { maxCells: 17 * 5 });
  assert.equal(part.progress.rows, 0);
  assert.equal(part.vertexCount, 17 * 5);
  let clock = 0;
  assert.equal(sampleSurfaceAdaptive(bump, D, D, { maxMillis: 40, now: () => clock++ }).progress.reason, "time");
  // the gradient makes a vertex cost two cells
  const fine = { maxCells: 2 * 289 - 1, gradient: () => [0, 0] as const };
  assert.equal(sampleSurfaceAdaptive(bump, D, D, fine).progress.rows, 0);
});

test("cancellation throws, and bad arguments are refused", () => {
  assert.throws(() => sampleSurfaceAdaptive(bump, D, D, { signal: { aborted: true } }), SampleCancelledError);
  for (const bad of [{ columns: 1 }, { rows: 1.5 }, { maxDepth: -1 }, { maxDepth: 11 }, { maxAngle: 0 }])
    assert.throws(() => sampleSurfaceAdaptive(bump, D, D, bad), RangeError);
  assert.throws(() => sampleSurfaceAdaptive(bump, { min: 0, max: 0 }, D), RangeError);
});
