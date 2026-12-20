// The 0.3.0 API-consistency decisions: nth never errors (an invalid index is "not found" and the source
// is not touched), chunked takes the iterable first (size first still works, deprecated), and a tee with
// no `num` says it needs one.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { chunkedAsync, chunkedSync, nthAsync, nthSync, teeAsync, teeSync } from "../src/index.ts";
import { closable, closableAsync, collect } from "./helpers.ts";

const INDEX_MATRIX: Array<[label: string, n: unknown, expected: number | "default"]> = [
  ["0", 0, 10],
  ["1", 1, 20],
  ["-1", -1, "default"],
  ["1.5", 1.5, "default"],
  ["NaN", Number.NaN, "default"],
  ["Infinity", Number.POSITIVE_INFINITY, "default"],
  ['"2"', "2", "default"],
  ["2n", 2n, "default"],
  ["undefined", undefined, "default"],
  ["null", null, "default"],
];

describe("nthSync/nthAsync: an invalid index is 'not found', never an error", () => {
  for (const [label, n, expected] of INDEX_MATRIX) {
    const want = expected === "default" ? "dflt" : expected;
    test(`nthSync(.., ${label})`, () => {
      assert.equal(nthSync([10, 20, 30], n as number, "dflt"), want);
      assert.equal(nthSync([10, 20, 30], n as number), expected === "default" ? undefined : expected);
    });
    test(`nthAsync(.., ${label}), with and without a signal`, async () => {
      assert.equal(await nthAsync([10, 20, 30], n as number, "dflt"), want);
      const { signal } = new AbortController();
      assert.equal(await nthAsync([10, 20, 30], n as number, "dflt", { signal }), want);
      assert.equal(await nthAsync([10, 20, 30], n as number), expected === "default" ? undefined : expected);
    });
  }

  test("an invalid index does not pull from, or close, the source", async () => {
    for (const [label, n, expected] of INDEX_MATRIX) {
      if (expected !== "default") continue;
      const sync = closable(5);
      assert.equal(nthSync(sync, n as number, "d"), "d", label);
      assert.equal(sync.pulled, 0, `nthSync ${label}: pulled`);
      assert.equal(sync.closed, 0, `nthSync ${label}: closed`);
      const asyncSrc = closableAsync(5);
      assert.equal(await nthAsync(asyncSrc, n as number, "d"), "d", label);
      assert.equal(asyncSrc.pulled, 0, `nthAsync ${label}: pulled`);
      assert.equal(asyncSrc.closed, 0, `nthAsync ${label}: closed`);
      const signalSrc = closableAsync(5);
      assert.equal(await nthAsync(signalSrc, n as number, "d", { signal: new AbortController().signal }), "d", label);
      assert.equal(signalSrc.pulled, 0, `nthAsync+signal ${label}: pulled`);
    }
  });

  test("an out-of-range integer index still drains the source and returns the default", () => {
    const src = closable(3);
    assert.equal(nthSync(src, 7, "d"), "d");
    assert.equal(src.pulled, 4);
  });

  test("a valid index pulls exactly n + 1 items and closes the source", async () => {
    const sync = closable();
    assert.equal(nthSync(sync, 2), 2);
    assert.deepEqual([sync.pulled, sync.closed], [3, 1]);
    const asyncSrc = closableAsync();
    assert.equal(await nthAsync(asyncSrc, 2), 2);
    assert.deepEqual([asyncSrc.pulled, asyncSrc.closed], [3, 1]);
  });
});

describe("chunkedSync/chunkedAsync: iterable first, size first still works (deprecated)", () => {
  const xs = [1, 2, 3, 4, 5];
  test("canonical order", async () => {
    assert.deepEqual([...chunkedSync(xs, 2)], [[1, 2], [3, 4], [5]]);
    assert.deepEqual(await collect(chunkedAsync(xs, 2)), [[1, 2], [3, 4], [5]]);
  });
  test("deprecated order gives the same output", async () => {
    assert.deepEqual([...chunkedSync(2, xs)], [[1, 2], [3, 4], [5]]);
    assert.deepEqual(await collect(chunkedAsync(2, xs)), [[1, 2], [3, 4], [5]]);
  });
  test("async twin accepts an async iterable in both orders", async () => {
    const make = () =>
      (async function* () {
        yield* xs;
      })();
    assert.deepEqual(await collect(chunkedAsync(make(), 2)), [[1, 2], [3, 4], [5]]);
    assert.deepEqual(await collect(chunkedAsync(2, make())), [[1, 2], [3, 4], [5]]);
  });
  test("a string is an iterable, so it is the source when it comes first", () => {
    assert.deepEqual([...chunkedSync("abcde", 2)], [["a", "b"], ["c", "d"], ["e"]]);
  });
  test("invalid sizes throw a RangeError at the call, in both orders", () => {
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "2", 2n, undefined, null]) {
      assert.throws(() => chunkedSync(xs, bad as number), RangeError, `iterable first, ${String(bad)}`);
      assert.throws(() => chunkedAsync(xs, bad as number), RangeError, `iterable first, ${String(bad)}`);
      assert.throws(() => chunkedSync(bad as number, xs), RangeError, `size first, ${String(bad)}`);
      assert.throws(() => chunkedAsync(bad as number, xs), RangeError, `size first, ${String(bad)}`);
    }
  });
  test("an invalid size touches neither source order's source", () => {
    const a = closable(5);
    const b = closable(5);
    assert.throws(() => chunkedSync(a, 0), RangeError);
    assert.throws(() => chunkedSync(0, b), RangeError);
    assert.deepEqual([a.pulled, a.closed, b.pulled, b.closed], [0, 0, 0, 0]);
  });
  test("two numbers: a TypeError (no iterable), or the RangeError for a bad size", () => {
    assert.throws(() => chunkedSync(2, 3 as never), TypeError);
    assert.throws(() => chunkedAsync(2, 3 as never), TypeError);
    assert.throws(() => chunkedSync(2n as never, 3 as never), RangeError);
    assert.throws(() => chunkedSync(0, 3 as never), RangeError);
    assert.throws(() => chunkedSync(3 as never, 2), TypeError);
  });
  test("both orders pull the same number of items", () => {
    const a = closable();
    const b = closable();
    const ga = chunkedSync(a, 2);
    const gb = chunkedSync(2, b);
    ga.next();
    gb.next();
    assert.deepEqual([a.pulled, b.pulled], [2, 2]);
    ga.return(undefined);
    gb.return(undefined);
    assert.deepEqual([a.closed, b.closed], [1, 1]);
  });
});

describe("teeSync/teeAsync with no num", () => {
  test("throws a RangeError that says num is required", () => {
    assert.throws(() => (teeSync as () => unknown)(), {
      name: "RangeError",
      message: /num is required: an integer >= 1/,
    });
    assert.throws(() => (teeAsync as () => unknown)(), {
      name: "RangeError",
      message: /num is required: an integer >= 1/,
    });
    assert.throws(() => teeSync(undefined as never), /num is required/);
  });
  test("other bad values keep the old message", () => {
    assert.throws(() => teeSync(0), /num must be an integer >= 1, got 0/);
  });
});
