import assert from "node:assert/strict";
import { test } from "node:test";
import { diagonalProduct } from "../src/index.ts";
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

test("diagonalProduct: distinct wrappers around one iterator share it and close it once", () => {
  const a = leaky("a");
  const shared = a.iterable[Symbol.iterator]();
  const w1: Iterable<number> = { [Symbol.iterator]: () => shared };
  const w2: Iterable<number> = { [Symbol.iterator]: () => shared };
  const run = diagonalProduct(w1, w2);
  const got = [run.next().value, run.next().value, run.next().value];
  assert.deepStrictEqual(got, [
    [0, 0],
    [0, 1],
    [1, 0],
  ]);
  run.return(undefined);
  assert.strictEqual(a.state.closed, 1);
});
