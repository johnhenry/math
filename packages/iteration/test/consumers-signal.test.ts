import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import { firstAsync, nthAsync, nthSync } from "../src/index.ts";

async function* numbers(): AsyncGenerator<number> {
  for (let i = 0; ; i++) yield i;
}

test("nthAsync/firstAsync remove their abort listener when they return", async () => {
  const { signal } = new AbortController();
  assert.strictEqual(getEventListeners(signal, "abort").length, 0);
  assert.strictEqual(await nthAsync(numbers(), 2, undefined, { signal }), 2);
  assert.strictEqual(getEventListeners(signal, "abort").length, 0, "listener left after a hit");
  assert.strictEqual(await nthAsync([1], 5, "none", { signal }), "none");
  assert.strictEqual(getEventListeners(signal, "abort").length, 0, "listener left after exhaustion");
  assert.strictEqual(await firstAsync(numbers(), undefined, { signal }), 0);
  assert.strictEqual(getEventListeners(signal, "abort").length, 0, "listener left after firstAsync");
  const failing = {
    [Symbol.asyncIterator]: () => ({
      next: () => Promise.reject(new Error("boom")),
    }),
  };
  await assert.rejects(nthAsync(failing, 0, undefined, { signal }), /boom/);
  assert.strictEqual(getEventListeners(signal, "abort").length, 0, "listener left after a source error");
});

test("nthAsync rejects on abort while awaiting a hung source", async () => {
  const ac = new AbortController();
  let closed = false;
  const hung = {
    [Symbol.asyncIterator]: () => ({
      next: () => new Promise<never>(() => {}),
      return: async () => {
        closed = true;
        return { done: true as const, value: undefined };
      },
    }),
  };
  const pending = nthAsync(hung, 0, undefined, { signal: ac.signal });
  ac.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.ok(closed, "source closed on abort");
  assert.strictEqual(getEventListeners(ac.signal, "abort").length, 0);
});

test("firstAsync accepts a sync iterable; nth with a negative index returns the default", async () => {
  assert.strictEqual(await firstAsync([7, 8]), 7);
  assert.strictEqual(await firstAsync([], "d"), "d");
  assert.strictEqual(nthSync([1, 2, 3], -1, "d"), "d");
  assert.strictEqual(await nthAsync([1, 2, 3], -1, "d"), "d");
});
