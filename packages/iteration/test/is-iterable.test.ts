import assert from "node:assert/strict";
import { test } from "node:test";
import { exhaustable, isAsyncIterable, isAsyncIterator, isIterable, isIterator } from "../src/index.ts";

const gen = function* () {
  yield 1;
};
const agen = async function* () {
  yield 1;
};

const samples: Array<[string, unknown, boolean, boolean]> = [
  // [label, value, sync iterable, async iterable]
  ["array", [], true, false],
  ["string", "abc", true, false],
  ["Set", new Set([1]), true, false],
  ["Map", new Map(), true, false],
  ["generator", gen(), true, false],
  ["async generator", agen(), false, true],
  ["plain object", {}, false, false],
  ["bare iterator (next only)", { next() {} }, false, false],
  ["null", null, false, false],
  ["undefined", undefined, false, false],
  ["number", 5, false, false],
  ["boolean", true, false, false],
  ["Symbol.iterator not a function", { [Symbol.iterator]: 1 }, false, false],
  ["Symbol.asyncIterator not a function", { [Symbol.asyncIterator]: "x" }, false, false],
  ["both protocols", { [Symbol.iterator]: () => ({}), [Symbol.asyncIterator]: () => ({}) }, true, true],
];

for (const [label, value, sync, async_] of samples) {
  test(`isIterable / isAsyncIterable: ${label}`, () => {
    assert.equal(isIterable(value), sync);
    assert.equal(isAsyncIterable(value), async_);
    assert.equal(exhaustable(value), sync || async_);
  });

  test(`deprecated isIterator / isAsyncIterator match the new names: ${label}`, () => {
    assert.equal(isIterator(value), isIterable(value));
    assert.equal(isAsyncIterator(value), isAsyncIterable(value));
  });
}

test("deprecated names are the same functions as the new names", () => {
  assert.equal(isIterator, isIterable);
  assert.equal(isAsyncIterator, isAsyncIterable);
});
