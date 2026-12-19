#!/usr/bin/env node
// Generates docs/reference.md from the package's public exports and their JSDoc.
//
//   npm run docs            (from packages/iteration, or `npm run docs` at the repo root)
//
// It reads src/index.ts through the TypeScript compiler API (the `typescript` devDependency, so there
// is nothing extra to install), walks every export of the index, and writes one entry per export with
// its signature(s), the JSDoc summary, the @param table, @returns, @throws, @deprecated, @see and
// @example. Namespace re-exports (`transducers`, `channelDecorators`) get an entry for the namespace
// and one for each member (`transducers.map`). The output is deterministic, and test/reference.test.ts
// fails when the committed file differs from it, so the file cannot go stale without CI noticing.
//
// To change an entry, edit the JSDoc in src/ and run the script again; do not edit the generated file.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const referencePath = join(root, "docs", "reference.md");

const GROUPS = ["namespace", "class", "function", "constant", "interface", "type"];

function loadProgram() {
  const configPath = join(root, "tsconfig.json");
  const { config } = ts.readConfigFile(configPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config, ts.sys, root);
  const options = { ...parsed.options, noEmit: true, declaration: false, declarationMap: false, sourceMap: false };
  return ts.createProgram([join(root, "src", "index.ts")], options);
}

// A namespace re-export (`export * as transducers from "./transducers.ts"`) targets a module symbol, whose
// compiler name is the quoted ABSOLUTE path of the file. Writing that into the reference would make the output
// depend on where the repository is checked out, so show it relative to src/ instead.
const displayName = (symbol) =>
  symbol.name.startsWith('"') ? `./${relative(join(root, "src"), symbol.name.slice(1, -1)).split("\\").join("/")}` : symbol.name;

const text = (parts) => ts.displayPartsToString(parts ?? []);
// `{@link X}` is rendered by the compiler as `{@link X}` text; show it as code.
const cleanLinks = (s) => s.replace(/\{@link(?:code|plain)?\s+([^}|\s]+)(?:[\s|]+([^}]*))?\}/g, (_, target, label) => `\`${(label || target).trim()}\``);
const dedent = (s) => {
  const lines = s.replace(/\r/g, "").split("\n");
  const indents = lines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length);
  const min = indents.length ? Math.min(...indents) : 0;
  return lines.map((l) => l.slice(min)).join("\n");
};

function kindOf(symbol) {
  const f = symbol.flags;
  if (f & (ts.SymbolFlags.ValueModule | ts.SymbolFlags.NamespaceModule)) return "namespace";
  if (f & ts.SymbolFlags.Class) return "class";
  if (f & ts.SymbolFlags.Function) return "function";
  if (f & ts.SymbolFlags.Variable) return "constant"; // refined to "function" by collectExports when callable
  if (f & ts.SymbolFlags.Interface) return "interface";
  if (f & ts.SymbolFlags.TypeAlias) return "type";
  if (f & ts.SymbolFlags.Enum) return "enum";
  return "type";
}

function declText(decl) {
  const sf = decl.getSourceFile();
  let end = decl.end;
  if ((ts.isFunctionDeclaration(decl) || ts.isMethodDeclaration(decl)) && decl.body) end = decl.body.getStart(sf);
  return dedent(sf.text.slice(decl.getStart(sf), end).trim().replace(/^export\s+(default\s+)?/, "").replace(/\s*\{$/, "").replace(/;$/, ""));
}

function tagsOf(symbol, checker) {
  const out = { params: new Map(), returns: [], throws: [], see: [], examples: [], deprecated: [], other: [] };
  const seen = new Set();
  for (const tag of symbol.getJsDocTags(checker)) {
    const body = text(tag.text);
    const key = `${tag.name}\u0000${body}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (tag.name === "param") {
      const parts = tag.text ?? [];
      const nameParts = parts[0]?.kind === "parameterName" ? parts[0].text : body.split(/\s+/)[0];
      const desc = parts[0]?.kind === "parameterName" ? text(parts.slice(1)) : body.slice(nameParts.length);
      out.params.set(nameParts, cleanLinks(desc.replace(/^\s*-?\s*/, "").trim()));
    } else if (tag.name === "returns" || tag.name === "return") out.returns.push(cleanLinks(body.trim()));
    else if (tag.name === "throws") out.throws.push(cleanLinks(body.trim()));
    else if (tag.name === "see") out.see.push(cleanLinks(body.trim()));
    else if (tag.name === "example") out.examples.push(body.replace(/^\s*\n/, "").trimEnd());
    else if (tag.name === "deprecated") out.deprecated.push(cleanLinks(body.trim()));
    // @kind and @name are hand labels some files carry; the compiler knows the real kind and name.
    else if (!["kind", "name", "template", "typeParam", "typeparam", "internal"].includes(tag.name)) out.other.push([tag.name, cleanLinks(body.trim())]);
  }
  return out;
}

function summaryOf(symbol, checker) {
  return cleanLinks(text(symbol.getDocumentationComment(checker)).trim());
}

function fence(body) {
  // an @example may already carry its own code fences (and a <caption>)
  const caption = body.match(/^<caption>(.*?)<\/caption>\s*/s);
  const rest = caption ? body.slice(caption[0].length) : body;
  const head = caption ? `*${caption[1].trim()}*\n\n` : "";
  return head + (rest.includes("```") ? rest.trim() : `\`\`\`javascript\n${rest.trim()}\n\`\`\``);
}

function paramTable(symbol, checker, tags) {
  const decls = (symbol.declarations ?? []).filter((d) => ts.isFunctionDeclaration(d) || ts.isVariableDeclaration(d) || ts.isMethodDeclaration(d));
  let sig;
  for (const d of decls) {
    const t = checker.getTypeOfSymbolAtLocation(symbol, d);
    const sigs = t.getCallSignatures();
    sig = sigs.find((s) => s.getParameters().some((p) => tags.params.has(p.name))) ?? sig ?? sigs[0];
    if (sig && sigs.some((s) => s === sig && s.getParameters().some((p) => tags.params.has(p.name)))) break;
  }
  if (!sig || sig.getParameters().length === 0 || !sig.getParameters().some((p) => tags.params.get(p.name))) return "";
  // several call signatures (an overloaded interface): the tags describe the arguments, not one signature
  const overloaded = decls.some((d) => checker.getTypeOfSymbolAtLocation(symbol, d).getCallSignatures().length > 1);
  if (overloaded) return `**Parameters**\n\n${[...tags.params].map(([name, desc]) => `- \`${name}\`: ${desc}`).join("\n")}`;
  const rows = sig.getParameters().map((p) => {
    const decl = p.valueDeclaration ?? p.declarations?.[0];
    const type = decl ? checker.typeToString(checker.getTypeOfSymbolAtLocation(p, decl), decl, ts.TypeFormatFlags.NoTruncation) : "";
    const optional = decl && (checker.isOptionalParameter?.(decl) ?? false) ? "?" : "";
    return `| \`${p.name}${optional}\` | \`${type.replace(/\|/g, "\\|")}\` | ${(tags.params.get(p.name) ?? "").replace(/\n+/g, " ").replace(/\|/g, "\\|")} |`;
  });
  return `| Parameter | Type | Description |\n| :-- | :-- | :-- |\n${rows.join("\n")}`;
}

function classMembers(symbol, checker) {
  const decl = symbol.valueDeclaration ?? symbol.declarations?.[0];
  if (!decl) return "";
  const instance = checker.getDeclaredTypeOfSymbol(symbol);
  const lines = [];
  for (const m of checker.getPropertiesOfType(instance)) {
    if (m.name.startsWith("_") || m.name.startsWith("#")) continue;
    const d = m.valueDeclaration ?? m.declarations?.[0];
    if (!d) continue;
    if (ts.getCombinedModifierFlags(d) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) continue;
    const doc = summaryOf(m, checker).replace(/\s*\n\s*/g, " ");
    const type = checker.typeToString(checker.getTypeOfSymbolAtLocation(m, d), d, ts.TypeFormatFlags.NoTruncation);
    lines.push(`- \`${m.name}\`: \`${type.replace(/\n/g, " ")}\`${doc ? ` - ${doc}` : ""}`);
  }
  return lines.length ? `**Members**\n\n${lines.join("\n")}` : "";
}

function entryFor(label, symbol, checker, kind, alias) {
  const decls = symbol.declarations ?? [];
  // `export { HALT as HAULT }`: the alias's own JSDoc (a deprecation, say) wins over the target's
  const own = alias && alias.name !== symbol.name ? alias : undefined;
  const tags = tagsOf(own?.getJsDocTags(checker).length ? own : symbol, checker);
  const out = [`### ${kind} ${label}`];
  const summary = own ? [`Alias of \`${displayName(symbol)}\`.`, summaryOf(own, checker)].filter(Boolean).join(" ") : summaryOf(symbol, checker);
  if (summary) out.push(summary);
  if (kind === "namespace") out.push(`Members are listed below as \`${label}.<name>\`.`);
  if (own && !tags.deprecated.length) {
    // the JSDoc of `export { A as B }` hangs on the export declaration, not on the specifier
    const decl = own.declarations?.[0];
    const exportDecl = decl && ts.isExportSpecifier(decl) ? decl.parent.parent : undefined;
    for (const t of exportDecl ? ts.getJSDocTags(exportDecl) : []) if (t.tagName.text === "deprecated") tags.deprecated.push(cleanLinks(text(ts.getTextOfJSDocComment(t.comment) ? [{ text: ts.getTextOfJSDocComment(t.comment), kind: "text" }] : [])).trim());
  }
  if (tags.deprecated.length) out.push(`**Deprecated:** ${tags.deprecated.join(" ")}`);

  if (kind === "function") {
    const sigs = decls.filter((d) => ts.isFunctionDeclaration(d)).map(declText);
    if (sigs.length) out.push(`\`\`\`ts\n${sigs.join("\n")}\n\`\`\``);
    else {
      const d = decls[0];
      const type = checker.typeToString(checker.getTypeOfSymbolAtLocation(symbol, d), d, ts.TypeFormatFlags.NoTruncation);
      out.push(`\`\`\`ts\nconst ${symbol.name}: ${type}\n\`\`\``);
    }
    const table = paramTable(symbol, checker, tags);
    if (table) out.push(table);
  } else if (kind === "constant") {
    const d = decls[0];
    const type = checker.typeToString(checker.getTypeOfSymbolAtLocation(symbol, d), d, ts.TypeFormatFlags.NoTruncation);
    out.push(`\`\`\`ts\nconst ${own ? alias.name : symbol.name}: ${type}\n\`\`\``);
  } else if (kind === "interface" || kind === "type") {
    out.push(`\`\`\`ts\n${decls.map(declText).join("\n\n")}\n\`\`\``);
  } else if (kind === "class") {
    out.push(`\`\`\`ts\n${declText(decls[0]).split("\n")[0].replace(/\s*\{.*$/, "")}\n\`\`\``);
    const members = classMembers(symbol, checker);
    if (members) out.push(members);
  }
  if (tags.returns.length) out.push(`**Returns:** ${tags.returns.join(" ")}`);
  for (const t of tags.throws) out.push(`**Throws:** ${t}`);
  for (const [name, body] of tags.other) out.push(`**${name[0].toUpperCase()}${name.slice(1)}:** ${body}`);
  if (tags.see.length) out.push(`#### See\n\n${tags.see.map((s) => `- ${s}`).join("\n")}`);
  if (tags.examples.length) out.push(`#### Examples\n\n${tags.examples.map(fence).join("\n\n")}`);
  return out.join("\n\n");
}

/** Every public name the index exports, including `namespace.member` for the namespace re-exports. */
export function collectExports(program = loadProgram()) {
  const checker = program.getTypeChecker();
  const sf = program.getSourceFile(join(root, "src", "index.ts"));
  const moduleSymbol = checker.getSymbolAtLocation(sf);
  const entries = [];
  // an arrow-function constant (`export const f = () => ...`) is a function to its callers
  const refine = (s) => {
    const k = kindOf(s);
    const d = s.valueDeclaration ?? s.declarations?.[0];
    return k === "constant" && d && checker.getTypeOfSymbolAtLocation(s, d).getCallSignatures().length > 0 ? "function" : k;
  };
  const resolve = (s) => (s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s);
  for (const exp of checker.getExportsOfModule(moduleSymbol)) {
    const symbol = resolve(exp);
    const kind = refine(symbol);
    entries.push({ label: exp.name, symbol, kind, alias: exp });
    if (kind === "namespace") {
      for (const member of checker.getExportsOfModule(symbol)) {
        const m = resolve(member);
        entries.push({ label: `${exp.name}.${member.name}`, symbol: m, kind: refine(m) });
      }
    }
  }
  const rank = (k) => GROUPS.indexOf(k);
  entries.sort((a, b) => rank(a.kind) - rank(b.kind) || a.label.localeCompare(b.label, "en", { sensitivity: "base" }) || (a.label < b.label ? -1 : 1));
  return { checker, entries };
}

const slug = (s) => s.toLowerCase().replace(/[^\w\s-]/g, "").trim().replace(/\s/g, "-");

export function generate() {
  const { checker, entries } = collectExports();
  const toc = entries.map((e) => `- [${e.kind} ${e.label}](#${slug(`${e.kind} ${e.label}`)})`).join("\n");
  const body = entries.map((e) => entryFor(e.label, e.symbol, checker, e.kind, e.alias)).join("\n\n---\n\n");
  return `[↑](../readme.md)

# Reference

<!-- Generated by scripts/generate-reference.mjs from the JSDoc in src/. Do not edit by hand:
     change the JSDoc and run \`npm run docs\` in packages/iteration. test/reference.test.ts fails when
     this file is out of date. -->

Every export of \`@johnhenry/iteration\` (the package index), with its signature and JSDoc. The
\`transducers\` and \`channelDecorators\` namespaces are listed with their members as
\`transducers.map\`, and also import from \`@johnhenry/iteration/transducers\` and
\`@johnhenry/iteration/channel-decorators\`. For worked examples and design notes see
[readme.md](../readme.md) and [docs/discussion/python-itertools.md](./discussion/python-itertools.md).

## Table of contents

${toc}

---

${body}
`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const next = generate();
  const prev = (() => {
    try {
      return readFileSync(referencePath, "utf8");
    } catch {
      return "";
    }
  })();
  if (process.argv.includes("--check")) {
    if (next !== prev) {
      console.error("docs/reference.md is out of date; run `npm run docs` in packages/iteration");
      process.exit(1);
    }
  } else {
    writeFileSync(referencePath, next);
    console.log(`wrote ${referencePath} (${next.split("\n").length} lines)`);
  }
}
