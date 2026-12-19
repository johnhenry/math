import assert from "node:assert/strict";
import { test } from "node:test";
import { diagonalProduct as fromSubpath } from "../src/diagonal.ts";
import { diagonalProduct, product } from "../src/index.ts";
import { closable, mulberry32, nat, refProduct, takeN } from "./helpers.ts";

function* gen<T>(items: T[]): Generator<T> {
  yield* items;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
/** C(a, b) as bigint. */
function binom(a: number, b: number): bigint {
  let r = 1n;
  for (let i = 1n; i <= BigInt(b); i++) r = (r * (BigInt(a) - BigInt(b) + i)) / i;
  return r;
}

test("diagonalProduct: subpath and index export are the same function", () => {
  assert.equal(fromSubpath, diagonalProduct);
});

test("diagonalProduct: shell order for N x N starts 0,0 / 0,1 1,0 / ...", () => {
  const got = takeN(diagonalProduct(nat(), nat()), 6).map((t) => t.join(","));
  // order within a shell is unspecified; compare shell by shell as sets
  assert.deepStrictEqual(got.slice(0, 1), ["0,0"]);
  assert.deepStrictEqual(got.slice(1, 3).sort(), ["0,1", "1,0"]);
  assert.deepStrictEqual(got.slice(3, 6).sort(), ["0,2", "1,1", "2,0"]);
});

test("diagonalProduct: finite inputs, property test against the eager product", () => {
  const rnd = mulberry32(12345);
  const int = (n: number) => Math.floor(rnd() * n);
  for (let t = 0; t < 3000; t++) {
    const n = int(5);
    const pools = Array.from({ length: n }, () => Array.from({ length: int(6) }, (_, i) => i));
    const eager = refProduct(pools).map((x) => x.join(","));
    const srcs = pools.map((p) => (int(2) ? p : gen(p)));
    const got = [...diagonalProduct(...srcs)] as number[][];
    const keys = got.map((x) => x.join(","));
    assert.equal(new Set(keys).size, keys.length, "no duplicates");
    assert.deepStrictEqual([...keys].sort(), [...eager].sort(), `set equality, lens=${pools.map((p) => p.length)}`);
    got.forEach((tuple, pos) => {
      assert.ok(BigInt(pos) <= binom(sum(tuple) + n, n) - 1n, `position bound ${tuple} at ${pos}`);
    });
    for (let i = 1; i < got.length; i++) assert.ok(sum(got[i]) >= sum(got[i - 1]), "index sums non-decreasing");
  }
});

test("diagonalProduct: matches product as a set, with values not indices", () => {
  const got = [...diagonalProduct("ab", [10, 20, 30], new Set([true]))].map(String).sort();
  const want = [...product("ab", [10, 20, 30], new Set([true]))].map(String).sort();
  assert.deepStrictEqual(got, want);
});

test("diagonalProduct: mixed finite and infinite inputs (bounded takes)", () => {
  const rnd = mulberry32(777);
  const int = (n: number) => Math.floor(rnd() * n);
  for (let t = 0; t < 400; t++) {
    const n = 1 + int(4);
    const kinds = Array.from({ length: n }, () => (int(2) ? Number.POSITIVE_INFINITY : 1 + int(4)));
    if (!kinds.includes(Number.POSITIVE_INFINITY)) kinds[int(n)] = Number.POSITIVE_INFINITY;
    const srcs = kinds.map((L) =>
      L === Number.POSITIVE_INFINITY ? nat() : gen(Array.from({ length: L }, (_, i) => i)),
    );
    const K = 300 + int(700);
    const got = takeN(diagonalProduct(...(srcs as Iterable<number>[])), K) as number[][];
    assert.equal(got.length, K, "infinite product keeps producing");
    const keys = new Set(got.map((x) => x.join(",")));
    assert.equal(keys.size, K, "no duplicates");
    const lastS = sum(got[K - 1]);
    for (const tup of got) for (let d = 0; d < n; d++) assert.ok(tup[d] < kinds[d]);
    // every valid tuple of every finished shell is present
    const rec = (d: number, rem: number, acc: number[]) => {
      if (d === n) {
        if (rem === 0) assert.ok(keys.has(acc.join(",")), `missing ${acc} (kinds ${kinds})`);
        return;
      }
      for (let j = 0; j <= rem && j < kinds[d]; j++) rec(d + 1, rem - j, [...acc, j]);
    };
    for (let s = 0; s < lastS; s++) rec(0, s, []);
    got.forEach((tuple, pos) => {
      assert.ok(BigInt(pos) <= binom(sum(tuple) + n, n) - 1n);
    });
  }
});

test("diagonalProduct: all-infinite input is fair (position bound, 3 dims)", () => {
  const got = takeN(diagonalProduct(nat(), nat(), nat()), 2000);
  got.forEach((t, pos) => {
    assert.ok(BigInt(pos) <= binom(sum(t) + 3, 3) - 1n);
  });
  assert.equal(new Set(got.map(String)).size, 2000);
});

test("diagonalProduct: degenerate inputs", () => {
  assert.deepStrictEqual([...diagonalProduct()], [[]], "zero arity yields one empty tuple");
  assert.deepStrictEqual([...diagonalProduct([])], []);
  assert.deepStrictEqual([...diagonalProduct([1, 2], [])], []);
  assert.deepStrictEqual([...diagonalProduct([], nat())], [], "empty beside infinite terminates");
  assert.deepStrictEqual([...diagonalProduct(nat(), [])], []);
  assert.deepStrictEqual([...diagonalProduct([7])], [[7]]);
  assert.deepStrictEqual([...diagonalProduct([1, 2, 3])], [[1], [2], [3]]);
});

test("diagonalProduct: emptiness is confirmed by pulling the first element of each distinct source, left to right", () => {
  const order: string[] = [];
  const mk = (name: string, n: number): Iterable<number> => ({
    [Symbol.iterator]() {
      let i = 0;
      return {
        next(): IteratorResult<number> {
          order.push(name);
          return i < n ? { value: i++, done: false } : { value: undefined, done: true };
        },
        return(): IteratorResult<number> {
          return { value: undefined, done: true };
        },
      };
    },
  });
  assert.deepStrictEqual([...diagonalProduct(mk("a", 1e9), mk("b", 0), mk("c", 1e9))], []);
  assert.deepStrictEqual(order, ["a", "b"], "stops at the first empty source; later ones are never pulled");
});

test("diagonalProduct: lazy, nothing runs before the first next()", () => {
  const a = closable();
  const g = diagonalProduct(a.iterable, a.iterable);
  assert.deepStrictEqual(a.state, { pulled: 0, closed: 0, opened: 0 });
  g.next();
  assert.ok(a.state.pulled > 0);
  g.return(undefined);
});

test("diagonalProduct: the same one-shot iterator in several positions shares one cache", () => {
  const g = gen([1, 2, 3]);
  const got = [...diagonalProduct(g, g)].map(String).sort();
  assert.deepStrictEqual(got, [...product([1, 2, 3], [1, 2, 3])].map(String).sort());
  const h = gen([1, 2]);
  assert.equal([...diagonalProduct(h, [9], h, h)].length, 8);
  const inf = nat();
  const first = takeN(diagonalProduct(inf, inf), 6).map((x) => x.join(","));
  assert.deepStrictEqual(first.slice(0, 1), ["0,0"]);
  assert.deepStrictEqual(first.slice(1, 3).sort(), ["0,1", "1,0"]);
  assert.deepStrictEqual(first.slice(3).sort(), ["0,2", "1,1", "2,0"]);
  const arr = [1, 2];
  assert.equal([...diagonalProduct(arr, arr)].length, 4, "re-iterables give independent iterators");
  // a shared source is opened once and closed once
  const c = closable();
  const shared = c.iterable[Symbol.iterator]();
  const it: Iterable<number> = { [Symbol.iterator]: () => shared };
  const run = diagonalProduct(it, it);
  for (let i = 0; i < 10; i++) run.next();
  run.return(undefined);
  assert.equal(c.state.opened, 1);
  assert.equal(c.state.closed, 1);
});

test("diagonalProduct: lopsided inputs do not scan quadratically", () => {
  const A = Array.from({ length: 20000 }, (_, i) => i);
  for (const args of [
    [A, [0, 1]],
    [[0, 1], A],
  ]) {
    const t = performance.now();
    let c = 0;
    for (const _ of diagonalProduct(...(args as number[][]))) c++;
    const ms = performance.now() - t;
    assert.equal(c, 40000);
    assert.ok(ms < 1000, `20,000 x 2 took ${ms} ms`);
  }
});

/** Pull-counting infinite source for the cache-shape tests. */
function countedNat(stat: { pulled: number }): Iterable<number> {
  return (function* () {
    for (let i = 0; ; i++) {
      stat.pulled = i + 1;
      yield i;
    }
  })();
}

test("diagonalProduct: a finite sibling lets the infinite source slide (pulls stay linear, cache stays tiny)", () => {
  const stat = { pulled: 0 };
  const N = 200_000;
  const g = diagonalProduct([0, 1], countedNat(stat));
  let c = 0;
  for (const _ of g) if (++c >= N) break;
  // each infinite index is used by 2 tuples, so about N/2 pulls: nothing is pulled ahead
  assert.ok(stat.pulled <= N / 2 + 4, `pulled ${stat.pulled}`);
  assert.ok(stat.pulled >= N / 2 - 4, `pulled ${stat.pulled}`);
});

test("diagonalProduct: cache window is about (n! * N)^(1/n) per infinite dimension", () => {
  // The window is the span of indices an infinite source is read ahead of; pulls from it equal
  // the largest index needed, which is the shell number reached: ~ (n! * N)^(1/n).
  const N = 200_000;
  for (const n of [2, 3]) {
    const stats = Array.from({ length: n }, () => ({ pulled: 0 }));
    const g = diagonalProduct(...stats.map(countedNat));
    let c = 0;
    for (const _ of g) if (++c >= N) break;
    let fact = 1;
    for (let i = 2; i <= n; i++) fact *= i;
    const predicted = (fact * N) ** (1 / n);
    for (const s of stats)
      assert.ok(s.pulled <= predicted * 1.2 + 5, `n=${n} pulled ${s.pulled}, predicted ${predicted}`);
  }
});

test("diagonalProduct: cleanup matrix", () => {
  // return() after a few pulls: open sources closed once, exhausted ones not closed
  {
    const a = closable();
    const b = closable();
    const c = closable(3);
    const g = diagonalProduct(a.iterable, b.iterable, c.iterable);
    for (let i = 0; i < 50; i++) g.next();
    g.return(undefined);
    assert.deepStrictEqual([a.state.closed, b.state.closed, c.state.closed], [1, 1, 0]);
  }
  // break out of for-of
  {
    const a = closable();
    const b = closable();
    for (const _ of diagonalProduct(a.iterable, b.iterable)) break;
    assert.deepStrictEqual([a.state.closed, b.state.closed], [1, 1]);
  }
  // consumer throws inside for-of
  {
    const a = closable();
    const b = closable();
    assert.throws(() => {
      for (const _ of diagonalProduct(a.iterable, b.iterable)) throw new Error("consumer");
    }, /consumer/);
    assert.deepStrictEqual([a.state.closed, b.state.closed], [1, 1]);
  }
  // a source throws: it is not closed, siblings are
  {
    const a = closable();
    const b = closable(Number.POSITIVE_INFINITY, { throwAt: 3 });
    const c = closable();
    assert.throws(() => {
      for (const _ of diagonalProduct(a.iterable, b.iterable, c.iterable));
    }, /boom/);
    assert.deepStrictEqual([a.state.closed, b.state.closed, c.state.closed], [1, 0, 1]);
  }
  // a source throws on its very first pull
  {
    const a = closable();
    const b = closable(Number.POSITIVE_INFINITY, { throwAt: 0 });
    assert.throws(() => [...diagonalProduct(a.iterable, b.iterable)], /boom/);
    assert.deepStrictEqual([a.state.closed, b.state.closed], [1, 0]);
  }
  // an empty input: siblings that were pulled are closed, the exhausted one is not
  {
    const a = closable();
    const e = closable(0);
    const c = closable();
    assert.deepStrictEqual([...diagonalProduct(a.iterable, e.iterable, c.iterable)], []);
    assert.deepStrictEqual([a.state.closed, e.state.closed, c.state.closed], [1, 0, 1]);
    assert.ok(a.state.pulled <= 1 && c.state.pulled === 0, "bounded pulls on an empty sibling");
  }
  // finite exhaustion: nothing left open, nothing closed
  {
    const a = closable(3);
    const b = closable(2);
    assert.equal([...diagonalProduct(a.iterable, b.iterable)].length, 6);
    assert.deepStrictEqual([a.state.closed, b.state.closed], [0, 0]);
  }
  // a later [Symbol.iterator]() throws: earlier ones are closed
  {
    const a = closable();
    const bad: Iterable<number> = {
      [Symbol.iterator]() {
        throw new Error("no iter");
      },
    };
    assert.throws(() => [...diagonalProduct(a.iterable, bad)], /no iter/);
    assert.equal(a.state.closed, 1);
  }
  // zero arity and never-started generator: nothing to close
  {
    const a = closable();
    const g = diagonalProduct(a.iterable);
    g.return(undefined);
    assert.deepStrictEqual(a.state, { pulled: 0, closed: 0, opened: 0 });
    assert.deepStrictEqual([...diagonalProduct()], [[]]);
  }
  // return() twice closes once
  {
    const a = closable();
    const g = diagonalProduct(a.iterable, [1]);
    g.next();
    g.return(undefined);
    g.return(undefined);
    assert.equal(a.state.closed, 1);
  }
});

test("diagonalProduct: non-iterable input throws a TypeError on the first next(), like product", () => {
  const a = closable();
  for (const bad of [null, undefined, 5, {}]) {
    const g = diagonalProduct(a.iterable, bad as unknown as Iterable<number>); // no throw at call time
    assert.throws(() => g.next(), TypeError);
  }
  assert.equal(a.state.closed, 4, "the already-opened source is closed each time");
});

test("diagonalProduct: tuples are fresh arrays", () => {
  const [x, y] = takeN(diagonalProduct([1], [2, 3]), 2);
  x[0] = 99;
  assert.deepStrictEqual(y, [1, 3]);
});
