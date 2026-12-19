// Compile-time assertions: `npm run typecheck` fails if any of these stop holding.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cartesianPower,
  combinations,
  type combinationsCount,
  type combinationsWithReplacementCount,
  diagonalProduct,
  distinctCombinations,
  distinctPermutations,
  distinctPermutationsCount,
  nthCombination,
  nthCombinationWithReplacement,
  nthPermutation,
  nthProduct,
  permutations,
  permutationsCount,
  powerSet,
  type powerSetCount,
  product,
  type productCount,
} from "../src/index.ts";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
function assertType<_T extends true>() {}

test("product is typed as a tuple generator", () => {
  const a = product([1, 2], ["a"]);
  assertType<Equal<typeof a, Generator<[number, string]>>>();
  const b = product([1], ["a"], [true]);
  assertType<Equal<typeof b, Generator<[number, string, boolean]>>>();
  const c = product();
  assertType<Equal<typeof c, Generator<[]>>>();
  const d = product(new Set(["x"]));
  assertType<Equal<typeof d, Generator<[string]>>>();
  // @ts-expect-error an input must be iterable
  product([1], 5);
  assert.ok(true);
});

test("other generators yield arrays of the element type", () => {
  const p = permutations([1, 2]);
  assertType<Equal<typeof p, Generator<number[]>>>();
  const c = combinations("ab", 1);
  assertType<Equal<typeof c, Generator<string[]>>>();
  const w = cartesianPower([true], 2);
  assertType<Equal<typeof w, Generator<boolean[]>>>();
  assert.ok(true);
});

test("permutations accepts the documented null r", () => {
  const a = permutations([1, 2], null);
  assertType<Equal<typeof a, Generator<number[]>>>();
  const b = permutations([1, 2], undefined);
  assertType<Equal<typeof b, Generator<number[]>>>();
  assert.deepStrictEqual([...permutations([1, 2], null)].length, 2);
});

test("diagonalProduct is typed as a tuple generator", () => {
  const a = diagonalProduct([1, 2], ["a"]);
  assertType<Equal<typeof a, Generator<[number, string]>>>();
  const b = diagonalProduct();
  assertType<Equal<typeof b, Generator<[]>>>();
  const c = diagonalProduct(new Set([true]), "ab");
  assertType<Equal<typeof c, Generator<[boolean, string]>>>();
  // @ts-expect-error an input must be iterable
  diagonalProduct([1], 5);
  assert.ok(true);
});

test("count and nth functions are typed", () => {
  const n = nthProduct([[1, 2], ["a"]], 0);
  assertType<Equal<typeof n, [number, string] | undefined>>();
  const z = nthProduct([], 0);
  assertType<Equal<typeof z, [] | undefined>>();
  const p = nthPermutation("abc", 1);
  assertType<Equal<typeof p, string[] | undefined>>();
  const c = nthCombination([1, 2], 0n, 1);
  assertType<Equal<typeof c, number[] | undefined>>();
  const w = nthCombinationWithReplacement([true], 0, 2);
  assertType<Equal<typeof w, boolean[] | undefined>>();
  const ps = powerSet([1]);
  assertType<Equal<typeof ps, Generator<number[]>>>();
  const dp = distinctPermutations(["a"]);
  assertType<Equal<typeof dp, Generator<string[]>>>();
  const dc = distinctCombinations([1], 1);
  assertType<Equal<typeof dc, Generator<number[]>>>();
  assertType<Equal<ReturnType<typeof productCount>, bigint>>();
  assertType<Equal<ReturnType<typeof permutationsCount>, bigint>>();
  assertType<Equal<ReturnType<typeof combinationsCount>, bigint>>();
  assertType<Equal<ReturnType<typeof combinationsWithReplacementCount>, bigint>>();
  assertType<Equal<ReturnType<typeof powerSetCount>, bigint>>();
  assertType<Equal<ReturnType<typeof distinctPermutationsCount>, bigint>>();
  assert.throws(
    // @ts-expect-error an input must be iterable
    () => nthProduct([[1], 5], 0),
    TypeError,
  );
});

test("permutations counts and random access accept the documented null r", () => {
  assertType<Equal<ReturnType<typeof permutationsCount>, bigint>>();
  assert.strictEqual(permutationsCount(3, null), 6n);
  assert.deepStrictEqual(nthPermutation([1, 2, 3], 0, null), [1, 2, 3]);
  assert.strictEqual(distinctPermutationsCount([1, 1, 2], null), 3n);
  assert.strictEqual([...distinctPermutations([1, 1, 2], null)].length, 3);
});
