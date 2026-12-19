import assert from "node:assert/strict";
import { test } from "node:test";
import { HALT, type ReducerStep, reduceAsync, reduceSync, transducers } from "../src/index.ts";
import { asyncFromArray } from "./helpers.ts";

// A step written like downstream consumers do: push many items, return the same buffer.
const burst =
  (n: number): ReducerStep<number> =>
  (init, item) => {
    for (let i = 0; i < n; i++) init.push(item * n + i);
    return init;
  };

/**
 * Wall-clock bounds are not reliable on a loaded shared machine (the old 1500 ms bound failed
 * intermittently even on the linear drain). The quadratic cost comes from `Array.prototype.shift()`
 * on a large buffer, so count those calls instead: the count is deterministic under any load.
 * Only arrays longer than SHIFT_THRESHOLD are counted, so unrelated small shifts (test runner,
 * streams) never register. The old `while (init.length) yield init.shift()` drain makes ~n counted
 * calls; the index drain makes none. A loose time bound stays as a backstop against other
 * quadratic shapes (the quadratic drain takes several seconds, so it is far above machine noise).
 */
const SHIFT_THRESHOLD = 1000;
const countLargeShifts = async <T>(run: () => T | Promise<T>): Promise<{ result: T; shifts: number; ms: number }> => {
  const original = Array.prototype.shift;
  let shifts = 0;
  Array.prototype.shift = function (this: unknown[]) {
    if (this.length > SHIFT_THRESHOLD) shifts++;
    return original.call(this);
  } as typeof Array.prototype.shift;
  const t0 = performance.now();
  try {
    const result = await run();
    return { result, shifts, ms: performance.now() - t0 };
  } finally {
    Array.prototype.shift = original;
  }
};

test("drain: 200k items from one step finish in linear time (sync)", async () => {
  const n = 200_000;
  let count = 0;
  let last = -1;
  let ordered = true;
  const { shifts, ms } = await countLargeShifts(() => {
    for (const v of reduceSync<number, number>([1], burst(n))) {
      if (v !== n + count) ordered = false;
      last = v;
      count++;
    }
  });
  assert.equal(count, n);
  assert.equal(last, 2 * n - 1);
  assert.ok(ordered, "emission order preserved");
  assert.equal(shifts, 0, "drain must not shift() a large buffer (quadratic)");
  assert.ok(ms < 20_000, `drain took ${ms.toFixed(0)} ms`);
});

test("drain: 200k items from one step finish in linear time (async)", async () => {
  const n = 200_000;
  let count = 0;
  let ordered = true;
  const { shifts, ms } = await countLargeShifts(async () => {
    for await (const v of reduceAsync<number, number>(asyncFromArray([1]), burst(n))) {
      if (v !== n + count) ordered = false;
      count++;
    }
  });
  assert.equal(count, n);
  assert.ok(ordered, "emission order preserved");
  assert.equal(shifts, 0, "drain must not shift() a large buffer (quadratic)");
  assert.ok(ms < 20_000, `drain took ${ms.toFixed(0)} ms`);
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

// A step that halts after two items, as take(2) does.
const haltingStep = (): ReducerStep<number> => {
  let n = 0;
  return (init, item) => {
    if (n >= 2) return HALT;
    n++;
    init.push(item);
    return init;
  };
};

test("ignore_halt: a HALT from the step is ignored, not used as the buffer (sync)", () => {
  assert.deepEqual([...reduceSync([1, 2, 3, 4, 5], haltingStep(), [], true)], [1, 2]);
});

test("ignore_halt: a HALT from the step is ignored, not used as the buffer (async)", async () => {
  const out: number[] = [];
  for await (const v of reduceAsync<number, number>(asyncFromArray([1, 2, 3, 4, 5]), haltingStep(), [], true))
    out.push(v);
  assert.deepEqual(out, [1, 2]);
});

test("ignore_halt: take(2) through reduceSync/reduceAsync still yields its two items", async () => {
  const emit: ReducerStep<number> = (b, i) => {
    b.push(i);
    return b;
  };
  assert.deepEqual([...reduceSync([1, 2, 3, 4], transducers.take<number>(2)(emit), [], true)], [1, 2]);
  const out: number[] = [];
  for await (const v of reduceAsync<number, number>(
    asyncFromArray([1, 2, 3, 4]),
    transducers.take<number>(2)(emit),
    [],
    true,
  ))
    out.push(v);
  assert.deepEqual(out, [1, 2]);
});
