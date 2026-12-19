import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { combinations, nthPowerSet, powerSet, powerSetCount } from "../src/index.ts";

test("powerSet: by size, then lexicographic by position", () => {
  assert.deepStrictEqual(
    [...powerSet([1, 2, 3])],
    [[], [1], [2], [3], [1, 2], [1, 3], [2, 3], [1, 2, 3]],
  );
  assert.deepStrictEqual([...powerSet([])], [[]]);
  assert.deepStrictEqual([...powerSet(["a"])], [[], ["a"]]);
});

test("powerSet equals chained combinations and returns fresh arrays", () => {
  const pool = [5, 6, 7, 8];
  const expected = [0, 1, 2, 3, 4].flatMap((r) => [...combinations(pool, r)]);
  assert.deepStrictEqual([...powerSet(pool)], expected);
  const first = [...powerSet(pool)];
  first[1].push(99);
  assert.deepStrictEqual([...powerSet(pool)][1], [5]);
  assert.deepStrictEqual(pool, [5, 6, 7, 8]);
});

test("powerSet buffers a one-shot input and is lazy until first next()", () => {
  let pulled = 0;
  function* g() {
    pulled++;
    yield 1;
    yield 2;
  }
  const it = powerSet(g());
  assert.equal(pulled, 0);
  assert.deepStrictEqual([...it], [[], [1], [2], [1, 2]]);
  assert.equal(pulled, 1);
});

test("nthPowerSet equals powerSet at every index", () => {
  fc.assert(
    fc.property(fc.array(fc.integer({ min: 0, max: 9 }), { maxLength: 7 }), (pool) => {
      const all = [...powerSet(pool)];
      assert.equal(BigInt(all.length), powerSetCount(pool.length));
      all.forEach((s, i) => {
        assert.deepStrictEqual(nthPowerSet(pool, i), s);
        assert.deepStrictEqual(nthPowerSet(pool, BigInt(i)), s);
      });
      assert.equal(nthPowerSet(pool, all.length), undefined);
    }),
    { numRuns: 40 },
  );
});

test("nthPowerSet at BigInt scale and with bad indices", () => {
  const pool = Array.from({ length: 100 }, (_, i) => i);
  assert.deepStrictEqual(nthPowerSet(pool, 0n), []);
  assert.deepStrictEqual(nthPowerSet(pool, 2n ** 100n - 1n), pool);
  assert.equal(nthPowerSet(pool, 2n ** 100n), undefined);
  assert.deepStrictEqual(nthPowerSet(pool, 1n), [0]);
  for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, undefined, "1", null]) {
    assert.equal(nthPowerSet([1, 2], bad as number), undefined);
  }
  assert.deepStrictEqual(nthPowerSet([], 0), []);
  assert.equal(nthPowerSet([], 1), undefined);
});
