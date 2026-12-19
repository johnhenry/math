import assert from "node:assert/strict";
import { test } from "node:test";
import { Combinatorics } from "@johnhenry/math";
import fc from "fast-check";
import { combinations, combinationsWithReplacement } from "../src/index.ts";
import { BAD_ARGS, BOUND, oneShot, refCombinations, refCombinationsWithReplacement, takeN } from "./helpers.ts";

function* gen<T>(items: T[]): Generator<T> {
  yield* items;
}

const fns = [
  { name: "combinations", fn: combinations, ref: refCombinations },
  { name: "combinationsWithReplacement", fn: combinationsWithReplacement, ref: refCombinationsWithReplacement },
] as const;

test("combinations: CPython order", () => {
  assert.deepStrictEqual(
    [...combinations([1, 2, 3], 2)],
    [
      [1, 2],
      [1, 3],
      [2, 3],
    ],
  );
  assert.deepStrictEqual(
    [...combinationsWithReplacement("ABC", 2)].map((t) => t.join("")),
    ["AA", "AB", "AC", "BB", "BC", "CC"],
  );
});

for (const { name, fn } of fns) {
  test(`${name}: r argument matrix yields nothing, under a bound`, () => {
    for (const [label, bad] of BAD_ARGS) {
      assert.deepStrictEqual(takeN(fn([1, 2, 3], bad as number), BOUND), [], `r=${label}`);
    }
    assert.deepStrictEqual(takeN(fn([1, 2, 3], undefined as unknown as number), BOUND), [], "r=undefined");
  });

  test(`${name}: r=0 and -0 yield one empty tuple`, () => {
    assert.deepStrictEqual([...fn([1, 2, 3], 0)], [[]]);
    assert.deepStrictEqual([...fn([1, 2, 3], -0)], [[]]);
    assert.deepStrictEqual([...fn([], 0)], [[]]);
  });

  test(`${name}: empty input and single item`, () => {
    assert.deepStrictEqual([...fn([], 1)], []);
    assert.deepStrictEqual([...fn([5], 1)], [[5]]);
  });

  test(`${name}: one-shot input is buffered before the first yield`, () => {
    const it = oneShot([1, 2, 3]);
    const g = fn(it.iterable, 2);
    assert.equal(it.pulled(), 0);
    g.next();
    assert.equal(it.pulled(), 3);
    assert.deepStrictEqual([...fn(gen([1, 2]), 1)], [[1], [2]]);
  });

  test(`${name}: a throwing input propagates and yields nothing`, () => {
    function* boom(): Generator<number> {
      yield 1;
      throw new Error("boom");
    }
    const g = fn(boom(), 1);
    assert.throws(() => g.next(), /boom/);
    assert.equal(g.next().done, true);
  });

  test(`${name}: fresh tuple per yield`, () => {
    const g = fn([1, 2, 3], 2);
    const first = g.next().value as number[];
    first[0] = 99;
    first.length = 0;
    assert.deepStrictEqual(g.next().value, name === "combinations" ? [1, 3] : [1, 2]);
  });
}

test("combinations: r greater than n is empty; with replacement it is not", () => {
  assert.deepStrictEqual([...combinations([1, 2], 3)], []);
  assert.deepStrictEqual([...combinationsWithReplacement([1, 2], 3)].length, 4);
  assert.deepStrictEqual([...combinationsWithReplacement([], 1)], []);
});

test("combinations and with-replacement match nested-loops references and the counting functions", () => {
  fc.assert(
    fc.property(fc.array(fc.integer({ min: 0, max: 9 }), { maxLength: 7 }), fc.nat(7), (pool, r) => {
      const n = pool.length;
      const c = [...combinations(pool, r)];
      assert.deepStrictEqual(c, r > n ? [] : refCombinations(pool, r));
      assert.equal(BigInt(c.length), Combinatorics.binomial(n, r));
      const w = [...combinationsWithReplacement(pool, r)];
      assert.deepStrictEqual(w, refCombinationsWithReplacement(pool, r));
      const expected = n === 0 ? (r === 0 ? 1n : 0n) : Combinatorics.binomial(n + r - 1, r);
      assert.equal(BigInt(w.length), expected);
    }),
  );
});

test("no unexpected duplicates over distinct items", () => {
  const c = [...combinations([1, 2, 3, 4, 5], 3)].map((t) => t.join(","));
  assert.equal(new Set(c).size, c.length);
  const w = [...combinationsWithReplacement([1, 2, 3, 4], 3)].map((t) => t.join(","));
  assert.equal(new Set(w).size, w.length);
});
