import assert from "node:assert/strict";
import { test } from "node:test";
import { dependentProduct, diagonalProduct, product } from "../src/index.ts";
import { leaky } from "./helpers.ts";

// ONE policy for an error thrown by a source's `return()` while the generator cleans up:
//  - an error already in flight (consumer `throw()`, another source's `next()`) wins; a
//    `return()` error that would replace it is swallowed;
//  - on a plain early exit (`return()`, `break`) there is no error in flight: every source is
//    still closed, then the FIRST `return()` error (leftmost source first) is rethrown;
//  - every source is closed exactly once.

test("diagonalProduct: an error in flight wins over a return() error", () => {
  const a = leaky("close a", { failClose: true });
  const b = leaky("close b", { failClose: true });
  const g = diagonalProduct(a.iterable, b.iterable);
  g.next();
  assert.throws(() => g.throw(new Error("in flight")), /in flight/);
  assert.deepStrictEqual([a.state.closed, b.state.closed], [1, 1]);
});

test("diagonalProduct: a source's next() error wins over return() errors of its siblings", () => {
  const a = leaky("close a", { failClose: true });
  const boom: Iterable<number> = {
    [Symbol.iterator]: () => ({
      next(): IteratorResult<number> {
        throw new Error("next failed");
      },
    }),
  };
  const run = () => [...diagonalProduct(a.iterable, boom)];
  assert.throws(run, /next failed/);
  assert.strictEqual(a.state.closed, 1);
});

test("diagonalProduct: plain early exit rethrows the FIRST return() error after closing everything", () => {
  const a = leaky("close a", { failClose: true });
  const b = leaky("close b", { failClose: true });
  const c = leaky("close c");
  const g = diagonalProduct(a.iterable, b.iterable, c.iterable);
  g.next();
  assert.throws(() => g.return(undefined), /close a/);
  assert.deepStrictEqual([a.state.closed, b.state.closed, c.state.closed], [1, 1, 1]);
});

test("diagonalProduct: break out of for-of surfaces a return() error when nothing else is in flight", () => {
  const a = leaky("close a");
  const b = leaky("close b", { failClose: true });
  assert.throws(() => {
    for (const _ of diagonalProduct(a.iterable, b.iterable)) break;
  }, /close b/);
  assert.deepStrictEqual([a.state.closed, b.state.closed], [1, 1]);
});

// ---- identity: sharing is keyed by the INPUT OBJECT -----------------------------------------

test("diagonalProduct: an array passed twice is one input: [Symbol.iterator]() runs once", () => {
  let opened = 0;
  const arr = [1, 2, 3];
  const input: Iterable<number> = {
    [Symbol.iterator]() {
      opened++;
      return arr[Symbol.iterator]();
    },
  };
  assert.strictEqual([...diagonalProduct(input, input)].length, 9);
  assert.strictEqual(opened, 1);
});

test("diagonalProduct: an iterator passed twice is one input (opened and closed once)", () => {
  const a = leaky("a");
  const run = diagonalProduct(a.iterable, a.iterable);
  for (let i = 0; i < 6; i++) run.next();
  run.return(undefined);
  assert.deepStrictEqual([a.state.opened, a.state.closed], [1, 1]);
});

test("diagonalProduct: distinct wrappers are distinct inputs, but a shared iterator is still closed once", () => {
  const a = leaky("a");
  const shared = a.iterable[Symbol.iterator]();
  const w1: Iterable<number> = { [Symbol.iterator]: () => shared };
  const w2: Iterable<number> = { [Symbol.iterator]: () => shared };
  const run = diagonalProduct(w1, w2);
  run.next();
  run.return(undefined);
  assert.strictEqual(a.state.closed, 1);
});

// ---- product ------------------------------------------------------------------------------

test("product: an error in flight wins over the first input's return() error", () => {
  const a = leaky("close a", { failClose: true });
  const g = product(a.iterable, [1, 2]);
  g.next();
  assert.throws(() => g.throw(new Error("in flight")), /in flight/);
  assert.strictEqual(a.state.closed, 1);
});

test("product: plain early exit rethrows the first input's return() error", () => {
  const a = leaky("close a", { failClose: true });
  const g = product(a.iterable, [1, 2]);
  g.next();
  assert.throws(() => g.return(undefined), /close a/);
  assert.strictEqual(a.state.closed, 1);
  const b = leaky("close b", { failClose: true });
  assert.throws(() => {
    for (const _ of product(b.iterable, [1])) break;
  }, /close b/);
});

test("product: sharing is keyed by the input object: an array twice is opened once, the first input included", () => {
  let opened = 0;
  const base = [1, 2];
  const input: Iterable<number> = {
    [Symbol.iterator]() {
      opened++;
      return base[Symbol.iterator]();
    },
  };
  assert.strictEqual([...product(input, input)].length, 4);
  assert.strictEqual(opened, 1);
  opened = 0;
  assert.strictEqual([...product([9], input, input)].length, 4);
  assert.strictEqual(opened, 1);
});

test("product: an iterator passed twice is one shared input", () => {
  function* g() {
    yield 1;
    yield 2;
  }
  const it = g();
  assert.deepStrictEqual([...product(it, it)], [...product([1, 2], [1, 2])]);
});

// ---- dependentProduct --------------------------------------------------------------------

test("dependentProduct: an error in flight wins; plain early exit rethrows the first return() error (deepest first)", () => {
  const a = leaky("close a", { failClose: true });
  const b = leaky("close b", { failClose: true });
  const make = () => dependentProduct(a.iterable, () => b.iterable);
  const g = make();
  g.next();
  assert.throws(() => g.throw(new Error("in flight")), /in flight/);
  assert.deepStrictEqual([a.state.closed, b.state.closed], [1, 1]);
  const a2 = leaky("close a", { failClose: true });
  const b2 = leaky("close b", { failClose: true });
  const g2 = dependentProduct(a2.iterable, () => b2.iterable);
  g2.next();
  assert.throws(() => g2.return(undefined), /close b/);
  assert.deepStrictEqual([a2.state.closed, b2.state.closed], [1, 1]);
});

test("dependentProduct: a maker returning an iterator already on the stack closes it exactly once", () => {
  const a = leaky("a");
  // the maker hands back the very iterator the first level is using
  const g = dependentProduct(a.iterable, () => a.iterable);
  g.next();
  g.return(undefined);
  assert.strictEqual(a.state.closed, 1);
});

test("dependentProduct: the same iterator returned by the maker at two levels closes once", () => {
  const a = leaky("a");
  const b = leaky("b");
  const g = dependentProduct(
    a.iterable,
    () => b.iterable,
    () => b.iterable,
  );
  g.next();
  g.return(undefined);
  assert.deepStrictEqual([a.state.closed, b.state.closed], [1, 1]);
});

test("dependentProduct: the same iterator in both positions is closed once on a thrown error too", () => {
  const a = leaky("a", { failClose: true });
  const g = dependentProduct(a.iterable, () => a.iterable);
  g.next();
  assert.throws(() => g.throw(new Error("in flight")), /in flight/);
  assert.strictEqual(a.state.closed, 1);
});
