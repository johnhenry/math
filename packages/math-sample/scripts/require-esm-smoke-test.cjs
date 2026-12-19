// require(esm) smoke test for the built package. Loads the entry and every `exports` subpath BY NAME,
// so Node resolves the `exports` map the way a consumer's `require()` does (a require by path would skip
// it and miss a missing "default" condition). Self-reference works because this file lives in the package.
// Usage: npm run build && node scripts/require-esm-smoke-test.cjs
const assert = require("node:assert");
const pkg = require("../package.json");

for (const key of Object.keys(pkg.exports)) {
  const id = key === "." ? pkg.name : `${pkg.name}/${key.slice(2)}`;
  const mod = require(id);
  assert.ok(Object.keys(mod).length > 0, `${id} must be require()-able and export something`);
}
assert.strictEqual(typeof require(pkg.name).sampleAdaptive, "function", "sampleAdaptive must be require()-able");
console.log(`require(esm) smoke test passed: entry and ${Object.keys(pkg.exports).length - 1} subpath(s) load via require()`);
