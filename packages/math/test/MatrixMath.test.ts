import assert from "node:assert/strict";
import { test } from "node:test";
import { countSingular, equilibrated, MatrixMath, SingularMatrixError } from "../src/MatrixMath.ts";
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

// -- svd by one-sided Jacobi (issue #191) -----------------------------------------
const hilbert8 = Array.from({ length: 8 }, (_, i) => Array.from({ length: 8 }, (_, j) => 1 / (i + j + 1)));
// computed with 60 digits; numpy.linalg.svd agrees to about 1e-15 absolute
const hilbert8Values = [
  1.6959389969219494, 0.2981252113169307, 0.026212843578119052, 0.001467688117741847, 5.4369433697508964e-5,
  1.2943320918741794e-6, 1.7988737460063012e-8, 1.1115389694888081e-10,
];
const times = (a: number[][], k: number) => a.map((row) => row.map((v) => v * k));
const flip = (a: number[][]) => a[0].map((_, j) => a.map((row) => row[j]));
const identityOf = (n: number) =>
  Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
// rank 3: the last two columns are combinations of the first three
const rank3 = [
  [1, 0.5, -2],
  [0.3, 4, 1],
  [2, -1, 0.7],
  [-1, 3, 0.1],
  [5, 1, 1],
  [0.2, 0.2, -3],
].map(([a, b, c]) => [a, b, c, a / 3 - 2 * b, 0.7 * b + c / 7]);

test("#191 svd gets the small singular values right, at any scale", () => {
  for (const k of [1, 1e-20, 1e20, 1e-200, 1e200]) {
    const values = [...MatrixMath.svd(times(hilbert8, k)).S];
    values.forEach((v, i) => {
      assert.ok(Math.abs(v / k - hilbert8Values[i]) < 1e-14, `sigma ${i} at ${k}: ${v / k}`);
    });
    closeRel(MatrixMath.conditionNumber(times(hilbert8, k)), 1.5257575e10, 1e-5);
    assert.equal(MatrixMath.rank(times(hilbert8, k)), 8);
  }
  // Läuchli's matrix: singular values sqrt(3 + e^2), e, e
  const e = 1e-9;
  const S = [
    ...MatrixMath.svd([
      [1, 1, 1],
      [e, 0, 0],
      [0, e, 0],
      [0, 0, e],
    ]).S,
  ];
  closeRel(S[0], Math.sqrt(3), 1e-15);
  closeRel(S[1], e, 1e-6);
  closeRel(S[2], e, 1e-6);
  // scaled columns cost no digits
  const D = [
    [1, 0],
    [0, 1e-20],
  ];
  assert.deepEqual([...MatrixMath.svd(D).S], [1, 1e-20]);
  closeRel(MatrixMath.conditionNumber(D), 1e20);
  assert.equal(MatrixMath.rank(D), 2);
});

test("#191 svd: shapes, reconstruction and orthogonality for tall, wide, square and rank-deficient matrices", () => {
  const tall = [
    [1, 2],
    [3, 4],
    [5, 6.5],
  ];
  for (const [A, r] of [
    [tall, 2],
    [flip(tall), 2],
    [hilbert8, 8],
    [rank3, 3],
    [flip(rank3), 3],
    [identityOf(3), 3],
    [[[0, 0, 0]], 0],
    [[[0], [0]], 0],
  ] as [number[][], number][]) {
    for (const k of [1, 1e-20, 1e20]) {
      const M = times(A, k);
      const { U, S, V } = MatrixMath.svd(M);
      const [u, s, v] = [rawM(U), [...S], rawM(V)];
      const n = A[0].length;
      assert.deepEqual([u.length, u[0].length, s.length, v.length, v[0].length], [A.length, n, n, n, n]);
      s.forEach((value, i) => {
        assert.ok(value >= 0 && (i === 0 || value <= s[i - 1]), "descending");
      });
      const back = matmul(
        u.map((row) => row.map((x, i) => x * s[i])),
        flip(v),
      );
      assert.ok(closeM(back, M, 1e-14 * k * 10), "U S V^T = A");
      assert.ok(closeM(matmul(flip(v), v), identityOf(n), 1e-14), "V is orthogonal");
      const expected = identityOf(n).map((row, i) => row.map((x) => (i < r ? x : 0)));
      assert.ok(closeM(matmul(flip(u), u), expected, 1e-14), "U is orthonormal, with a 0 column past the rank");
      assert.equal(MatrixMath.rank(M), r);
    }
  }
});

test("#191 pseudoInverse and conditionNumber of rank-deficient, wide and tiny matrices", () => {
  for (const A of [rank3, flip(rank3)]) {
    for (const k of [1, 1e-20, 1e20]) {
      const M = times(A, k);
      const P = rawM(MatrixMath.pseudoInverse(M));
      assert.ok(closeM(times(matmul(matmul(M, P), M), 1 / k), A, 1e-13), "A P A = A");
      const PA = matmul(P, M);
      const AP = matmul(M, P);
      assert.ok(closeM(PA, flip(PA), 1e-13) && closeM(AP, flip(AP), 1e-13), "P A and A P are symmetric");
      assert.equal(MatrixMath.conditionNumber(M), Number.POSITIVE_INFINITY);
    }
  }
  // full row rank: numpy.linalg.cond gives 5.0
  const wide = [
    [3, 4, 0],
    [0, 0, 1],
  ];
  closeRel(MatrixMath.conditionNumber(wide), 5, 1e-14);
  assert.equal(
    MatrixMath.conditionNumber([
      [1, 2],
      [2, 4],
    ]),
    Number.POSITIVE_INFINITY,
  );
  // least norm, where leastSquares sets the free component to 0
  const x = matmul(
    rawM(
      MatrixMath.pseudoInverse([
        [1, 2],
        [2, 4],
        [3, 6],
      ]),
    ),
    [[1], [2], [3]],
  );
  assert.ok(closeM(x, [[0.2], [0.4]], 1e-15));
});

test("#191 eigenSymmetric does not depend on the scale of the matrix", () => {
  // eigenvalues 9, 2, -3
  const A = [
    [2, 0, 0],
    [0, 3, 6],
    [0, 6, 3],
  ];
  for (const k of [1, 1e-20, 1e20, 1e-200]) {
    const { values, vectors } = MatrixMath.eigenSymmetric(times(A, k));
    [9, 2, -3].forEach((want, i) => {
      closeRel((values[i] as number) / k, want, 1e-14);
    });
    const V = rawM(vectors);
    const AV = matmul(A, V);
    assert.ok(
      closeM(
        AV,
        V.map((row) => row.map((v, i) => (v * (values[i] as number)) / k)),
        1e-13,
      ),
    );
  }
});

/** Rank of an integer matrix by exact elimination (Bareiss, in bigints). */
function exactRank(A: number[][]): number {
  const a = A.map((row) => row.map(BigInt));
  let rank = 0;
  let previous = 1n;
  for (let col = 0; col < a[0].length && rank < a.length; col++) {
    const pivot = a.findIndex((row, i) => i >= rank && row[col] !== 0n);
    if (pivot === -1) continue;
    [a[rank], a[pivot]] = [a[pivot], a[rank]];
    const top = a[rank];
    for (let i = rank + 1; i < a.length; i++) a[i] = a[i].map((v, j) => (v * top[col] - a[i][col] * top[j]) / previous);
    previous = top[col];
    rank++;
  }
  return rank;
}

/** Everything that makes `U, S, V` the SVD of `A`, and `A⁺` its pseudo-inverse; it uses no other decomposition. */
function checkSvd(A: number[][], rank: number): void {
  const label = JSON.stringify(A);
  const { U, S, V } = MatrixMath.svd(A);
  const [u, s, v] = [rawM(U), [...S], rawM(V)];
  const n = A[0].length;
  const eps = 1e-12;
  s.forEach((value, k) => {
    assert.ok(value >= 0 && (k === 0 || value <= s[k - 1]), `descending: ${s} for ${label}`);
  });
  const us = u.map((row) => row.map((x, k) => x * s[k]));
  assert.ok(closeM(matmul(us, flip(v)), A, eps), `U S V^T = A for ${label}`);
  assert.ok(closeM(matmul(flip(v), v), identityOf(n), eps), `V is orthogonal for ${label}`);
  const wantUU = identityOf(n).map((row, i) => row.map((x) => (i < rank ? x : 0)));
  assert.ok(closeM(matmul(flip(u), u), wantUU, eps), `U is orthonormal up to the rank for ${label}`);
  assert.equal(MatrixMath.rank(A), rank, `rank of ${label}`);
  const P = rawM(MatrixMath.pseudoInverse(A));
  const AP = matmul(A, P);
  const PA = matmul(P, A);
  assert.ok(closeM(matmul(AP, A), A, 1e-10) && closeM(matmul(PA, P), P, 1e-10), `pseudo-inverse of ${label}`);
  assert.ok(closeM(AP, flip(AP), 1e-10) && closeM(PA, flip(PA), 1e-10), `pseudo-inverse of ${label}`);
  const full = rank === Math.min(A.length, n);
  assert.equal(MatrixMath.conditionNumber(A) < 1e12, full, `condition number of ${label}`);
}

test("#191 columns that change order by size do not hide a pair from the rotations", () => {
  const A = [
    [0, 0, 1],
    [-1, 0, 0],
    [0, 1, 1],
  ];
  const golden = (1 + Math.sqrt(5)) / 2;
  [golden, 1, 1 / golden].forEach((want, k) => {
    closeRel(MatrixMath.svd(A).S[k] as number, want, 1e-14);
  });
  const B = [
    [1, 0, 0],
    [0, 1, 2],
    [0, 0, 0],
  ];
  assert.equal(MatrixMath.rank(B), 2);
});

test("#191 svd, rank and pseudoInverse of every 3x3 matrix of -1, 0 and 1", () => {
  for (let code = 0; code < 3 ** 9; code++) {
    const e = Array.from({ length: 9 }, (_, k) => (Math.floor(code / 3 ** k) % 3) - 1);
    const A = [e.slice(0, 3), e.slice(3, 6), e.slice(6)];
    checkSvd(A, exactRank(A));
  }
});

test("#191 svd, rank and pseudoInverse of small and sparse integer matrices of other shapes", () => {
  let state = 9;
  const random = (k: number) => {
    state = (state * 48271) % 2147483647;
    return state % k;
  };
  for (const [m, n] of [
    [4, 3],
    [3, 4],
    [4, 4],
    [6, 4],
    [2, 7],
  ] as const) {
    for (let trial = 0; trial < 1500; trial++) {
      const sparse = trial % 2 === 0;
      const A = Array.from({ length: m }, () =>
        Array.from({ length: n }, () => (sparse && random(3) > 0 ? 0 : random(9) - 4)),
      );
      checkSvd(A, exactRank(A));
    }
  }
});

test("#191 large wide and rank-deficient matrices", { timeout: 60_000 }, () => {
  // These took 10 to 20 seconds each when the null space was built, or its columns rotated, one rounding error at a time.
  const wide = Array.from({ length: 2 }, (_, i) => Array.from({ length: 300 }, (_, j) => Math.sin(i * 300 + j * j)));
  assert.equal(MatrixMath.rank(wide), 2);
  const { U, S, V } = MatrixMath.svd(wide);
  const us = rawM(U).map((row) => row.map((x, k) => x * (S[k] as number)));
  assert.ok(closeM(matmul(us, flip(rawM(V))), wide, 1e-12));
  assert.ok(closeM(matmul(flip(rawM(V)), rawM(V)), identityOf(300), 1e-13));
  const make = (f: (i: number, j: number) => number) =>
    Array.from({ length: 200 }, (_, i) => Array.from({ length: 200 }, (_, j) => f(i, j)));
  assert.equal(MatrixMath.rank(make(() => 1)), 1);
  assert.equal(MatrixMath.rank(make((i, j) => (i + 1) * Math.sin(j))), 1);
  assert.equal(MatrixMath.rank(make((i, j) => i + j)), 2);
});

test("#210 a matrix whose norm is too large for a double", () => {
  const h = 1.7e308;
  const A = [
    [h, h],
    [h, -h],
  ];
  assert.equal(MatrixMath.rank(A), 2); // was 0
  closeRel(MatrixMath.conditionNumber(A), 1, 1e-15);
  assert.equal(MatrixMath.rank(times(identityOf(3), Number.MAX_VALUE)), 3);
  const ones = Array.from({ length: 3 }, () => [h, h]);
  assert.equal(MatrixMath.rank(ones), 1);
  assert.equal(MatrixMath.rank(flip(ones)), 1);
  assert.equal(MatrixMath.conditionNumber(ones), Number.POSITIVE_INFINITY);
  // 1 / (2h) is below the smallest normal double, so it has fewer digits
  const P = rawM(MatrixMath.pseudoInverse(A));
  assert.ok(
    closeM(
      times(P, 2 ** 1000),
      times(
        [
          [1, 1],
          [1, -1],
        ],
        2 ** 1000 / h / 2,
      ),
      1e-20,
    ),
  );
  // the smallest singular value, divided by the largest, is below the range of a double with all its digits
  for (const [large, small] of [
    [1e200, 1e-120],
    [1e160, 1e-160],
  ]) {
    const [[a, b], [c, d]] = rawM(
      MatrixMath.pseudoInverse([
        [large, 0],
        [0, small],
      ]),
    );
    assert.deepEqual([b, c], [0, 0]);
    closeRel(a, 1 / large, 1e-15);
    closeRel(d, 1 / small, 2e-4); // the division by the largest entry costs digits
  }
  // the singular values are 2.4e308
  assert.deepEqual([...MatrixMath.svd(A).S], [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]);
  // the same at every scale that a double allows
  const integers = rank3.map((row) => row.map((x) => Math.round(x * 4)));
  for (const e of [-1070, -600, 0, 600, 1015]) {
    assert.equal(MatrixMath.rank(times(integers, 2 ** e)), exactRank(integers), `2^${e}`);
  }
});

test("#191 an entry that is not finite makes the results NaN", () => {
  for (const A of [
    [
      [1, Infinity],
      [2, 3],
    ],
    [[Number.NaN, 1, 2]],
    [[1], [Infinity]],
  ]) {
    assert.ok(rawM(MatrixMath.pseudoInverse(A)).flat().every(Number.isNaN));
    assert.ok([...MatrixMath.svd(A).S].every(Number.isNaN));
    assert.ok(Number.isNaN(MatrixMath.conditionNumber(A)));
    assert.equal(MatrixMath.rank(A), 0);
  }
});

test("#210 rank with { scale: true } does not depend on the scale of single rows and columns", () => {
  let seed = 11;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const integer = (range: number) => Math.floor(random() * (2 * range + 1)) - range;
  for (const [range, spread] of [
    [9, 30],
    [9, 300],
    [3, 300],
    [1, 30], // many zeros
  ]) {
    for (let t = 0; t < 1000; t++) {
      const m = 1 + (t % 6);
      const n = 1 + (Math.floor(t / 6) % 6);
      const A = Array.from({ length: m }, () => Array.from({ length: n }, () => integer(range)));
      if (m > 2 && t % 3 === 0) A[m - 1] = A[0].map((x, j) => 2 * x - A[1][j]); // lower the rank
      const rows = A.map(() => 2 ** integer(spread));
      const columns = A[0].map(() => 2 ** integer(spread));
      const scaled = A.map((row, i) => row.map((x, j) => x * rows[i] * columns[j]));
      assert.equal(MatrixMath.rank(scaled, { scale: true }), exactRank(A), JSON.stringify(scaled));
    }
  }
  // a long chain, where the scale of one row says little about that of a row far away
  const chain = identityOf(40).map((row, i) =>
    row.map((x, j) => (x || j === i + 1 ? 2 ** (((i * 37 + j * 53) % 599) - 299) : 0)),
  );
  assert.equal(MatrixMath.rank(chain, { scale: true }), 40);
  // over the whole range of a double: no factor in between may overflow or become 0
  const wide = [
    [1e300, 1e-300],
    [1e300, 2e-300],
  ];
  const extreme = [
    [Number.MAX_VALUE, 0, 0],
    [0, Number.MIN_VALUE, 0],
    [0, 0, 0],
  ];
  for (const A of [wide, extreme]) assert.equal(MatrixMath.rank(A, { scale: true }), 2);
  assert.equal(MatrixMath.rank([[1, Number.NaN]], { scale: true }), 0);
});

test("#210 rank is the same for the transpose, also for a computed matrix", () => {
  let seed = 21;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647 - 0.5;
  };
  const make = (m: number, n: number) => Array.from({ length: m }, () => Array.from({ length: n }, random));
  const product = (a: number[][], b: number[][]) =>
    a.map((row) => b[0].map((_, j) => row.reduce((sum, x, k) => sum + x * b[k][j], 0)));
  let tooHighWithScale = 0;
  for (let t = 0; t < 600; t++) {
    const n = 3 + (t % 4);
    const k = 1 + (t % (n - 1));
    const U = rawM(MatrixMath.lu(product(make(n, k), make(k, n))).U); // rows after row k hold rounding errors or 0
    const extra = U.map((row) => [...row, row[0] + row[n - 1]]); // the same for a matrix that is not square
    for (const [name, M] of Object.entries({ U, extra, Ut: flip(U), extraT: flip(extra) })) {
      assert.equal(MatrixMath.rank(M), k, `${name}: ${JSON.stringify(M)}`);
    }
    if (MatrixMath.rank(U, { scale: true }) > k) tooHighWithScale++;
  }
  // Projections I - QQᵀ: rounding errors in rows and columns alike. A few of them still come out too high.
  let tooHigh = 0;
  for (let t = 0; t < 1000; t++) {
    const Q = rawM(MatrixMath.qr(make(6, 4)).Q);
    const P = product(Q, flip(Q)).map((row, i) => row.map((x, j) => (i === j ? 1 : 0) - x));
    assert.equal(MatrixMath.rank(P), MatrixMath.rank(flip(P)));
    if (MatrixMath.rank(P) !== 2) tooHigh++;
  }
  assert.ok(tooHigh < 50, String(tooHigh)); // about 100 when only the columns, or only the rows, are looked at
  assert.ok(tooHighWithScale > 500, String(tooHighWithScale)); // as documented
});

test("#210 rank, its option, pseudoInverse and conditionNumber where they disagree, as documented", () => {
  const units = [
    [1, 1],
    [0, 1e-20],
  ];
  for (const A of [units, flip(units)]) {
    assert.equal(MatrixMath.rank(A), 1);
    assert.equal(MatrixMath.rank(A, { scale: false }), 1);
    assert.equal(MatrixMath.rank(A, { scale: true }), 2);
  }
  assert.equal(MatrixMath.conditionNumber(units), Number.POSITIVE_INFINITY);
  const condition = MatrixMath.conditionNumber(flip(units));
  assert.ok(Math.abs(condition / 2e20 - 1) < 1e-9, String(condition));
  const inverse = rawM(MatrixMath.pseudoInverse(flip(units))).flat();
  assert.ok(Math.max(...inverse.map(Math.abs)) > 1e19); // that of rank 2
});

test("#210 rank of a large matrix of full rank does not need the SVD", () => {
  // Compared with `conditionNumber`, which is the SVD.
  let seed = 1;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647 - 0.5;
  };
  const A = Array.from({ length: 120 }, () => Array.from({ length: 120 }, random));
  const best = (f: () => unknown) =>
    Math.min(
      ...[0, 1].map(() => {
        const start = performance.now();
        f();
        return performance.now() - start;
      }),
    );
  assert.equal(MatrixMath.rank(A), 120);
  const time = best(() => MatrixMath.rank(A));
  const svdTime = best(() => MatrixMath.conditionNumber(A));
  assert.ok(time < svdTime / 3, `rank took ${time} ms, the SVD ${svdTime} ms`);
});

test("#210 the quick check of rank agrees with the SVD", () => {
  // `countSingular` always computes the SVD.
  const bySvd = (A: number[][], scale: boolean) => {
    const tall = A.length >= A[0].length ? A : flip(A);
    if (scale) return countSingular(equilibrated(tall), false);
    if (tall.length > tall[0].length) return countSingular(tall, true);
    return Math.min(countSingular(tall, true), countSingular(flip(tall), true));
  };
  let seed = 7;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647 - 0.5;
  };
  const counts = { full: 0, deficient: 0 };
  for (let t = 0; t < 4000; t++) {
    const m = 2 + (t % 6);
    const n = 2 + (t % 4);
    const A = Array.from({ length: m }, () => Array.from({ length: n }, random));
    // the last column (or row, for a wide matrix) is a combination of the first two but for about 1e-17 to 1e-12
    const noise = 10 ** (-17 + 5 * (random() + 0.5));
    if (m >= n) for (const row of A) row[n - 1] = (n > 2 ? row[1] : 0) - 3 * row[0] + noise * random();
    else A[m - 1] = A[0].map((x, j) => (m > 2 ? A[1][j] : 0) - 3 * x + noise * random());
    const scaled = t % 2 ? A : A.map((row) => row.map((x, j) => x * 10 ** ((j * 7) % 20)));
    for (const scale of [false, true]) {
      const want = bySvd(scaled, scale);
      assert.equal(MatrixMath.rank(scaled, { scale }), want, `${JSON.stringify(scaled)}, scale: ${scale}`);
      counts[want === Math.min(m, n) ? "full" : "deficient"]++;
    }
  }
  assert.ok(counts.full > 500 && counts.deficient > 500, JSON.stringify(counts));
  for (let n = 8; n <= 14; n++) {
    const hilbert = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => 1 / (i + j + 1)));
    const deficient = MatrixMath.conditionNumber(hilbert) === Number.POSITIVE_INFINITY;
    assert.equal(MatrixMath.rank(hilbert) < n, deficient, `Hilbert ${n}`);
  }
});

test("#210 svd with { thin: true } is the first min(m, n) terms of the full one", () => {
  const cut = (M: Parameters<typeof rawM>[0], k: number) => rawM(M).map((row) => row.slice(0, k));
  const matrices: number[][][] = [
    rank3,
    flip(rank3),
    [[1, 2, 3, 4]],
    [[0, 0, 0]],
    [
      [1, 2, 3],
      [2, 4, 6],
    ],
    [
      [1, 0, 2, 0],
      [0, 3, 0, 4],
    ],
    [[1], [2], [3]],
    [[1, Number.NaN, 3]],
  ];
  for (const A of matrices) {
    const k = Math.min(A.length, A[0].length);
    const full = MatrixMath.svd(A);
    const thin = MatrixMath.svd(A, { thin: true });
    assert.deepEqual([...thin.S], [...full.S].slice(0, k));
    assert.deepEqual(rawM(thin.U), cut(full.U, k));
    assert.deepEqual(rawM(thin.V), cut(full.V, k));
    if (!A.flat().every(Number.isFinite)) continue;
    const us = rawM(thin.U).map((row) => row.map((x, i) => x * (thin.S[i] as number)));
    assert.ok(closeM(matmul(us, flip(rawM(thin.V))), A, 1e-13));
    assert.ok(closeM(matmul(flip(rawM(thin.V)), rawM(thin.V)), identityOf(k), 1e-14));
  }
  assert.equal(MatrixMath.svd(flip(rank3)).S.length, flip(rank3)[0].length, "the default is the full one");
});

test("#210 the thin svd and the spectral norm of a very wide matrix are quick", { timeout: 20_000 }, () => {
  // The full `V` has 9 million entries here, and building it takes over half a minute.
  const wide = Array.from({ length: 2 }, (_, i) => Array.from({ length: 3000 }, (_, j) => Math.sin(i * 300 + j * j)));
  const { S, V } = MatrixMath.svd(wide, { thin: true });
  assert.equal(S.length, 2);
  assert.deepEqual([V.length, (V[0] as unknown as number[]).length], [3000, 2]);
  assert.equal(MatrixMath.spectralNorm(wide), S[0]);
});

test("#236 rref and nullSpace do not depend on the scale of the matrix", () => {
  // was [[1, 0], [0, 1]]: every entry was below the fixed threshold
  const tiny = [
    [1e-20, 0],
    [0, 2e-20],
  ];
  assert.deepEqual(rawM(MatrixMath.nullSpace(tiny)), [[0, 0]]);
  assert.deepEqual(rawM(MatrixMath.rref(tiny)), [
    [1, 0],
    [0, 1],
  ]);
  const matrices = [
    [
      [1, 2, 3],
      [2, 4, 6],
      [1, 1, 1],
    ],
    [
      [0.1, 0.2, 0.3],
      [0.4, 0.5, 0.6],
      [0.7, 0.8, 0.9],
    ],
    [[0, 3, 0, 5]],
    [[2], [4], [7]],
    // rank 3, but the rounding errors of the elimination were above the fixed threshold: it gave only zeros
    [
      [28, 31, -28, 16],
      [33, 19, -3, 10],
      [20, 8, 4, 4],
      [-2, 14, -10, 30],
    ],
  ];
  for (const A of matrices) {
    const basis = rawM(MatrixMath.nullSpace(A));
    const reduced = rawM(MatrixMath.rref(A));
    const size = Math.max(...A.flat().map(Math.abs));
    const zero = basis.every((v) => v.every((x) => x === 0));
    assert.equal(zero ? 0 : basis.length, A[0].length - MatrixMath.rank(A), JSON.stringify(A));
    for (const v of basis)
      for (const row of A) assert.ok(Math.abs(row.reduce((s, x, j) => s + x * v[j], 0)) < 1e-9 * size);
    // a power of two changes no digit, so the results are the same to the last bit
    for (const e of [-1000, -70, -40, 1, 40, 900]) {
      assert.deepEqual(rawM(MatrixMath.nullSpace(times(A, 2 ** e))), basis, `2^${e}`);
      assert.deepEqual(rawM(MatrixMath.rref(times(A, 2 ** e))), reduced, `2^${e}`);
    }
  }
  assert.deepEqual(rawM(MatrixMath.nullSpace([[0, 0]])), identityOf(2));
  assert.deepEqual(rawM(MatrixMath.rref([[0, 0]])), [[0, 0]]);
});
