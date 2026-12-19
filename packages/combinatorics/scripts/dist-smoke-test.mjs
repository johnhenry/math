#!/usr/bin/env node
// Smoke test for the built package: imports the entry and EVERY `exports`
// subpath from dist/ the way a consumer would (through the package name), checks
// that each resolves to functions, that the entry re-exports every subpath
// export, and runs a few real calls. Run via `npm run test:build`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const index = await import(pkg.name);

const subpaths = Object.keys(pkg.exports).filter((key) => key !== ".");
assert.ok(subpaths.length > 0, "the exports map lists subpaths");
for (const key of subpaths) {
  const mod = await import(`${pkg.name}/${key.slice(2)}`);
  const names = Object.keys(mod);
  assert.ok(names.length > 0, `${key} exports something`);
  for (const name of names) {
    assert.strictEqual(typeof mod[name], "function", `${key}: ${name} is a function`);
    assert.strictEqual(index[name], mod[name], `${key}: ${name} is re-exported by the entry`);
  }
}

const { product, permutations, combinations, combinationsWithReplacement, cartesianPower } = index;
assert.deepStrictEqual([...product([1, 2], ["a"])], [[1, "a"], [2, "a"]]);
assert.strictEqual([...permutations([1, 2, 3])].length, 6);
assert.strictEqual([...combinations([1, 2, 3, 4], 2)].length, 6);
assert.strictEqual([...combinationsWithReplacement([1, 2], 3)].length, 4);
assert.deepStrictEqual([...cartesianPower([0, 1], 2)].length, 4);
assert.deepStrictEqual([...combinations([1, 2, 3], -1)], [], "invalid r yields nothing");

console.log(`dist smoke test passed: entry and ${subpaths.length} subpaths import and compute correctly`);
