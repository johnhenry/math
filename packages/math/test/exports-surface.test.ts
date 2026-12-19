// The enumerating generators moved to @johnhenry/combinatorics and were removed from this package
// in 0.4.0. The counting functions stay. This pins both halves of that split.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as math from "../src/index.ts";

const REMOVED = ["product", "permutations", "combinations", "combinationsWithReplacement"] as const;
const COUNTING = [
  "factorial",
  "binomial",
  "permutationsCount",
  "multinomial",
  "catalan",
  "stirlingSecond",
  "stirlingFirstUnsigned",
  "bell",
  "partitionCount",
  "derangements",
] as const;

test("the combinatorics generators are no longer exported from the package", () => {
  for (const name of REMOVED) assert.ok(!(name in math), `${name} must not be a top-level export`);
});

test("the Combinatorics class no longer has the generator statics", () => {
  for (const name of REMOVED) assert.ok(!(name in math.Combinatorics), `Combinatorics.${name} must be gone`);
});

test("the counting functions stay on Combinatorics", () => {
  for (const name of COUNTING) {
    assert.strictEqual(typeof (math.Combinatorics as unknown as Record<string, unknown>)[name], "function", name);
  }
  assert.strictEqual(math.Combinatorics.permutationsCount(5, 2), 20n);
  assert.strictEqual(math.Combinatorics.binomial(5, 2), 10n);
});

test("GroupTheory.symmetricGroup still works without the generators", () => {
  assert.strictEqual(math.GroupTheory.symmetricGroup(3).length, 6);
});
