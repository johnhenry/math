import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import fc from "fast-check";
import {
  combinations,
  distinctCombinations,
  distinctCombinationsCount,
  distinctPermutations,
  distinctPermutationsCount,
  nthCombination,
  nthCombinationWithReplacement,
  nthPermutation,
  nthPowerSet,
  nthProduct,
  permutationsCount,
  powerSetCount,
  productCount,
} from "../src/index.ts";

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

/** Run `f` and return elapsed milliseconds (and its result). */
function timed<T>(f: () => T): { ms: number; value: T } {
  const t = performance.now();
  const value = f();
  return { ms: performance.now() - t, value };
}

// ---- S1: distinctCombinations is output-sensitive --------------------------------------------

test("distinctCombinations: dead ends are pruned (range(26), 25 and range(60), 59 are instant)", () => {
  // Before pruning, range(26), 25 took ~1.6 s and every extra element doubled it.
  const a = timed(() => [...distinctCombinations(range(26), 25)].length);
  assert.strictEqual(a.value, 26);
  assert.ok(a.ms < 500, `range(26), 25 took ${a.ms} ms`);
  const b = timed(() => [...distinctCombinations(range(60), 59)].length);
  assert.strictEqual(b.value, 60);
  assert.ok(b.ms < 500, `range(60), 59 took ${b.ms} ms`);
  const c = timed(() => [...distinctCombinations([...range(30), ...range(30)], 59)].length);
  assert.strictEqual(c.value, Number(distinctCombinationsCount([...range(30), ...range(30)], 59)));
  assert.ok(c.ms < 1000, `doubled range(30), 59 took ${c.ms} ms`);
});

test("distinctCombinations: work is proportional to the output (many classes, r near n)", () => {
  const items = [...range(20), ...range(20), ...range(20)];
  const r = items.length - 3;
  const expected = Number(distinctCombinationsCount(items, r));
  const { ms, value } = timed(() => [...distinctCombinations(items, r)].length);
  assert.strictEqual(value, expected);
  assert.ok(ms < 2000, `took ${ms} ms for ${expected} results`);
});

function refDistinctCombinations<T>(pool: T[], r: number): T[][] {
  const rank = new Map<T, number>();
  for (const x of pool) if (!rank.has(x)) rank.set(x, rank.size);
  const values = [...rank.keys()];
  const seen = new Map<string, number[]>();
  for (const c of combinations(pool, r)) {
    const key = c.map((x) => rank.get(x) as number).sort((a, b) => a - b);
    seen.set(key.join(","), key);
  }
  return [...seen.values()]
    .sort((a, b) => {
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
      return 0;
    })
    .map((t) => t.map((k) => values[k]));
}

test("distinctCombinations: property test against dedupe-and-sort over positional combinations", () => {
  fc.assert(
    fc.property(
      fc.array(fc.integer({ min: 0, max: 4 }), { maxLength: 9 }),
      fc.integer({ min: 0, max: 11 }),
      (pool, r) => {
        const got = [...distinctCombinations(pool, r)];
        const want = r > pool.length ? [] : refDistinctCombinations(pool, r);
        assert.deepStrictEqual(got, want);
        assert.strictEqual(distinctCombinationsCount(pool, r), BigInt(want.length));
      },
    ),
    { numRuns: 300 },
  );
});

// ---- S4: nth* and counts scale ---------------------------------------------------------------

test("nth functions are near-linear in the input size (before: seconds, now: well under a second)", () => {
  const big = range(4000);
  const a = timed(() => nthCombination(big, 0, 2000)?.length);
  assert.strictEqual(a.value, 2000);
  assert.ok(a.ms < 600, `nthCombination(range(4000), 0, 2000) took ${a.ms} ms`);
  const b = timed(() => nthCombinationWithReplacement(range(2000), 0, 2000)?.length);
  assert.strictEqual(b.value, 2000);
  assert.ok(b.ms < 600, `nthCombinationWithReplacement took ${b.ms} ms`);
  const c = timed(() => nthPowerSet(big, 2n ** 3999n)?.length);
  assert.strictEqual(c.value, 2000);
  assert.ok(c.ms < 1500, `nthPowerSet took ${c.ms} ms`);
  const d = timed(() => nthPermutation(range(80000), 0)?.length);
  assert.strictEqual(d.value, 80000);
  assert.ok(d.ms < 1500, `nthPermutation(range(80000), 0) took ${d.ms} ms`);
});

test("distinctPermutationsCount of many equal items is fast", () => {
  const { ms, value } = timed(() => distinctPermutationsCount(new Array(800).fill(7)));
  assert.strictEqual(value, 1n);
  assert.ok(ms < 1000, `took ${ms} ms`);
  const m = timed(() => distinctPermutationsCount([...new Array(400).fill(1), ...new Array(400).fill(2)]));
  assert.ok(m.value > 0n);
  assert.ok(m.ms < 1000, `two classes took ${m.ms} ms`);
});

test("permutationsCount of a big n is a balanced product", () => {
  const { ms, value } = timed(() => permutationsCount(80000));
  assert.ok(value > 0n);
  assert.ok(ms < 1500, `took ${ms} ms`);
});

test("nth functions agree with the enumerators over random indices (incremental binomials)", () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 9 }), fc.integer({ min: 0, max: 9 }), fc.nat(10000), (n, r, k) => {
      const pool = range(n);
      const all = [...combinations(pool, r)];
      assert.deepStrictEqual(nthCombination(pool, k, r), all[k]);
      const cwr = [...nthAll(pool, r)];
      assert.deepStrictEqual(nthCombinationWithReplacement(pool, k, r), cwr[k]);
    }),
    { numRuns: 300 },
  );
});

function* nthAll(pool: number[], r: number): Generator<number[]> {
  for (let i = 0; ; i++) {
    const x = nthCombinationWithReplacement(pool, i, r);
    if (x === undefined) return;
    yield x;
  }
}

// ---- S2: package.json and jsr.json export the same subpaths --------------------------------

test("package.json and jsr.json export the same subpaths, and each exists", () => {
  const read = (name: string) => JSON.parse(readFileSync(new URL(`../${name}`, import.meta.url), "utf8"));
  const pkg = read("package.json");
  const jsr = read("jsr.json");
  assert.deepStrictEqual(Object.keys(jsr.exports).sort(), Object.keys(pkg.exports).sort());
  for (const [key, target] of Object.entries(jsr.exports as Record<string, string>)) {
    const src = new URL(`../${target.slice(2)}`, import.meta.url);
    assert.doesNotThrow(() => readFileSync(src), `${key} -> ${target} exists`);
    if (key !== ".") assert.strictEqual(target, `./src/${key.slice(2)}.ts`);
  }
});

// ---- N2: counts that cannot be represented throw a documented RangeError -------------------

test("powerSetCount of an unrepresentable size throws a RangeError, not a BigInt internals error", () => {
  assert.throws(
    () => powerSetCount(2 ** 31),
    (e: unknown) => e instanceof RangeError && /powerSetCount/.test((e as Error).message),
  );
  assert.throws(() => powerSetCount(2n ** 40n), RangeError);
  assert.strictEqual(powerSetCount(10), 1024n);
  assert.strictEqual(powerSetCount(-1), 0n, "invalid arguments still count 0n");
});

// ---- N8: arguments are checked before the input is touched ---------------------------------

function counted() {
  const state = { drained: 0 };
  function* g(): Generator<number> {
    state.drained++;
    yield 1;
    yield 2;
  }
  return { state, make: () => g() };
}

test("invalid index or r never drains the input, in every nth function and count", () => {
  const BAD: unknown[] = [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "2", 2n, {}];
  for (const bad of BAD) {
    for (const [label, run] of [
      ["nthPermutation index", (it: Iterable<number>) => nthPermutation(it, bad as number)],
      ["nthPermutation r", (it: Iterable<number>) => nthPermutation(it, 0, bad as number)],
      ["nthCombination index", (it: Iterable<number>) => nthCombination(it, bad as number, 1)],
      ["nthCombination r", (it: Iterable<number>) => nthCombination(it, 0, bad as number)],
      [
        "nthCombinationWithReplacement index",
        (it: Iterable<number>) => nthCombinationWithReplacement(it, bad as number, 1),
      ],
      [
        "nthCombinationWithReplacement r",
        (it: Iterable<number>) => nthCombinationWithReplacement(it, 0, bad as number),
      ],
      ["nthPowerSet index", (it: Iterable<number>) => nthPowerSet(it, bad as number)],
      ["distinctPermutationsCount r", (it: Iterable<number>) => distinctPermutationsCount(it, bad as number)],
      ["distinctCombinationsCount r", (it: Iterable<number>) => distinctCombinationsCount(it, bad as number)],
      ["distinctPermutations r", (it: Iterable<number>) => [...distinctPermutations(it, bad as number)]],
      ["distinctCombinations r", (it: Iterable<number>) => [...distinctCombinations(it, bad as number)]],
    ] as Array<[string, (it: Iterable<number>) => unknown]>) {
      if (typeof bad === "bigint" && label.endsWith("index")) continue; // a bigint index is valid
      const c = counted();
      run(c.make());
      assert.strictEqual(c.state.drained, 0, `${label} with ${String(bad)} drained the input`);
    }
  }
  const c = counted();
  assert.strictEqual(nthProduct([c.make(), [1]], -1), undefined);
  assert.strictEqual(c.state.drained, 0, "nthProduct invalid index");
  assert.strictEqual(productCount(1, -1), 0n);
});

// ---- N6: identity is keyed by the input object ---------------------------------------------

test("nthProduct: the same input object twice is one input; an iterator twice is one shared pool", () => {
  let opened = 0;
  const base = [1, 2];
  const reiterable: Iterable<number> = {
    [Symbol.iterator]() {
      opened++;
      return base[Symbol.iterator]();
    },
  };
  assert.deepStrictEqual(nthProduct([reiterable, reiterable], 3), [2, 2]);
  assert.strictEqual(opened, 1, "keyed by the input object, not by the iterator it returns");
  function* g() {
    yield 1;
    yield 2;
  }
  const it = g();
  assert.deepStrictEqual(nthProduct([it, it], 1), [1, 2]);
  assert.deepStrictEqual(nthProduct([g(), g()], 1), [1, 2], "separate generators are separate inputs");
});
