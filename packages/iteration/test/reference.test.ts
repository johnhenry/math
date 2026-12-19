// docs/reference.md is generated from the JSDoc by scripts/generate-reference.mjs (`npm run docs`).
// These tests keep it from going stale: every export of the package index must have an entry, and the
// committed file must be what the generator writes now.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
// @ts-expect-error: a plain .mjs script with no declaration file
import { generate, referencePath } from "../scripts/generate-reference.mjs";
import * as index from "../src/index.ts";

const reference = readFileSync(referencePath, "utf8");

/** Exports that are deliberately not documented, with the reason. Keep this empty if you can. */
const NOT_DOCUMENTED: Record<string, string> = {};

const exported = (): string[] => {
  const names: string[] = [];
  for (const [name, value] of Object.entries(index)) {
    names.push(name);
    // the namespace re-exports (`transducers`, `channelDecorators`) document each member too
    if (value && typeof value === "object" && Object.prototype.toString.call(value) === "[object Module]") {
      for (const member of Object.keys(value)) names.push(`${name}.${member}`);
    }
  }
  return names;
};

test("reference.md has an entry for every export of the package index", () => {
  const headings = new Set([...reference.matchAll(/^### \w+ (\S+)$/gm)].map((m) => m[1]));
  const missing = exported().filter((name) => !headings.has(name) && !(name in NOT_DOCUMENTED));
  assert.deepEqual(missing, [], "run `npm run docs` in packages/iteration, or document the export");
});

test("reference.md documents only things the index still exports", () => {
  const names = new Set(exported());
  const stale = [...reference.matchAll(/^### \w+ (\S+)$/gm)]
    .map((m) => m[1])
    .filter((name) => !names.has(name) && !isTypeOnly(name));
  assert.deepEqual(stale, []);
});

// interfaces and type aliases have no runtime value, so they are not in Object.keys(index)
function isTypeOnly(name: string): boolean {
  const heading = new RegExp(`^### (interface|type) ${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m");
  return heading.test(reference);
}

test("the exclusion list names real exports", () => {
  for (const name of Object.keys(NOT_DOCUMENTED)) assert.ok(exported().includes(name), `${name} is not exported`);
});

test("reference.md is up to date with the JSDoc (run `npm run docs` after changing it)", () => {
  // not assert.equal: on a mismatch that would print both whole files
  assert.ok(
    generate() === reference,
    "docs/reference.md differs from the generated output: run `npm run docs` in packages/iteration and commit it",
  );
});

test("reference.md does not depend on where the repository is checked out", () => {
  // a namespace re-export used to print the absolute path of the machine that generated the file
  assert.doesNotMatch(
    reference,
    /\/home\/|\/Users\/|\/tmp\/|\/private\/|[A-Za-z]:\\|worktrees/,
    "reference.md contains an absolute or machine-specific path",
  );
});
