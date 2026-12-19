import assert from "node:assert/strict";
import { test } from "node:test";
import { isliceAsync, isliceSync, repeatAsync, repeatSync, teeAsync, teeSync } from "../src/index.ts";

// The uniform rule: a size or count argument must be an integer in its range (or Infinity where an
// unbounded value makes sense), and anything else throws a RangeError at the call, before the first
// item is pulled. Before, `isliceSync(x, 1.5)` yielded two items, `NaN` yielded everything,
// `repeatSync("x", 1.5)` yielded two items and `teeSync(1.5)` threw "Invalid array length".

const MATRIX: Array<[string, unknown]> = [
  ["0", 0],
  ["-1", -1],
  ["1.5", 1.5],
  ["NaN", Number.NaN],
  ["Infinity", Number.POSITIVE_INFINITY],
  ["undefined", undefined],
  ["null", null],
  ['"2"', "2"],
  ["2n", 2n],
];

/** Throws a RangeError at the call (not on the first next()) or returns the iterable. */
const outcome = (call: () => unknown): "RangeError" | "ok" => {
  try {
    call();
    return "ok";
  } catch (error) {
    assert.ok(error instanceof RangeError, `expected a RangeError, got ${String(error)}`);
    return "RangeError";
  }
};

const never = (): never => {
  throw new Error("the source must not be touched");
};
const untouched = { [Symbol.iterator]: never };
const untouchedAsync = { [Symbol.asyncIterator]: never };

// Expected outcome per matrix value, in matrix order, for each slot.
const ISLICE_STOP = ["ok", "RangeError", "RangeError", "RangeError", "ok", "ok", "ok", "RangeError", "RangeError"];
const ISLICE_START = [
  "ok",
  "RangeError",
  "RangeError",
  "RangeError",
  "RangeError",
  "ok",
  "ok",
  "RangeError",
  "RangeError",
];
const ISLICE_STEP = [
  "RangeError",
  "RangeError",
  "RangeError",
  "RangeError",
  "RangeError",
  "ok",
  "ok",
  "RangeError",
  "RangeError",
];
const REPEAT_TIMES = [
  "ok",
  "RangeError",
  "RangeError",
  "RangeError",
  "ok",
  "ok",
  "RangeError",
  "RangeError",
  "RangeError",
];

test("isliceSync/isliceAsync stop: the argument matrix", () => {
  MATRIX.forEach(([label, value], i) => {
    for (const [name, call] of [
      ["isliceSync", () => isliceSync(untouched as never, value as number)],
      ["isliceAsync", () => isliceAsync(untouchedAsync as never, value as number)],
    ] as const) {
      assert.equal(outcome(call), ISLICE_STOP[i], `${name}(x, ${label})`);
    }
  });
});

test("isliceSync/isliceAsync start and step: the argument matrix", () => {
  MATRIX.forEach(([label, value], i) => {
    const v = value as number;
    assert.equal(
      outcome(() => isliceSync(untouched as never, v, 10)),
      ISLICE_START[i],
      `isliceSync(x, ${label}, 10)`,
    );
    assert.equal(
      outcome(() => isliceAsync(untouchedAsync as never, v, 10)),
      ISLICE_START[i],
      `isliceAsync(x, ${label}, 10)`,
    );
    assert.equal(
      outcome(() => isliceSync(untouched as never, 0, 10, v)),
      ISLICE_STEP[i],
      `isliceSync(x, 0, 10, ${label})`,
    );
    assert.equal(
      outcome(() => isliceAsync(untouchedAsync as never, 0, 10, v)),
      ISLICE_STEP[i],
      `isliceAsync(x, 0, 10, ${label})`,
    );
  });
});

test("isliceSync: null and undefined mean 'none'; Infinity stops nowhere", () => {
  const data = [0, 1, 2, 3, 4, 5];
  assert.deepEqual([...isliceSync(data)], data);
  assert.deepEqual([...isliceSync(data, undefined)], data);
  assert.deepEqual([...isliceSync(data, null)], data);
  assert.deepEqual([...isliceSync(data, Number.POSITIVE_INFINITY)], data);
  assert.deepEqual([...isliceSync(data, null, null, null)], data);
  assert.deepEqual([...isliceSync(data, 2, null, 2)], [2, 4]);
  assert.deepEqual([...isliceSync(data, undefined, 3)], [0, 1, 2]);
  assert.deepEqual([...isliceSync(data, 0)], []);
});

test("isliceAsync: null and undefined mean 'none'", async () => {
  const collect = async (it: AsyncIterable<number>) => {
    const out: number[] = [];
    for await (const x of it) out.push(x);
    return out;
  };
  assert.deepEqual(await collect(isliceAsync([0, 1, 2, 3], null, null, null)), [0, 1, 2, 3]);
  assert.deepEqual(await collect(isliceAsync([0, 1, 2, 3], 1, Number.POSITIVE_INFINITY, 2)), [1, 3]);
  assert.deepEqual(await collect(isliceAsync([0, 1, 2, 3], 0)), []);
});

test("repeatSync/repeatAsync times: the argument matrix", () => {
  MATRIX.forEach(([label, value], i) => {
    assert.equal(
      outcome(() => repeatSync("x", value as number)),
      REPEAT_TIMES[i],
      `repeatSync("x", ${label})`,
    );
    assert.equal(
      outcome(() => repeatAsync("x", value as number)),
      REPEAT_TIMES[i],
      `repeatAsync("x", ${label})`,
    );
  });
});

test("repeatSync/repeatAsync: counts and the infinite default", async () => {
  assert.deepEqual([...repeatSync("x", 0)], []);
  assert.deepEqual([...repeatSync("x", 2)], ["x", "x"]);
  const it = repeatSync("x");
  assert.equal(it.next().value, "x");
  assert.equal(repeatSync("x", Number.POSITIVE_INFINITY).next().value, "x");
  const out: string[] = [];
  for await (const x of repeatAsync("y", 2)) out.push(x);
  assert.deepEqual(out, ["y", "y"]);
  assert.equal((await repeatAsync("y").next()).value, "y");
});

test("teeSync/teeAsync num: the argument matrix", () => {
  // Every matrix value throws at the call (1 and 2, not in the matrix, are accepted).
  for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, undefined, null, "2", 2n]) {
    assert.throws(() => teeSync(bad as number), RangeError, `teeSync(${String(bad)})`);
    assert.throws(() => teeAsync(bad as number), RangeError, `teeAsync(${String(bad)})`);
  }
  assert.equal(teeSync(1)([1, 2]).length, 1);
  assert.equal(teeSync(3)([1, 2]).length, 3);
  assert.equal(teeAsync(2)([1, 2]).length, 2);
});

test("the error names the function and the bad value", () => {
  assert.throws(() => isliceSync([], 1.5), /islice.*1\.5/);
  assert.throws(() => repeatSync("x", Number.NaN), /repeat.*NaN/);
  assert.throws(() => teeSync(1.5), /tee.*1\.5/);
});
