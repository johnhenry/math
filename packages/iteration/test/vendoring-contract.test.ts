// Vendoring contract. A downstream app (mallory) does not install this package
// for its Worker; it joins the TEXT of six source files into virtual modules:
//
//   - `async-channel`, `channel-decorators` and `abort` are each defined as a stand-alone module;
//   - `abort`, `iterator-tools`, `transduce`, `transducers` are concatenated into one module for
//     `transducePush`, after deleting every `import ...;` line and every `export { ... };` line.
//
// So in those six files (see the rules below) a change that is fine for a normal package build
// breaks the Worker. These tests read the files as text, and also replay the join, so the
// violation fails here, in this repository's own suite.
//
//   1. `abort.ts` and `async-channel.ts` have no runtime imports (`channel-decorators.ts` may keep a type-only one).
//   2. No top-level name is declared in more than one of `abort.ts`, `iterator-tools.ts`, `transduce.ts`, `transducers.ts`.
//   3. No `export ... from "..."` lines: the join does not strip them and they would not resolve in the Worker.
//   4. Nothing `transducePush` reaches uses a binding from outside those four files.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const SRC = new URL("../src/", import.meta.url);

/** The six vendored files, by module name. */
const VENDORED = [
  "abort",
  "async-channel",
  "channel-decorators",
  "iterator-tools",
  "transduce",
  "transducers",
] as const;
/** The four files joined into the push module, in join order. */
const JOINED = ["abort", "iterator-tools", "transduce", "transducers"] as const;

const read = (name: string): Promise<string> => readFile(new URL(`${name}.ts`, SRC), "utf8");

/** Remove comments and string/template contents so the text checks see only code. */
const code = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:])\/\/.*$/gm, "$1");

interface ImportStatement {
  text: string;
  specifier: string;
  typeOnly: boolean;
}

/** Every static import statement (and `import("x")` expression, reported as runtime). */
const importsOf = (text: string): ImportStatement[] => {
  const out: ImportStatement[] = [];
  const stripped = code(text);
  for (const m of stripped.matchAll(/^[ \t]*import\s+([\s\S]*?)\s*from\s*["']([^"']+)["']\s*;?/gm)) {
    const clause = m[1]!.trim();
    const named = /^\{([\s\S]*)\}$/.exec(clause)?.[1];
    const allInlineTypes = named?.split(",").every((part) => !part.trim() || /^type\s/.test(part.trim())) ?? false;
    out.push({ text: m[0].trim(), specifier: m[2]!, typeOnly: /^type\b/.test(clause) || allInlineTypes });
  }
  for (const m of stripped.matchAll(/^[ \t]*import\s*["']([^"']+)["']/gm)) {
    out.push({ text: m[0].trim(), specifier: m[1]!, typeOnly: false });
  }
  for (const m of stripped.matchAll(/\bimport\s*\(\s*["'`]([^"'`]+)["'`]/g)) {
    out.push({ text: m[0], specifier: m[1]!, typeOnly: false });
  }
  for (const m of stripped.matchAll(/\brequire\s*\(\s*["'`]([^"'`]+)["'`]/g)) {
    out.push({ text: m[0], specifier: m[1]!, typeOnly: false });
  }
  return out;
};

const runtimeImports = (text: string): ImportStatement[] => importsOf(text).filter((i) => !i.typeOnly);

/**
 * Top-level runtime declarations (types, interfaces and `export { a as b }` lists declare nothing
 * at runtime, so they cannot collide in the joined module). Overloads of one function count once.
 */
const topLevelNames = (text: string): Set<string> => {
  const names = new Set<string>();
  const stripped = code(text);
  const decl =
    /^(?:export\s+)?(?:declare\s+)?(?:default\s+)?(?:abstract\s+)?(?:async\s+)?(?:const\s+enum|enum|class|function\*?|const|let|var)\s*\*?\s*([A-Za-z_$][\w$]*)/gm;
  for (const m of stripped.matchAll(decl)) {
    if (m[1] !== "enum" && m[1] !== "function") names.add(m[1]!);
  }
  // destructuring: const { a, b: c } = ..., const [a, b] = ...
  for (const m of stripped.matchAll(/^(?:export\s+)?(?:const|let|var)\s+([{[][^=]*)=/gm)) {
    for (const part of m[1]!.replace(/[{}[\]]/g, "").split(",")) {
      const name = part.split(":").pop()!.split("=")[0]!.replace("...", "").trim();
      if (/^[A-Za-z_$][\w$]*$/.test(name)) names.add(name);
    }
  }
  return names;
};

test("rule 1: abort.ts and async-channel.ts have no runtime imports", async () => {
  for (const name of ["abort", "async-channel"]) {
    const found = runtimeImports(await read(name));
    assert.deepEqual(
      found.map((i) => i.text),
      [],
      `${name}.ts is vendored as a stand-alone module and must not import anything at runtime`,
    );
  }
});

test("rule 1: channel-decorators.ts imports only types", async () => {
  assert.deepEqual(
    runtimeImports(await read("channel-decorators")).map((i) => i.text),
    [],
    "channel-decorators.ts is vendored as a stand-alone module; its only imports may be `import type`",
  );
});

test("rule 2: no top-level name is declared in more than one of abort, iterator-tools, transduce, transducers", async () => {
  const owners = new Map<string, string[]>();
  for (const name of JOINED) {
    for (const declared of topLevelNames(await read(name))) {
      owners.set(declared, [...(owners.get(declared) ?? []), name]);
    }
  }
  const collisions = [...owners]
    .filter(([, files]) => files.length > 1)
    .map(([n, files]) => `${n} (${files.join(", ")})`);
  assert.deepEqual(collisions, [], "the four files are concatenated into one module scope");
  // Guard the extractor itself: it must really see declarations.
  assert.ok(owners.has("abortable") && owners.has("reduceSync") && owners.has("transducePush") && owners.has("take"));
});

test('rule 3: no `export ... from "..."` lines in the six vendored files', async () => {
  for (const name of VENDORED) {
    const lines = code(await read(name))
      .split("\n")
      .filter((line) => /^\s*export\b[^;]*?\bfrom\s*["']/.test(line) || /^\s*export\s*\*/.test(line));
    assert.deepEqual(lines, [], `${name}.ts re-exports from another module`);
  }
});

test("rule 4: the joined files import only each other (iterator-tools may also import internal.ts, for zip only)", async () => {
  const allowed: Record<string, string[]> = {
    abort: [],
    "iterator-tools": ["./internal.ts"],
    transduce: ["./abort.ts", "./iterator-tools.ts"],
    transducers: ["./iterator-tools.ts"],
  };
  for (const name of JOINED) {
    const specifiers = runtimeImports(await read(name)).map((i) => i.specifier);
    for (const specifier of specifiers) {
      assert.ok(
        allowed[name]!.includes(specifier),
        `${name}.ts imports "${specifier}", which the joined push module does not contain`,
      );
    }
  }
});

test("rule 4: iterator-tools.ts uses ./internal.ts bindings only in zip (the push module never calls zip)", async () => {
  const text = code(await read("iterator-tools"));
  const bindings = [...text.matchAll(/^import\s*\{([^}]*)\}\s*from\s*["']\.\/internal\.ts["']/gm)].flatMap((m) =>
    m[1]!.split(",").map((b) => b.trim().replace(/^type\s+/, "")),
  );
  // Everything from reduceSync up to (not including) zipSync is what transducePush can reach.
  const reachable = text.slice(0, text.indexOf("export const zipSync"));
  for (const binding of bindings.filter(Boolean)) {
    assert.ok(
      !new RegExp(`\\b${binding.replace(/[$]/g, "\\$&")}\\b`).test(reachable.replace(/^import[^;]*;/gm, "")),
      `iterator-tools.ts uses "${binding}" from ./internal.ts before zipSync, in code transducePush can reach`,
    );
  }
});

// The join, replayed the way the downstream app does it, then used.
test("the joined push module evaluates and transducePush works from it", async () => {
  const parts: string[] = [];
  for (const name of JOINED) {
    parts.push(
      stripTypeScriptTypes(await read(name))
        .replace(/^import\s[^;]*;\s*$/gm, "")
        .replace(/^export\s*\{[^}]*\}\s*;?\s*$/gm, "")
        .replace(/^\/\/# sourceMappingURL=.*$/gm, ""),
    );
  }
  const dir = await mkdtemp(join(tmpdir(), "iteration-vendoring-"));
  try {
    const file = join(dir, "push.mjs");
    await writeFile(file, parts.join("\n"));
    const mod = await import(pathToFileURL(file).href);
    assert.equal(typeof mod.transducePush, "function");
    const { map, filter, take, group } = mod;
    const pipe = mod.transducePush(
      filter((x: number) => x % 2 === 0),
      map((x: number) => x * 10),
      group(2),
    );
    const out: unknown[] = [];
    for (let i = 0; i < 8; i++) out.push(...pipe.step(i));
    out.push(...pipe.complete());
    assert.deepEqual(out, [
      [0, 20],
      [40, 60],
    ]);
    const limited = mod.transducePush(take(1));
    assert.deepEqual(limited.step("a"), ["a"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// --- the checkers themselves catch what they are for ---------------------------------
test("the import check sees a runtime import and ignores type-only ones", () => {
  assert.equal(runtimeImports('import { a } from "./x.ts";\n').length, 1);
  assert.equal(runtimeImports('import x from "./x.ts";\n').length, 1);
  assert.equal(runtimeImports('import "./x.ts";\n').length, 1);
  assert.equal(runtimeImports('const m = await import("./x.ts");\n').length, 1);
  assert.equal(runtimeImports('import type { A } from "./x.ts";\n').length, 0);
  assert.equal(runtimeImports('import { type A, type B } from "./x.ts";\n').length, 0);
  assert.equal(runtimeImports('import { type A, b } from "./x.ts";\n').length, 1);
  assert.equal(runtimeImports('// import { a } from "./x.ts";\n').length, 0);
});

test("the name check sees declarations of every runtime form", () => {
  const names = topLevelNames(
    [
      "export const a = 1;",
      "export function* b() {}",
      "export async function c() {}",
      "function d(): void;",
      "function d(x?: number): void {}",
      "class E {}",
      "export type T = 1;",
      "export interface I {}",
      "const { f, g: h } = obj;",
      "export { a as z };",
    ].join("\n"),
  );
  assert.deepEqual([...names].sort(), ["E", "a", "b", "c", "d", "f", "h"]);
});
