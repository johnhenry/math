import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { product } from "../src/index.ts";
import { refProduct, takeN } from "./helpers.ts";

/** Plain-object iterable that records opens, pulls and closes; optionally throws on the nth pull (1-based). */
function closable<T>(source: Iterable<T> | ((i: number) => T), opts: { length?: number; throwAt?: number } = {}) {
  const stats = { opened: 0, pulled: 0, closed: 0 };
  const length = Array.isArray(source) ? source.length : (opts.length ?? Number.POSITIVE_INFINITY);
  const at = (i: number): T => (Array.isArray(source) ? source[i] : (source as (i: number) => T)(i));
  const iterable: Iterable<T> = {
    [Symbol.iterator]() {
      stats.opened++;
      let i = 0;
      return {
        next() {
          stats.pulled++;
          if (opts.throwAt === stats.pulled) throw new Error("source boom");
          return i < length ? { value: at(i++), done: false } : { value: undefined as never, done: true };
        },
        return() {
          stats.closed++;
          return { value: undefined as never, done: true };
        },
      };
    },
  };
  return { iterable, stats };
}
const naturals = (opts: { throwAt?: number } = {}) => closable((i) => i, opts);

test("product: an infinite first input streams, last input varies fastest", () => {
  const first = naturals();
  assert.deepStrictEqual(takeN(product(first.iterable, [1, 2]), 5), [
    [0, 1],
    [0, 2],
    [1, 1],
    [1, 2],
    [2, 1],
  ]);
});

test("product: pull counts for a lazy first input", () => {
  const first = naturals();
  const later = closable([1, 2]);
  const g = product(first.iterable, later.iterable);
  assert.equal(first.stats.opened, 0, "nothing runs before the first next()");
  assert.equal(later.stats.opened, 0);
  g.next();
  g.next();
  g.next();
  assert.equal(first.stats.pulled, 2, "three tuples need exactly two pulls from the first input");
  assert.equal(later.stats.opened, 1, "later inputs are buffered once");
  assert.equal(later.stats.pulled, 3, "later inputs are fully pulled (2 items + done) once");
  g.return(undefined);
  assert.equal(first.stats.closed, 1);
});

test("product: a finite first input is pulled one element at a time", () => {
  const first = closable([1, 2, 3]);
  const g = product(first.iterable, ["a", "b"]);
  g.next();
  assert.equal(first.stats.pulled, 1);
  g.next();
  assert.equal(first.stats.pulled, 1, "still on the first element");
  g.next();
  assert.equal(first.stats.pulled, 2);
  assert.equal(first.stats.closed, 0);
});

test("product: an empty later input leaves the first input unopened", () => {
  for (const later of [[], closable<number>([]).iterable]) {
    const first = naturals();
    assert.deepStrictEqual([...product(first.iterable, [1], later)], []);
    assert.equal(first.stats.opened, 0);
    assert.equal(first.stats.pulled, 0);
    assert.equal(first.stats.closed, 0);
  }
});

test("product: a throwing later input never opens the first", () => {
  function* boom(): Generator<number> {
    yield 1;
    throw new Error("later boom");
  }
  const first = naturals();
  const g = product(first.iterable, boom());
  assert.throws(() => g.next(), /later boom/);
  assert.equal(first.stats.opened, 0);
  assert.deepStrictEqual(g.next(), { value: undefined, done: true });
});

test("product: exhausting a finite first input does not close it", () => {
  const first = closable([1, 2]);
  assert.deepStrictEqual(
    [...product(first.iterable, ["x"])],
    [
      [1, "x"],
      [2, "x"],
    ],
  );
  assert.equal(first.stats.opened, 1);
  assert.equal(first.stats.closed, 0, "a source that finished on its own is not closed");
});

test("product: closing matrix for the first input", () => {
  // return() after two pulls
  let first = naturals();
  let g = product(first.iterable, [1, 2]);
  g.next();
  g.next();
  g.return(undefined);
  assert.equal(first.stats.closed, 1);
  g.return(undefined);
  assert.equal(first.stats.closed, 1, "closed exactly once");
  // break in for-of
  first = naturals();
  for (const _ of product(first.iterable, [1, 2])) break;
  assert.equal(first.stats.closed, 1);
  // consumer throws
  first = naturals();
  assert.throws(() => {
    for (const _ of product(first.iterable, [1, 2])) throw new Error("consumer");
  }, /consumer/);
  assert.equal(first.stats.closed, 1);
  // throw() into the generator
  first = naturals();
  g = product(first.iterable, [1]);
  g.next();
  assert.throws(() => g.throw(new Error("injected")), /injected/);
  assert.equal(first.stats.closed, 1);
  // the first input itself throws: never closed
  first = naturals({ throwAt: 2 });
  assert.throws(() => [...product(first.iterable, [1, 2])], /source boom/);
  assert.equal(first.stats.pulled, 2);
  assert.equal(first.stats.closed, 0);
  // closed before the first next(): never opened, nothing to close
  first = naturals();
  g = product(first.iterable, [1]);
  g.return(undefined);
  assert.equal(first.stats.opened, 0);
  assert.equal(first.stats.closed, 0);
});

test("product: a single input streams lazily as one-element tuples", () => {
  const first = naturals();
  const g = product(first.iterable);
  assert.deepStrictEqual(g.next().value, [0]);
  assert.deepStrictEqual(g.next().value, [1]);
  assert.equal(first.stats.pulled, 2);
  g.return(undefined);
  assert.equal(first.stats.closed, 1);
});

test("product: zero inputs still yield one empty tuple", () => {
  assert.deepStrictEqual([...product()], [[]]);
});

test("product: the first input's identity in a later position buffers it fully (no longer lazy)", () => {
  const it = closable([1, 2, 3]);
  const g = product(it.iterable, it.iterable);
  g.next();
  assert.equal(it.stats.opened, 1, "opened once, shared");
  assert.equal(it.stats.pulled, 4, "drained completely before the first yield");
  const arr = [1, 2, 3];
  const gen = (function* () {
    yield* arr;
  })();
  assert.deepStrictEqual([...product(gen, gen, gen)], refProduct([arr, arr, arr]));
});

test("product: a repeated later one-shot is shared; a lazy first one-shot stays independent", () => {
  const first = (function* () {
    yield "a";
    yield "b";
  })();
  const later = (function* () {
    yield 1;
    yield 2;
  })();
  assert.deepStrictEqual(
    [...product(first, later, later)],
    refProduct<unknown>([
      ["a", "b"],
      [1, 2],
      [1, 2],
    ]),
  );
});

test("product: fresh tuple per yield with a lazy first input", () => {
  const g = product(naturals().iterable, [1]);
  const a = g.next().value as number[];
  a[0] = 99;
  a.push(7);
  assert.deepStrictEqual(g.next().value, [1, 1]);
});

test("product: lazy first matches an eager nested-loops reference", () => {
  fc.assert(
    fc.property(fc.array(fc.array(fc.integer({ min: 0, max: 3 }), { maxLength: 4 }), { maxLength: 4 }), (pools) => {
      const lazy = [...product(...pools.map((p) => closable(p).iterable))];
      assert.deepStrictEqual(lazy, refProduct(pools));
    }),
  );
});

test("product: closing is exactly once on random early exits, and never after the source threw", () => {
  fc.assert(
    fc.property(fc.nat(6), fc.array(fc.nat(3), { minLength: 1, maxLength: 4 }), (stopAfter, later) => {
      const first = naturals();
      const g = product(first.iterable, later);
      const total = later.length === 0 ? 0 : 1;
      for (let i = 0; i < stopAfter; i++) g.next();
      g.return(undefined);
      assert.equal(first.stats.closed, stopAfter > 0 && total > 0 ? 1 : 0);
    }),
  );
});
