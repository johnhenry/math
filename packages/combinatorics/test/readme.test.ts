// The README is part of the published tarball: what it tells a reader to import must resolve.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const NAME = "@johnhenry/combinatorics";

/** Map an exports key (".", "./product") to the source module that backs it. */
const srcFor = (key: string) => new URL(key === "." ? "../src/index.ts" : `../src/${key.slice(2)}.ts`, import.meta.url);

test("every README import of this package resolves to an exports key", () => {
  const specs = new Set<string>();
  for (const m of readme.matchAll(/from\s+"(@johnhenry\/combinatorics(?:\/[\w-]+)?)"/g)) specs.add(m[1] as string);
  assert.ok(specs.size > 0, "the README has import examples");
  for (const spec of specs) {
    const key = spec === NAME ? "." : `.${spec.slice(NAME.length)}`;
    assert.ok(key in pkg.exports, `${spec} is not an exports key of package.json`);
  }
});

test("every name a README import list asks for is exported by that entry point", async () => {
  const blocks = [...readme.matchAll(/import\s*\{([^}]*)\}\s*from\s+"(@johnhenry\/combinatorics(?:\/[\w-]+)?)"/g)];
  assert.ok(blocks.length > 0);
  for (const [, list, spec] of blocks) {
    const key = spec === NAME ? "." : `.${(spec as string).slice(NAME.length)}`;
    const mod = (await import(srcFor(key).href)) as Record<string, unknown>;
    for (const name of (list as string)
      .split(",")
      .map((n) => n.trim())
      .filter(Boolean)) {
      assert.strictEqual(typeof mod[name], "function", `${spec} does not export ${name}`);
    }
  }
});

test("every subpath the README lists is an exports key, and every exports subpath is listed", () => {
  const listed = new Set([...readme.matchAll(/@johnhenry\/combinatorics\/([\w-]+)/g)].map((m) => `./${m[1]}`));
  // the bare `/diagonal, /dependent, ...` continuation lines name subpaths without the package prefix
  for (const m of readme.matchAll(/`\/([\w-]+)`/g)) listed.add(`./${m[1]}`);
  for (const key of listed) assert.ok(key in pkg.exports, `README lists ${key}, which is not an exports key`);
  for (const key of Object.keys(pkg.exports)) {
    if (key !== ".") assert.ok(listed.has(key), `exports key ${key} is not mentioned in the README`);
  }
});

test("every function named in the API table is exported from the index", async () => {
  const mod = (await import(srcFor(".").href)) as Record<string, unknown>;
  const section = readme.slice(readme.indexOf("## API"), readme.indexOf("## Rules every function shares"));
  const names = new Set<string>();
  for (const row of section.split("\n").filter((l) => l.startsWith("| `"))) {
    for (const m of (row.split("|")[1] as string).matchAll(/`(\w+)(?:\(|`)/g)) names.add(m[1] as string);
  }
  assert.ok(names.size >= 10);
  for (const name of names)
    assert.strictEqual(typeof mod[name], "function", `README API table names ${name}, not exported`);
});

test("the README states the Node floor from engines and the license from package.json", () => {
  const floor = /^>=\s*(\d+)/.exec(pkg.engines.node)?.[1];
  assert.ok(floor);
  assert.match(readme, new RegExp(`Node\\.js >= ${floor}\\b`), "README Node line matches engines.node");
  assert.doesNotMatch(readme, /22\.12/, "stale Node 22.12 floor");
  assert.match(readme, new RegExp(`## License\\s+${pkg.license}\\b`));
});

test("the README does not point at an examples file that is not in the repository root examples/", () => {
  for (const m of readme.matchAll(/examples\/(\d+-[\w-]+\.mjs)/g)) {
    const url = new URL(`../../../examples/${m[1]}`, import.meta.url);
    assert.doesNotThrow(() => readFileSync(url), `examples/${m[1]} missing at the repository root`);
  }
});

test("the README dependentProduct example type-checks under --strict", () => {
  const block = [...readme.matchAll(/```ts\n([\s\S]*?)```/g)]
    .map((m) => m[1] as string)
    .find((code) => code.includes("const sizes"));
  assert.ok(block);
  // A virtual module next to this file, so the package's own source is what the example resolves to.
  const file = fileURLToPath(new URL("./readme-example.virtual.ts", import.meta.url));
  const source = block.replace(`"${NAME}"`, '"../src/index.ts"');
  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2023,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    allowImportingTsExtensions: true,
    skipLibCheck: true,
  };
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = (name) => name === file || fileExists(name);
  host.readFile = (name) => (name === file ? source : readFile(name));
  host.getSourceFile = (name, version, ...rest) =>
    name === file ? ts.createSourceFile(name, source, version, true) : getSourceFile(name, version, ...rest);
  const diagnostics = ts.getPreEmitDiagnostics(ts.createProgram([file], options, host));
  assert.deepStrictEqual(
    diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n")),
    [],
  );
});
