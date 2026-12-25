import { assertCount, assertRange, type Budget, type Cancellable, Meter, type Progress, progress } from "./budget.ts";
import { type Domain, runsOf, type Samples } from "./sample.ts";

export type Fn2 = (x: number, y: number) => number;

export interface Grid2Options extends Budget, Cancellable {
  /** Cells per side of the sampling grid (`grid + 1` nodes per side). Default 128. */
  grid?: number | [number, number];
}

/** Double precision (`Float64Array`), as all {@link Samples}. */
export interface ImplicitCurve {
  /**
   * Segments as rows: each segment is two rows (its endpoints) followed by one `NaN` separator row, so
   * `Samples` gap rules hold and `runsOf` yields one run per segment (`joinSegments` chains them into polylines).
   */
  segments: Samples;
  segmentCount: number;
  progress: Progress;
}

function dims(g: number | [number, number] | undefined): [number, number] {
  const [nx, ny] = typeof g === "number" ? [g, g] : (g ?? [128, 128]);
  assertCount("grid", nx, 1);
  assertCount("grid", ny, 1);
  return [nx, ny];
}

/**
 * Marching squares in one cell: `s` holds the signed corner values and `cx`, `cy` the corners, counter-clockwise from
 * the bottom left. Emits zero, one or two segments. Internal, shared with `sampleImplicitRobust`.
 */
export function cellSegments(
  s: readonly number[],
  cx: readonly number[],
  cy: readonly number[],
  push: (x1: number, y1: number, x2: number, y2: number) => void,
): void {
  // edge e joins corner e and corner e+1
  const cross = (e: number): [number, number] | undefined => {
    const a = s[e] as number;
    const b = s[(e + 1) % 4] as number;
    if (a < 0 === b < 0) return undefined; // a === 0 counts as >= 0 on the positive side
    const t = a / (a - b);
    const eb = (e + 1) % 4;
    return [
      (cx[e] as number) + t * ((cx[eb] as number) - (cx[e] as number)),
      (cy[e] as number) + t * ((cy[eb] as number) - (cy[e] as number)),
    ];
  };
  const pts = [0, 1, 2, 3].map(cross);
  const idx = [0, 1, 2, 3].filter((e) => pts[e]);
  const emit = (e: number, f: number) => {
    const p = pts[e] as [number, number];
    const q = pts[f] as [number, number];
    push(p[0], p[1], q[0], q[1]);
  };
  if (idx.length === 2) emit(idx[0] as number, idx[1] as number);
  else if (idx.length === 4) {
    // saddle: the cell centre decides which corners are connected
    const centre = ((s[0] as number) + (s[1] as number) + (s[2] as number) + (s[3] as number)) / 4;
    const bottomLeftPositive = (s[0] as number) >= 0;
    const joinsCorner0 = centre >= 0 === bottomLeftPositive; // centre agrees with corner 0: corners 0 and 2 are linked through the middle, so the curve cuts off corners 1 and 3
    if (joinsCorner0) {
      emit(0, 1);
      emit(2, 3);
    } else {
      emit(3, 0);
      emit(1, 2);
    }
  }
}

function marching(
  f: Fn2,
  xDomain: Domain,
  yDomain: Domain,
  levels: number[],
  options: Grid2Options,
): { segs: number[][]; progress: Progress } {
  const [nx, ny] = dims(options.grid);
  assertRange("x domain", xDomain);
  assertRange("y domain", yDomain);
  const meter = new Meter(options, options);
  const hx = (xDomain.max - xDomain.min) / nx;
  const hy = (yDomain.max - yDomain.min) / ny;
  const segs: number[][] = levels.map(() => []);
  let prev = new Float64Array(nx + 1);
  let cur = new Float64Array(nx + 1);
  const row = (j: number, out: Float64Array) => {
    const y = yDomain.min + j * hy;
    for (let i = 0; i <= nx; i++) out[i] = f(xDomain.min + i * hx, y);
  };
  let reason: "cells" | "time" | undefined;
  row(0, prev);
  meter.spend(nx + 1);
  let done = 0;
  for (let j = 0; j < ny; j++) {
    reason = meter.check(nx + 1);
    if (reason) break;
    row(j + 1, cur);
    meter.spend(nx + 1);
    const y0 = yDomain.min + j * hy;
    for (let i = 0; i < nx; i++) {
      const x0 = xDomain.min + i * hx;
      const v = [prev[i], prev[i + 1], cur[i + 1], cur[i]] as number[]; // corners ccw from bottom-left
      if (!v.every(Number.isFinite)) continue; // holes: no segments through undefined cells
      const cx = [x0, x0 + hx, x0 + hx, x0];
      const cy = [y0, y0, y0 + hy, y0 + hy];
      levels.forEach((level, li) => {
        const s = v.map((q) => q - level);
        const out = segs[li] as number[];
        cellSegments(s, cx, cy, (x1, y1, x2, y2) => out.push(x1, y1, x2, y2));
      });
    }
    [prev, cur] = [cur, prev];
    done++;
  }
  return { segs, progress: progress(done, ny, reason) };
}

/** Internal: `[x1, y1, x2, y2, ...]` as {@link ImplicitCurve} rows. */
export function toSamples(flat: number[]): Samples {
  const n = flat.length / 4;
  const x = new Float64Array(n === 0 ? 0 : n * 3 - 1);
  const y = new Float64Array(x.length);
  for (let s = 0; s < n; s++) {
    const o = s * 3;
    x[o] = flat[4 * s] as number;
    y[o] = flat[4 * s + 1] as number;
    x[o + 1] = flat[4 * s + 2] as number;
    y[o + 1] = flat[4 * s + 3] as number;
    if (s < n - 1) {
      x[o + 2] = Number.NaN;
      y[o + 2] = Number.NaN;
    }
  }
  return { x, y };
}

/**
 * The curve `f(x, y) = level` (default 0) by marching squares on a regular grid. A saddle cell is joined by its
 * centre value. Cells with a non-finite corner are skipped (a hole, not a spike). With a budget,
 * `progress.rows` counts grid rows finished.
 */
export function sampleImplicit(
  f: Fn2,
  xDomain: Domain,
  yDomain: Domain,
  options: Grid2Options & { level?: number } = {},
): ImplicitCurve {
  const { segs, progress: p } = marching(f, xDomain, yDomain, [options.level ?? 0], options);
  const flat = segs[0] as number[];
  return { segments: toSamples(flat), segmentCount: flat.length / 4, progress: p };
}

/** Double precision (`Float64Array`), as all {@link Samples}. */
export interface Contours {
  levels: number[];
  /** One entry per level, in `levels` order. */
  curves: Array<{ level: number; segments: Samples; segmentCount: number }>;
  progress: Progress;
}

/**
 * Contour lines of `f` at the given `levels`, or `count` (default 9) levels evenly spread strictly between the
 * grid's least and greatest values. One pass over the grid for all levels.
 */
export function sampleContours(
  f: Fn2,
  xDomain: Domain,
  yDomain: Domain,
  options: Grid2Options & { levels?: number[]; count?: number } = {},
): Contours {
  let levels = options.levels;
  if (!levels) {
    const [nx, ny] = dims(options.grid);
    let lo = Infinity;
    let hi = -Infinity;
    for (let j = 0; j <= ny; j++)
      for (let i = 0; i <= nx; i++) {
        const v = f(
          xDomain.min + ((xDomain.max - xDomain.min) * i) / nx,
          yDomain.min + ((yDomain.max - yDomain.min) * j) / ny,
        );
        if (Number.isFinite(v)) {
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
    const count = options.count ?? 9;
    levels = lo < hi ? Array.from({ length: count }, (_, k) => lo + ((hi - lo) * (k + 1)) / (count + 1)) : [];
  }
  const { segs, progress: p } = marching(f, xDomain, yDomain, levels, options);
  return {
    levels,
    curves: levels.map((level, k) => ({
      level,
      segments: toSamples(segs[k] as number[]),
      segmentCount: (segs[k] as number[]).length / 4,
    })),
    progress: p,
  };
}

/** Double precision (`Float64Array`). */
export interface GradientField {
  columns: number;
  rows: number;
  /** Arrow tails. */
  x: Float64Array;
  y: Float64Array;
  /** Components; `NaN` where either component is non-finite. */
  u: Float64Array;
  v: Float64Array;
  magnitude: Float64Array;
  maxMagnitude: number;
  progress: Progress;
}

/** Sample the vector field `(fx, fy)` (e.g. the two partial derivatives of a scalar field) on a grid including the edges. */
export function sampleGradient(
  fx: Fn2,
  fy: Fn2,
  xDomain: Domain,
  yDomain: Domain,
  options: Grid2Options = {},
): GradientField {
  const [cols, rws] = typeof options.grid === "number" ? [options.grid, options.grid] : (options.grid ?? [16, 16]);
  assertCount("grid", cols);
  assertCount("grid", rws);
  assertRange("x domain", xDomain);
  assertRange("y domain", yDomain);
  const meter = new Meter(options, options);
  const n = cols * rws;
  const X = new Float64Array(n);
  const Y = new Float64Array(n);
  const U = new Float64Array(n).fill(Number.NaN);
  const V = new Float64Array(n).fill(Number.NaN);
  const M = new Float64Array(n).fill(Number.NaN);
  let done = 0;
  let reason: "cells" | "time" | undefined;
  let max = 0;
  for (let j = 0; j < rws; j++) {
    reason = meter.check(cols);
    if (reason) break;
    const y = j === rws - 1 ? yDomain.max : yDomain.min + ((yDomain.max - yDomain.min) * j) / (rws - 1);
    for (let i = 0; i < cols; i++) {
      const x = i === cols - 1 ? xDomain.max : xDomain.min + ((xDomain.max - xDomain.min) * i) / (cols - 1);
      const k = j * cols + i;
      X[k] = x;
      Y[k] = y;
      const a = fx(x, y);
      const b = fy(x, y);
      if (Number.isFinite(a) && Number.isFinite(b)) {
        U[k] = a;
        V[k] = b;
        M[k] = Math.hypot(a, b);
        if (M[k] > max) max = M[k] as number;
      }
    }
    meter.spend(cols);
    done++;
  }
  const m = cols * done;
  return {
    columns: cols,
    rows: done,
    x: X.slice(0, m),
    y: Y.slice(0, m),
    u: U.slice(0, m),
    v: V.slice(0, m),
    magnitude: M.slice(0, m),
    maxMagnitude: max,
    progress: progress(done, rws, reason),
  };
}

/** Double precision (`Float64Array`), as all {@link Samples}. */
export interface JoinedCurve {
  /**
   * Polylines as rows, one `NaN` separator row between them (never first or last), so `runsOf` yields one run per
   * polyline. A closed polyline repeats its first point as its last row.
   */
  polylines: Samples;
  polylineCount: number;
  /** One entry per polyline, in order: whether it closed up into a loop. */
  closed: boolean[];
}

/**
 * Chain the unjoined pieces of `sampleImplicit` / `sampleContours` (or any `NaN`-separated runs) into long
 * polylines by matching endpoints.
 *
 * Two endpoints match when they are within `tolerance` of each other in both x and y. Neighbouring
 * marching-squares cells compute their shared crossing separately, so the two copies can differ in the last
 * bits; the default tolerance is `1e-9` times the larger side of the input's bounding box, far below one grid
 * cell and far above rounding. Each endpoint is matched to at most one other (the nearest still free), so where
 * three or more pieces meet at a point the extra ones start polylines of their own. Pieces shorter than the
 * tolerance are dropped. Pieces are reversed as needed; the output order follows the input order of each
 * polyline's first piece, open polylines first, then loops.
 */
export function joinSegments(segments: Samples, tolerance?: number): JoinedCurve {
  const { x, y } = segments;
  let tol = tolerance;
  if (tol === undefined) {
    let xmin = Infinity;
    let xmax = -Infinity;
    let ymin = Infinity;
    let ymax = -Infinity;
    for (let k = 0; k < x.length; k++) {
      const a = x[k] as number;
      const b = y[k] as number;
      if (Number.isNaN(a) || Number.isNaN(b)) continue;
      if (a < xmin) xmin = a;
      if (a > xmax) xmax = a;
      if (b < ymin) ymin = b;
      if (b > ymax) ymax = b;
    }
    const extent = Math.max(xmax - xmin, ymax - ymin);
    tol = extent > 0 ? extent * 1e-9 : 0;
  }
  if (!(tol >= 0) || !Number.isFinite(tol)) throw new RangeError("tolerance must be a finite number >= 0");
  const near = (i: number, j: number) =>
    Math.abs((x[i] as number) - (x[j] as number)) <= tol && Math.abs((y[i] as number) - (y[j] as number)) <= tol;

  // pieces: [first row, last row] of each run with two or more rows that is not shorter than the tolerance
  const pieces: Array<[number, number]> = [];
  for (const [start, end] of runsOf(segments)) {
    if (end - start < 2) continue;
    if (end - start === 2 && near(start, start + 1)) continue;
    pieces.push([start, end - 1]);
  }

  // endpoint e belongs to piece e >> 1; e & 1 says which end (0 = first row, 1 = last row)
  const rowOf = (e: number) => (pieces[e >> 1] as [number, number])[e & 1] as number;
  const cell = tol > 0 ? tol : 1;
  const key = (cx: number, cy: number) => `${cx},${cy}`;
  const buckets = new Map<string, number[]>();
  const cellOf = (e: number): [number, number] => {
    const r = rowOf(e);
    return tol > 0
      ? [Math.floor((x[r] as number) / cell), Math.floor((y[r] as number) / cell)]
      : [x[r] as number, y[r] as number];
  };
  for (let e = 0; e < pieces.length * 2; e++) {
    const [cx, cy] = cellOf(e);
    const k = key(cx, cy);
    const list = buckets.get(k);
    if (list) list.push(e);
    else buckets.set(k, [e]);
  }
  const partner = new Int32Array(pieces.length * 2).fill(-1);
  for (let e = 0; e < partner.length; e++) {
    if (partner[e] !== -1) continue;
    const [cx, cy] = cellOf(e);
    const r = rowOf(e);
    let best = -1;
    let bestDistance = Infinity;
    const reach = tol > 0 ? 1 : 0;
    for (let dx = -reach; dx <= reach; dx++)
      for (let dy = -reach; dy <= reach; dy++) {
        for (const o of buckets.get(key(cx + dx, cy + dy)) ?? []) {
          if (o >> 1 === e >> 1 || partner[o] !== -1) continue;
          const q = rowOf(o);
          if (!near(r, q)) continue;
          const d = Math.hypot((x[r] as number) - (x[q] as number), (y[r] as number) - (y[q] as number));
          if (d < bestDistance) {
            bestDistance = d;
            best = o;
          }
        }
      }
    if (best !== -1) {
      partner[e] = best;
      partner[best] = e;
    }
  }

  const used = new Uint8Array(pieces.length);
  const outX: number[] = [];
  const outY: number[] = [];
  const closed: boolean[] = [];
  // walk from endpoint `entry` of a piece through to its other end, then on to that end's partner
  const walk = (entry: number, loop: boolean) => {
    if (closed.length > 0) {
      outX.push(Number.NaN);
      outY.push(Number.NaN);
    }
    const first = outX.length;
    let e = entry;
    while (e !== -1 && used[e >> 1] === 0) {
      used[e >> 1] = 1;
      const [a, b] = pieces[e >> 1] as [number, number];
      const step = e & 1 ? -1 : 1;
      const from = e & 1 ? b : a;
      const to = e & 1 ? a : b;
      // the first row of a later piece duplicates the row already written
      for (let r = outX.length === first ? from : from + step; r !== to + step; r += step) {
        outX.push(x[r] as number);
        outY.push(y[r] as number);
      }
      e = partner[e ^ 1] as number;
    }
    if (loop) {
      outX[outX.length - 1] = outX[first] as number;
      outY[outY.length - 1] = outY[first] as number;
    }
    closed.push(loop);
  };
  for (let p = 0; p < pieces.length; p++) {
    if (used[p] === 0 && partner[2 * p] === -1) walk(2 * p, false);
    else if (used[p] === 0 && partner[2 * p + 1] === -1) walk(2 * p + 1, false);
  }
  for (let p = 0; p < pieces.length; p++) if (used[p] === 0) walk(2 * p, true);
  return {
    polylines: { x: Float64Array.from(outX), y: Float64Array.from(outY) },
    polylineCount: closed.length,
    closed,
  };
}
