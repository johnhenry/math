import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { cartesianPower, permutationsWithReplacement, product } from "../src/index.ts";
import { BAD_ARGS, BOUND, oneShot, refProduct, takeN } from "./helpers.ts";

function* gen<T>(items: T[]): Generator<T> {
  yield* items;
}

test("product: order is last input fastest", () => {
  assert.deepStrictEqual(
    [...product([1, 2], ["a", "b"])],
    [
      [1, "a"],
      [1, "b"],
      [2, "a"],
      [2, "b"],
    ],
  );
});

test("product: input matrix", () => {
  assert.deepStrictEqual([...product()], [[]], "zero arity yields one empty tuple");
  assert.deepStrictEqual([...product([])], [], "single empty input");
  assert.deepStrictEqual([...product([1, 2], [])], [], "any empty input");
  assert.deepStrictEqual([...product([], [1, 2])], []);
  assert.deepStrictEqual([...product([7])], [[7]], "single input, single item");
  assert.deepStrictEqual([...product([1, 2, 3])], [[1], [2], [3]]);
  assert.deepStrictEqual(
    [...product(gen([1, 2]), gen(["x"]))],
    [
      [1, "x"],
      [2, "x"],
    ],
  );
  assert.deepStrictEqual(
    [...product(new Set([1, 2]), "ab")],
    [
      [1, "a"],
      [1, "b"],
      [2, "a"],
      [2, "b"],
    ],
  );
});

test("product: the same one-shot generator twice equals the same array twice", () => {
  const arr = [1, 2, 3];
  const g = gen(arr);
  assert.deepStrictEqual([...product(g, g)], [...product(arr, arr)]);
  const it = oneShot(arr);
  assert.deepStrictEqual([...product(it.iterable, it.iterable, it.iterable)], [...product(arr, arr, arr)]);
  assert.equal(it.pulled(), 3, "buffered once, not once per argument");
  assert.deepStrictEqual([...product(arr, arr)], refProduct([arr, arr]), "same array twice");
});

test("product: distinct one-shot iterators are still independent", () => {
  const a = gen([1, 2]);
  const b = gen([3, 4]);
  assert.deepStrictEqual(
    [...product(a, b)],
    refProduct([
      [1, 2],
      [3, 4],
    ]),
  );
});

test("product: later inputs are buffered before the first yield; the first input is lazy", () => {
  const a = oneShot([1, 2]);
  const b = oneShot([3, 4]);
  const g = product(a.iterable, b.iterable);
  assert.equal(a.pulled(), 0, "nothing runs until the first next()");
  assert.equal(b.pulled(), 0);
  g.next();
  assert.equal(a.pulled(), 1, "the first input is pulled one element at a time");
  assert.equal(b.pulled(), 2, "later inputs are drained");
});

test("product: a throwing input propagates and nothing is yielded", () => {
  function* boom(): Generator<number> {
    yield 1;
    throw new Error("boom");
  }
  const g = product([1, 2], boom());
  assert.throws(() => g.next(), /boom/);
  assert.deepStrictEqual(g.next(), { value: undefined, done: true });
});

test("product: yields a fresh tuple each time", () => {
  const seen = [...product([1, 2], [3, 4])];
  const tuples = new Set(seen);
  assert.equal(tuples.size, 4);
  const g = product([1, 2], [3]);
  const first = g.next().value as number[];
  first[0] = 99;
  first.push(100);
  assert.deepStrictEqual(g.next().value, [2, 3]);
  const h = product([1, 2]);
  const x = h.next().value as number[];
  x.length = 0;
  assert.deepStrictEqual(h.next().value, [2]);
});

test("product: large arity does not recurse", () => {
  const pools = Array.from({ length: 20000 }, () => [0]);
  const out = [...product(...pools)];
  assert.equal(out.length, 1);
  assert.equal(out[0].length, 20000);
});

test("product: matches an eager nested-loops reference", () => {
  fc.assert(
    fc.property(fc.array(fc.array(fc.integer({ min: 0, max: 3 }), { maxLength: 4 }), { maxLength: 4 }), (pools) => {
      assert.deepStrictEqual([...product(...pools)], refProduct(pools));
    }),
  );
});

test("product: count is the product of the sizes", () => {
  fc.assert(
    fc.property(fc.array(fc.array(fc.nat(5), { maxLength: 5 }), { maxLength: 4 }), (pools) => {
      const expected = pools.reduce((n, p) => n * p.length, 1);
      assert.equal([...product(...pools)].length, expected);
    }),
  );
});

test("cartesianPower: n matrix", () => {
  assert.deepStrictEqual([...cartesianPower([1, 2], 0)], [[]], "n=0 yields one empty tuple");
  assert.deepStrictEqual([...cartesianPower([], 0)], [[]]);
  assert.deepStrictEqual([...cartesianPower([], 2)], []);
  assert.deepStrictEqual([...cartesianPower([1, 2], -0)], [[]]);
  assert.deepStrictEqual([...cartesianPower([1, 2], 1)], [[1], [2]]);
  assert.deepStrictEqual(
    [...cartesianPower([1, 2], 2)],
    [
      [1, 1],
      [1, 2],
      [2, 1],
      [2, 2],
    ],
  );
  for (const [label, bad] of BAD_ARGS) {
    assert.deepStrictEqual(takeN(cartesianPower([1, 2], bad as number), BOUND), [], `n=${label}`);
  }
  assert.deepStrictEqual(takeN(cartesianPower([1, 2], undefined as unknown as number), BOUND), [], "n=undefined");
});

test("cartesianPower: one-shot input and equivalence with product", () => {
  assert.deepStrictEqual([...cartesianPower(gen([1, 2, 3]), 3)], [...product([1, 2, 3], [1, 2, 3], [1, 2, 3])]);
  fc.assert(
    fc.property(fc.array(fc.nat(3), { maxLength: 4 }), fc.nat(4), (pool, n) => {
      assert.deepStrictEqual([...cartesianPower(pool, n)], refProduct(Array.from({ length: n }, () => pool)));
    }),
  );
});

test("permutationsWithReplacement is the documented alias", () => {
  assert.equal(permutationsWithReplacement, cartesianPower);
});
