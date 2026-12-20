// Flat functions added alongside the Python-itertools set: chunked, scan, intersperse, tap, reject,
// mapAsync/filterAsync/flatMapAsync, roundRobin, interleave, partition, rangeSync/rangeAsync, plus the
// windowed size check and the countSync/countAsync increment check. Every function is compared with an
// array/loop reference on seeded random inputs (sync, async, and a sync iterable handed to the async twin).
// Closing and pull counts for the single-input ones are also in cleanup-matrix.test.ts and pull-count.test.ts.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  chunkedAsync,
  chunkedSync,
  countAsync,
  countBigAsync,
  countBigSync,
  countSync,
  filterAsync,
  flatMapAsync,
  interleaveAsync,
  interleaveSync,
  intersperseAsync,
  intersperseSync,
  mapAsync,
  partitionAsync,
  partitionSync,
  rangeAsync,
  rangeSync,
  rejectAsync,
  rejectSync,
  roundRobinAsync,
  roundRobinSync,
  scanAsync,
  scanSync,
  tapAsync,
  tapSync,
  windowedAsync,
  windowedSync,
} from "../src/index.ts";
import { asyncFromArray, closable, closableAsync, collect, flush, SOURCE_BOOM } from "./helpers.ts";

/** Seeded PRNG (mulberry32), so a failure reproduces. */
const mulberry32 = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const BAD_SIZES: unknown[] = [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, undefined, "2", 2n];

/** Three ways to hand the same items to an async function. */
const asyncInputs = (items: number[]): Array<[string, () => AsyncIterable<number> | Iterable<number>]> => [
  ["array", () => items],
  ["async generator", () => asyncFromArray(items)],
  [
    "sync generator",
    () =>
      (function* () {
        yield* items;
      })(),
  ],
];

const randomArray = (rand: () => number, max = 25): number[] =>
  Array.from({ length: Math.floor(rand() * (max + 1)) }, () => Math.floor(rand() * 10));

// --- references --------------------------------------------------------------------------------
const refChunked = <T>(size: number, xs: T[]): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
};
const refScan = <T, A>(fn: (a: A, x: T) => A, init: A, xs: T[]): A[] => {
  const out: A[] = [];
  let acc = init;
  for (const x of xs) {
    acc = fn(acc, x);
    out.push(acc);
  }
  return out;
};
const refIntersperse = <T, S>(sep: S, xs: T[]): Array<T | S> => {
  const out: Array<T | S> = [];
  xs.forEach((x, i) => {
    if (i > 0) out.push(sep);
    out.push(x);
  });
  return out;
};
const refRoundRobin = <T>(lists: T[][]): T[] => {
  const out: T[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]!);
  return out;
};
const refInterleave = <T>(lists: T[][]): T[] => {
  if (lists.length === 0) return [];
  const rounds = Math.min(...lists.map((l) => l.length));
  const out: T[] = [];
  for (let i = 0; i < rounds; i++) for (const l of lists) out.push(l[i]!);
  return out;
};

describe("single-input flat functions match a loop on seeded random input", () => {
  const rand = mulberry32(137);
  for (let round = 0; round < 40; round++) {
    const xs = randomArray(rand);
    const size = 1 + Math.floor(rand() * 7);
    const sep = -1;
    const fn = (a: number, x: number) => a * 3 + x;
    const pred = (x: number) => x % 3 === 0;
    test(`round ${round} (${xs.length} items)`, async () => {
      assert.deepEqual([...chunkedSync(xs, size)], refChunked(size, xs));
      assert.deepEqual([...scanSync(fn, 1, xs)], refScan(fn, 1, xs));
      assert.deepEqual([...intersperseSync(sep, xs)], refIntersperse(sep, xs));
      assert.deepEqual(
        [...rejectSync(pred, xs)],
        xs.filter((x) => !pred(x)),
      );
      const seen: number[] = [];
      assert.deepEqual([...tapSync((x) => seen.push(x), xs)], xs);
      assert.deepEqual(seen, xs);
      assert.deepEqual(partitionSync(pred, xs), [xs.filter(pred), xs.filter((x) => !pred(x))]);
      for (const [kind, make] of asyncInputs(xs)) {
        const label = `async twin, ${kind} input`;
        assert.deepEqual(await collect(chunkedAsync(make(), size)), refChunked(size, xs), `chunked, ${label}`);
        assert.deepEqual(await collect(scanAsync(fn, 1, make())), refScan(fn, 1, xs), `scan, ${label}`);
        assert.deepEqual(
          await collect(intersperseAsync(sep, make())),
          refIntersperse(sep, xs),
          `intersperse, ${label}`,
        );
        assert.deepEqual(
          await collect(rejectAsync(pred, make())),
          xs.filter((x) => !pred(x)),
          `reject, ${label}`,
        );
        const seenAsync: number[] = [];
        assert.deepEqual(await collect(tapAsync((x) => seenAsync.push(x), make())), xs, `tap, ${label}`);
        assert.deepEqual(seenAsync, xs);
        assert.deepEqual(await partitionAsync(pred, make()), [xs.filter(pred), xs.filter((x) => !pred(x))], label);
        assert.deepEqual(
          await collect(mapAsync((x) => x * 2, make())),
          xs.map((x) => x * 2),
          `map, ${label}`,
        );
        assert.deepEqual(await collect(filterAsync(pred, make())), xs.filter(pred), `filter, ${label}`);
        assert.deepEqual(
          await collect(flatMapAsync((x) => [x, x], make())),
          xs.flatMap((x) => [x, x]),
          `flatMap, ${label}`,
        );
      }
    });
  }

  test("chunked keeps a short last chunk and nothing for empty input", () => {
    assert.deepEqual([...chunkedSync([1, 2, 3], 2)], [[1, 2], [3]]);
    assert.deepEqual([...chunkedSync([], 2)], []);
  });

  test("scan does not emit the seed; intersperse puts nothing before the first or after the last", () => {
    assert.deepEqual([...scanSync((a, x) => a + x, 100, [1, 2])], [101, 103]);
    assert.deepEqual([...intersperseSync(",", ["a"])], ["a"]);
  });

  test("mapAsync/filterAsync/flatMapAsync pass the index like the native helpers; mapAsync awaits promises", async () => {
    assert.deepEqual(await collect(mapAsync((x, i) => `${x}${i}`, ["a", "b"])), ["a0", "b1"]);
    assert.deepEqual(await collect(filterAsync((_x, i) => i % 2 === 0, ["a", "b", "c"])), ["a", "c"]);
    assert.deepEqual(await collect(flatMapAsync((x, i) => [x, i], ["a", "b"])), ["a", 0, "b", 1]);
    assert.deepEqual(await collect(mapAsync(async (x: number) => x + 1, [1, 2])), [2, 3]);
  });

  test("the index restarts for every call, not for every function", async () => {
    const f = (x: string, i: number) => `${x}${i}`;
    assert.deepEqual(await collect(mapAsync(f, ["a"])), ["a0"]);
    assert.deepEqual(await collect(mapAsync(f, ["a"])), ["a0"]);
  });

  test("a callback that is not a function throws a TypeError at the call", () => {
    assert.throws(() => scanSync(undefined as never, 0, []), TypeError);
    assert.throws(() => mapAsync(undefined as never, []), TypeError);
  });

  test("a rejecting mapAsync callback closes the source and rejects", async () => {
    const src = closableAsync();
    await assert.rejects(
      collect(
        mapAsync(async (x: number) => {
          if (x === 1) throw new Error("nope");
          return x;
        }, src),
      ),
      { message: "nope" },
    );
    await flush(1);
    assert.equal(src.closed, 1);
  });
});

describe("argument matrices: invalid sizes throw a RangeError at the call, not at the first next()", () => {
  for (const bad of BAD_SIZES) {
    test(`chunked(${typeof bad === "bigint" ? `${bad}n` : (JSON.stringify(bad) ?? "undefined")})`, () => {
      assert.throws(() => chunkedSync([1], bad as number), RangeError);
      assert.throws(() => chunkedAsync([1], bad as number), RangeError);
    });
    test(`windowed(.., ${typeof bad === "bigint" ? `${bad}n` : (JSON.stringify(bad) ?? "undefined")})`, () => {
      assert.throws(() => windowedSync([1, 2], bad as number), RangeError);
      assert.throws(() => windowedAsync([1, 2], bad as number), RangeError);
    });
  }
  test("valid sizes are accepted", () => {
    assert.deepEqual([...chunkedSync([1, 2], 1)], [[1], [2]]);
    assert.deepEqual([...windowedSync([1, 2, 3], 1)], [[1], [2], [3]]);
  });
  test("an invalid size does not touch the source", () => {
    const src = closable(5);
    assert.throws(() => chunkedSync(src, 0), RangeError);
    assert.throws(() => windowedSync(src, 0), RangeError);
    assert.equal(src.pulled, 0);
    assert.equal(src.closed, 0);
  });
});

describe("roundRobin and interleave", () => {
  const rand = mulberry32(142);
  for (let round = 0; round < 40; round++) {
    const lists = Array.from({ length: Math.floor(rand() * 5) }, () => randomArray(rand, 6));
    test(`round ${round} (${lists.map((l) => l.length).join(",") || "no inputs"})`, async () => {
      assert.deepEqual([...roundRobinSync(...lists)], refRoundRobin(lists));
      assert.deepEqual([...interleaveSync(...lists)], refInterleave(lists));
      // one-shot generators
      const gens = () =>
        lists.map((l) =>
          (function* () {
            yield* l;
          })(),
        );
      assert.deepEqual([...roundRobinSync(...gens())], refRoundRobin(lists));
      assert.deepEqual([...interleaveSync(...gens())], refInterleave(lists));
      assert.deepEqual(await collect(roundRobinAsync(...lists)), refRoundRobin(lists));
      assert.deepEqual(await collect(interleaveAsync(...lists)), refInterleave(lists));
      assert.deepEqual(await collect(roundRobinAsync(...lists.map(asyncFromArray))), refRoundRobin(lists));
      assert.deepEqual(await collect(interleaveAsync(...lists.map(asyncFromArray))), refInterleave(lists));
    });
  }

  test("documented examples", () => {
    assert.deepEqual([...roundRobinSync([1, 2, 3], [4], [5, 6])], [1, 4, 5, 2, 6, 3]);
    // interleave stops at the shortest input; 3 was read but belongs to an incomplete round
    assert.deepEqual([...interleaveSync([1, 2, 3], [4, 5])], [1, 4, 2, 5]);
  });

  test("zero inputs, and empty inputs", async () => {
    assert.deepEqual([...roundRobinSync()], []);
    assert.deepEqual([...interleaveSync()], []);
    assert.deepEqual(await collect(roundRobinAsync()), []);
    assert.deepEqual(await collect(interleaveAsync()), []);
    assert.deepEqual([...roundRobinSync([], [])], []);
    assert.deepEqual([...roundRobinSync([], [1])], [1]);
    assert.deepEqual([...interleaveSync([], [1])], []);
  });

  test("one input is passed through", () => {
    assert.deepEqual([...roundRobinSync([1, 2])], [1, 2]);
    assert.deepEqual([...interleaveSync([1, 2])], [1, 2]);
  });

  test("the same iterator twice is pulled twice per round and closed once", async () => {
    const make = () => closable(5);
    const a = make();
    assert.deepEqual([...roundRobinSync(a, a)], [0, 1, 2, 3, 4]);
    assert.equal(a.closed, 0, "an iterator that ended is not closed");
    const b = make();
    const it = roundRobinSync(b, b);
    it.next();
    it.return(undefined);
    assert.equal(b.closed, 1);
    const c = make();
    const jt = interleaveSync(c, c);
    assert.deepEqual([jt.next().value, jt.next().value], [0, 1]);
    jt.return(undefined);
    assert.equal(c.closed, 1);
    const d = closableAsync(5);
    const kt = roundRobinAsync(d, d);
    await kt.next();
    await kt.return(undefined);
    assert.equal(d.closed, 1);
    // interleave over the same iterator takes consecutive pairs: 0,1 then 2,3, and the lone 4 is dropped
    assert.deepEqual(
      [
        ...interleaveSync(
          ...(() => {
            const s = [0, 1, 2, 3, 4][Symbol.iterator]();
            return [s, s];
          })(),
        ),
      ],
      [0, 1, 2, 3],
    );
  });

  test("interleave pulls a whole round before yielding from it; the rest are closed", () => {
    const a = closable(1);
    const b = closable(10);
    const c = closable(10);
    assert.deepEqual([...interleaveSync(a, b, c)], [0, 0, 0]);
    // round 2: a ended, b was not pulled, so b and c are closed, a is not
    assert.equal(a.pulled, 2);
    assert.equal(a.closed, 0);
    assert.equal(b.pulled, 1);
    assert.equal(b.closed, 1);
    assert.equal(c.pulled, 1);
    assert.equal(c.closed, 1);
  });

  test("roundRobin closes nothing that ended, and everything that did not on early exit", () => {
    const a = closable(1);
    const b = closable(10);
    const it = roundRobinSync(a, b);
    assert.deepEqual([it.next().value, it.next().value, it.next().value], [0, 0, 1]);
    it.return(undefined);
    assert.equal(a.closed, 0);
    assert.equal(b.closed, 1);
  });

  test("a source that threw is not closed; the others are, once", async () => {
    for (const fnName of ["roundRobin", "interleave"] as const) {
      const sync = fnName === "roundRobin" ? roundRobinSync : interleaveSync;
      const a = closable(10, { throwAt: 1 });
      const b = closable(10);
      assert.throws(() => [...sync(a, b)], { message: SOURCE_BOOM });
      assert.equal(a.closed, 0, `${fnName}: thrower`);
      assert.equal(b.closed, 1, `${fnName}: other`);
      const asyncFn = fnName === "roundRobin" ? roundRobinAsync : interleaveAsync;
      const c = closableAsync(10, { throwAt: 1 });
      const d = closableAsync(10);
      await assert.rejects(collect(asyncFn(c, d)), { message: SOURCE_BOOM });
      await flush(1);
      assert.equal(c.closed, 0, `${fnName} async: thrower`);
      assert.equal(d.closed, 1, `${fnName} async: other`);
    }
  });

  test("an input that is not iterable closes the ones already opened", () => {
    const a = closable(10);
    assert.throws(() => [...roundRobinSync(a, 5 as never)], TypeError);
    assert.equal(a.closed, 1);
  });

  test("async: one next() outstanding at a time, in turn (fair and bounded)", async () => {
    const log: string[] = [];
    let outstanding = 0;
    let maxOutstanding = 0;
    const source = (name: string, n: number, delay: number): AsyncIterable<string> => ({
      [Symbol.asyncIterator]() {
        let i = 0;
        return {
          async next() {
            log.push(`${name}?`);
            maxOutstanding = Math.max(maxOutstanding, ++outstanding);
            await new Promise((r) => setTimeout(r, delay));
            outstanding--;
            return i < n ? { value: `${name}${i++}`, done: false } : { value: undefined, done: true };
          },
        };
      },
    });
    // a is slow and b is fast: round robin still alternates, it never lets b run ahead
    const out = await collect(roundRobinAsync(source("a", 2, 8), source("b", 3, 0)));
    assert.deepEqual(out, ["a0", "b0", "a1", "b1", "b2"]);
    assert.equal(maxOutstanding, 1);
    assert.deepEqual(log.slice(0, 4), ["a?", "b?", "a?", "b?"]);
    log.length = 0;
    await collect(interleaveAsync(source("a", 2, 4), source("b", 2, 0)));
    assert.deepEqual(log.slice(0, 4), ["a?", "b?", "a?", "b?"]);
    assert.equal(maxOutstanding, 1);
  });
});

describe("partition", () => {
  test("splits into [passing, failing], keeping order, and is eager", () => {
    assert.deepEqual(
      partitionSync((x: number) => x > 2, [1, 5, 2, 3]),
      [
        [5, 3],
        [1, 2],
      ],
    );
    assert.deepEqual(
      partitionSync(() => true, []),
      [[], []],
    );
  });
  test("reads the whole source and closes nothing that ended", async () => {
    const src = closable(5);
    partitionSync((x) => x % 2 === 0, src);
    assert.equal(src.pulled, 6);
    assert.equal(src.closed, 0);
    const asrc = closableAsync(5);
    assert.deepEqual(await partitionAsync((x) => x % 2 === 0, asrc), [
      [0, 2, 4],
      [1, 3],
    ]);
    assert.equal(asrc.pulled, 6);
    assert.equal(asrc.closed, 0);
  });
  test("a type guard narrows both arrays", () => {
    const [strings, others] = partitionSync((x): x is string => typeof x === "string", ["a", 1, "b"] as Array<
      string | number
    >);
    const s: string[] = strings;
    const o: number[] = others;
    assert.deepEqual([s, o], [["a", "b"], [1]]);
  });
});

describe("rangeSync / rangeAsync", () => {
  // the Iterator.range proposal's examples (half-open unless inclusive)
  test("examples from the proposal", () => {
    assert.deepEqual([...rangeSync(-1, 5)], [-1, 0, 1, 2, 3, 4]);
    assert.deepEqual([...rangeSync(-5, 1)], [-5, -4, -3, -2, -1, 0]);
    assert.deepEqual(
      [...rangeSync(0, 1, 0.1)],
      [0, 0.1, 0.2, 0.30000000000000004, 0.4, 0.5, 0.6000000000000001, 0.7000000000000001, 0.8, 0.9],
    );
    assert.deepEqual([...rangeSync(0, 0)], []);
    assert.deepEqual([...rangeSync(0, -5, 1)], []);
    assert.deepEqual([...rangeSync(0, -2)], [0, -1]);
    assert.deepEqual([...rangeSync(0n, -2n)], [0n, -1n]);
    assert.deepEqual([...rangeSync(-1n, 5n)], [-1n, 0n, 1n, 2n, 3n, 4n]);
    assert.deepEqual([...rangeSync(1, 100, 2)].slice(0, 3), [1, 3, 5]);
    assert.equal([...rangeSync(1, 100, 2)].at(-1), 99);
  });
  test("a negative step counts down; a step pointing away from stop gives nothing", () => {
    assert.deepEqual([...rangeSync(5, 0, -2)], [5, 3, 1]);
    assert.deepEqual([...rangeSync(0, 5, -1)], []);
    assert.deepEqual([...rangeSync(5n, 0n, -2n)], [5n, 3n, 1n]);
  });
  test("infinite when stop is Infinity", () => {
    const it = rangeSync(0, Number.POSITIVE_INFINITY);
    assert.deepEqual([it.next().value, it.next().value, it.next().value], [0, 1, 2]);
    const big = rangeSync(0n, Number.POSITIVE_INFINITY, 2n);
    assert.deepEqual([big.next().value, big.next().value], [0n, 2n]);
    const down = rangeSync(0, Number.NEGATIVE_INFINITY);
    assert.deepEqual([down.next().value, down.next().value], [0, -1]);
    assert.deepEqual([...rangeSync(0, Number.NEGATIVE_INFINITY, 1)], []);
  });
  test("matches a loop on seeded random arguments", async () => {
    const rand = mulberry32(7);
    for (let i = 0; i < 100; i++) {
      const start = Math.floor(rand() * 20) - 10;
      const stop = Math.floor(rand() * 20) - 10;
      const step = (Math.floor(rand() * 5) + 1) * (rand() < 0.5 ? -1 : 1);
      const expected: number[] = [];
      if (step > 0) for (let v = start; v < stop; v += step) expected.push(v);
      else for (let v = start; v > stop; v += step) expected.push(v);
      assert.deepEqual([...rangeSync(start, stop, step)], expected, `${start}, ${stop}, ${step}`);
      assert.deepEqual(await collect(rangeAsync(start, stop, step)), expected);
      const big: bigint[] = expected.map(BigInt);
      assert.deepEqual([...rangeSync(BigInt(start), BigInt(stop), BigInt(step))], big);
      assert.deepEqual(await collect(rangeAsync(BigInt(start), BigInt(stop), BigInt(step))), big);
    }
  });
  test("a step of zero or one that is not finite is a RangeError at the call", () => {
    for (const step of [0, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      assert.throws(() => rangeSync(0, 5, step), RangeError, String(step));
      assert.throws(() => rangeAsync(0, 5, step), RangeError, String(step));
    }
    assert.throws(() => rangeSync(0n, 5n, 0n), RangeError);
    assert.throws(() => rangeAsync(0n, 5n, 0n), RangeError);
  });
  test("NaN or an infinite start is a RangeError; mixed types are a TypeError", () => {
    assert.throws(() => rangeSync(Number.NaN, 5), RangeError);
    assert.throws(() => rangeSync(0, Number.NaN), RangeError);
    assert.throws(() => rangeSync(Number.POSITIVE_INFINITY, 5), RangeError);
    assert.throws(() => rangeSync(0n, 5 as never), TypeError);
    assert.throws(() => rangeSync(0 as never, 5n as never), TypeError);
    assert.throws(() => rangeSync(0, 5, 1n as never), TypeError);
    assert.throws(() => rangeSync("0" as never, 5), TypeError);
    assert.throws(() => rangeSync(0, 5, "1" as never), TypeError);
    assert.throws(() => rangeSync(undefined as never, 5), TypeError);
  });
  test("async twin yields the same values and closes cleanly", async () => {
    assert.deepEqual(await collect(rangeAsync(0, 4)), [0, 1, 2, 3]);
    const it = rangeAsync(0, Number.POSITIVE_INFINITY);
    await it.next();
    assert.deepEqual(await it.return(undefined), { value: undefined, done: true });
  });
});

describe("count: increments must be positive and finite", () => {
  const badNumbers = [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  test("countSync / countAsync throw a RangeError at the call", () => {
    for (const inc of badNumbers) {
      assert.throws(() => countSync(0, 3, inc), RangeError, `countSync inc ${inc}`);
      assert.throws(() => countAsync(0, 3, inc), RangeError, `countAsync inc ${inc}`);
    }
    assert.throws(() => countSync(3, 0, 0), RangeError);
  });
  test("countBigSync / countBigAsync throw a RangeError at the call", () => {
    for (const inc of [0n, -1n]) {
      assert.throws(() => countBigSync(0n, 3n, inc), RangeError);
      assert.throws(() => countBigAsync(0n, 3n, inc), RangeError);
    }
  });
  test("the upper bound is inclusive, and the increment is a magnitude in either direction", async () => {
    assert.deepEqual([...countSync(3)], [0, 1, 2, 3]);
    assert.deepEqual([...countSync(0, 3, 2)], [0, 2]);
    assert.deepEqual([...countSync(0, 4, 2)], [0, 2, 4]);
    assert.deepEqual([...countSync(3, 0, 2)], [3, 1]);
    assert.deepEqual([...countSync(0, 1, 0.5)], [0, 0.5, 1]);
    assert.deepEqual(await collect(countAsync(3)), [0, 1, 2, 3]);
    assert.deepEqual([...countBigSync(3n)], [0n, 1n, 2n, 3n]);
    assert.deepEqual([...countSync(2, 2, 5)], [2]);
  });
  test("an infinite max is still accepted", () => {
    const it = countSync(5, Number.POSITIVE_INFINITY);
    assert.deepEqual([it.next().value, it.next().value], [5, 6]);
  });
});

describe("review fixes", () => {
  test("filterAsync / rejectAsync / partitionAsync await an async predicate, like mapAsync", async () => {
    const gt2 = async (x: number) => x > 2;
    assert.deepEqual(await collect(filterAsync(gt2, [1, 2, 3, 4])), [3, 4]);
    assert.deepEqual(await collect(filterAsync(gt2, asyncFromArray([1, 2, 3, 4]))), [3, 4]);
    assert.deepEqual(await collect(rejectAsync(gt2, [1, 2, 3, 4])), [1, 2]);
    assert.deepEqual(await collect(rejectAsync(gt2, asyncFromArray([1, 2, 3, 4]))), [1, 2]);
    assert.deepEqual(await partitionAsync(gt2, [1, 2, 3, 4]), [
      [3, 4],
      [1, 2],
    ]);
    assert.deepEqual(await partitionAsync(gt2, asyncFromArray([1, 2, 3, 4])), [
      [3, 4],
      [1, 2],
    ]);
    // a thenable that is not a Promise, and a predicate that resolves to a falsy value
    // biome-ignore lint/suspicious/noThenProperty: a deliberate non-Promise thenable
    const thenable = (x: number) => ({ then: (resolve: (v: boolean) => void) => resolve(x % 2 === 0) });
    assert.deepEqual(await collect(filterAsync(thenable, [1, 2, 3, 4])), [2, 4]);
    assert.deepEqual(await collect(filterAsync(async (_x, i) => i % 2 === 0, ["a", "b", "c"])), ["a", "c"]);
  });

  test("an async predicate that rejects ends the stream and closes the source once", async () => {
    const boom = new Error("predicate boom");
    for (const run of [
      (s: ReturnType<typeof closable>) =>
        collect(
          filterAsync(async (x: number) => {
            if (x === 2) throw boom;
            return true;
          }, s),
        ),
      (s: ReturnType<typeof closable>) =>
        collect(
          rejectAsync(async (x: number) => {
            if (x === 2) throw boom;
            return false;
          }, s),
        ),
      (s: ReturnType<typeof closable>) =>
        partitionAsync(async (x: number) => {
          if (x === 2) throw boom;
          return true;
        }, s),
    ]) {
      const s = closable();
      await assert.rejects(run(s), boom);
      assert.equal(s.closed, 1);
      assert.equal(s.pulled, 3);
    }
  });

  test("filterAsync with an async predicate pulls only what the consumer asks for", async () => {
    const s = closable();
    const it = filterAsync(async (x: number) => x % 2 === 1, s);
    assert.deepEqual((await it.next()).value, 1);
    assert.equal(s.pulled, 2);
    await it.return(undefined);
    assert.equal(s.closed, 1);
  });

  test("rangeSync / rangeAsync never yield -0", async () => {
    assert.deepEqual([...rangeSync(-0, 2)], [0, 1]);
    assert.ok(Object.is([...rangeSync(-0, 2)][0], 0));
    assert.ok([...rangeSync(-0, -2)].every((v) => !Object.is(v, -0)));
    assert.ok(Object.is([...rangeSync(0, -2, -1)][0], 0));
    assert.ok(Object.is((await collect(rangeAsync(-0, 2)))[0], 0));
    assert.ok(Object.is([...rangeSync(-1, 1)][1], 0));
    assert.ok(Object.is([...rangeSync(1, -1, -1)][1], 0));
  });

  test("number ranges beyond Number.MAX_SAFE_INTEGER are a RangeError at the call; bigint is the way", () => {
    const big = Number.MAX_SAFE_INTEGER;
    assert.throws(() => rangeSync(2 ** 53, 2 ** 53 + 4), RangeError);
    assert.throws(() => rangeAsync(2 ** 53, 2 ** 53 + 4), RangeError);
    assert.throws(() => rangeSync(0, 2 ** 54), RangeError);
    assert.throws(() => rangeSync(-(2 ** 53), 0), RangeError);
    assert.throws(() => rangeSync(0, 10, 2 ** 53), RangeError);
    assert.throws(() => rangeSync(0, -(2 ** 60), -1), RangeError);
    assert.deepEqual([...rangeSync(big - 2, big)], [big - 2, big - 1]);
    assert.deepEqual([...rangeSync(-big, -big + 2)], [-big, -big + 1]);
    assert.deepEqual([...rangeSync(2n ** 53n, 2n ** 53n + 3n)], [2n ** 53n, 2n ** 53n + 1n, 2n ** 53n + 2n]);
    // an infinite stop is still allowed
    assert.equal(rangeSync(0, Number.POSITIVE_INFINITY).next().value, 0);
  });
});
