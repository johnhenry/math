// Every publishable workspace package must ship a license file and a README in its npm tarball.
// `npm pack --dry-run --json` lists what would be published without writing anything.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../", import.meta.url);
const packagesDir = new URL("packages/", root);

const publishable = readdirSync(packagesDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => ({ dir: new URL(`${d.name}/`, packagesDir), name: d.name }))
  .filter(({ dir }) => {
    try {
      return JSON.parse(readFileSync(new URL("package.json", dir), "utf8")).private !== true;
    } catch {
      return false;
    }
  });

test("there are publishable packages to check", () => {
  assert.ok(publishable.length >= 4, `found ${publishable.map((p) => p.name).join(", ")}`);
});

for (const { dir, name } of publishable) {
  test(`${name}: the tarball contains a license file (MIT text) and a README`, () => {
    const out = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const files = JSON.parse(out)[0].files.map((f) => f.path);
    const license = files.filter((p) => /^(.*[-_.])?licen[cs]e(\.[a-z]+)?$/i.test(p));
    assert.ok(license.length > 0, `${name}: no license file in the tarball (files: ${files.slice(0, 8).join(", ")} ...)`);
    assert.ok(
      files.some((p) => /^readme(\.md)?$/i.test(p)),
      `${name}: no README in the tarball`,
    );
    // The shipped file is the MIT text that package.json declares (iteration keeps its older copyright line, so no byte comparison).
    const shipped = readFileSync(new URL(license[0], dir), "utf8");
    assert.match(shipped, /Permission is hereby granted, free of charge/, `${name}: ${license[0]} is not the MIT text`);
    assert.match(shipped, /Copyright \(c\)/, `${name}: ${license[0]} has no copyright line`);
  });
}
