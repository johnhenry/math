import assert from "node:assert/strict";
import { test } from "node:test";
import { Combinatorics } from "@johnhenry/math";
import fc from "fast-check";
import { permutations } from "../src/index.ts";
import { BAD_ARGS, BOUND, oneShot, refPermutations, takeN } from "./helpers.ts";

function* gen<T>(items: T[]): Generator<T> {
  yield* items;
}

test("permutations: CPython order", () => {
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
  );
  assert.deepStrictEqual(
    [...permutations("ABC", 2)].map((t) => t.join("")),
    ["AB", "AC", "BA", "BC", "CA", "CB"],
  );
});

test("permutations: r argument matrix yields nothing, under a bound", () => {
  for (const [label, bad] of BAD_ARGS.filter(([l]) => l !== "null")) {
    assert.deepStrictEqual(takeN(permutations([1, 2, 3], bad as number), BOUND), [], `r=${label}`);
  }
});

test("permutations: undefined and null mean full length; 0 and -0 mean one empty tuple", () => {
  assert.equal([...permutations([1, 2, 3], undefined)].length, 6);
  assert.equal([...permutations([1, 2, 3], null as unknown as number)].length, 6);
  assert.deepStrictEqual([...permutations([1, 2, 3], 0)], [[]]);
  assert.deepStrictEqual([...permutations([1, 2, 3], -0)], [[]]);
  assert.deepStrictEqual([...permutations([], 0)], [[]]);
  assert.deepStrictEqual([...permutations([])], [[]]);
});

test("permutations: r greater than n is empty", () => {
  assert.deepStrictEqual([...permutations([1, 2], 3)], []);
  assert.deepStrictEqual([...permutations([], 1)], []);
});

test("permutations: input matrix", () => {
  assert.deepStrictEqual([...permutations([7])], [[7]]);
  assert.deepStrictEqual(
    [...permutations(gen([1, 2]))],
    [
      [1, 2],
      [2, 1],
    ],
  );
  assert.deepStrictEqual([...permutations(new Set([1, 2]), 1)], [[1], [2]]);
  const it = oneShot([1, 2, 3]);
  const g = permutations(it.iterable, 2);
  assert.equal(it.pulled(), 0);
  g.next();
  assert.equal(it.pulled(), 3, "input fully buffered before the first yield");
});

test("permutations: a throwing input propagates and yields nothing", () => {
  function* boom(): Generator<number> {
    yield 1;
    throw new Error("boom");
  }
  const g = permutations(boom());
  assert.throws(() => g.next(), /boom/);
  assert.equal(g.next().done, true);
});

test("permutations: fresh tuple per yield", () => {
  const g = permutations([1, 2, 3], 2);
  const first = g.next().value as number[];
  first[0] = 99;
  first.length = 0;
  assert.deepStrictEqual(g.next().value, [1, 3]);
});

test("permutations: matches nested-loops reference (exact order) and the counting function", () => {
  fc.assert(
    fc.property(fc.array(fc.integer({ min: 0, max: 9 }), { maxLength: 7 }), fc.nat(8), (pool, r) => {
      const got = [...permutations(pool, r)];
      assert.deepStrictEqual(got, r > pool.length ? [] : refPermutations(pool, r));
      assert.equal(BigInt(got.length), Combinatorics.permutationsCount(pool.length, r));
    }),
  );
  for (let n = 0; n <= 6; n++) {
    const pool = Array.from({ length: n }, (_, i) => i);
    assert.equal(BigInt([...permutations(pool)].length), Combinatorics.factorial(n));
  }
});

test("permutations: no duplicate tuples over distinct items", () => {
  const out = [...permutations([1, 2, 3, 4, 5], 3)].map((t) => t.join(","));
  assert.equal(new Set(out).size, out.length);
});
