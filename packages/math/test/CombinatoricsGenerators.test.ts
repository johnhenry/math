import assert from "node:assert/strict";
import { test } from "node:test";
import { Combinatorics, combinations, combinationsWithReplacement, permutations, product } from "../src/index.ts";

test("product", () => {
  assert.deepStrictEqual(
    [...product([1, 2], [3, 4])],
    [
      [1, 3],
      [1, 4],
      [2, 3],
      [2, 4],
    ],
    "should yield the cartesian product, last iterable varying fastest",
  );
  assert.deepStrictEqual([...product()], [[]], "product of zero iterables should yield one empty tuple");
});

test("permutations", () => {
  assert.deepStrictEqual(
    [...permutations([1, 2, 3])],
    [
      [1, 2, 3],
      [1, 3, 2],
      [2, 1, 3],
      [2, 3, 1],
      [3, 1, 2],
      [3, 2, 1],
    ],
    "should yield all full-length permutations",
  );
  assert.deepStrictEqual(
    [...permutations([1, 2, 3], 2)],
    [
      [1, 2],
      [1, 3],
      [2, 1],
      [2, 3],
      [3, 1],
      [3, 2],
    ],
    "should yield all r-length permutations",
  );
  assert.deepStrictEqual([...permutations([1, 2, 3], 0)], [[]], "r=0 should yield one empty tuple");
});

test("combinations", () => {
  assert.deepStrictEqual(
    [...combinations([1, 2, 3], 2)],
    [
      [1, 2],
      [1, 3],
      [2, 3],
    ],
    "should yield all r-length combinations without replacement",
  );
  assert.deepStrictEqual([...combinations([1, 2], 5)], [], "r > n should yield nothing");
  assert.deepStrictEqual([...combinations([1, 2, 3], 0)], [[]], "r=0 should yield one empty tuple");
});

test("combinationsWithReplacement", () => {
  assert.deepStrictEqual(
    [...combinationsWithReplacement([1, 2], 2)],
    [
      [1, 1],
      [1, 2],
      [2, 2],
    ],
    "should yield all r-length combinations, allowing repeats",
  );
});

// The point of housing enumeration alongside counting: the two must agree.
// These cross-checks are only expressible now that both live in @johnhenry/math.

test("binomial counts exactly what combinations enumerates", () => {
  const pool = [1, 2, 3, 4, 5, 6];
  for (let r = 0; r <= pool.length; r++) {
    const enumerated = [...Combinatorics.combinations(pool, r)].length;
    assert.equal(BigInt(enumerated), Combinatorics.binomial(pool.length, r), `binomial(${pool.length}, ${r})`);
  }
});

test("permutationsCount counts exactly what permutations enumerates", () => {
  const pool = ["a", "b", "c", "d", "e"];
  for (let r = 0; r <= pool.length; r++) {
    const enumerated = [...Combinatorics.permutations(pool, r)].length;
    assert.equal(
      BigInt(enumerated),
      Combinatorics.permutationsCount(pool.length, r),
      `permutationsCount(${pool.length}, ${r})`,
    );
  }
});

test("combinationsWithReplacement matches binomial(n + r - 1, r)", () => {
  const pool = [1, 2, 3, 4];
  for (let r = 1; r <= 4; r++) {
    const enumerated = [...Combinatorics.combinationsWithReplacement(pool, r)].length;
    assert.equal(
      BigInt(enumerated),
      Combinatorics.binomial(pool.length + r - 1, r),
      `multiset coefficient (${pool.length}, ${r})`,
    );
  }
});

test("product size is the product of pool sizes", () => {
  const size = [...Combinatorics.product([1, 2, 3], ["a", "b"], [true])].length;
  assert.equal(size, 3 * 2 * 1);
});

// ---- invalid `r` yields nothing -------------------------------------------
// Rule: `r` is valid only if it is a number, an integer and >= 0 (-0 counts as 0).
// Every other value yields an empty sequence. Consumption is bounded so a
// non-terminating generator fails fast instead of hanging the suite.

const BOUND = 1000;
function take<T>(it: Iterable<T>, max = BOUND): T[] {
  const out: T[] = [];
  for (const v of it) {
    out.push(v);
    if (out.length >= max) break;
  }
  return out;
}

const invalidR: Array<[string, unknown]> = [
  ["-1", -1],
  ["1.5", 1.5],
  ["2.5", 2.5],
  ["NaN", Number.NaN],
  ["Infinity", Number.POSITIVE_INFINITY],
  ["-Infinity", Number.NEGATIVE_INFINITY],
  ['"2"', "2"],
  ["2n", 2n],
  ["true", true],
  ["{}", {}],
];

const rFunctions: Array<[string, (it: Iterable<number>, r: never) => Iterable<number[]>]> = [
  ["permutations", permutations as never],
  ["combinations", combinations as never],
  ["combinationsWithReplacement", combinationsWithReplacement as never],
];

for (const [name, fn] of rFunctions) {
  for (const [label, r] of invalidR) {
    test(`${name}: invalid r=${label} yields nothing`, () => {
      assert.deepStrictEqual(take(fn([1, 2, 3], r as never)), []);
      assert.deepStrictEqual(take(fn([], r as never)), []);
    });
  }
  test(`${name}: r=0 yields exactly one empty tuple, -0 too`, () => {
    assert.deepStrictEqual(take(fn([1, 2, 3], 0 as never)), [[]]);
    assert.deepStrictEqual(take(fn([1, 2, 3], -0 as never)), [[]]);
    assert.deepStrictEqual(take(fn([], 0 as never)), [[]]);
  });
  test(`${name}: through Combinatorics statics too`, () => {
    const s = (Combinatorics as unknown as Record<string, (it: number[], r: unknown) => Iterable<number[]>>)[name];
    assert.deepStrictEqual(take(s([1, 2, 3], 1.5)), []);
    assert.deepStrictEqual(take(s([1, 2, 3], -1)), []);
  });
}

test("combinations / permutations: r > n yields nothing", () => {
  assert.deepStrictEqual(take(combinations([1, 2], 3)), []);
  assert.deepStrictEqual(take(permutations([1, 2], 3)), []);
});

test("combinations and combinationsWithReplacement: omitted r yields nothing", () => {
  assert.deepStrictEqual(take((combinationsWithReplacement as (it: number[]) => Iterable<number[]>)([1, 2])), []);
  assert.deepStrictEqual(take((combinations as (it: number[]) => Iterable<number[]>)([1, 2])), []);
});

test("permutations: undefined and null r mean full length", () => {
  assert.strictEqual(take(permutations([1, 2, 3], undefined)).length, 6);
  assert.strictEqual(take(permutations([1, 2, 3], null as unknown as undefined)).length, 6);
  assert.deepStrictEqual(take(permutations([], undefined)), [[]]);
});

test("valid r still agrees with the counting functions", () => {
  for (let n = 0; n <= 5; n++) {
    const pool = Array.from({ length: n }, (_, i) => i);
    for (let r = 0; r <= n + 1; r++) {
      assert.strictEqual(
        BigInt(take(permutations(pool, r), 10000).length),
        r > n ? 0n : Combinatorics.permutationsCount(n, r),
      );
      assert.strictEqual(BigInt(take(combinations(pool, r), 10000).length), r > n ? 0n : Combinatorics.binomial(n, r));
      assert.strictEqual(
        BigInt(take(combinationsWithReplacement(pool, r), 10000).length),
        n === 0 ? (r === 0 ? 1n : 0n) : Combinatorics.binomial(n + r - 1, r),
      );
    }
  }
});

// ---- huge but valid r ------------------------------------------------------
// Practical limit: an r above 2**32 - 1 cannot be a tuple (array) length, so it
// yields nothing, like any other invalid r. It must neither throw nor burn time.

test("r above the array-length limit yields nothing and does not throw", () => {
  const started = performance.now();
  for (const r of [2 ** 32, 2 ** 40, Number.MAX_SAFE_INTEGER]) {
    assert.deepStrictEqual(take(combinationsWithReplacement([1], r)), []);
    assert.deepStrictEqual(take(combinationsWithReplacement([], r)), []);
    assert.deepStrictEqual(take(combinations([1], r)), []);
    assert.deepStrictEqual(take(permutations([1], r)), []);
  }
  assert.ok(performance.now() - started < 2000, "huge r must be answered immediately");
});

test("the largest array length is still valid for an empty result", () => {
  assert.deepStrictEqual(take(combinationsWithReplacement([], 2 ** 32 - 1)), []);
  assert.deepStrictEqual(take(combinations([1, 2], 2 ** 32 - 1)), []);
});

test("a non-iterable input throws a TypeError (numbers and array-likes are not iterables)", () => {
  for (const bad of [5, { length: 2 }, null, undefined, {}]) {
    assert.throws(() => take(permutations(bad as never, 1)), TypeError);
    assert.throws(() => take(combinations(bad as never, 1)), TypeError);
    assert.throws(() => take(combinationsWithReplacement(bad as never, 1)), TypeError);
    assert.throws(() => take(product(bad as never)), TypeError);
    assert.throws(() => take(product([1], bad as never)), TypeError);
  }
  assert.deepStrictEqual(take(combinations("abc", 2)).length, 3, "strings stay valid iterables");
});
