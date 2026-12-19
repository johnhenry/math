#!/usr/bin/env node
// Regression guard for this package's CJS/ESM interop story: rather than
// shipping a separate CJS build (see docs/discussion/python-itertools.md /
// readme.md's "CommonJS / require()" section for the rationale), this
// package relies on Node's native `require(esm)` support (stable/unflagged
// since Node 22.12; the `engines.node` floor in package.json is now >=26). A
// future accidental top-level `await` or `import.meta` usage anywhere in
// the module graph would silently break plain `require()` for CJS
// consumers without touching any `import`-based test, so this script
// exercises `require()` against the compiled dist/ output and fails
// loudly if it breaks.
//
// Usage: npm run build && node scripts/require-esm-smoke-test.cjs

const assert = require("node:assert");

// Load it the way a consumer's `require("@johnhenry/iteration")` does: through the package's own name,
// so Node resolves the `exports` map (a require of dist/index.js by path would skip it and miss a
// missing "require"/"default" condition). Self-reference works because this file lives in the package.
const m = require("@johnhenry/iteration");
const tee = require("@johnhenry/iteration/tee");
assert.strictEqual(typeof tee.teeSync, "function", "the ./tee subpath must be require()-able");

assert.strictEqual(typeof m.countSync, "function", "countSync must be require()-able");
assert.strictEqual(typeof m.someAsync, "function", "someAsync must be require()-able");
assert.deepStrictEqual([...m.countSync(0, 3)], [0, 1, 2, 3], "countSync must work as a generator under require()");

console.log("require(esm) smoke test passed");
