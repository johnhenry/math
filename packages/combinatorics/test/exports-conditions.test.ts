// Every `exports` entry must carry both an `import` and a `default` condition pointing at the same
// file: without `default` (or `require`), `require("<pkg>")` throws ERR_PACKAGE_PATH_NOT_EXPORTED even
// though Node >= 22.12 can require() synchronous ESM. A new subpath that forgets it fails here.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

test("every exports entry has `import` and a matching `default` condition (after `types` and `import`)", () => {
  const entries = Object.entries(pkg.exports as Record<string, unknown>);
  assert.ok(entries.length > 0);
  for (const [key, value] of entries) {
    if (key === "./package.json") continue;
    const entry = value as Record<string, string>;
    assert.strictEqual(typeof entry.import, "string", `${key} has an "import" condition`);
    assert.strictEqual(entry.default, entry.import, `${key}: "default" must point at the same file as "import"`);
    assert.deepStrictEqual(Object.keys(entry), ["types", "import", "default"], `${key}: condition order`);
  }
});
