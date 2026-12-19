// require(esm) smoke test for the built package. Loads it BY NAME, so Node resolves the `exports`
// map the way a consumer's `require("@johnhenry/math")` does (a require by path would skip it and miss a
// missing "default" condition). Self-reference works because this file lives in the package.
// Also checks there is one module instance: require() and import() must return the same classes.
// Usage: npm run build && node scripts/require-esm-smoke-test.cjs
const assert = require("node:assert");

const m = require("@johnhenry/math");
assert.strictEqual(typeof m.ComplexNumber, "function", "ComplexNumber must be require()-able");
assert.strictEqual(typeof m.Structure, "function", "Structure must be require()-able");

import("@johnhenry/math").then((esm) => {
  assert.strictEqual(esm.ComplexNumber, m.ComplexNumber, "require() and import() share one ComplexNumber");
  console.log("require(esm) smoke test passed: @johnhenry/math loads by name via require()");
});
