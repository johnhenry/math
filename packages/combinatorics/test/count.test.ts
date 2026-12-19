import assert from "node:assert/strict";
import { test } from "node:test";
import { Combinatorics } from "@johnhenry/math";
import {
  combinations,
  combinationsCount,
  combinationsWithReplacement,
  combinationsWithReplacementCount,
  permutations,
  permutationsCount,
  powerSet,
  powerSetCount,
  product,
  productCount,
} from "../src/index.ts";
import { BAD_ARGS } from "./helpers.ts";

const len = (it: Iterable<unknown>) => BigInt([...it].length);
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

test("counts equal enumerated length and the math package, n <= 7", () => {
  for (let n = 0; n <= 7; n++) {
    const pool = range(n);
    for (let r = 0; r <= 8; r++) {
      assert.equal(permutationsCount(n, r), len(permutations(pool, r)), `P(${n},${r})`);
      assert.equal(permutationsCount(n, r), Combinatorics.permutationsCount(n, r));
      assert.equal(combinationsCount(n, r), len(combinations(pool, r)), `C(${n},${r})`);
      assert.equal(combinationsCount(n, r), Combinatorics.binomial(n, r));
      if (n + r <= 9) {
        assert.equal(
          combinationsWithReplacementCount(n, r),
          len(combinationsWithReplacement(pool, r)),
          `CWR(${n},${r})`,
        );
        if (n > 0) assert.equal(combinationsWithReplacementCount(n, r), Combinatorics.binomial(n + r - 1, r));
      }
    }
    assert.equal(permutationsCount(n), len(permutations(pool)));
    assert.equal(permutationsCount(n), Combinatorics.factorial(n));
    assert.equal(powerSetCount(n), len(powerSet(pool)));
  }
});

test("productCount matches the enumerator", () => {
  assert.equal(productCount(), 1n);
  assert.equal(productCount(0), 0n);
  assert.equal(productCount(3, 0, 2), 0n);
  assert.equal(productCount(2, 3, 4), len(product(range(2), range(3), range(4))));
  assert.equal(productCount(2n, 3), 6n);
});

test("counts are exact beyond 2^53", () => {
  assert.equal(permutationsCount(25), Combinatorics.factorial(25));
  assert.equal(permutationsCount(25n, 3), 25n * 24n * 23n);
  assert.equal(productCount(...new Array(40).fill(10)), 10n ** 40n);
  assert.equal(powerSetCount(100), 2n ** 100n);
  assert.equal(powerSetCount(100n), 2n ** 100n);
  assert.equal(combinationsCount(100, 50), 100891344545564193334812497256n);
  assert.equal(combinationsCount(100n, 50), 100891344545564193334812497256n);
  assert.equal(combinationsWithReplacementCount(100, 50), Combinatorics.binomial(149, 50));
});

test("invalid arguments count 0n, never throw or hang", () => {
  for (const [label, bad] of BAD_ARGS) {
    if (label !== "null") assert.equal(permutationsCount(3, bad as number), 0n, `permutationsCount r=${label}`);
    assert.equal(combinationsCount(3, bad as number), 0n, `combinationsCount r=${label}`);
    assert.equal(combinationsWithReplacementCount(3, bad as number), 0n, `cwr r=${label}`);
    if (label !== "2n") {
      assert.equal(permutationsCount(bad as number), 0n, `permutationsCount n=${label}`);
      assert.equal(combinationsCount(bad as number, 1), 0n, `combinationsCount n=${label}`);
      assert.equal(powerSetCount(bad as number), 0n, `powerSetCount n=${label}`);
    }
  }
  assert.equal(combinationsCount(3, undefined as unknown as number), 0n);
  assert.equal(combinationsWithReplacementCount(3, undefined as unknown as number), 0n);
  assert.equal(permutationsCount(3, undefined), 6n);
  assert.equal(permutationsCount(3, null as unknown as undefined), 6n);
  assert.equal(permutationsCount(3, -0), 1n);
  assert.equal(combinationsCount(3, -0), 1n);
  assert.equal(productCount(2, -1), 0n);
  assert.equal(productCount(2, 1.5), 0n);
  assert.equal(productCount(2, Number.NaN), 0n);
  assert.equal(productCount(2, Number.POSITIVE_INFINITY), 0n);
  assert.equal(productCount(2, "3" as unknown as number), 0n);
  assert.equal(permutationsCount(-1), 0n);
  assert.equal(combinationsCount(-1, 0), 0n);
});

test("empty and boundary cases", () => {
  assert.equal(permutationsCount(0), 1n);
  assert.equal(permutationsCount(0, 0), 1n);
  assert.equal(combinationsCount(0, 0), 1n);
  assert.equal(combinationsWithReplacementCount(0, 0), 1n);
  assert.equal(combinationsWithReplacementCount(0, 2), 0n);
  assert.equal(combinationsWithReplacementCount(2, 3), 4n);
  assert.equal(powerSetCount(0), 1n);
});
