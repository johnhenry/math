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
const matmul = (a: number[][], b: number[][]): number[][] => {
  const m = a.length;
  const n = b[0].length;
  const k = b.length;
  const out = zeros(m, n);
  for (let i = 0; i < m; i++) for (let p = 0; p < k; p++) for (let j = 0; j < n; j++) out[i][j] += a[i][p] * b[p][j];
  return out;
};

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
  let sum = 0;
  for (const x of v) sum += (x / max) ** 2;
  return max * Math.sqrt(sum);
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
    // Scaling by a power of two is exact, and keeps the products below in range.
    const scale = Number.isFinite(size) ? 2 ** Math.floor(Math.log2(size)) : 1;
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

  /** Reduced row echelon form (Gauss-Jordan elimination). */
  static rref(A: MatrixInput): Mat {
    const a = raw(A);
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
          if (lead === cols) return wrap(a);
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
    return wrap(a);
  }

  /** Rank of a matrix (number of nonzero rows in its RREF). */
  static rank(A: MatrixInput): number {
    const r = raw(MatrixMath.rref(A));
    return r.filter((row) => row.some((v) => Math.abs(v) > 1e-9)).length;
  }

  /** A basis for the null space (kernel) of `A`, as a matrix whose rows are basis vectors. */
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
   * cyclic Jacobi rotation algorithm. Values are returned in descending order.
   */
  static eigenSymmetric(A: MatrixInput, maxSweeps = 100): EigenResult {
    const a = raw(A);
    const n = a.length;
    const V = identity(n);
    for (let sweep = 0; sweep < maxSweeps; sweep++) {
      let off = 0;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] * a[p][q];
      if (off < EPS) break;
      for (let p = 0; p < n; p++) {
        for (let q = p + 1; q < n; q++) {
          if (Math.abs(a[p][q]) < EPS) continue;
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
          for (let i = 0; i < n; i++) {
            const vip = V[i][p];
            const viq = V[i][q];
            V[i][p] = c * vip - s * viq;
            V[i][q] = s * vip + c * viq;
          }
        }
      }
    }
    const pairs = a.map((row, i) => ({ value: row[i], vec: V.map((r) => r[i]) }));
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
   * Singular value decomposition `A = U·Σ·Vᵀ` (via the eigendecomposition of
   * `AᵀA`). Returns `U`, the singular values `S` (descending), and `V`.
   */
  static svd(A: MatrixInput): SVDResult {
    const a = raw(A);
    const m = a.length;
    const n = a[0].length;
    const at = transposeRaw(a);
    const ata = matmul(at, a); // n×n
    const { values, vectors } = MatrixMath.eigenSymmetric(ata);
    const V = raw(vectors); // columns are eigenvectors of AᵀA
    const sv = [...values].map((v) => Math.sqrt(Math.max(v, 0)));
    // U columns: A·v_i / σ_i
    const U = zeros(m, n);
    for (let i = 0; i < n; i++) {
      const vi = V.map((r) => r[i]);
      const avi = a.map((row) => row.reduce((s, val, j) => s + val * vi[j], 0));
      const sigma = sv[i];
      for (let r = 0; r < m; r++) U[r][i] = sigma > EPS ? avi[r] / sigma : 0;
    }
    return { U: wrap(U), S: vec(sv), V: wrap(V) };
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

  /** The Moore-Penrose pseudo-inverse `A⁺` (via SVD). */
  static pseudoInverse(A: MatrixInput): Mat {
    const { U, S, V } = MatrixMath.svd(A);
    const Ur = raw(U);
    const Vr = raw(V);
    const s = [...S];
    const n = s.length;
    // A⁺ = V · Σ⁺ · Uᵀ
    const sInv = s.map((v) => (v > 1e-9 ? 1 / v : 0));
    const sigmaPlus = zeros(n, n);
    for (let i = 0; i < n; i++) sigmaPlus[i][i] = sInv[i];
    return wrap(matmul(matmul(Vr, sigmaPlus), transposeRaw(Ur)));
  }

  /** The Frobenius norm (root of the sum of squared entries). */
  static frobeniusNorm(A: MatrixInput): number {
    return Math.hypot(...raw(A).flat());
  }

  /** The spectral (2-)norm: the largest singular value. */
  static spectralNorm(A: MatrixInput): number {
    return Math.max(...MatrixMath.svd(A).S);
  }

  /** The 2-norm condition number `σ_max / σ_min`. */
  static conditionNumber(A: MatrixInput): number {
    const s = [...MatrixMath.svd(A).S];
    const min = Math.min(...s);
    return min < EPS ? Number.POSITIVE_INFINITY : Math.max(...s) / min;
  }
}
