import type { ComplexNumber } from "./ComplexNumber.ts";
import { eigenGeneral, type GeneralEigenResult } from "./EigenGeneral.ts";
import { Vector } from "./Vector.ts";
import type { Matrix } from "./VectorUtils.ts";

/**
 * MatrixMath — numerical linear algebra: decompositions (LU, QR, Cholesky,
 * eigen, SVD), direct solvers, rank/RREF/null space, least squares, the
 * pseudo-inverse, matrix norms, and the elementary `determinant`, `transpose`
 * and `inverse`.
 *
 * Matrices are the library's `Matrix<number>` (a {@link Vector} of row Vectors);
 * plain `number[][]` is also accepted as input.
 */

type Mat = Matrix<number>;
type MatrixInput = Mat | number[][];

const EPS = 1e-12;

const raw = (m: MatrixInput): number[][] => [...(m as Iterable<Iterable<number>>)].map((r) => [...r]);
const wrap = (a: number[][]): Mat => Vector.fromArray(a.map((r) => Vector.fromArray(r)));
const vec = (a: number[]): Vector<number> => Vector.fromArray(a);
const identity = (n: number): number[][] =>
  Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
const zeros = (m: number, n: number): number[][] => Array.from({ length: m }, () => new Array(n).fill(0));
const transposeRaw = (a: number[][]): number[][] => a[0].map((_, j) => a.map((row) => row[j]));

/**
 * Rounding level for the singularity test of {@link MatrixMath.solve}, `determinant` and `inverse`: a pivot no larger
 * than `n * EPSILON` times the sizes of the terms it was computed from is indistinguishable from zero.
 */
const ROUNDING = Number.EPSILON;

/** Thrown by {@link MatrixMath.solve} and {@link MatrixMath.inverse} for a matrix that is singular to working precision. */
export class SingularMatrixError extends Error {
  constructor(message = "Matrix is singular to working precision.") {
    super(message);
    this.name = "SingularMatrixError";
  }
}

/**
 * Partial-pivoting elimination with a scale-relative singularity test. Returns `undefined` for a matrix that is
 * singular to working precision, otherwise `U`, the reduced right-hand sides (`B` has one per column) and the
 * sign of the row permutation.
 *
 * `size[i][j]` accumulates the magnitudes that went into entry `(i, j)`, so the test compares a pivot with its own
 * possible rounding error. Multiplying a row or a column by a constant therefore never changes the verdict, which
 * a fixed threshold (or one relative to the largest entry) would.
 */
function eliminate(A: number[][], B: number[][]): { U: number[][]; Y: number[][]; sign: number } | undefined {
  const n = A.length;
  const U = A.map((r) => [...r]);
  const Y = B.map((r) => [...r]);
  const size = A.map((r) => r.map(Math.abs));
  const negligible = (i: number, k: number) =>
    U[i][k] === 0 || (Number.isFinite(size[i][k]) && Math.abs(U[i][k]) <= n * ROUNDING * size[i][k]);
  let sign = 1;
  for (let k = 0; k < n; k++) {
    let pivot = -1;
    for (let i = k; i < n; i++) {
      if (!negligible(i, k) && (pivot === -1 || Math.abs(U[i][k]) > Math.abs(U[pivot][k]))) pivot = i;
    }
    if (pivot === -1) return undefined;
    if (pivot !== k) {
      for (const m of [U, Y, size]) [m[k], m[pivot]] = [m[pivot], m[k]];
      sign = -sign;
    }
    for (let i = k + 1; i < n; i++) {
      const f = U[i][k] / U[k][k];
      for (let j = k; j < n; j++) {
        U[i][j] -= f * U[k][j];
        size[i][j] += Math.abs(f) * size[k][j];
      }
      for (let j = 0; j < Y[i].length; j++) Y[i][j] -= f * Y[k][j];
    }
  }
  return { U, Y, sign };
}

/** Solve `A·X = B` for square `A`, or throw {@link SingularMatrixError}. */
function solveColumns(A: number[][], B: number[][]): number[][] {
  const e = eliminate(A, B);
  if (!e) throw new SingularMatrixError();
  const { U, Y } = e;
  const n = U.length;
  for (let i = n - 1; i >= 0; i--) {
    for (let c = 0; c < Y[i].length; c++) {
      let s = Y[i][c];
      for (let j = i + 1; j < n; j++) s -= U[i][j] * Y[j][c];
      Y[i][c] = s / U[i][i];
    }
  }
  return Y;
}

/** The 2-norm without overflow or underflow, and without a spread that a long column would overflow the stack with. */
function norm2(v: number[]): number {
  let max = 0;
  for (const x of v) {
    const a = Math.abs(x);
    if (!(a <= max)) max = a; // also when `a` is NaN
  }
  if (max === 0 || !Number.isFinite(max)) return max;
  const unit = max > 1e-140 && max < 1e140 ? 1 : max; // squares of ordinary numbers need no scaling
  let sum = 0;
  for (const x of v) sum += (x / unit) ** 2;
  return unit * Math.sqrt(sum);
}

/**
 * The power of two just below `size`: dividing by it is exact, and keeps squares and products in range. (`log2` of the
 * largest doubles rounds up to 1024, and `2 ** 1024` is `Infinity`.)
 */
const powerOfTwoNear = (size: number): number =>
  size > 0 && Number.isFinite(size) ? 2 ** Math.min(Math.floor(Math.log2(size)), 1023) : 1;

const MAX_SVD_SWEEPS = 60;

/** The largest absolute value in `a`, or `NaN`. */
const largestEntry = (a: number[][]): number =>
  a.reduce((max, row) => row.reduce((size, x) => Math.max(size, Math.abs(x)), max), 0);

/** The columns of `a` over a power of two near its largest entry (not its norm, which can be too large for a double). */
function scaledColumns(a: number[][]): { scale: number; columns: number[][] } {
  const scale = powerOfTwoNear(largestEntry(a));
  return { scale, columns: transposeRaw(a).map((column) => column.map((x) => x / scale)) };
}

/**
 * Whether the columns of `a` are so clearly independent that {@link jacobiSvd} cannot find a `negligible` one. `false`
 * means "not sure". Needs `m >= n` and finite entries, and takes a small part of the time of the SVD.
 *
 * Let `c[i]` be the length of column `i` and `B` the matrix with every column divided by its length. The final column `k`
 * of the SVD is `B` times the vector of `c[i] * v[k][i]`, so its length is at least
 * `sigma_min(B) / sqrt(n) * Σ c[i] * |v[k][i]|`. It is not negligible when `sigma_min(B) / sqrt(n)` is above
 * `m * EPSILON`. With `B = QR`, `sigma_min(B)` is at least `1 / ‖R⁻¹‖` in the Frobenius norm. The factor 16 leaves room
 * for the rounding errors of both computations.
 *
 * With `byRowsToo`, the same must hold for {@link countSingular}, which also compares the values with the rows. Those
 * errors are at most `m * EPSILON` times the size of the whole matrix, so `sigma_min(a)` itself has to be above that.
 */
function clearlyFullRank(a: number[][], byRowsToo = false): boolean {
  const m = a.length;
  const n = a[0].length;
  const q = scaledColumns(a).columns;
  const limit = 1 / (16 * m * ROUNDING * Math.sqrt(n)); // for the norm of the inverse
  const inverse: number[][] = []; // `inverse[k]` is column k of R⁻¹, which has k + 1 entries
  const sizes = q.map(norm2);
  let sum = 0;
  let unscaledSum = 0; // the same for `a` itself, whose columns keep their lengths
  for (let k = 0; k < n; k++) {
    const x = q[k];
    if (sizes[k] === 0) return false;
    for (let i = 0; i < m; i++) x[i] /= sizes[k];
    // modified Gram-Schmidt: subtract from `x` its component along each earlier column
    const column: number[] = new Array(k + 1).fill(0);
    for (let j = 0; j < k; j++) {
      const y = q[j];
      let r = 0;
      for (let i = 0; i < m; i++) r += x[i] * y[i];
      for (let i = 0; i < m; i++) x[i] -= r * y[i];
      const known = inverse[j];
      for (let i = 0; i <= j; i++) column[i] -= r * known[i];
    }
    const rest = norm2(x);
    column[k] = 1;
    for (let i = 0; i <= k; i++) {
      column[i] /= rest;
      sum += column[i] * column[i];
      unscaledSum += (column[i] / sizes[i]) ** 2;
    }
    if (!(Math.sqrt(sum) < limit)) return false; // also when `rest` is 0
    for (let i = 0; i < m; i++) x[i] /= rest;
    inverse.push(column);
  }
  return !byRowsToo || Math.sqrt(unscaledSum) * norm2(sizes) < limit;
}

const MAX_SCALING_ROUNDS = 20;

/**
 * `a` with every row and column multiplied by a power of two, chosen so that the entries come as close to 1 as they can
 * together. That is exact and does not change the rank, and the result is the same whatever powers of two the rows and
 * columns of `a` were multiplied by before. Needs finite entries. Internal: not exported from the package.
 *
 * It works on `log2|a[i][j]|`, from which row `i` takes `rows[i]` and column `j` takes `columns[j]`. A walk from entry to
 * entry gives values that make each new row and column fit the one it was reached from, so they follow any scaling of `a`
 * at once. Then rows and columns take turns to subtract their mean, which settles in one round when there are no zeros.
 */
export function equilibrated(a: number[][]): number[][] {
  const logs = a.map((row) => row.map((x) => Math.log2(Math.abs(x)))); // -Infinity for a 0, which has no say
  const rows: number[] = a.map(() => Number.NaN);
  const columns: number[] = a[0].map(() => Number.NaN);
  for (let start = 0; start < rows.length; start++) {
    if (!Number.isNaN(rows[start])) continue;
    rows[start] = 0;
    const queue: [number, boolean][] = [[start, true]];
    for (const [k, isRow] of queue) {
      const others = isRow ? columns : rows;
      others.forEach((known, other) => {
        const log = isRow ? logs[k][other] : logs[other][k];
        if (!Number.isNaN(known) || log === Number.NEGATIVE_INFINITY) return;
        others[other] = log - (isRow ? rows : columns)[k];
        queue.push([other, !isRow]);
      });
    }
  }
  /** Set `to[k]` to the mean of `log(k, other) - from[other]`, and return the largest change. */
  const balance = (to: number[], from: number[], log: (k: number, other: number) => number): number => {
    let change = 0;
    for (let k = 0; k < to.length; k++) {
      let sum = 0;
      let count = 0;
      for (let other = 0; other < from.length; other++) {
        if (log(k, other) === Number.NEGATIVE_INFINITY) continue;
        sum += log(k, other) - from[other];
        count++;
      }
      const mean = count ? sum / count : 0;
      change = Math.max(change, Math.abs(mean - to[k]));
      to[k] = mean;
    }
    return change;
  };
  columns.forEach((c, j) => {
    if (Number.isNaN(c)) columns[j] = 0; // a column of zeros
  });
  for (let round = 0; round < MAX_SCALING_ROUNDS; round++) {
    const change = balance(rows, columns, (i, j) => logs[i][j]);
    const changeOfColumns = balance(columns, rows, (j, i) => logs[i][j]);
    if (change < 0.1 && changeOfColumns < 0.1) break;
  }
  return a.map((row, i) =>
    row.map((x, j) => {
      const e = -Math.round(rows[i]) - Math.round(columns[j]);
      const half = Math.trunc(e / 2); // `2 ** e` itself can be out of range
      return x * 2 ** half * 2 ** (e - half);
    }),
  );
}

/** The thin SVD by columns: `a = scale · Σ values[k] · left[k] · right[k]ᵀ` with `min(m, n)` terms, `values` descending. */
interface Singular {
  /** A power of two. The singular values are `scale * values[k]`, which can be too large for a double. */
  scale: number;
  values: number[];
  /** Whether `values[k]` is no larger than its possible rounding error, so that it may as well be 0. */
  negligible: boolean[];
  /** Unit vectors on both sides. Where `negligible`, one side is still orthonormal and the other is zeros. */
  left: number[][];
  right: number[][];
}

/**
 * One-sided Jacobi: rotate pairs of columns until all are orthogonal; their norms are then the singular values. It never
 * forms `AᵀA`, so small singular values keep their digits, and scaling a column costs none. Needs `m >= n` and finite
 * entries. `left` is zeros where `negligible`.
 *
 * The final column `k` is the combination `Σ right[k][i] · column i`, so it carries a rounding error of up to about
 * `max(m, n) * EPSILON` times the sizes of those terms. That is the test for `negligible`, as in {@link eliminate}. Such a
 * column has no direction left to make orthogonal, so it is not rotated again.
 *
 * The columns stay in place: every sweep must meet every pair, and exchanging columns halfway would skip some.
 */
function jacobiSvd(a: number[][]): Singular {
  const m = a.length;
  const n = a[0].length;
  const { scale, columns: w } = scaledColumns(a);
  const v = identity(n);
  const norms = w.map(norm2);
  const sizes = [...norms];
  const negligible = norms.map((size) => size === 0);
  const tolerance = Math.sqrt(m) * ROUNDING;
  /** Column `k` has changed. */
  const update = (k: number) => {
    let terms = 0;
    for (let i = 0; i < n; i++) terms += Math.abs(v[k][i]) * sizes[i];
    norms[k] = norm2(w[k]);
    negligible[k] = norms[k] <= m * ROUNDING * terms;
  };
  const rotate = (x: number[], y: number[], c: number, s: number) => {
    for (let i = 0; i < x.length; i++) {
      const xi = x[i];
      x[i] = c * xi - s * y[i];
      y[i] = s * xi + c * y[i];
    }
  };
  for (let sweep = 0, rotated = true; rotated && sweep < MAX_SVD_SWEEPS; sweep++) {
    rotated = false;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n && !negligible[p]; q++) {
        if (negligible[q]) continue;
        const x = w[p];
        const y = w[q];
        const xUnit = norms[p] > 1e-140 ? 1 : norms[p]; // keep the products of a tiny column in range
        const yUnit = norms[q] > 1e-140 ? 1 : norms[q];
        let cosine = 0;
        for (let i = 0; i < m; i++) cosine += (x[i] / xUnit) * (y[i] / yUnit);
        cosine /= (norms[p] / xUnit) * (norms[q] / yUnit);
        if (Math.abs(cosine) <= tolerance) continue;
        rotated = true;
        const ratio = norms[q] / norms[p];
        const zeta = (ratio - 1 / ratio) / (2 * cosine);
        const t = (zeta < 0 ? -1 : 1) / (Math.abs(zeta) + Math.hypot(1, zeta));
        const c = 1 / Math.hypot(1, t);
        rotate(x, y, c, c * t);
        rotate(v[p], v[q], c, c * t);
        update(p);
        update(q);
      }
    }
  }
  const order = norms.map((_, k) => k).sort((p, q) => norms[q] - norms[p]);
  return {
    scale,
    values: order.map((k) => norms[k]),
    negligible: order.map((k) => negligible[k]),
    left: order.map((k) => w[k].map((x) => (negligible[k] ? 0 : x / norms[k]))),
    right: order.map((k) => v[k]),
  };
}

/**
 * How many singular values of `a` are larger than their possible rounding error. Needs `m >= n` and finite entries.
 *
 * {@link jacobiSvd} compares each value with the columns that it was combined from. With `byRowsToo`, it is also compared
 * with the rows in the same way (`σ · right = Σ left[i] · row i`), so that a value which is only left over from rows that
 * cancel does not count either. Internal: not exported from the package.
 */
export function countSingular(a: number[][], byRowsToo: boolean): number {
  const { scale, values, negligible, left } = jacobiSvd(a);
  const sizes = byRowsToo ? a.map((row) => norm2(row.map((x) => x / scale))) : [];
  return values.filter((value, k) => {
    const terms = sizes.reduce((sum, size, i) => sum + Math.abs(left[k][i]) * size, 0);
    return value > 0 && !negligible[k] && value > a.length * ROUNDING * terms;
  }).length;
}

/** The thin SVD of a matrix of any shape. Everything is `NaN` when an entry is not finite. */
function singular(a: number[][]): Singular {
  const m = a.length;
  const n = a[0].length;
  if (!a.every((row) => row.every(Number.isFinite))) {
    const k = Math.min(m, n);
    const nan = (count: number, length: number) =>
      Array.from({ length: count }, () => new Array(length).fill(Number.NaN));
    return {
      scale: 1,
      values: new Array(k).fill(Number.NaN),
      negligible: new Array(k).fill(false),
      left: nan(k, m),
      right: nan(k, n),
    };
  }
  if (m >= n) return jacobiSvd(a);
  const flipped = jacobiSvd(transposeRaw(a));
  return { ...flipped, left: flipped.right, right: flipped.left };
}

/** `count` unit vectors that complete the orthonormal `known` (vectors of length `n`) to a larger orthonormal set. */
function completeBasis(known: number[][], n: number, count: number): number[][] {
  const all = [...known];
  // what is left of each unit vector e_i once the span of `all` is removed, squared
  const left = new Array(n).fill(1);
  const account = (u: number[]) => {
    for (let i = 0; i < n; i++) left[i] -= u[i] * u[i];
  };
  known.forEach(account);
  while (all.length < known.length + count) {
    let best = 0;
    for (let i = 1; i < n; i++) if (left[i] > left[best]) best = i;
    const u: number[] = new Array(n).fill(0);
    u[best] = 1;
    for (let pass = 0; pass < 2; pass++) {
      for (const k of all) {
        let dot = 0;
        for (let i = 0; i < n; i++) dot += k[i] * u[i];
        for (let i = 0; i < n; i++) u[i] -= dot * k[i];
      }
    }
    const size = norm2(u);
    for (let i = 0; i < n; i++) u[i] /= size;
    all.push(u);
    account(u);
  }
  return all.slice(known.length);
}

/**
 * Least squares by modified Gram-Schmidt on the columns of `A` and then on `b`, which is backward stable (unlike
 * multiplying `b` by an explicit `Qᵀ`). Columns are taken in order. One is skipped, and its component left 0, when what
 * remains of it is no larger than the possible rounding error: `max(m, n) * EPSILON` times the sizes of the terms that
 * cancelled, which is the test {@link eliminate} makes for a pivot.
 */
function solveLeastSquares(a: number[][], b: number[]): number[] {
  const m = a.length;
  const n = a[0].length;
  const Q: number[][] = []; // orthonormal; Q[k] comes from column used[k]
  const R: number[][] = []; // R[k] is column k of the triangular factor
  const used: number[] = [];
  const scales: number[] = [];
  const columns: number[][] = [];

  /** Remove the components of `v` along `Q` from it, and return them. */
  const project = (v: number[]): number[] =>
    Q.map((q) => {
      let dot = 0;
      for (let i = 0; i < m; i++) dot += q[i] * v[i];
      for (let i = 0; i < m; i++) v[i] -= dot * q[i];
      return dot;
    });
  /** Solve `R·x = y`. */
  const backSubstitute = (y: number[]): number[] => {
    const x = [...y];
    for (let k = x.length - 1; k >= 0; k--) {
      x[k] /= R[k][k];
      for (let i = 0; i < k; i++) x[i] -= R[k][i] * x[k];
    }
    return x;
  };

  for (let j = 0; j < n && Q.length < m; j++) {
    const column = a.map((row) => row[j]);
    const size = norm2(column);
    if (size === 0) continue;
    const scale = powerOfTwoNear(size);
    const scaled = column.map((x) => x / scale); // norm from 1 to 2
    const v = [...scaled];
    const along = project(v);
    const rest = norm2(v);
    const cancelled = backSubstitute(along).reduce((s, c) => s + 2 * Math.abs(c), 2);
    if (rest <= Math.max(m, n) * ROUNDING * cancelled) continue;
    Q.push(v.map((x) => x / rest));
    R.push([...along, rest]);
    used.push(j);
    scales.push(scale);
    columns.push(scaled);
  }
  const y = backSubstitute(project([...b]));
  // One step of refinement: it takes the last rounding errors off, so data with a simple exact answer gives that answer.
  const residual = a.map((_, i) => y.reduce((s, value, k) => s - columns[k][i] * value, b[i]));
  const correction = backSubstitute(project(residual));
  const x: number[] = new Array(n).fill(0);
  y.forEach((value, k) => {
    x[used[k]] = (value + correction[k]) / scales[k];
  });
  return x;
}

/** Solves `A·x = b`, setting a component whose pivot is below `1e-12` to 0. Internal: not exported from the package. */
export function solveZeroingFree(a: number[][], rhs: number[]): Vector<number> {
  const n = a.length;
  const { L, U, P } = MatrixMath.lu(a);
  const Lr = raw(L);
  const Ur = raw(U);
  const Pr = raw(P);
  // Pb
  const pb = Pr.map((row) => row.reduce((s, v, j) => s + v * rhs[j], 0));
  // forward solve L y = Pb
  const y = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    let s = pb[i];
    for (let j = 0; j < i; j++) s -= Lr[i][j] * y[j];
    y[i] = s; // L has unit diagonal
  }
  // back solve U x = y
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let j = i + 1; j < n; j++) s -= Ur[i][j] * x[j];
    x[i] = Math.abs(Ur[i][i]) < EPS ? 0 : s / Ur[i][i];
  }
  return vec(x);
}

/** Reduce `a` in place to its reduced row echelon form. An entry below `1e-12` is never a pivot, whatever the scale. */
function reduceRows(a: number[][]): number[][] {
  const rows = a.length;
  const cols = a[0].length;
  let lead = 0;
  for (let r = 0; r < rows && lead < cols; r++, lead++) {
    let i = r;
    while (lead < cols && Math.abs(a[i][lead]) < EPS) {
      i++;
      if (i === rows) {
        i = r;
        lead++;
        if (lead === cols) return a;
      }
    }
    [a[i], a[r]] = [a[r], a[i]];
    const pivot = a[r][lead];
    for (let j = 0; j < cols; j++) a[r][j] /= pivot;
    for (let k = 0; k < rows; k++) {
      if (k === r) continue;
      const factor = a[k][lead];
      for (let j = 0; j < cols; j++) a[k][j] -= factor * a[r][j];
    }
  }
  return a;
}

/** `a` over a power of two near its largest entry, which is then from 1 to 2. The division is exact. */
function overLargestEntry(a: number[][]): number[][] {
  const scale = powerOfTwoNear(largestEntry(a));
  return a.map((row) => row.map((x) => x / scale));
}

/**
 * The number of nonzero rows of the RREF by fixed thresholds, unlike {@link MatrixMath.rref}: what
 * `Symbolic.solveSystem` calls singular. Internal.
 */
export function rrefRank(a: number[][]): number {
  return reduceRows(raw(a)).filter((row) => row.some((v) => Math.abs(v) > 1e-9)).length;
}

function requireSquare(a: number[][], what: string): void {
  if (a.some((row) => row.length !== a.length)) throw new Error(`${what} requires a square matrix.`);
}

export interface LUResult {
  L: Mat;
  U: Mat;
  P: Mat;
  sign: number;
}

export interface QRResult {
  Q: Mat;
  R: Mat;
}

export interface EigenResult {
  values: Vector<number>;
  vectors: Mat;
}

/** Options for {@link MatrixMath.rank}. */
export interface RankOptions {
  /**
   * Bring all rows and columns to a similar size first. For data whose rows or columns are in very different units, but not
   * for a matrix that was itself computed. Default `false`.
   */
  scale?: boolean;
}

/** Options for {@link MatrixMath.svd}. */
export interface SVDOptions {
  /** For a matrix with more columns than rows, leave out the terms beyond the number of rows. Default `false`. */
  thin?: boolean;
}

export interface SVDResult {
  U: Mat;
  S: Vector<number>;
  V: Mat;
}

export class MatrixMath {
  /** LU decomposition with partial pivoting: `P·A = L·U`. */
  static lu(A: MatrixInput): LUResult {
    const U = raw(A);
    const n = U.length;
    const L = identity(n);
    const P = identity(n);
    let sign = 1;
    for (let k = 0; k < n; k++) {
      let pivot = k;
      for (let i = k + 1; i < n; i++) if (Math.abs(U[i][k]) > Math.abs(U[pivot][k])) pivot = i;
      if (pivot !== k) {
        [U[k], U[pivot]] = [U[pivot], U[k]];
        [P[k], P[pivot]] = [P[pivot], P[k]];
        for (let j = 0; j < k; j++) [L[k][j], L[pivot][j]] = [L[pivot][j], L[k][j]];
        sign = -sign;
      }
      if (Math.abs(U[k][k]) < EPS) continue; // singular column
      for (let i = k + 1; i < n; i++) {
        const f = U[i][k] / U[k][k];
        L[i][k] = f;
        for (let j = k; j < n; j++) U[i][j] -= f * U[k][j];
      }
    }
    return { L: wrap(L), U: wrap(U), P: wrap(P), sign };
  }

  /**
   * Solve the square linear system `A·x = b` by elimination with partial pivoting.
   *
   * Throws when a pivot is zero or no larger than its own possible rounding error (a scale-relative test: a
   * matrix of `1e-20`s is judged like a matrix of `1`s). There is no signal for a matrix that is merely
   * ill-conditioned; see {@link MatrixMath.conditionNumber}. For a least-squares answer to a singular system use
   * {@link MatrixMath.pseudoInverse} or {@link MatrixMath.leastSquares}.
   *
   * @throws {SingularMatrixError} if `A` is singular to working precision, whether or not the system is consistent.
   */
  static solve(A: MatrixInput, b: number[] | Vector<number>): Vector<number> {
    const a = raw(A);
    const rhs = [...(b as Iterable<number>)];
    return vec(
      solveColumns(
        a,
        a.map((_, i) => [rhs[i]]),
      ).map((row) => row[0]),
    );
  }

  /**
   * Determinant of a square matrix (`numpy.linalg.det`). A matrix that is singular to working precision, by the
   * test {@link MatrixMath.solve} uses, gives exactly `0` instead of a rounding residue.
   */
  static determinant(A: MatrixInput): number {
    const a = raw(A);
    requireSquare(a, "determinant");
    const e = eliminate(
      a,
      a.map(() => []),
    );
    return e ? e.U.reduce((product, row, i) => product * row[i], e.sign) : 0;
  }

  /** The transpose `Aᵀ`. */
  static transpose(A: MatrixInput): Mat {
    const a = raw(A);
    return wrap(a.length ? transposeRaw(a) : []);
  }

  /**
   * Inverse of a square matrix (`numpy.linalg.inv`). To solve a system prefer {@link MatrixMath.solve}, which is
   * cheaper and more accurate.
   *
   * @throws {SingularMatrixError} if `A` is singular to working precision.
   */
  static inverse(A: MatrixInput): Mat {
    const a = raw(A);
    requireSquare(a, "inverse");
    return wrap(solveColumns(a, identity(a.length)));
  }

  /**
   * Reduced row echelon form (Gauss-Jordan elimination).
   *
   * An entry counts as zero, and is not used as a pivot, when it is below about `1e-12` times the largest entry of `A`.
   * So the result does not depend on the scale of the matrix, but a row or column that is that much smaller than the others
   * is lost. Where only such entries are left, they stay in the result, divided by a power of two near the largest entry.
   */
  static rref(A: MatrixInput): Mat {
    return wrap(reduceRows(overLargestEntry(raw(A))));
  }

  /**
   * Rank of a matrix: the number of singular values larger than their possible rounding error. The test does not depend
   * on the scale of the matrix. It is 0 when an entry is not finite. ({@link MatrixMath.rref} and {@link MatrixMath.nullSpace} use
   * thresholds of their own, `1e-12` and `1e-9` times the largest entry, and can disagree with it for a matrix that is
   * nearly singular or has rows of very different size.)
   *
   * A matrix and its transpose have the same rank: a value has to stand out from the rounding errors of the rows as well
   * as from those of the columns. {@link MatrixMath.pseudoInverse} and {@link MatrixMath.conditionNumber} look at one side
   * only, so they can disagree: `[[1, 0], [1, 1e-20]]` has rank 1, but a finite condition number of about `2e20`.
   *
   * **Different units.** A row or column that is much smaller than the others, by a factor of about `1e15` or more, can
   * look like a rounding error: `[[1, 1], [0, 1e-20]]` has rank 1. If it is small only because of its unit, use
   * `{ scale: true }`: every row and column is first multiplied by a power of two that brings its entries near 1, which is
   * exact, and the rank is 2.
   *
   * Do not use `scale` for a matrix that was itself computed, by {@link MatrixMath.lu}, {@link MatrixMath.qr} or another
   * elimination: where a row should be 0 it can hold rounding errors, which then count as a row. The `U` of a matrix of
   * rank 2 can have a last row of `1e-16`s; its rank is 2, and 3 with `scale`.
   */
  static rank(A: MatrixInput, options?: RankOptions): number {
    const a = raw(A);
    const tall = a.length >= a[0].length ? a : transposeRaw(a);
    const n = tall[0].length;
    if (!tall.every((row) => row.every(Number.isFinite))) return 0;
    if (options?.scale) {
      const scaled = equilibrated(tall);
      return clearlyFullRank(scaled) ? n : countSingular(scaled, false);
    }
    if (clearlyFullRank(tall, true)) return n;
    if (tall.length > n) return countSingular(tall, true);
    // A square matrix is judged in both directions, so that rounding cannot give it another rank than its transpose. (The
    // rows of one are the columns of the other, so two quick checks by columns are enough for full rank.)
    const other = transposeRaw(tall);
    if (clearlyFullRank(tall) && clearlyFullRank(other)) return n;
    return Math.min(countSingular(tall, true), countSingular(other, true));
  }

  /**
   * A basis for the null space (kernel) of `A`, as a matrix whose rows are basis vectors: one for each column without a
   * pivot in the {@link MatrixMath.rref}, with a 1 in that column. When only the zero vector is left, it is one row of zeros.
   *
   * It does not depend on the scale of the matrix. The thresholds are coarser than that of {@link MatrixMath.rank}, so a
   * nearly singular matrix such as `[[1, 1], [1, 1 + 1e-13]]` has rank 2 and still gets a vector here.
   */
  static nullSpace(A: MatrixInput): Mat {
    const R = raw(MatrixMath.rref(A));
    const rows = R.length;
    const cols = R[0].length;
    const pivotCols: number[] = [];
    for (let r = 0; r < rows; r++) {
      const lead = R[r].findIndex((v) => Math.abs(v) > 1e-9);
      if (lead !== -1) pivotCols.push(lead);
    }
    const freeCols: number[] = [];
    for (let c = 0; c < cols; c++) if (!pivotCols.includes(c)) freeCols.push(c);

    const basis: number[][] = [];
    for (const free of freeCols) {
      const v = new Array(cols).fill(0);
      v[free] = 1;
      for (let r = 0; r < pivotCols.length; r++) v[pivotCols[r]] = -R[r][free];
      basis.push(v);
    }
    return wrap(basis.length ? basis : [new Array(cols).fill(0)]);
  }

  /** QR decomposition via modified Gram-Schmidt: `A = Q·R` (Q orthonormal). */
  static qr(A: MatrixInput): QRResult {
    const a = raw(A);
    const m = a.length;
    const n = a[0].length;
    const Q = zeros(m, n);
    const R = zeros(n, n);
    const cols = transposeRaw(a); // columns of A
    for (let j = 0; j < n; j++) {
      const v = [...cols[j]];
      for (let i = 0; i < j; i++) {
        let dot = 0;
        for (let r = 0; r < m; r++) dot += Q[r][i] * v[r];
        R[i][j] = dot;
        for (let r = 0; r < m; r++) v[r] -= dot * Q[r][i];
      }
      let norm = Math.hypot(...v);
      R[j][j] = norm;
      if (norm < EPS) norm = 1;
      for (let r = 0; r < m; r++) Q[r][j] = v[r] / norm;
    }
    return { Q: wrap(Q), R: wrap(R) };
  }

  /** Cholesky decomposition of a symmetric positive-definite matrix: `A = L·Lᵀ`. */
  static cholesky(A: MatrixInput): Mat {
    const a = raw(A);
    const n = a.length;
    const L = zeros(n, n);
    for (let j = 0; j < n; j++) {
      let d = a[j][j];
      for (let k = 0; k < j; k++) d -= L[j][k] * L[j][k];
      if (d <= 0) throw new Error("Matrix is not positive-definite.");
      L[j][j] = Math.sqrt(d);
      for (let i = j + 1; i < n; i++) {
        let s = a[i][j];
        for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
        L[i][j] = s / L[j][j];
      }
    }
    return wrap(L);
  }

  /**
   * Eigenvalues and orthonormal eigenvectors of a symmetric matrix via the
   * cyclic Jacobi rotation algorithm. Values are returned in descending order. The
   * rotations stop when what is left off the diagonal is at rounding level relative to
   * the matrix, so the result does not depend on its scale.
   */
  static eigenSymmetric(A: MatrixInput, maxSweeps = 100): EigenResult {
    const input = raw(A);
    const n = input.length;
    const scale = powerOfTwoNear(norm2(input.map(norm2)));
    const a = input.map((row) => row.map((x) => x / scale));
    const rounding = ROUNDING * norm2(a.map(norm2));
    const V = identity(n);
    for (let sweep = 0; sweep < maxSweeps; sweep++) {
      let off = 0;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] * a[p][q];
      if (Math.sqrt(off) <= rounding) break;
      for (let p = 0; p < n; p++) {
        for (let q = p + 1; q < n; q++) {
          if (Math.abs(a[p][q]) <= rounding / n) continue;
          const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
          const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
          const c = 1 / Math.sqrt(t * t + 1);
          const s = t * c;
          for (let i = 0; i < n; i++) {
            const aip = a[i][p];
            const aiq = a[i][q];
            a[i][p] = c * aip - s * aiq;
            a[i][q] = s * aip + c * aiq;
          }
          for (let i = 0; i < n; i++) {
            const api = a[p][i];
            const aqi = a[q][i];
            a[p][i] = c * api - s * aqi;
            a[q][i] = s * api + c * aqi;
          }
          a[p][q] = 0; // what the rotation was chosen for; computed, it is a rounding residue
          a[q][p] = 0;
          for (let i = 0; i < n; i++) {
            const vip = V[i][p];
            const viq = V[i][q];
            V[i][p] = c * vip - s * viq;
            V[i][q] = s * vip + c * viq;
          }
        }
      }
    }
    const pairs = a.map((row, i) => ({ value: row[i] * scale, vec: V.map((r) => r[i]) }));
    pairs.sort((x, y) => y.value - x.value);
    return {
      values: vec(pairs.map((p) => p.value)),
      vectors: wrap(transposeRaw(pairs.map((p) => p.vec))),
    };
  }

  /**
   * Eigenvalues and right eigenvectors of any square matrix (real or complex
   * entries), as `scipy.linalg.eig`: Hessenberg reduction plus shifted QR.
   * Eigenvalues may be complex; `vectors[i][k]` is component `i` of the unit
   * eigenvector for `values[k]`. For symmetric input prefer
   * {@link MatrixMath.eigenSymmetric} (real, orthonormal, faster).
   */
  static eigen(A: MatrixInput | ComplexNumber[][]): GeneralEigenResult {
    return eigenGeneral([...(A as Iterable<Iterable<number | ComplexNumber>>)].map((r) => [...r]));
  }

  /**
   * Singular value decomposition `A = U·Σ·Vᵀ` by one-sided Jacobi rotations. For an `m x n` matrix `U` is `m x n`, `S`
   * holds `n` singular values (descending; those beyond `m` are 0) and `V` is `n x n` and orthogonal.
   *
   * Each value is right to about `EPSILON` times the largest one, so with a condition number up to `1e15` the smallest
   * still has correct digits. One that is no larger than its own possible rounding error means "zero to working precision": it is
   * returned as computed (`1e-17`, say), and its column of `U` is 0. One that is too large for a double is `Infinity`.
   *
   * With `{ thin: true }` there are only `k = min(m, n)` terms: `U` is `m x k`, `S` holds `k` values and `V` is `n x k`.
   * They are the first `k` of the full result, and `A` is still `U·Σ·Vᵀ`. This makes a difference only for `m < n`. With
   * many more columns than rows it is much faster, because the full `V` is an `n x n` matrix.
   */
  static svd(A: MatrixInput, options?: SVDOptions): SVDResult {
    const a = raw(A);
    const m = a.length;
    const n = a[0].length;
    const { scale, values, negligible, left, right } = singular(a);
    const U = left.map((u, k) => (negligible[k] ? new Array(m).fill(0) : u));
    const S = values.map((value) => value * scale);
    let V = right;
    if (m < n) {
      // terms of value 0 up to the number wanted, and orthonormal vectors for what `right` lacks
      const notFinite = Number.isNaN(values[0]);
      const terms = options?.thin ? m : n;
      while (S.length < terms) {
        S.push(notFinite ? Number.NaN : 0);
        U.push(new Array(m).fill(notFinite ? Number.NaN : 0));
      }
      const known = right.filter((_, k) => !negligible[k]);
      const extra = notFinite ? [] : completeBasis(known, n, terms - known.length);
      V = S.map((_, k) => (k < m && !negligible[k] ? right[k] : (extra.shift() ?? new Array(n).fill(Number.NaN))));
    }
    return { U: wrap(transposeRaw(U)), S: vec(S), V: wrap(transposeRaw(V)) };
  }

  /**
   * Least-squares solution of `A·x ≈ b` by QR, as accurate as the data allow (`numpy.linalg.lstsq` for a matrix of
   * full column rank).
   *
   * When some columns depend on others there are many solutions. This returns the one that uses the first
   * independent columns: a column that is, to working precision, a combination of the columns before it gets a 0. So
   * does every column too many when `A` has more columns than rows. That is not the solution of least norm, which is
   * `MatrixMath.pseudoInverse(A)` times `b`. The test does not depend on the scale of a column.
   */
  static leastSquares(A: MatrixInput, b: number[] | Vector<number>): Vector<number> {
    return vec(solveLeastSquares(raw(A), [...(b as Iterable<number>)]));
  }

  /**
   * The Moore-Penrose pseudo-inverse `A⁺` (via SVD). Singular values that are zero to working precision are left
   * out. (By a test on one side of the matrix, where {@link MatrixMath.rank} looks at both.)
   */
  static pseudoInverse(A: MatrixInput): Mat {
    const a = raw(A);
    const { scale, values, negligible, left, right } = singular(a);
    const out = zeros(a[0].length, a.length);
    values.forEach((value, k) => {
      if (negligible[k]) return;
      // Dividing by a power of two last keeps `1 / value` in range. That of the singular value itself may not fit.
      const near = powerOfTwoNear(value);
      const whole = near * scale;
      const fits = whole !== 0 && Number.isFinite(whole);
      out.forEach((row, i) => {
        const factor = right[k][i] / (value / near);
        for (let j = 0; j < row.length; j++) {
          const term = factor * left[k][j];
          row[j] += fits ? term / whole : term / near / scale;
        }
      });
    });
    return wrap(out);
  }

  /** The Frobenius norm (root of the sum of squared entries). */
  static frobeniusNorm(A: MatrixInput): number {
    return Math.hypot(...raw(A).flat());
  }

  /** The spectral (2-)norm: the largest singular value. */
  static spectralNorm(A: MatrixInput): number {
    return Math.max(...MatrixMath.svd(A, { thin: true }).S);
  }

  /**
   * The 2-norm condition number `σ_max / σ_min`, over the first `min(m, n)` singular values. `Infinity` when `A` does not
   * have full rank to working precision, so for most matrices the largest finite answer is about `1e15`. (By a test on one
   * side of the matrix, where {@link MatrixMath.rank} looks at both.)
   */
  static conditionNumber(A: MatrixInput): number {
    const a = raw(A);
    const count = Math.min(a.length, a[0].length);
    const { values, negligible } = singular(a);
    return negligible.slice(0, count).includes(true) ? Number.POSITIVE_INFINITY : values[0] / values[count - 1];
  }
}
