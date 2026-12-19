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

/** Bindings the four joined files import from modules that are NOT part of the join. */
const outsideBindings = async (): Promise<Set<string>> => {
  const out = new Set<string>();
  for (const name of JOINED) {
    for (const m of code(await read(name)).matchAll(/^import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["']/gm)) {
      if (JOINED.some((j) => m[2] === `./${j}.ts`)) continue;
      for (const b of m[1]!.split(",")) {
        const binding = b
          .trim()
          .replace(/^type\s+/, "")
          .split(/\s+as\s+/)
          .pop()!;
        if (binding && !/^type\s/.test(b.trim())) out.add(binding);
      }
    }
  }
  return out;
};

/** The whole joined text (code only, imports and export lists removed), split into top-level declarations. */
const joinedChunks = async (): Promise<Map<string, string>> => {
  let text = "";
  for (const name of JOINED) text += `\n${code(await read(name))}`;
  text = text.replace(/^import\s[^;]*;\s*$/gm, "").replace(/^export\s*\{[^}]*\}\s*;?\s*$/gm, "");
  const chunks = new Map<string, string>();
  for (const chunk of text.split(
    /^(?=(?:export\s+)?(?:declare\s+)?(?:async\s+)?(?:const|let|var|function|class|enum)\b)/m,
  )) {
    for (const n of topLevelNames(chunk)) chunks.set(n, `${chunks.get(n) ?? ""}\n${chunk}`);
  }
  return chunks;
};

const WORD = /[A-Za-z_$][\w$]*/g;

test("rule 4: nothing transducePush can reach (over the whole joined text) uses a binding from outside the join", async () => {
  const outside = await outsideBindings();
  const chunks = await joinedChunks();
  assert.ok(
    outside.size > 0 && chunks.has("transducePush"),
    "the extractor must see the outside bindings and transducePush",
  );
  // Transitive closure of top-level names reachable from transducePush.
  const reachable = new Set<string>();
  const queue = ["transducePush"];
  while (queue.length > 0) {
    const name = queue.pop()!;
    if (reachable.has(name) || !chunks.has(name)) continue;
    reachable.add(name);
    for (const word of chunks.get(name)!.match(WORD) ?? []) if (chunks.has(word)) queue.push(word);
  }
  assert.ok(
    reachable.has("HALT") && !reachable.has("zipSync"),
    `${[...reachable]} reachability must follow calls but not reach zip`,
  );
  for (const name of reachable) {
    const used = (chunks.get(name)!.match(WORD) ?? []).filter((w) => outside.has(w));
    assert.deepEqual(used, [], `"${name}" is reachable from transducePush and uses a binding from outside the join`);
  }
  // Guard the check itself: the bindings are used somewhere (zip), just not in reachable code.
  assert.ok([...chunks].some(([n, c]) => !reachable.has(n) && (c.match(WORD) ?? []).some((w) => outside.has(w))));
});

interface TableEntry {
  args: (mod: Record<string, any>) => unknown[];
  input: unknown[];
  expected: unknown[];
  /** The export is itself a transducer (like `cat`), not a function that builds one. */
  direct?: true;
}

/**
 * One entry per export of transducers.ts: how to build it, what to push, what must come out.
 * The joined-module test fails when an export has no entry here, so a new transducer adds a row.
 */
const transducerTable = (seen: unknown[]): Record<string, TableEntry> => ({
  map: { args: () => [(x: number) => x * 2], input: [1, 2, 3], expected: [2, 4, 6] },
  filter: { args: () => [(x: number) => x % 2 === 1], input: [1, 2, 3], expected: [1, 3] },
  take: { args: () => [2], input: [1, 2, 3], expected: [1, 2] },
  drop: { args: () => [1], input: [1, 2, 3], expected: [2, 3] },
  reject: { args: () => [(x: number) => x % 2 === 1], input: [1, 2, 3], expected: [2] },
  group: { args: () => [2], input: [1, 2, 3], expected: [[1, 2], [3]] },
  accumulate: { args: () => [], input: [1, 2, 3], expected: [1, 3, 6] },
  dedupe: { args: () => [], input: [1, 1, 2, 2, 1], expected: [1, 2, 1] },
  interpose: { args: () => [0], input: [1, 2, 3], expected: [1, 0, 2, 0, 3] },
  partitionBy: { args: () => [], input: [1, 1, 2], expected: [[1, 1], [2]] },
  tap: { args: () => [(x: unknown) => seen.push(x)], input: [1, 2], expected: [1, 2] },
  takeWhile: { args: () => [(x: number) => x < 3], input: [1, 2, 3, 1], expected: [1, 2] },
  dropWhile: { args: () => [(x: number) => x < 2], input: [1, 2, 1], expected: [2, 1] },
  flatMap: { args: () => [(x: number) => [x, x]], input: [1, 2], expected: [1, 1, 2, 2] },
  cat: { args: () => [], input: [[1, 2], [3]], expected: [1, 2, 3], direct: true },
  window: {
    args: () => [2],
    input: [1, 2, 3],
    expected: [
      [1, 2],
      [2, 3],
    ],
  },
  distinct: { args: () => [], input: [1, 1, 2, 1], expected: [1, 2] },
  enumerate: {
    args: () => [],
    input: ["a", "b"],
    expected: [
      [0, "a"],
      [1, "b"],
    ],
  },
  scan: { args: () => [(acc: number, x: number) => acc + x, 0], input: [1, 2, 3], expected: [1, 3, 6] },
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

    // Every export of the vendored transducers module, through transducePush, from the joined text.
    const exported = [...code(await read("transducers")).matchAll(/^export\s+const\s+([A-Za-z_$][\w$]*)/gm)].map(
      (m) => m[1]!,
    );
    assert.ok(exported.length > 0);
    const seen: unknown[] = [];
    const table = transducerTable(seen);
    assert.deepEqual(
      exported.filter((name) => !(name in table)),
      [],
      "a transducers export has no entry in transducerTable: add one (arguments, input, expected output)",
    );
    assert.deepEqual(
      Object.keys(table).filter((name) => !exported.includes(name)),
      [],
      "transducerTable names a transducer that no longer exists",
    );
    for (const name of exported) {
      assert.equal(typeof mod[name], "function", `${name} is not exported by the joined module`);
      const { args, input, expected, direct } = table[name]!;
      const run = mod.transducePush(direct ? mod[name] : mod[name](...args(mod)));
      const got: unknown[] = [];
      for (const item of input) got.push(...run.step(item));
      got.push(...run.complete());
      assert.deepEqual(got, expected, `${name} through transducePush from the joined module`);
    }
    assert.deepEqual(seen, [1, 2], "tap saw each item");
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
