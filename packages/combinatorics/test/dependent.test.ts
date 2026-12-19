import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { dependentProduct } from "../src/index.ts";
import { takeN } from "./helpers.ts";

/** Plain-object iterable over `items` (or infinite when `items` is a function) recording opens, pulls and closes. */
function closable<T>(items: T[] | ((i: number) => T), opts: { throwAt?: number } = {}) {
  const stats = { opened: 0, pulled: 0, closed: 0, order: [] as string[] };
  const name = { v: "" };
  const iterable: Iterable<T> = {
    [Symbol.iterator]() {
      stats.opened++;
      let i = 0;
      return {
        next() {
          stats.pulled++;
          if (opts.throwAt === stats.pulled) throw new Error("source boom");
          if (Array.isArray(items) && i >= items.length) return { value: undefined as never, done: true };
          return { value: Array.isArray(items) ? items[i++] : items(i++), done: false };
        },
        return() {
          stats.closed++;
          stats.order.push(name.v);
          return { value: undefined as never, done: true };
        },
      };
    },
  };
  return { iterable, stats, name };
}

test("dependentProduct: pairs a < b", () => {
  const out = [...dependentProduct([1, 2, 3, 4], (a) => [1, 2, 3, 4].filter((b) => b > a))];
  assert.deepStrictEqual(out, [
    [1, 2],
    [1, 3],
    [1, 4],
    [2, 3],
    [2, 4],
    [3, 4],
  ]);
});

test("dependentProduct: makers receive the whole prefix as spread arguments", () => {
  const seen: unknown[][] = [];
  const out = [
    ...dependentProduct(
      [1, 2],
      (a) => {
        seen.push([a]);
        return [a * 10];
      },
      (a, b) => {
        seen.push([a, b]);
        return [a + b];
      },
    ),
  ];
  assert.deepStrictEqual(out, [
    [1, 10, 11],
    [2, 20, 22],
  ]);
  assert.deepStrictEqual(seen, [[1], [1, 10], [2], [2, 20]]);
});

test("dependentProduct: zero makers yields one-element tuples; empty first yields nothing", () => {
  assert.deepStrictEqual([...dependentProduct([1, 2, 3])], [[1], [2], [3]]);
  assert.deepStrictEqual([...dependentProduct([])], []);
  assert.deepStrictEqual([...dependentProduct([1], () => [])], []);
});

test("dependentProduct: pruning with empty subtrees (N-queens style, 6 queens)", () => {
  const n = 6;
  const cols = Array.from({ length: n }, (_, i) => i);
  const safe = (placed: number[]) => (c: number) =>
    placed.every((p, row) => p !== c && Math.abs(p - c) !== placed.length - row);
  const maker = (...placed: number[]) => cols.filter(safe(placed));
  const solutions = [...dependentProduct(cols, maker, maker, maker, maker, maker)];
  assert.equal(solutions.length, 4, "6-queens has 4 solutions");
  for (const s of solutions) assert.equal(new Set(s).size, 6);
});

test("dependentProduct: lazy at every level, depth first (pull counts)", () => {
  const first = closable((i) => i);
  const log: number[] = [];
  const g = dependentProduct(first.iterable, (a) => {
    log.push(a);
    return [a, a + 100];
  });
  assert.deepStrictEqual(takeN(g, 3), [
    [0, 0],
    [0, 100],
    [1, 1],
  ]);
  assert.equal(first.stats.pulled, 2);
  assert.deepStrictEqual(log, [0, 1], "makers run only when their prefix is reached");
  assert.equal(first.stats.closed, 1, "takeN breaks out, closing the generator and the first input");
});

test("dependentProduct: infinite last level with a bounded take; infinite first with a bounded take", () => {
  const out = takeN(
    dependentProduct([1, 2], (a) => closable((i) => a * 1000 + i).iterable),
    4,
  );
  assert.deepStrictEqual(out, [
    [1, 1000],
    [1, 1001],
    [1, 1002],
    [1, 1003],
  ]);
  const out2 = takeN(
    dependentProduct(closable((i) => i).iterable, (a) => [a, -a]),
    3,
  );
  assert.deepStrictEqual(out2, [
    [0, 0],
    [0, -0],
    [1, 1],
  ]);
});

test("dependentProduct: fresh tuple per yield; makers cannot corrupt the prefix by mutating arguments", () => {
  const g = dependentProduct([1, 2], (a) => [a, a]);
  const x = g.next().value as number[];
  x[0] = 99;
  x.push(5);
  assert.deepStrictEqual(g.next().value, [1, 1]);
});

test("dependentProduct: deep chains do not recurse (iterative)", () => {
  const depth = 5000;
  const makers = Array.from({ length: depth - 1 }, () => (...p: number[]) => [p.length]);
  const out = [...dependentProduct([0], ...makers)];
  assert.equal(out.length, 1);
  assert.equal(out[0].length, depth);
});

test("dependentProduct: closing matrix closes every open iterator once, deepest first", () => {
  const mk = () => {
    const a = closable([1, 2, 3]);
    const b = closable([10, 20]);
    const c = closable([100, 200]);
    a.name.v = "a";
    b.name.v = "b";
    c.name.v = "c";
    return { a, b, c, order: [] as string[] };
  };
  const run = (consume: (g: Generator<unknown[]>) => void) => {
    const { a, b, c } = mk();
    const order: string[] = [];
    for (const x of [a, b, c]) {
      const orig = x.iterable[Symbol.iterator].bind(x.iterable);
      x.iterable[Symbol.iterator] = () => {
        const it = orig();
        const ret = it.return?.bind(it);
        it.return = (v?: unknown) => {
          order.push(x.name.v);
          return ret?.(v) ?? { value: undefined as never, done: true };
        };
        return it;
      };
    }
    const g = dependentProduct(
      a.iterable,
      () => b.iterable,
      () => c.iterable,
    );
    try {
      consume(g);
    } catch {}
    return { a, b, c, order };
  };
  // return() after two pulls
  let r = run((g) => {
    g.next();
    g.next();
    g.return(undefined);
    g.return(undefined);
  });
  assert.deepStrictEqual([r.a.stats.closed, r.b.stats.closed, r.c.stats.closed], [1, 1, 1]);
  assert.deepStrictEqual(r.order, ["c", "b", "a"]);
  // break
  r = run((g) => {
    for (const _ of g) break;
  });
  assert.deepStrictEqual(r.order, ["c", "b", "a"]);
  // consumer throws
  r = run((g) => {
    for (const _ of g) throw new Error("consumer");
  });
  assert.deepStrictEqual(r.order, ["c", "b", "a"]);
  // full exhaustion closes nothing
  r = run((g) => {
    for (const _ of g);
  });
  assert.deepStrictEqual([r.a.stats.closed, r.b.stats.closed, r.c.stats.closed], [0, 0, 0]);
  assert.equal(r.c.stats.opened, 6);
});

test("dependentProduct: an iterator that threw is not closed; the rest are closed", () => {
  const a = closable([1, 2]);
  const b = closable([10, 20], { throwAt: 2 });
  const g = dependentProduct(a.iterable, () => b.iterable);
  assert.deepStrictEqual(g.next().value, [1, 10]);
  assert.throws(() => g.next(), /source boom/);
  assert.equal(b.stats.closed, 0);
  assert.equal(a.stats.closed, 1);
  assert.deepStrictEqual(g.next(), { value: undefined, done: true });
  // the first input throwing
  const f = closable([1], { throwAt: 1 });
  assert.throws(() => [...dependentProduct(f.iterable, () => [1])], /source boom/);
  assert.equal(f.stats.closed, 0);
});

test("dependentProduct: a throwing maker closes all open iterators and propagates", () => {
  const a = closable([1, 2]);
  const b = closable([10, 20]);
  const g = dependentProduct(
    a.iterable,
    () => b.iterable,
    (_a, bv) => {
      if (bv === 20) throw new Error("maker boom");
      return [0];
    },
  );
  assert.deepStrictEqual(g.next().value, [1, 10, 0]);
  assert.throws(() => g.next(), /maker boom/);
  assert.equal(a.stats.closed, 1);
  assert.equal(b.stats.closed, 1);
  assert.deepStrictEqual(g.next(), { value: undefined, done: true });
});

test("dependentProduct: a non-iterable maker result throws TypeError and closes the open iterators", () => {
  const a = closable([1]);
  const g = dependentProduct(a.iterable, (() => 5) as unknown as (x: number) => number[]);
  assert.throws(() => g.next(), TypeError);
  assert.equal(a.stats.closed, 1);
  assert.throws(() => dependentProduct(null as unknown as number[]).next(), TypeError);
  assert.throws(() => dependentProduct([1], (() => undefined) as unknown as () => number[]).next(), TypeError);
});

test("dependentProduct: nothing runs until the first next()", () => {
  const a = closable([1]);
  let calls = 0;
  const g = dependentProduct(a.iterable, () => {
    calls++;
    return [1];
  });
  assert.equal(a.stats.opened, 0);
  assert.equal(calls, 0);
  g.next();
  assert.equal(a.stats.opened, 1);
});

/** Hand-written nested-loop reference over a random dependent structure. */
test("dependentProduct: matches a hand-written nested-loop reference on random structures (with pruning)", () => {
  fc.assert(
    fc.property(
      fc.array(fc.integer({ min: 0, max: 4 }), { maxLength: 4 }),
      fc.integer({ min: 0, max: 4 }),
      fc.integer({ min: 0, max: 5 }),
      fc.integer({ min: 0, max: 5 }),
      (first, m1, m2, m3) => {
        // dimension sizes depend on the prefix; some depend to zero (pruned)
        const f1 = (a: number) => Array.from({ length: (a * m1 + 1) % 4 }, (_, i) => a + i);
        const f2 = (a: number, b: number) => Array.from({ length: (a + b + m2) % 3 }, (_, i) => a * b + i);
        const f3 = (a: number, b: number, c: number) => Array.from({ length: (a + b + c + m3) % 3 }, (_, i) => i - c);
        const ref: number[][] = [];
        for (const a of first)
          for (const b of f1(a)) for (const c of f2(a, b)) for (const d of f3(a, b, c)) ref.push([a, b, c, d]);
        assert.deepStrictEqual([...dependentProduct(first, f1, f2, f3)], ref);
        // generator-valued dimensions give the same result
        const asGen = (f: (...p: number[]) => number[]) =>
          function* (...p: number[]) {
            yield* f(...p);
          };
        assert.deepStrictEqual(
          [
            ...dependentProduct(
              first,
              asGen(f1) as unknown as typeof f1,
              asGen(f2) as unknown as typeof f2,
              asGen(f3) as unknown as typeof f3,
            ),
          ],
          ref,
        );
      },
    ),
  );
});

test("dependentProduct: six dimensions", () => {
  const out = [
    ...dependentProduct(
      [1],
      (a) => [a + 1],
      (a, b) => [a + b],
      (_a, _b, c) => [c * 2],
      (_a, _b, _c, d) => [`s${d}`],
      (_a, _b, _c, _d, e) => [e.length],
    ),
  ];
  assert.deepStrictEqual(out, [[1, 2, 3, 6, "s6", 2]]);
});
