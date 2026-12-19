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

// Regression: the docs index linked to anchors that did not exist, a docs page was a link to nowhere
// (`[Array.prototype.map]()`), and nothing noticed.
const slug = (heading: string): string =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[`*~]/g, "")
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");

const anchorsOf = (file: string): Set<string> => {
  const seen: Record<string, number> = {};
  const text = readFileSync(file, "utf8").replace(/```[\s\S]*?```/g, "");
  const out = new Set<string>();
  for (const line of text.split("\n")) {
    if (!/^#{1,6} /.test(line)) continue;
    const base = slug(line.replace(/^#+ /, ""));
    const n = (seen[base] ?? -1) + 1;
    seen[base] = n;
    out.add(n ? `${base}-${n}` : base);
  }
  return out;
};

test("every relative link and #anchor in the readme and docs resolves, and no link is empty", () => {
  const bad: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8")
      .replace(/```[\s\S]*?```/g, "")
      .replace(/`[^`\n]*`/g, "");
    const name = file.slice(root.length + 1);
    if (/\]\(\)/.test(text)) bad.push(`${name}: empty link target`);
    for (const m of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      const href = m[1];
      if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) continue;
      const [path, anchor] = href.split("#");
      const target = path ? join(dirname(file), decodeURIComponent(path)) : file;
      let isFile = false;
      try {
        isFile = statSync(target).isFile();
      } catch {
        bad.push(`${name}: missing file ${href}`);
        continue;
      }
      if (anchor && isFile && target.endsWith(".md") && !anchorsOf(target).has(anchor.toLowerCase())) {
        bad.push(`${name}: missing anchor ${href}`);
      }
    }
  }
  assert.deepStrictEqual(bad, []);
});

test("docs that the documentation site imports do not start with a link back to the readme", () => {
  // The site strips the first H1 of an imported page; a leading `[↑](...)` line would sit in front of it.
  const bad = [
    "docs/discussion/python-itertools.md",
    "docs/installation-usage.md",
    "docs/tutorial/tee.md",
    "docs/reference.md",
    "docs/migration/0.2.0.md",
    "docs/discussion/vocabulary.md",
  ].filter((f) => readFileSync(join(root, f), "utf8").startsWith("[↑]"));
  assert.deepStrictEqual(bad, []);
});
