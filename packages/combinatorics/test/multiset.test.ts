import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  distinctCombinations,
  distinctCombinationsCount,
  distinctPermutations,
  distinctPermutationsCount,
  permutations,
} from "../src/index.ts";
import { BAD_ARGS, BOUND, takeN } from "./helpers.ts";

test("distinctPermutations collapses equal values; permutations stays positional", () => {
  assert.equal([...permutations([1, 1, 2])].length, 6);
  assert.deepStrictEqual(
    [...distinctPermutations([1, 1, 2])],
    [
      [1, 1, 2],
      [1, 2, 1],
      [2, 1, 1],
    ],
  );
  assert.deepStrictEqual(
    [...distinctPermutations("aab", 2)].map((t) => t.join("")),
    ["aa", "ab", "ba"],
  );
  assert.deepStrictEqual([...distinctPermutations([])], [[]]);
  assert.deepStrictEqual([...distinctPermutations([7])], [[7]]);
  assert.deepStrictEqual([...distinctPermutations([1, 1], 0)], [[]]);
  assert.deepStrictEqual([...distinctPermutations([1, 1], 3)], []);
});

test("distinctCombinations", () => {
  assert.deepStrictEqual(
    [...distinctCombinations([1, 1, 2], 2)],
    [
      [1, 1],
      [1, 2],
    ],
  );
  assert.deepStrictEqual(
    [...distinctCombinations("aabb", 2)].map((t) => t.join("")),
    ["aa", "ab", "bb"],
  );
  assert.deepStrictEqual([...distinctCombinations([1, 1, 2], 0)], [[]]);
  assert.deepStrictEqual([...distinctCombinations([1, 1, 2], 3)], [[1, 1, 2]]);
  assert.deepStrictEqual([...distinctCombinations([1, 1, 2], 4)], []);
  assert.deepStrictEqual([...distinctCombinations([], 0)], [[]]);
});

/** Reference: dedupe the positional enumeration by SameValueZero-keyed string of first-appearance ranks. */
function dedupe<T>(pool: T[], tuples: T[][]): T[][] {
  const rank = new Map<T, number>();
  for (const x of pool) if (!rank.has(x)) rank.set(x, rank.size);
  const seen = new Set<string>();
  const out: T[][] = [];
  for (const t of tuples) {
    const key = t.map((x) => rank.get(x)).join(",");
    if (!seen.has(key)) {
      seen.add(key);
      out.push(t);
    }
  }
  return out;
}

test("distinct* agree with a deduplicated positional enumeration (order and count)", () => {
  fc.assert(
    fc.property(
      fc.array(fc.integer({ min: 0, max: 3 }), { maxLength: 6 }),
      fc.option(fc.integer({ min: 0, max: 7 }), { nil: undefined }),
      (pool, r) => {
        const refPerm = dedupe(pool, [...permutations(pool, r)]);
        // positional permutations are lexicographic by position, which is not first-appearance rank order
        // for the deduped list, so compare as sorted-by-rank sequences
        const rank = new Map<number, number>();
        for (const x of pool) if (!rank.has(x)) rank.set(x, rank.size);
        const cmp = (a: number[], b: number[]) => {
          for (let i = 0; i < a.length; i++)
            if (a[i] !== b[i]) return (rank.get(a[i]) as number) - (rank.get(b[i]) as number);
          return 0;
        };
        const got = [...distinctPermutations(pool, r)];
        assert.deepStrictEqual(got, [...refPerm].sort(cmp));
        assert.equal(BigInt(got.length), distinctPermutationsCount(pool, r));
        if (r !== undefined) {
          const refComb = dedupe(
            pool,
            [...combinationsOf(pool, r)].map((t) =>
              [...t].sort((a, b) => (rank.get(a) as number) - (rank.get(b) as number)),
            ),
          );
          const gotC = [...distinctCombinations(pool, r)];
          assert.deepStrictEqual(gotC, [...refComb].sort(cmp));
          assert.equal(BigInt(gotC.length), distinctCombinationsCount(pool, r));
        }
      },
    ),
    { numRuns: 80 },
  );
});

function* combinationsOf<T>(pool: T[], r: number): Generator<T[]> {
  const n = pool.length;
  if (r > n) return;
  const idx = Array.from({ length: r }, (_, i) => i);
  while (true) {
    yield idx.map((i) => pool[i]);
    let i = r - 1;
    while (i >= 0 && idx[i] === i + n - r) i--;
    if (i < 0) return;
    idx[i]++;
    for (let j = i + 1; j < r; j++) idx[j] = idx[j - 1] + 1;
  }
}

test("multinomial counts, exact beyond 2^53", () => {
  assert.equal(distinctPermutationsCount([1, 1, 2]), 3n);
  assert.equal(distinctPermutationsCount([]), 1n);
  const big = [...Array(20).fill("a"), ...Array(20).fill("b"), ...Array(20).fill("c")];
  // 60! / (20!)^3
  let fact60 = 1n;
  for (let i = 2n; i <= 60n; i++) fact60 *= i;
  let fact20 = 1n;
  for (let i = 2n; i <= 20n; i++) fact20 *= i;
  assert.equal(distinctPermutationsCount(big), fact60 / fact20 ** 3n);
  assert.equal(
    BigInt([...distinctPermutations(["a", "a", "b", "b", "c", "c", "c"])].length),
    distinctPermutationsCount(["a", "a", "b", "b", "c", "c", "c"]),
  );
  assert.equal(distinctPermutationsCount([1, 2, 3], 4), 0n);
});

test("equality is SameValueZero: NaN equals NaN, +0 equals -0, no deep equality", () => {
  const nan = [...distinctPermutations([Number.NaN, Number.NaN, 1])];
  assert.equal(nan.length, 3);
  assert.equal(distinctPermutationsCount([Number.NaN, Number.NaN, 1]), 3n);
  const zeros = [...distinctPermutations([0, -0, 1])];
  assert.equal(zeros.length, 3);
  // the first-seen representative is yielded
  assert.ok(Object.is(zeros[0][0], 0) && Object.is(zeros[0][1], 0));
  const z2 = [...distinctCombinations([-0, 0], 1)];
  assert.equal(z2.length, 1);
  assert.ok(Object.is(z2[0][0], -0));
  // objects collapse by identity only
  const o = { a: 1 };
  assert.equal([...distinctPermutations([o, o, { a: 1 }])].length, 3);
  assert.equal([...distinctPermutations([{ a: 1 }, { a: 1 }])].length, 2);
  // "1" and 1 are different
  assert.equal([...distinctCombinations(["1", 1], 1)].length, 2);
});

test("argument matrix: invalid r yields nothing under a bound; count is 0n", () => {
  for (const [label, bad] of BAD_ARGS) {
    if (label !== "null")
      assert.deepStrictEqual(takeN(distinctPermutations([1, 1, 2], bad as number), BOUND), [], `perm ${label}`);
    assert.deepStrictEqual(takeN(distinctCombinations([1, 1, 2], bad as number), BOUND), [], `comb ${label}`);
    if (label !== "null") assert.equal(distinctPermutationsCount([1, 1, 2], bad as number), 0n, `permCount ${label}`);
    assert.equal(distinctCombinationsCount([1, 1, 2], bad as number), 0n, `combCount ${label}`);
  }
  assert.deepStrictEqual(takeN(distinctCombinations([1, 1, 2], undefined as unknown as number), BOUND), []);
  assert.equal(distinctCombinationsCount([1, 1, 2], undefined as unknown as number), 0n);
  assert.deepStrictEqual([...distinctPermutations([1, 1, 2], null as unknown as undefined)].length, 3);
  assert.deepStrictEqual([...distinctPermutations([1, 1], -0)], [[]]);
});

test("one-shot input is buffered; tuples are fresh; lazy until first next()", () => {
  let pulled = 0;
  function* g() {
    pulled++;
    yield 1;
    yield 1;
    yield 2;
  }
  const it = distinctPermutations(g());
  assert.equal(pulled, 0);
  const all = [...it];
  assert.equal(all.length, 3);
  (all[0] as number[]).push(9);
  assert.deepStrictEqual([...distinctPermutations([1, 1, 2])][0], [1, 1, 2]);
});
