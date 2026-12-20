// Pull-count matrix: for each limiting operator, the exact number of next()
// calls it makes on its source (an infinite closable source, so the count is
// the operator's own doing), Closing is checked by
// cleanup-matrix.test.ts. Sync and Async twins must agree.
//
// Known failures are `todo` rows: they run and show in the report but do not
// fail the suite. The fixing change removes the `known` field.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as lib from "../src/index.ts";
import { type ClosableAsync, type ClosableSync, closable, closableAsync, flush, takeN } from "./helpers.ts";

const api = lib as unknown as Record<string, (...args: any[]) => any>;
const {
  map,
  filter,
  take,
  drop,
  group,
  partitionBy,
  dedupe,
  interpose,
  takeWhile,
  dropWhile,
  flatMap,
  window,
  distinct,
  enumerate,
  scan,
} = lib.transducers;

type Src = ClosableSync | ClosableAsync;

interface Case {
  name: string;
  /** Build the stream or run the consumer on the source. */
  run: (src: Src) => any;
  /** `all`: read the stream to its end; a number: read that many items then stop; `consumer`: `run` returns the result. */
  read: "all" | "consumer" | number;
  /** next() calls expected on the source. */
  pulled: number;
  /** Fails today: the reason (an issue number). */
  known?: string;
}

function* ints(): Generator<number> {
  for (let i = 0; ; i++) yield i;
}

const lift = <T>(src: Src, fn: (x: number) => T): Iterable<T> | AsyncIterable<T> =>
  Symbol.asyncIterator in Object(src)
    ? (async function* () {
        for await (const x of src as AsyncIterable<number>) yield fn(x);
      })()
    : (function* () {
        for (const x of src as Iterable<number>) yield fn(x);
      })();

/** A case for both twins: `f(src)` is called with the `Sync` or `Async` function resolved by `name`. */
const twins = (
  base: string,
  call: (f: (...args: any[]) => any, src: Src) => unknown,
  rest: Omit<Case, "name" | "run"> & { label?: string },
): Array<[mode: "sync" | "async", Case]> =>
  (["sync", "async"] as const).map((mode) => {
    const fn = `${base}${mode === "sync" ? "Sync" : "Async"}`;
    const { label, ...tail } = rest;
    return [mode, { name: `${fn}${label ? ` ${label}` : ""}`, run: (src) => call(api[fn]!, src), ...tail }];
  });

const cases: Array<[mode: "sync" | "async", Case]> = [
  // --- islice: the bound is tested before pulling (Python pulls exactly `stop` items) ---
  ...twins("islice", (f, s) => f(s, 3), {
    label: "(src, 3)",
    read: "all",
    pulled: 3,
  }),
  ...twins("islice", (f, s) => f(s, 0), {
    label: "(src, 0)",
    read: "all",
    pulled: 0,
  }),
  ...twins("islice", (f, s) => f(s, 2, 4), {
    label: "(src, 2, 4)",
    read: "all",
    pulled: 4,
  }),
  ...twins("islice", (f, s) => f(s, 0, 10, 3), {
    label: "(src, 0, 10, 3)",
    read: "all",
    pulled: 10,
  }),
  ...twins("islice", (f, s) => f(s, 1, 5, 2), {
    label: "(src, 1, 5, 2)",
    read: "all",
    pulled: 5,
  }),
  // --- itertools ---
  ...twins("takeWhile", (f, s) => f((x: number) => x < 3, s), { read: "all", pulled: 4 }),
  ...twins("dropWhile", (f, s) => f((x: number) => x < 2, s), { read: 1, pulled: 3 }),
  ...twins("enumerate", (f, s) => f(s), { read: 3, pulled: 3 }),
  ...twins("pairwise", (f, s) => f(s), { read: 3, pulled: 4 }),
  ...twins("windowed", (f, s) => f(s, 3), { read: 3, pulled: 5 }),
  ...twins(
    "compress",
    (f, s) =>
      f(
        s,
        (function* () {
          while (true) yield true;
        })(),
      ),
    { read: 3, pulled: 3 },
  ),
  ...twins("unique", (f, s) => f(s), { read: 3, pulled: 3 }),
  ...twins("groupBy", (f, s) => f(s, (x: number) => Math.floor(x / 2)), { read: 2, pulled: 5 }),
  ...twins(
    "starmap",
    (f, s) =>
      f(
        (x: number) => x,
        lift(s, (x) => [x]),
      ),
    { read: 3, pulled: 3 },
  ),
  ...twins("flatten", (f, s) => f(lift(s, (x) => [x])), { read: 3, pulled: 3 }),
  ...twins("cycle", (f, s) => f(s), { read: 3, pulled: 3 }),
  ...twins("concat", (f, s) => f(s), { read: 3, pulled: 3 }),
  ...twins("chain", (f, s) => f(s), { read: 3, pulled: 3 }),
  ...twins("conjoin", (f, s) => f(s, 1), { read: 3, pulled: 3 }),
  ...twins("zip", (f, s) => f([s, ints()]), { label: "(source first)", read: 3, pulled: 3 }),
  ...twins("zip", (f, s) => f([ints(), s]), { label: "(source second)", read: 3, pulled: 3 }),
  ...twins("zip", (f, s) => f([s, ints()], { mode: "longest" }), {
    label: "(longest, source first)",
    read: 3,
    pulled: 3,
  }),
  ...twins("zip", (f, s) => f([ints(), s], { mode: "longest" }), {
    label: "(longest, source second)",
    read: 3,
    pulled: 3,
  }),
  ...twins("zip", (f, s) => f([s, ints()], { mode: "strict" }), {
    label: "(strict, source first)",
    read: 3,
    pulled: 3,
  }),
  ...twins("zipKeyed", (f, s) => f({ a: s, b: ints() }), { label: "(source first)", read: 3, pulled: 3 }),
  ...twins("zipLongest", (f, s) => f(0, s, ints()), { read: 3, pulled: 3 }),
  // --- flat functions derived from transducers, and multi-input scheduling ---
  ...twins("chunked", (f, s) => f(s, 2), { read: 2, pulled: 4 }),
  ...twins("chunked", (f, s) => f(2, s), { label: "(deprecated size-first)", read: 2, pulled: 4 }),
  ...twins("scan", (f, s) => f((a: number, x: number) => a + x, 0, s), { read: 3, pulled: 3 }),
  ...twins("intersperse", (f, s) => f(",", s), { read: 3, pulled: 2 }),
  ...twins("tap", (f, s) => f(() => {}, s), { read: 3, pulled: 3 }),
  ...twins("reject", (f, s) => f(() => false, s), { read: 3, pulled: 3 }),
  ["async", { name: "mapAsync", run: (s: Src) => api.mapAsync!((x: number) => x, s), read: 3, pulled: 3 }],
  ["async", { name: "filterAsync", run: (s: Src) => api.filterAsync!(() => true, s), read: 3, pulled: 3 }],
  ["async", { name: "flatMapAsync", run: (s: Src) => api.flatMapAsync!((x: number) => [x, x], s), read: 3, pulled: 2 }],
  ...twins("roundRobin", (f, s) => f(s, ints()), { label: "(source first)", read: 3, pulled: 2 }),
  ...twins("roundRobin", (f, s) => f(ints(), s), { label: "(source second)", read: 3, pulled: 1 }),
  // interleave pulls a whole round before it yields from it
  ...twins("interleave", (f, s) => f(s, ints()), { label: "(source first)", read: 1, pulled: 1 }),
  ...twins("interleave", (f, s) => f(s, ints()), { label: "(source first, 3 items)", read: 3, pulled: 2 }),
  ...twins("interleave", (f, s) => f(ints(), s), { label: "(source second, 3 items)", read: 3, pulled: 2 }),
  // --- consumers ---
  ...twins("first", (f, s) => f(s), { read: "consumer", pulled: 1 }),
  ...twins("nth", (f, s) => f(s, 2), { read: "consumer", pulled: 3 }),
  ...twins("nth", (f, s) => f(s, 1.5), { label: "(1.5)", read: "consumer", pulled: 0 }),
  ...twins("nth", (f, s) => f(s, Number.NaN), { label: "(NaN)", read: "consumer", pulled: 0 }),
  ...twins("nth", (f, s) => f(s, Number.POSITIVE_INFINITY), { label: "(Infinity)", read: "consumer", pulled: 0 }),
  ...twins("nth", (f, s) => f(s, -1), { label: "(-1)", read: "consumer", pulled: 0 }),
  ...twins("find", (f, s) => f((x: number) => x === 2, s), { read: "consumer", pulled: 3 }),
  ...twins("some", (f, s) => f((x: number) => x === 2, s), { read: "consumer", pulled: 3 }),
  ...twins("every", (f, s) => f((x: number) => x < 2, s), { read: "consumer", pulled: 3 }),
];

// --- transducers: take must stop reading once it has its last item --------------
for (const mode of ["sync", "async"] as const) {
  const t = mode === "sync" ? api.transduceSync! : api.transduceAsync!;
  const suffix = mode === "sync" ? "transduceSync" : "transduceAsync";
  const tcases: Case[] = [
    {
      name: `${suffix}(take(3))`,
      run: (s) => t(take(3))(s),
      read: "all",
      pulled: 3,
    },
    {
      name: `${suffix}(take(1))`,
      run: (s) => t(take(1))(s),
      read: "all",
      pulled: 1,
    },
    {
      name: `${suffix}(filter(x === 5), take(1))`,
      run: (s) =>
        t(
          filter((x: number) => x === 5),
          take(1),
        )(s),
      read: "all",
      pulled: 6,
    },
    { name: `${suffix}(map)`, run: (s) => t(map((x: number) => x))(s), read: 3, pulled: 3 },
    { name: `${suffix}(filter)`, run: (s) => t(filter(() => true))(s), read: 3, pulled: 3 },
    { name: `${suffix}(drop(1))`, run: (s) => t(drop(1))(s), read: 3, pulled: 4 },
    { name: `${suffix}(group(2))`, run: (s) => t(group(2))(s), read: 2, pulled: 4 },
    { name: `${suffix}(dedupe)`, run: (s) => t(dedupe())(s), read: 3, pulled: 3 },
    { name: `${suffix}(interpose)`, run: (s) => t(interpose(","))(s), read: 3, pulled: 2 },
    {
      name: `${suffix}(partitionBy)`,
      run: (s) => t(partitionBy((x: number) => Math.floor(x / 2)))(s),
      read: 2,
      pulled: 5,
    },
    { name: `${suffix}(takeWhile(x < 3))`, run: (s) => t(takeWhile((x: number) => x < 3))(s), read: "all", pulled: 4 },
    {
      name: `${suffix}(takeWhile(true), take(3))`,
      run: (s) =>
        t(
          takeWhile(() => true),
          take(3),
        )(s),
      read: "all",
      pulled: 3,
    },
    { name: `${suffix}(dropWhile(x < 2))`, run: (s) => t(dropWhile((x: number) => x < 2))(s), read: 3, pulled: 5 },
    { name: `${suffix}(flatMap(x => [x, x]))`, run: (s) => t(flatMap((x: number) => [x, x]))(s), read: 3, pulled: 2 },
    {
      name: `${suffix}(flatMap(x => [x, x]), take(3))`,
      run: (s) =>
        t(
          flatMap((x: number) => [x, x]),
          take(3),
        )(s),
      read: "all",
      pulled: 2,
    },
    { name: `${suffix}(window(2))`, run: (s) => t(window(2))(s), read: 2, pulled: 3 },
    { name: `${suffix}(distinct)`, run: (s) => t(distinct())(s), read: 3, pulled: 3 },
    { name: `${suffix}(enumerate)`, run: (s) => t(enumerate())(s), read: 3, pulled: 3 },
    { name: `${suffix}(scan)`, run: (s) => t(scan((a: number, x: number) => a + x, 0))(s), read: 3, pulled: 3 },
  ];
  for (const c of tcases) cases.push([mode, c]);
}

const open = async (mode: "sync" | "async", c: Case): Promise<void> => {
  const src: Src = mode === "sync" ? closable() : closableAsync();
  const out = c.run(src);
  if (c.read === "consumer") {
    await out;
  } else if (c.read === "all") {
    if (Symbol.asyncIterator in Object(out)) for await (const _ of out as AsyncIterable<unknown>);
    else for (const _ of out as Iterable<unknown>);
  } else {
    await takeN(out, c.read);
  }
  await flush(1);
  assert.equal(src.pulled, c.pulled, `next() called ${src.pulled} times, expected ${c.pulled}`);
};

describe("pull counts", () => {
  for (const [mode, c] of cases) {
    test(c.name, c.known ? { todo: c.known } : {}, () => open(mode, c));
  }
});

// --- items emitted by the step that halts, and when `halted` flips -----------------
describe("transducer halting", () => {
  test("the item a halting step would still emit is kept (interpose then take(2) of 'abc')", () => {
    assert.deepEqual([...api.transduceSync!(interpose(","), take(2))("abc")], ["a", ","]);
  });

  test("transducePush: halted is true as soon as take(n) has its n items", () => {
    const pipe = lib.transducePush(take(2));
    pipe.step(1);
    pipe.step(2);
    assert.equal(pipe.halted, true);
  });

  test("transducePush: halted stays true, and later pushes return nothing", () => {
    const pipe = lib.transducePush(take(2));
    pipe.step(1);
    pipe.step(2);
    pipe.step(3);
    assert.equal(pipe.halted, true);
    assert.deepEqual(pipe.step(4), []);
  });
});
