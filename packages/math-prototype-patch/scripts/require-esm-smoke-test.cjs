// require(esm) smoke test for the built package. Loads the entry and the ./global subpath BY NAME, so
// Node resolves the `exports` map the way a consumer's `require()` does. Self-reference works because
// this file lives in the package. Also guards the dual-package hazard: require() and import() of
// @johnhenry/math must give the same module instance (same ComplexNumber class), including as seen
// by the patch package's own dependency on it.
// Usage: npm run build && node scripts/require-esm-smoke-test.cjs
const assert = require("node:assert");
const pkg = require("../package.json");

const patch = require(pkg.name);
assert.strictEqual(typeof patch.patchNumberPrototype, "function", "patchNumberPrototype must be require()-able");
assert.ok(require(`${pkg.name}/global`), "./global must be require()-able");

const math = require("@johnhenry/math");
import("@johnhenry/math").then(async (esm) => {
  assert.strictEqual(esm.ComplexNumber, math.ComplexNumber, "require() and import() share one ComplexNumber");
  const viaPatchImport = await import(pkg.name);
  assert.strictEqual(viaPatchImport.patchNumberPrototype, patch.patchNumberPrototype, "one patch module instance");
  console.log("require(esm) smoke test passed: entry and ./global load via require(); one @johnhenry/math instance");
});
