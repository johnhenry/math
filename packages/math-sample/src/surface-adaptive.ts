import { assertCount, assertRange, Meter, type Progress, progress } from "./budget.ts";
import { type Fn2, type SurfaceOptions, turnAngle } from "./mesh.ts";
import type { Domain } from "./sample.ts";

/**
 * Triangle mesh with no grid behind it. `positions` and `normals` are single precision (`Float32Array`), ready for a
 * GPU buffer; `bounds` is not rounded.
 *
 * - `positions` and `normals` hold `vertexCount * 3` floats. Every vertex is finite and used by a triangle: there are no
 *   hole vertices here, and so no `valid` array as in `Mesh`.
 * - `indices` holds triangles (3 per triangle), counter-clockwise seen from the side the normals point to.
 * - `bounds` covers the vertices (`NaN`s if there are none).
 */
export interface IndexedMesh {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  vertexCount: number;
  bounds: { min: [number, number, number]; max: [number, number, number] };
  /** `rows` counts passes, of `maxDepth + 1`: the base grid, then one per halving. */
  progress: Progress;
}

export interface AdaptiveSurfaceOptions extends Omit<SurfaceOptions, "columns" | "rows"> {
  /** Vertices of the base grid along x. Default 17. */
  columns?: number;
  /** Vertices of the base grid along y. Default 17. */
  rows?: number;
  /** Largest bend across a cell, in radians, measured in data units. Default 0.1. */
  maxAngle?: number;
  /** Halvings per base cell, 0 to 10. Default 4. */
  maxDepth?: number;
}

/**
 * Sample the surface `z = f(x, y)` with small triangles where it bends and large ones where it is flat.
 *
 * Each cell of the base grid is split into four while the surface turns by more than `maxAngle` at the middle of an edge,
 * of a centre line or of a diagonal, up to `maxDepth` times. A cell that is partly a hole (not finite, or outside
 * `zRange`) is split all the way, so the rim of a hole is as fine as the mesh gets. Cells that share an edge differ by at
 * most one halving, and a cell with finer neighbours is a fan around its centre that uses their vertices, so the mesh has
 * no cracks: away from holes and the border every edge belongs to exactly two triangles.
 *
 * Normals point up (`+z` side). They are the average of the triangles around the vertex, weighted by angle, or exact with
 * `options.gradient`. When the budget ends early the mesh still covers the whole domain without cracks, only coarser;
 * if it ends inside the base grid, the finished rows are returned and `progress.rows` is 0.
 */
export function sampleSurfaceAdaptive(
  f: Fn2,
  xDomain: Domain,
  yDomain: Domain,
  options: AdaptiveSurfaceOptions = {},
): IndexedMesh {
  const columns = options.columns ?? 17;
  const rows = options.rows ?? 17;
  const maxAngle = options.maxAngle ?? 0.1;
  const maxDepth = options.maxDepth ?? 4;
  assertCount("columns", columns);
  assertCount("rows", rows);
  assertCount("maxDepth", maxDepth, 0);
  if (maxDepth > 10) throw new RangeError(`maxDepth must be at most 10, got ${maxDepth}`);
  if (!(maxAngle > 0)) throw new RangeError(`maxAngle must be > 0, got ${maxAngle}`);
  assertRange("x domain", xDomain);
  assertRange("y domain", yDomain);
  const { gradient, zRange } = options;
  const meter = new Meter(options, options);
  const perVertex = gradient ? 2 : 1;

  // Every vertex lies on the lattice of the finest cells, so it is known by its lattice coordinates.
  type Point = readonly [number, number, number];
  const width = (columns - 1) * 2 ** maxDepth;
  const height = (rows - 1) * 2 ** maxDepth;
  const at = (d: Domain, k: number, n: number) => (k === n ? d.max : d.min + ((d.max - d.min) * k) / n);
  const samples = new Map<number, Point | null>(); // null is a hole
  const keyOf = (i: number, j: number) => j * (width + 1) + i;
  const point = (i: number, j: number): Point | null => {
    const key = keyOf(i, j);
    let p = samples.get(key);
    if (p === undefined) {
      const x = at(xDomain, i, width);
      const y = at(yDomain, j, height);
      const z = f(x, y);
      meter.spend(perVertex);
      p = Number.isFinite(z) && !(zRange && (z < zRange.min || z > zRange.max)) ? [x, y, z] : null;
      samples.set(key, p);
    }
    return p;
  };

  let reason: "cells" | "time" | undefined;
  let baseRows = 0;
  for (; baseRows < rows; baseRows++) {
    reason = meter.check(columns * perVertex);
    if (reason) break;
    for (let i = 0; i < columns; i++) point(i * 2 ** maxDepth, baseRows * 2 ** maxDepth);
  }
  const cellRows = Math.max(0, baseRows - 1);

  // Cell (i, j) of level l is one of (columns - 1) * 2^l by cellRows * 2^l. `split[l]` holds the cells that have children.
  const split = Array.from({ length: maxDepth }, () => new Set<number>());
  const cellKey = (l: number, i: number, j: number) => j * (columns - 1) * 2 ** l + i;
  const inside = (l: number, i: number, j: number) =>
    i >= 0 && j >= 0 && i < (columns - 1) * 2 ** l && j < cellRows * 2 ** l;
  const isSplit = (l: number, i: number, j: number) =>
    l < maxDepth && inside(l, i, j) && (split[l] as Set<number>).has(cellKey(l, i, j));
  const sides = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ] as const;
  /** Split a cell, and first any larger neighbour, so that neighbours stay within one level of each other. */
  const splitCell = (l: number, i: number, j: number): void => {
    if (isSplit(l, i, j)) return;
    for (const [di, dj] of sides)
      if (l > 0 && inside(l, i + di, j + dj)) splitCell(l - 1, (i + di) >> 1, (j + dj) >> 1);
    (split[l] as Set<number>).add(cellKey(l, i, j));
  };
  /** The corners, edge midpoints and centre of a cell, row by row from the bottom left. */
  const ninePoints = (l: number, i: number, j: number): Array<Point | null> => {
    const half = 2 ** (maxDepth - l - 1);
    return Array.from({ length: 9 }, (_, k) => point((2 * i + (k % 3)) * half, (2 * j + Math.floor(k / 3)) * half));
  };
  const lines = [
    [0, 1, 2],
    [3, 4, 5],
    [6, 7, 8],
    [0, 3, 6],
    [1, 4, 7],
    [2, 5, 8],
    [0, 4, 8],
    [2, 4, 6],
  ] as const;
  const needsSplit = (p: Array<Point | null>): boolean => {
    const holes = p.filter((q) => q === null).length;
    if (holes > 0) return holes < 9;
    return lines.some(([a, m, b]) => turnAngle(p[a] as Point, p[m] as Point, p[b] as Point) > maxAngle);
  };

  let passes = reason ? 0 : 1;
  let cells: Array<[number, number]> = [];
  for (let j = 0; j < cellRows; j++) for (let i = 0; i < columns - 1; i++) cells.push([i, j]);
  for (let l = 0; l < maxDepth && !reason; l++) {
    const next: Array<[number, number]> = [];
    for (const [i, j] of cells) {
      reason = meter.check(5 * perVertex);
      if (reason) break;
      if (!needsSplit(ninePoints(l, i, j))) continue;
      splitCell(l, i, j);
      for (let q = 0; q < 4; q++) next.push([2 * i + (q & 1), 2 * j + (q >> 1)]);
    }
    if (!reason) passes++;
    cells = next;
  }

  // triangles, and the vertices they use in order of first use
  const vertexOf = new Map<number, number>();
  const vertices: Point[] = [];
  const indices: number[] = [];
  const vertex = (i: number, j: number): number => {
    const key = keyOf(i, j);
    let v = vertexOf.get(key);
    if (v === undefined) {
      v = vertices.length;
      vertexOf.set(key, v);
      vertices.push(samples.get(key) as Point);
    }
    return v;
  };
  type Node = readonly [number, number];
  /** Adds the triangle unless a corner is a hole; says whether it did. */
  const triangle = (...corners: [Node, Node, Node]): boolean => {
    if (corners.some(([i, j]) => point(i, j) === null)) return false;
    for (const [i, j] of corners) indices.push(vertex(i, j));
    return true;
  };
  const addCell = (l: number, i: number, j: number): void => {
    if (isSplit(l, i, j)) {
      for (let q = 0; q < 4; q++) addCell(l + 1, 2 * i + (q & 1), 2 * j + (q >> 1));
      return;
    }
    const size = 2 ** (maxDepth - l);
    const [x0, y0, x1, y1] = [i * size, j * size, (i + 1) * size, (j + 1) * size];
    const corners: Node[] = [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ];
    if (!sides.some(([di, dj]) => isSplit(l, i + di, j + dj))) {
      const [a, b, d, c] = corners as [Node, Node, Node, Node];
      const lower = triangle(a, b, d);
      const upper = triangle(a, d, c);
      // with exactly one hole corner, the other diagonal can still give the one good triangle
      if (!lower && !upper && !triangle(a, b, c)) triangle(b, d, c);
      return;
    }
    const centre: Node = [x0 + size / 2, y0 + size / 2];
    const ring: Node[] = [];
    corners.forEach((corner, k) => {
      ring.push(corner);
      const [di, dj] = sides[k] as readonly [number, number];
      const [ni, nj] = corners[(k + 1) % 4] as Node;
      if (isSplit(l, i + di, j + dj)) ring.push([(corner[0] + ni) / 2, (corner[1] + nj) / 2]);
    });
    ring.forEach((p, k) => {
      triangle(centre, p, ring[(k + 1) % ring.length] as Node);
    });
  };
  for (let j = 0; j < cellRows; j++) for (let i = 0; i < columns - 1; i++) addCell(0, i, j);

  // normals: sum of the face normals, each weighted by the triangle's angle at the vertex
  const sums = new Float64Array(vertices.length * 3);
  for (let t = 0; t < indices.length; t += 3) {
    const ids = [indices[t], indices[t + 1], indices[t + 2]] as [number, number, number];
    const [a, b, c] = ids.map((v) => vertices[v]) as [Point, Point, Point];
    const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx] as const;
    const length = Math.hypot(...n);
    if (!(length > 0) || !Number.isFinite(length)) continue;
    const triple = [a, b, c] as const;
    ids.forEach((v, k) => {
      const angle = Math.PI - turnAngle(triple[(k + 2) % 3] as Point, triple[k] as Point, triple[(k + 1) % 3] as Point);
      for (let d = 0; d < 3; d++) sums[3 * v + d] = (sums[3 * v + d] as number) + (angle * (n[d] as number)) / length;
    });
  }
  const positions = new Float32Array(vertices.length * 3);
  const normals = new Float32Array(vertices.length * 3);
  const min: [number, number, number] = [Number.NaN, Number.NaN, Number.NaN];
  const max: [number, number, number] = [Number.NaN, Number.NaN, Number.NaN];
  vertices.forEach((p, v) => {
    let n = sums.subarray(3 * v, 3 * v + 3) as ArrayLike<number>;
    if (gradient) {
      const [fx, fy] = gradient(p[0], p[1]);
      if (Number.isFinite(fx) && Number.isFinite(fy)) n = [-fx, -fy, 1];
    }
    const length = Math.hypot(n[0] as number, n[1] as number, n[2] as number) || 1;
    for (let d = 0; d < 3; d++) {
      const value = p[d] as number;
      positions[3 * v + d] = value;
      normals[3 * v + d] = (n[d] as number) / length;
      if (!(value >= (min[d] as number))) min[d] = value;
      if (!(value <= (max[d] as number))) max[d] = value;
    }
  });
  return {
    positions,
    normals,
    indices: Uint32Array.from(indices),
    vertexCount: vertices.length,
    bounds: { min, max },
    progress: progress(passes, maxDepth + 1, reason),
  };
}
