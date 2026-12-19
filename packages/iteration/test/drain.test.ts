import assert from "node:assert/strict";
import { test } from "node:test";
import { type ReducerStep, reduceAsync, reduceSync } from "../src/index.ts";
import { asyncFromArray } from "./helpers.ts";

// A step written like downstream consumers do: push many items, return the same buffer.
const burst =
  (n: number): ReducerStep<number> =>
  (init, item) => {
    for (let i = 0; i < n; i++) init.push(item * n + i);
    return init;
  };

test("drain: 200k items from one step finish in linear time (sync)", () => {
  const n = 200_000;
  const t0 = performance.now();
  let count = 0;
  let last = -1;
  let ordered = true;
  for (const v of reduceSync<number, number>([1], burst(n))) {
    if (v !== n + count) ordered = false;
    last = v;
    count++;
  }
  const ms = performance.now() - t0;
  assert.equal(count, n);
  assert.equal(last, 2 * n - 1);
  assert.ok(ordered, "emission order preserved");
  assert.ok(ms < 1500, `drain took ${ms.toFixed(0)} ms (quadratic drain is ~6000 ms)`);
});

test("drain: 200k items from one step finish in linear time (async)", async () => {
  const n = 200_000;
  const t0 = performance.now();
  let count = 0;
  let ordered = true;
  for await (const v of reduceAsync<number, number>(asyncFromArray([1]), burst(n))) {
    if (v !== n + count) ordered = false;
    count++;
  }
  const ms = performance.now() - t0;
  assert.equal(count, n);
  assert.ok(ordered, "emission order preserved");
  assert.ok(ms < 1500, `drain took ${ms.toFixed(0)} ms (quadratic drain is ~6000 ms)`);
});

test("drain: matches reference across steps, complete flush and buffer aliasing", async () => {
  const step: ReducerStep<number> = (init, item) => {
    for (let i = 0; i <= item; i++) init.push(`${item}:${i}` as unknown as number);
    return init;
  };
  step.complete = (init) => {
    init.push("end-a" as unknown as number, "end-b" as unknown as number);
    return init;
  };
  const src = [0, 3, 1, 4, 0, 2];
  const expected: unknown[] = [];
  for (const item of src) for (let i = 0; i <= item; i++) expected.push(`${item}:${i}`);
  expected.push("end-a", "end-b");
  assert.deepStrictEqual([...reduceSync(src, step)], expected);
  const out: unknown[] = [];
  for await (const v of reduceAsync(asyncFromArray(src), step)) out.push(v);
  assert.deepStrictEqual(out, expected);
});

test("drain: early return leaves only the unconsumed items in the caller's buffer", () => {
  const buf: unknown[] = [];
  const gen = reduceSync<number, number>([1], burst(5), buf);
  assert.equal(gen.next().value, 5);
  assert.equal(gen.next().value, 6);
  gen.return(undefined);
  assert.deepStrictEqual(buf, [7, 8, 9]);
});

test("drain: the buffer is empty between steps (step sees the same drained array)", () => {
  const buf: unknown[] = [];
  const seen: number[] = [];
  const step: ReducerStep<number> = (init, item) => {
    seen.push(init.length);
    assert.equal(init, buf);
    init.push(item, item);
    return init;
  };
  assert.deepStrictEqual([...reduceSync([1, 2, 3], step, buf)], [1, 1, 2, 2, 3, 3]);
  assert.deepStrictEqual(seen, [0, 0, 0]);
  assert.deepStrictEqual(buf, []);
});
