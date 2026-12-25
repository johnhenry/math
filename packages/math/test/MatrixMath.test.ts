import assert from "node:assert/strict";
import { test } from "node:test";
import { MatrixMath, SingularMatrixError } from "../src/MatrixMath.ts";
import { Vector } from "../src/Vector.ts";

const mat = (rows: number[][]) => Vector.fromArray(rows.map((r) => Vector.fromArray(r)));
const rawM = (m: Vector<unknown>) => [...m].map((r) => [...(r as Vector<number>)]);
const closeM = (a: number[][], b: number[][], eps = 1e-6) =>
  a.length === b.length && a.every((row, i) => row.every((v, j) => Math.abs(v - b[i][j]) <= eps));
const matmul = (a: number[][], b: number[][]) =>
  a.map((row) => b[0].map((_, j) => row.reduce((s, v, k) => s + v * b[k][j], 0)));

test("lu: P*A = L*U", () => {
  const A = [
    [2, 1, 1],
    [4, 3, 3],
    [8, 7, 9],
  ];
  const { L, U, P } = MatrixMath.lu(mat(A));
  const lhs = matmul(rawM(P), A);
  const rhs = matmul(rawM(L), rawM(U));
  assert.ok(closeM(lhs, rhs));
});

test("solve: A x = b", () => {
  const A = mat([
    [2, 1],
    [1, 3],
  ]);
  const x = MatrixMath.solve(A, [3, 5]);
  // 2x+y=3, x+3y=5 -> x=0.8, y=1.4
  assert.ok(Math.abs((x[0] as number) - 0.8) < 1e-9 && Math.abs((x[1] as number) - 1.4) < 1e-9);
});

test("rref and rank", () => {
  const A = mat([
    [1, 2, 3],
    [2, 4, 6],
    [1, 1, 1],
  ]);
  assert.equal(MatrixMath.rank(A), 2);
  const full = mat([
    [1, 0],
    [0, 1],
  ]);
  assert.equal(MatrixMath.rank(full), 2);
});

test("nullSpace: A * n = 0", () => {
  const A = mat([
    [1, 2, 3],
    [2, 4, 6],
  ]);
  const ns = rawM(MatrixMath.nullSpace(A));
  assert.ok(ns.length >= 1);
  for (const n of ns) {
    const Ax = rawM(A).map((row) => row.reduce((s, v, j) => s + v * n[j], 0));
    assert.ok(Ax.every((v) => Math.abs(v) < 1e-9));
  }
});

test("qr: Q*R = A and Q orthonormal", () => {
  const A = [
    [1, 1],
    [1, 0],
    [0, 1],
  ];
  const { Q, R } = MatrixMath.qr(mat(A));
  assert.ok(closeM(matmul(rawM(Q), rawM(R)), A));
  // QᵀQ = I
  const Qr = rawM(Q);
  const qtq = matmul(
    Qr[0].map((_, j) => Qr.map((row) => row[j])),
    Qr,
  );
  assert.ok(
    closeM(qtq, [
      [1, 0],
      [0, 1],
    ]),
  );
});

test("cholesky: L*Lᵀ = A", () => {
  const A = [
    [4, 2],
    [2, 3],
  ];
  const L = rawM(MatrixMath.cholesky(mat(A)));
  const lt = L[0].map((_, j) => L.map((row) => row[j]));
  assert.ok(closeM(matmul(L, lt), A));
  assert.throws(
    () =>
      MatrixMath.cholesky(
        mat([
          [1, 2],
          [2, 1],
        ]),
      ),
    /positive-definite/,
  );
});

test("eigenSymmetric: known eigenvalues", () => {
  // [[2,0],[0,3]] -> eigenvalues 3,2
  const { values } = MatrixMath.eigenSymmetric(
    mat([
      [2, 0],
      [0, 3],
    ]),
  );
  assert.ok(Math.abs((values[0] as number) - 3) < 1e-9 && Math.abs((values[1] as number) - 2) < 1e-9);
  // symmetric [[2,1],[1,2]] -> eigenvalues 3,1
  const e2 = MatrixMath.eigenSymmetric(
    mat([
      [2, 1],
      [1, 2],
    ]),
  );
  assert.ok(Math.abs((e2.values[0] as number) - 3) < 1e-6 && Math.abs((e2.values[1] as number) - 1) < 1e-6);
});

test("eigenSymmetric: A v = lambda v", () => {
  const A = [
    [2, 1],
    [1, 2],
  ];
  const { values, vectors } = MatrixMath.eigenSymmetric(mat(A));
  const V = rawM(vectors);
  for (let i = 0; i < 2; i++) {
    const v = V.map((row) => row[i]);
    const Av = A.map((row) => row.reduce((s, x, j) => s + x * v[j], 0));
    const lv = v.map((x) => (values[i] as number) * x);
    assert.ok(Av.every((x, k) => Math.abs(x - lv[k]) < 1e-6));
  }
});

test("svd: U*S*Vᵀ = A", () => {
  const A = [
    [3, 0],
    [0, -2],
  ];
  const { U, S, V } = MatrixMath.svd(mat(A));
  const Sr = [...S];
  const diag = [
    [Sr[0], 0],
    [0, Sr[1]],
  ];
  const recon = matmul(
    matmul(rawM(U), diag),
    rawM(V)[0].map((_, j) => rawM(V).map((row) => row[j])),
  );
  assert.ok(
    closeM(
      recon.map((r) => r.map(Math.abs)),
      A.map((r) => r.map(Math.abs)),
      1e-6,
    ),
  );
  assert.ok(Sr[0] >= Sr[1], "singular values descending");
});

test("leastSquares fits a line", () => {
  // fit y = m x + c to (0,1),(1,3),(2,5),(3,7) -> m=2, c=1
  const A = mat([
    [0, 1],
    [1, 1],
    [2, 1],
    [3, 1],
  ]);
  const x = MatrixMath.leastSquares(A, [1, 3, 5, 7]);
  assert.ok(Math.abs((x[0] as number) - 2) < 1e-6 && Math.abs((x[1] as number) - 1) < 1e-6);
});

test("pseudoInverse: A A⁺ A = A", () => {
  const A = [
    [1, 2],
    [3, 4],
    [5, 6],
  ];
  const Aplus = rawM(MatrixMath.pseudoInverse(mat(A)));
  const recon = matmul(matmul(A, Aplus), A);
  assert.ok(closeM(recon, A, 1e-5));
});

test("norms and condition number", () => {
  assert.ok(Math.abs(MatrixMath.frobeniusNorm(mat([[3, 4]])) - 5) < 1e-9);
  assert.ok(
    Math.abs(
      MatrixMath.spectralNorm(
        mat([
          [2, 0],
          [0, 3],
        ]),
      ) - 3,
    ) < 1e-6,
  );
  assert.ok(
    Math.abs(
      MatrixMath.conditionNumber(
        mat([
          [2, 0],
          [0, 1],
        ]),
      ) - 2,
    ) < 1e-6,
  );
});

const closeRel = (got: number, want: number, eps = 1e-9) =>
  assert.ok(Math.abs(got - want) <= eps * Math.abs(want), `${got} is not close to ${want}`);

test("#112 solve throws SingularMatrixError for singular systems, consistent or not", () => {
  const singular = [
    [1, 2],
    [2, 4],
  ];
  for (const b of [
    [1, 2], // consistent: infinitely many solutions
    [1, 3], // inconsistent: none
    [0, 0],
  ]) {
    assert.throws(
      () => MatrixMath.solve(singular, b),
      (e: unknown) => e instanceof SingularMatrixError && e instanceof Error && e.name === "SingularMatrixError",
    );
  }
  // rank deficient only up to rounding: elimination leaves a residue, not a zero
  const nearly = [
    [1, 2, 3],
    [4, 5, 6],
    [7, 8, 9],
  ];
  assert.throws(() => MatrixMath.solve(nearly, [1, 2, 3]), SingularMatrixError);
  assert.throws(
    () =>
      MatrixMath.solve(
        [
          [0.1, 0.2],
          [0.3, 0.6],
        ],
        [1, 1],
      ),
    SingularMatrixError,
  );
  assert.throws(() => MatrixMath.solve([[0]], [1]), SingularMatrixError);
});

test("#112 the singularity test does not depend on the scale of the matrix, its rows or its columns", () => {
  const A = [
    [4, 3, 2],
    [6, 3, 4],
    [1, 2, 5],
  ];
  const S = [
    [1, 2, 3],
    [4, 5, 6],
    [7, 8, 9],
  ];
  const b = [1, 2, 3];
  const want = [...MatrixMath.solve(A, b)];
  for (const k of [2 ** -80, 2 ** -40, 2 ** 60]) {
    const all = A.map((r) => r.map((v) => v * k));
    [...MatrixMath.solve(all, b)].forEach((v, i) => {
      closeRel(v * k, want[i]);
    });
    // one row, then one column
    const row = A.map((r, i) => (i === 1 ? r.map((v) => v * k) : r));
    [
      ...MatrixMath.solve(
        row,
        b.map((v, i) => (i === 1 ? v * k : v)),
      ),
    ].forEach((v, i) => {
      closeRel(v, want[i]);
    });
    const column = A.map((r) => r.map((v, j) => (j === 1 ? v * k : v)));
    [...MatrixMath.solve(column, b)].forEach((v, i) => {
      closeRel(i === 1 ? v * k : v, want[i]);
    });
    for (const scaled of [
      S.map((r) => r.map((v) => v * k)),
      S.map((r, i) => (i === 1 ? r.map((v) => v * k) : r)),
      S.map((r) => r.map((v, j) => (j === 1 ? v * k : v))),
    ])
      assert.throws(() => MatrixMath.solve(scaled, b), SingularMatrixError);
  }
  // Used to be answered with 0 because the pivot is below 1e-12:
  assert.equal(MatrixMath.solve([[1e-13]], [1e-13])[0], 1);
});

test("#112 solve still answers ill-conditioned but regular systems", () => {
  const hilbert = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => 1 / (i + j + 1)));
  const x = [1, -2, 3, -4, 5, -6];
  const b = hilbert.map((row) => row.reduce((s, v, j) => s + v * x[j], 0));
  [...MatrixMath.solve(hilbert, b)].forEach((v, i) => {
    assert.ok(Math.abs(v - x[i]) < 1e-6);
  });
});

test("#112 leastSquares keeps answering when the columns are linearly dependent", () => {
  const A = [
    [1, 2],
    [2, 4],
    [3, 6],
  ];
  assert.deepEqual([...MatrixMath.leastSquares(A, [1, 2, 3])], [1, 0]);
});

test("#112 determinant, inverse and solve agree with NumPy 2.3.4", () => {
  // numpy.linalg.det / inv / solve(m, [1, 2, ...])
  const cases = [
    {
      m: [
        [4, 3, 2],
        [6, 3, 4],
        [1, 2, 5],
      ],
      det: -31.999999999999986,
      inv: [
        [-0.21875, 0.3437499999999999, -0.1875],
        [0.8125, -0.5624999999999999, 0.125],
        [-0.28125, 0.15625, 0.1875],
      ],
      x: [-0.09375000000000007, 0.06250000000000029, 0.5937499999999999],
    },
    {
      m: [
        [2, -1, 0, 3],
        [0.5, 4, 1, -2],
        [7, 1, -3, 0.25],
        [1, 0, 6, 1],
      ],
      det: 372.99999999999983,
      inv: [
        [-0.08310991957104558, -0.060321715817694375, 0.1581769436997319, 0.08914209115281503],
        [0.26541554959785524, 0.33780160857908853, -0.08579088471849866, -0.09919571045576409],
        [-0.06568364611260054, -0.015415549597855224, -0.0040214477211796195, 0.16722520107238606],
        [0.47721179624664883, 0.15281501340482576, -0.1340482573726542, -0.09249329758713136],
      ],
      x: [0.6273458445040214, 0.28686327077748, 0.5603217158176944, 0.010723860589812359],
    },
    {
      m: [
        [1e-20, 2e-20],
        [3e-20, -1e-20],
      ],
      det: -6.999999999999953e-40,
      inv: [
        [1.4285714285714287e19, 2.8571428571428573e19],
        [4.285714285714286e19, -1.4285714285714287e19],
      ],
      x: [7.142857142857142e19, 1.4285714285714289e19],
    },
    {
      m: [
        [1e12, 2, 3],
        [4, 5e-9, 6],
        [7, 8, 1e3],
      ],
      det: -47999995007819.97,
      inv: [
        [9.999999998370834e-13, 4.116667094815483e-11, -2.500000256884402e-13],
        [8.245834190931013e-11, -20.83333550007792, 0.12500001300022012],
        [-6.666667352733405e-13, 0.16666668400033516, -1.0400001081639116e-10],
      ],
      x: [8.258334181908141e-11, -41.29167096107271, 0.3333333676880036],
    },
  ];
  for (const { m, det, inv, x } of cases) {
    closeRel(MatrixMath.determinant(m), det);
    rawM(MatrixMath.inverse(mat(m))).forEach((row, i) => {
      row.forEach((v, j) => {
        closeRel(v, inv[i][j]);
      });
    });
    const b = m.map((_, i) => i + 1);
    [...MatrixMath.solve(m, b)].forEach((v, i) => {
      closeRel(v, x[i]);
    });
  }
});

test("#112 determinant, transpose and inverse: edge cases", () => {
  // one row swap flips the sign
  const swap = [
    [0, 1],
    [1, 0],
  ];
  assert.equal(MatrixMath.determinant(swap), -1);
  const singular = [
    [1, 2, 3],
    [4, 5, 6],
    [7, 8, 9],
  ];
  assert.equal(MatrixMath.determinant(singular), 0);
  assert.throws(() => MatrixMath.inverse(singular), SingularMatrixError);
  const wide = [
    [1, 2, 3],
    [4, 5, 6],
  ];
  assert.deepEqual(rawM(MatrixMath.transpose(wide)), [
    [1, 4],
    [2, 5],
    [3, 6],
  ]);
  assert.throws(() => MatrixMath.determinant(wide), /square/);
  assert.throws(() => MatrixMath.inverse(wide), /square/);
  assert.deepEqual(wide, [
    [1, 2, 3],
    [4, 5, 6],
  ]); // inputs are not modified
});

// -- leastSquares by QR (issue #190) --------------------------------------------
const closeAll = (got: Iterable<number>, want: number[], eps: number) => {
  const x = [...got];
  assert.equal(x.length, want.length);
  const error = Math.hypot(...x.map((v, i) => v - want[i])) / Math.hypot(...want);
  assert.ok(error <= eps, `relative error ${error}: ${x} is not close to ${want}`);
};

test("#190 leastSquares keeps the digits of an ill-conditioned fit", () => {
  // 1/(1+x) by a polynomial of degree 8 on 17 points of [0, 2]; the exact solution, computed with 100 digits.
  // numpy.linalg.lstsq is within 1e-13 of it; the normal equations were wrong in the fifth digit.
  const xs = Array.from({ length: 17 }, (_, i) => i / 8);
  const A = xs.map((x) => Array.from({ length: 9 }, (_, k) => x ** k));
  const b = xs.map((x) => 1 / (1 + x));
  const want = [
    0.9999985592910283, -0.9989372131752284, 0.983963707220872, -0.9064121372045293, 0.70573962802585,
    -0.413460807907143, 0.1629246281992683, -0.03761750297605289, 0.003802455399783213,
  ];
  closeAll(MatrixMath.leastSquares(A, b), want, 1e-11);
  // Läuchli's matrix: AᵀA rounds to a matrix of ones
  const e = 1e-9;
  const lauchli = [
    [1, 1, 1],
    [e, 0, 0],
    [0, e, 0],
    [0, 0, e],
  ];
  closeAll(MatrixMath.leastSquares(lauchli, [3, e, e, e]), [1, 1, 1], 1e-12);
});

test("#190 leastSquares does not depend on the scale of the matrix or of a column", () => {
  const A = [
    [1, 2],
    [3, -1],
    [2, 5],
    [0, 1],
  ];
  const b = [1, 2, 3, 4];
  const want = [...MatrixMath.leastSquares(A, b)];
  for (const k of [1e-200, 1e-20, 1e-7, 1e20, 1e200]) {
    closeAll(
      [
        ...MatrixMath.leastSquares(
          A.map((r) => r.map((v) => v * k)),
          b,
        ),
      ].map((v) => v * k),
      want,
      1e-13,
    );
    const [x, y] = MatrixMath.leastSquares(
      A.map(([p, q]) => [p, q * k]),
      b,
    ) as unknown as [number, number];
    closeAll([x, y * k], want, 1e-13);
  }
});

test("#190 leastSquares: a column that depends on the ones before it gets 0, at any scale", () => {
  const p = [1, 2, 3, 5];
  const q = [0.1, -0.7, 0.3, 0.2];
  for (const k of [1e-15, 1, 1e15]) {
    // columns: p, 0.3p, q, zeros, p/3 - 7q
    const A = p.map((v, i) => [v, 0.3 * v * k, q[i], 0, (v / 3 - 7 * q[i]) * k]);
    const x = [
      ...MatrixMath.leastSquares(
        A,
        p.map((v, i) => 2 * v - 3 * q[i]),
      ),
    ];
    closeAll(x, [2, 0, -3, 0, 0], 1e-14);
    assert.deepEqual([x[1], x[3], x[4]], [0, 0, 0]);
  }
  // more columns than rows: the ones that are left over are free
  const wide = [
    ...MatrixMath.leastSquares(
      [
        [1, 1, 1, 0.1],
        [1, 2, 3, 0.7],
      ],
      [3, 5],
    ),
  ];
  closeAll(wide, [1, 2, 0, 0], 1e-14);
  assert.deepEqual(wide.slice(2), [0, 0]);
  assert.deepEqual(
    [
      ...MatrixMath.leastSquares(
        [
          [0, 0],
          [0, 0],
        ],
        [1, 2],
      ),
    ],
    [0, 0],
  );
});

test("#190 leastSquares takes hundreds of thousands of rows", () => {
  const A = Array.from({ length: 200_000 }, (_, i) => [1, i]);
  closeAll(
    MatrixMath.leastSquares(
      A,
      A.map(([, x]) => 3 * x - 1),
    ),
    [-1, 3],
    1e-9,
  );
});
