// Compile-time assertions: `npm run typecheck` fails if any of these stop holding.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dependentProduct, product } from "../src/index.ts";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
function assertType<_T extends true>() {}

test("dependentProduct gives precise tuples for 1..6 dimensions", () => {
  const d1 = dependentProduct([1]);
  assertType<Equal<typeof d1, Generator<[number]>>>();
  const d2 = dependentProduct([1], (a) => {
    assertType<Equal<typeof a, number>>();
    return ["x"];
  });
  assertType<Equal<typeof d2, Generator<[number, string]>>>();
  const d3 = dependentProduct(
    [1],
    (a) => [String(a)],
    (a, b) => {
      assertType<Equal<typeof a, number>>();
      assertType<Equal<typeof b, string>>();
      return [true];
    },
  );
  assertType<Equal<typeof d3, Generator<[number, string, boolean]>>>();
  const d6 = dependentProduct(
    [1],
    (a) => [`${a}`],
    (_a, b) => [b.length > 0],
    (_a, _b, c) => [c ? 1n : 0n],
    (_a, _b, _c, d) => [Symbol(String(d))],
    (_a, _b, _c, _d, e) => [{ e }],
  );
  assertType<Equal<typeof d6, Generator<[number, string, boolean, bigint, symbol, { e: symbol }]>>>();
  const lazy = dependentProduct(new Set(["s"]), function* (s) {
    yield s.length;
  });
  assertType<Equal<typeof lazy, Generator<[string, number]>>>();
  assert.ok(true);
});

test("dependentProduct with more than six dimensions falls back to unknown[]", () => {
  const one = () => [1];
  const d7 = dependentProduct([1], one, one, one, one, one, one);
  assertType<Equal<typeof d7, Generator<unknown[]>>>();
  assert.ok(true);
});

test("product keeps its tuple typing", () => {
  const p = product([1], ["a"]);
  assertType<Equal<typeof p, Generator<[number, string]>>>();
  assert.ok(true);
});
