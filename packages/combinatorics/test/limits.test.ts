import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import {
  cartesianPower,
  combinations,
  combinationsWithReplacement,
  combinationsWithReplacementCount,
  permutations,
  permutationsWithReplacement,
  product,
} from "../src/index.ts";
import { takeN } from "./helpers.ts";

const MAX_TUPLE = 2 ** 32 - 1;

// ---- N1: valid but huge r -------------------------------------------------

test("an r beyond the array-length limit yields nothing: no throw, no time", () => {
  const started = performance.now();
  for (const r of [2 ** 32, 2 ** 40, Number.MAX_SAFE_INTEGER]) {
    assert.deepStrictEqual(takeN(combinationsWithReplacement([1], r), 5), []);
    assert.deepStrictEqual(takeN(combinationsWithReplacement([], r), 5), []);
    assert.deepStrictEqual(takeN(combinations([1], r), 5), []);
    assert.deepStrictEqual(takeN(permutations([1], r), 5), []);
    assert.deepStrictEqual(takeN(cartesianPower([1], r), 5), []);
    assert.deepStrictEqual(takeN(cartesianPower([], r), 5), []);
  }
  assert.ok(performance.now() - started < 2000, "huge r must be answered immediately");
});

test("an empty pool with r > 0 is answered immediately, whatever r is", () => {
  const started = performance.now();
  for (const r of [1, 1e8, MAX_TUPLE]) {
    assert.deepStrictEqual(takeN(cartesianPower([], r), 5), []);
    assert.deepStrictEqual(takeN(permutationsWithReplacement([], r), 5), []);
    assert.deepStrictEqual(takeN(combinationsWithReplacement([], r), 5), []);
  }
  assert.ok(performance.now() - started < 2000);
  assert.deepStrictEqual(takeN(cartesianPower([], 0), 5), [[]], "r = 0 is still one empty tuple");
});

// ---- N3: one iterable check ------------------------------------------------

const NOT_ITERABLE: Array<[string, unknown]> = [
  ["5", 5],
  ["{ length: 2 }", { length: 2 }],
  ["{}", {}],
  ["null", null],
  ["undefined", undefined],
  ["true", true],
];

for (const [label, bad] of NOT_ITERABLE) {
  test(`a non-iterable input (${label}) throws a TypeError everywhere`, () => {
    assert.throws(() => takeN(permutations(bad as never, 1), 5), TypeError);
    assert.throws(() => takeN(combinations(bad as never, 1), 5), TypeError);
    assert.throws(() => takeN(combinationsWithReplacement(bad as never, 1), 5), TypeError);
    assert.throws(() => takeN(cartesianPower(bad as never, 1), 5), TypeError);
    assert.throws(() => takeN(product(bad as never), 5), TypeError);
    assert.throws(() => takeN(product([1], bad as never), 5), TypeError);
    assert.throws(() => takeN(product([1], [2], bad as never), 5), TypeError);
  });
}

test("a non-iterable later input is rejected before any earlier input is drained", () => {
  let pulled = 0;
  function* source() {
    pulled++;
    yield 1;
  }
  assert.throws(() => takeN(product(source(), 5 as never), 5), TypeError);
  assert.strictEqual(pulled, 0);
});

test("strings, sets and generators stay valid iterables", () => {
  assert.strictEqual(takeN(combinations("abc", 2), 10).length, 3);
  assert.strictEqual(takeN(permutations(new Set([1, 2])), 10).length, 2);
  assert.strictEqual(takeN(product("ab", new Set([1])), 10).length, 2);
});

test("an r too long to build safely yields nothing instead of running out of memory", () => {
  for (const r of [2 ** 24 + 1, 2 ** 32 - 1]) {
    // In a child process with a small heap: before the limit this was a fatal, uncatchable crash.
    const script = `
      const m = await import(${JSON.stringify(new URL("../src/index.ts", import.meta.url).href)});
      const out = [
        m.cartesianPower([1, 2], ${r}).next().done,
        m.cartesianPower([1], ${r}).next().done,
        m.combinationsWithReplacement([1, 2], ${r}).next().done,
        m.nthCombinationWithReplacement([1, 2], 0, ${r}) === undefined,
      ];
      console.log(out.join(","));
    `;
    const out = execFileSync(
      process.execPath,
      ["--max-old-space-size=64", "--experimental-strip-types", "--input-type=module", "-e", script],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    assert.strictEqual(out.trim(), "true,true,true,true", `r = ${r}`);
  }
  assert.strictEqual(combinationsWithReplacementCount(2, 2 ** 24 + 1), BigInt(2 ** 24 + 2), "counts are not limited");
});
