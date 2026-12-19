import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Regression: docs kept naming `@johnhenry/iteration/combinatorics` and the
// `*Async` combinatorics functions long after both left this package.

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const exportKeys = new Set(Object.keys(pkg.exports));

function markdownFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...markdownFiles(p));
    else if (name.endsWith(".md")) out.push(p);
  }
  return out;
}

const files = [join(root, "readme.md"), ...markdownFiles(join(root, "docs"))];

test("every @johnhenry/iteration/<subpath> named in the docs is a package.json export", () => {
  const bad: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/@johnhenry\/iteration\/([A-Za-z0-9_./-]+)/g)) {
      // `node_modules/@johnhenry/iteration/dist/...` is a file path, not a subpath import.
      if (m[1].startsWith("dist/")) continue;
      const sub = `./${m[1].replace(/[./]+$/, "")}`;
      if (!exportKeys.has(sub)) bad.push(`${file.slice(root.length + 1)}: ${m[0]}`);
    }
  }
  assert.deepStrictEqual(bad, []);
});

test("docs do not name the removed combinatorics Async functions", () => {
  const bad: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const name of ["productAsync", "permutationsAsync", "combinationsAsync"]) {
      if (text.includes(name)) bad.push(`${file.slice(root.length + 1)}: ${name}`);
    }
  }
  assert.deepStrictEqual(bad, []);
});
