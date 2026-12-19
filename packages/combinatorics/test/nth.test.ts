import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  combinations,
  combinationsCount,
  combinationsWithReplacement,
  combinationsWithReplacementCount,
  nthCombination,
  nthCombinationWithReplacement,
  nthPermutation,
  nthProduct,
  permutations,
  permutationsCount,
  product,
  productCount,
} from "../src/index.ts";
import { BAD_ARGS, BOUND, oneShot } from "./helpers.ts";

const BAD_INDEX: Array<[string, unknown]> = [
  ["-1", -1],
  ["1.5", 1.5],
  ["NaN", Number.NaN],
  ["Infinity", Number.POSITIVE_INFINITY],
  ["-Infinity", Number.NEGATIVE_INFINITY],
  ["undefined", undefined],
  ['"2"', "2"],
  ["null", null],
  ["-1n", -1n],
  ["{}", {}],
];

/** For every i in [0, count): nth(i) deep-equals the i-th enumerated item; count and beyond are undefined. */
function checkAgainst<T>(all: T[][], nth: (i: bigint | number) => T[] | undefined, count: bigint) {
  assert.equal(BigInt(all.length), count);
  all.forEach((item, i) => {
    assert.deepStrictEqual(nth(i), item, `index ${i}`);
    assert.deepStrictEqual(nth(BigInt(i)), item, `index ${i}n`);
  });
  assert.equal(nth(all.length), undefined);
  assert.equal(nth(BigInt(all.length)), undefined);
  assert.equal(nth(all.length + 5), undefined);
}

const smallArray = fc.array(fc.integer({ min: 0, max: 9 }), { maxLength: 6 });

test("nthPermutation equals the enumerator at every index", () => {
  fc.assert(
    fc.property(smallArray, fc.option(fc.integer({ min: 0, max: 7 }), { nil: undefined }), (pool, r) => {
      checkAgainst([...permutations(pool, r)], (i) => nthPermutation(pool, i, r), permutationsCount(pool.length, r));
    }),
    { numRuns: 60 },
  );
});

test("nthCombination equals the enumerator at every index", () => {
  fc.assert(
    fc.property(smallArray, fc.integer({ min: 0, max: 7 }), (pool, r) => {
      checkAgainst([...combinations(pool, r)], (i) => nthCombination(pool, i, r), combinationsCount(pool.length, r));
    }),
    { numRuns: 60 },
  );
});

test("nthCombinationWithReplacement equals the enumerator at every index", () => {
  fc.assert(
    fc.property(
      fc.array(fc.integer({ min: 0, max: 9 }), { maxLength: 5 }),
      fc.integer({ min: 0, max: 5 }),
      (pool, r) => {
        checkAgainst(
          [...combinationsWithReplacement(pool, r)],
          (i) => nthCombinationWithReplacement(pool, i, r),
          combinationsWithReplacementCount(pool.length, r),
        );
      },
    ),
    { numRuns: 60 },
  );
});

test("nthProduct equals the enumerator at every index", () => {
  fc.assert(
    fc.property(
      fc.array(
        smallArray.map((a) => a.slice(0, 4)),
        { maxLength: 4 },
      ),
      (pools) => {
        const all = [...product(...pools)];
        checkAgainst(all, (i) => nthProduct(pools, i), productCount(...pools.map((p) => p.length)));
      },
    ),
    { numRuns: 60 },
  );
});

test("exhaustive small grids (no randomness)", () => {
  const pool = ["a", "b", "c", "d", "e"];
  for (let r = 0; r <= 6; r++) {
    checkAgainst([...permutations(pool, r)], (i) => nthPermutation(pool, i, r), permutationsCount(5, r));
    checkAgainst([...combinations(pool, r)], (i) => nthCombination(pool, i, r), combinationsCount(5, r));
    checkAgainst(
      [...combinationsWithReplacement(pool, r)],
      (i) => nthCombinationWithReplacement(pool, i, r),
      combinationsWithReplacementCount(5, r),
    );
  }
});

test("BigInt-scale known values", () => {
  const items = Array.from({ length: 25 }, (_, i) => i);
  let fact = 1n;
  for (let i = 2n; i <= 25n; i++) fact *= i;
  assert.deepStrictEqual(nthPermutation(items, 0), items);
  assert.deepStrictEqual(nthPermutation(items, fact - 1n), [...items].reverse());
  assert.equal(nthPermutation(items, fact), undefined);
  // second permutation swaps the last two
  assert.deepStrictEqual(nthPermutation(items, 1n), [...items.slice(0, 23), 24, 23]);

  const dims = Array.from({ length: 40 }, () => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepStrictEqual(nthProduct(dims, 10n ** 40n - 1n), new Array(40).fill(9));
  assert.deepStrictEqual(nthProduct(dims, 0), new Array(40).fill(0));
  assert.equal(nthProduct(dims, 10n ** 40n), undefined);
  // index written in decimal reads off as the digits
  const idx = 12345678901234567890123456789012345678901234567890n % 10n ** 40n;
  assert.deepStrictEqual(nthProduct(dims, idx), String(idx).padStart(40, "0").split("").map(Number));

  const hundred = Array.from({ length: 100 }, (_, i) => i);
  assert.deepStrictEqual(nthCombination(hundred, combinationsCount(100, 50) - 1n, 50), hundred.slice(50));
  assert.deepStrictEqual(nthCombination(hundred, 0n, 50), hundred.slice(0, 50));
  assert.equal(nthCombination(hundred, combinationsCount(100, 50), 50), undefined);
  assert.deepStrictEqual(
    nthCombinationWithReplacement(hundred, combinationsWithReplacementCount(100, 50) - 1n, 50),
    new Array(50).fill(99),
  );
  assert.deepStrictEqual(nthCombinationWithReplacement(hundred, 0n, 50), new Array(50).fill(0));
});

test("out-of-range and invalid index give undefined, never throw", () => {
  for (const [label, bad] of BAD_INDEX) {
    const i = bad as number;
    assert.equal(nthPermutation([1, 2, 3], i), undefined, `perm ${label}`);
    assert.equal(nthCombination([1, 2, 3], i, 2), undefined, `comb ${label}`);
    assert.equal(nthCombinationWithReplacement([1, 2, 3], i, 2), undefined, `cwr ${label}`);
    assert.equal(nthProduct([[1], [2]], i), undefined, `product ${label}`);
  }
  // negative indices are NOT supported (no counting from the end)
  assert.equal(nthPermutation([1, 2, 3], -1), undefined);
  assert.equal(nthPermutation([1, 2, 3], -0)?.join(), "1,2,3");
});

test("invalid r gives undefined, under a bound", () => {
  for (const [label, bad] of [...BAD_ARGS, ["undefined", undefined] as [string, unknown]]) {
    const r = bad as number;
    assert.equal(nthCombination([1, 2, 3], 0, r), undefined, `comb ${label}`);
    assert.equal(nthCombinationWithReplacement([1, 2, 3], 0, r), undefined, `cwr ${label}`);
    if (label !== "undefined" && label !== "null")
      assert.equal(nthPermutation([1, 2, 3], 0, r), undefined, `perm ${label}`);
  }
  assert.equal(nthPermutation([1, 2, 3], 0, 4), undefined);
  assert.equal(nthCombination([1, 2, 3], 0, 4), undefined);
  assert.deepStrictEqual(nthCombinationWithReplacement([1, 2], 2, 3), [1, 2, 2]);
  assert.deepStrictEqual(nthPermutation([1, 2, 3], 5, null as unknown as undefined), [3, 2, 1]);
  assert.ok(BOUND > 0);
});

test("input matrix", () => {
  // empty
  assert.deepStrictEqual(nthPermutation([], 0), []);
  assert.equal(nthPermutation([], 1), undefined);
  assert.deepStrictEqual(nthCombination([], 0, 0), []);
  assert.equal(nthCombination([], 0, 1), undefined);
  assert.deepStrictEqual(nthCombinationWithReplacement([], 0, 0), []);
  assert.equal(nthCombinationWithReplacement([], 0, 1), undefined);
  // single
  assert.deepStrictEqual(nthPermutation(["x"], 0), ["x"]);
  assert.equal(nthPermutation(["x"], 1), undefined);
  assert.deepStrictEqual(nthCombinationWithReplacement(["x"], 0, 3), ["x", "x", "x"]);
  // zero arity product
  assert.deepStrictEqual(nthProduct([], 0), []);
  assert.deepStrictEqual(nthProduct([], 0n), []);
  assert.equal(nthProduct([], 1), undefined);
  // any empty input
  assert.equal(nthProduct([[1], []], 0), undefined);
  // one-shot generators and Sets and strings
  function* g() {
    yield 1;
    yield 2;
    yield 3;
  }
  assert.deepStrictEqual(nthPermutation(g(), 1), [1, 3, 2]);
  assert.deepStrictEqual(nthCombination(new Set([1, 2, 3]), 2, 2), [2, 3]);
  assert.deepStrictEqual(nthCombination("abc", 0, 2), ["a", "b"]);
  const shot = oneShot([1, 2]);
  assert.deepStrictEqual(nthProduct([shot.iterable, shot.iterable], 3), [2, 2]);
  assert.equal(shot.closed(), 0);
  // inputs are not mutated and results are fresh
  const pool = [1, 2, 3];
  const a = nthCombination(pool, 0, 2);
  a?.push(99);
  assert.deepStrictEqual(nthCombination(pool, 0, 2), [1, 2]);
  assert.deepStrictEqual(pool, [1, 2, 3]);
  // duplicates are positional
  assert.deepStrictEqual(nthPermutation([1, 1], 1), [1, 1]);
});
