// Cleanup matrix: every exported function that takes a source iterable is run
// against every kind of source and every way a run can end, and must close the
// source (call its return()) exactly once -- except a source that threw, which
// is never closed. One table row per export; `exclusions` documents the
// exports that have no row, and the completeness test fails when a new export
// appears in neither.
//
// Known failures are registered as `todo` tests (they still run and show up in
// the report, but do not fail the suite). The fixing change deletes the entry
// from `KNOWN` so the row turns on.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as lib from "../src/index.ts";
import {
  CALLBACK_BOOM,
  type ClosableAsync,
  type ClosableSync,
  closable,
  closableAsync,
  closableAsyncGen,
  closableGen,
  flush,
  SOURCE_BOOM,
} from "./helpers.ts";

const api = lib as unknown as Record<string, (...args: any[]) => any>;
const transducers = lib.transducers as unknown as Record<string, (...args: any[]) => any>;

// ---------------------------------------------------------------------------
// Source kinds
// ---------------------------------------------------------------------------

type Mode = "sync" | "async";
type Kind = "object" | "gen" | "asyncObject" | "asyncGen" | "syncObject" | "syncGen";
type Src = ClosableSync | ClosableAsync;

const factories: Record<Kind, (n: number, options?: { throwAt?: number }) => Src> = {
  object: closable,
  gen: closableGen,
  asyncObject: closableAsync,
  asyncGen: closableAsyncGen,
  // a sync source handed to an Async function
  syncObject: closable,
  syncGen: closableGen,
};

const kindsFor: Record<Mode, Kind[]> = {
  sync: ["object", "gen"],
  async: ["asyncObject", "asyncGen", "syncObject", "syncGen"],
};

/**
 * Plain-object sources can tell "closed by the consumer" from "finished by itself". (A sync source
 * handed to an Async function is left out: the engine's async-from-sync wrapper closes it by itself
 * when its next() throws, whatever the library does.)
 */
const OBJECT_KINDS: Kind[] = ["object", "asyncObject"];

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

/** Wraps a user callback; in the "callback throws" scenario the second call throws. */
type Wrap = <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A) => R;

interface Row {
  /** The export under test ("transducers.map" for a member of `transducers`). */
  fn: string;
  label: string;
  mode: Mode;
  /** `stream` returns an (async) iterable; `consumer` returns a value or promise. */
  type: "stream" | "consumer";
  /** Build the stream, or run the consumer, on an infinite source. */
  run: (src: Src, wrap: Wrap) => any;
  /** The function calls a user callback (adds the "callback throws" scenario). */
  cb?: boolean;
  /** A consumer that stops by itself on the infinite source (adds the "short-circuit" scenario). */
  short?: boolean;
  /** Which next() call of the source throws in the "source throws" scenario (default 2; must be reached). */
  throwAt?: number;
}

const rows: Row[] = [];

interface RowOptions {
  label?: string;
  cb?: boolean;
  short?: boolean;
  throwAt?: number;
}

const add = (
  fn: string,
  mode: Mode,
  type: Row["type"],
  run: Row["run"],
  { label = fn, cb, short, throwAt }: RowOptions = {},
): void => {
  rows.push({ fn, label, mode, type, run, cb, short, throwAt });
};

/** A stream/consumer with a Sync and an Async twin that take the same arguments. */
const twin = (
  base: string,
  type: Row["type"],
  args: (src: Src, wrap: Wrap) => unknown[],
  options: RowOptions & { syncOnlyArgs?: boolean } = {},
): void => {
  for (const mode of ["sync", "async"] as const) {
    const fn = `${base}${mode === "sync" ? "Sync" : "Async"}`;
    add(fn, mode, type, (src, wrap) => api[fn]!(...args(src, wrap)), {
      ...options,
      label: options.label ? `${fn} ${options.label}` : fn,
    });
  }
};

/** Map a source through `fn` without losing close propagation (for functions whose items are iterables/tuples). */
const lift = <T>(src: Src, fn: (x: number) => T): Iterable<T> | AsyncIterable<T> =>
  Symbol.asyncIterator in Object(src)
    ? (async function* () {
        for await (const x of src as AsyncIterable<number>) yield fn(x);
      })()
    : (function* () {
        for (const x of src as Iterable<number>) yield fn(x);
      })();

function* ints(): Generator<number> {
  for (let i = 0; ; i++) yield i;
}

// --- itertools -------------------------------------------------------------
twin("takeWhile", "stream", (s, w) => [w(() => true), s], { cb: true });
twin("dropWhile", "stream", (s, w) => [w((x: number) => x < 2), s], { cb: true });
twin("compress", "stream", (s) => [s, ints_true()]);
twin("windowed", "stream", (s) => [s, 2]);
twin("pairwise", "stream", (s) => [s]);
twin("groupBy", "stream", (s, w) => [s, w((x: number) => Math.floor(x / 2))], { cb: true });
twin("flatten", "stream", (s) => [lift(s, (x) => [x])]);
twin("cycle", "stream", (s) => [s]);
twin("unique", "stream", (s, w) => [s, w((x: number) => x)], { cb: true });
twin("enumerate", "stream", (s) => [s]);
twin("starmap", "stream", (s, w) => [w((x: number) => x), lift(s, (x) => [x])], { cb: true });
twin("zipLongest", "stream", (s) => [0, s, ints()], { label: "(source first)" });
twin("zipLongest", "stream", (s) => [0, ints(), s], { label: "(source second)" });
twin("islice", "stream", (s) => [s, 10], { label: "(stop)" });
twin("islice", "stream", (s) => [s, 1, 10, 2], { label: "(start, stop, step)" });

function* ints_true(): Generator<boolean> {
  while (true) yield true;
}

// --- flat functions derived from transducers, and the multi-input ones -----------
twin("chunked", "stream", (s) => [s, 2]);
twin("chunked", "stream", (s) => [2, s], { label: "(deprecated size-first)" });
twin("scan", "stream", (s, w) => [w((a: number, x: number) => a + x), 0, s], { cb: true });
twin("intersperse", "stream", (s) => [",", s]);
twin("tap", "stream", (s, w) => [w(() => {}), s], { cb: true });
twin("reject", "stream", (s, w) => [w(() => false), s], { cb: true });
add(
  "mapAsync",
  "async",
  "stream",
  (s, w) =>
    api.mapAsync!(
      w((x: number) => x),
      s,
    ),
  { cb: true },
);
add(
  "filterAsync",
  "async",
  "stream",
  (s, w) =>
    api.filterAsync!(
      w(() => true),
      s,
    ),
  { cb: true },
);
add(
  "flatMapAsync",
  "async",
  "stream",
  (s, w) =>
    api.flatMapAsync!(
      w((x: number) => [x, x]),
      s,
    ),
  { cb: true },
);
twin("roundRobin", "stream", (s) => [s, ints()], { label: "(source first)" });
twin("roundRobin", "stream", (s) => [ints(), s], { label: "(source second)" });
twin("interleave", "stream", (s) => [s, ints()], { label: "(source first)" });
twin("interleave", "stream", (s) => [ints(), s], { label: "(source second)" });
twin("partition", "consumer", (s, w) => [w(() => true), s], { cb: true });

// --- iterator-tools ----------------------------------------------------------
twin("concat", "stream", (s) => [s]);
twin("chain", "stream", (s) => [s]);
twin("conjoin", "stream", (s) => [s, 1]);
twin("zip", "stream", (s) => [[s, ints()]], { label: "(source first)" });
twin("zip", "stream", (s) => [[ints(), s]], { label: "(source second)" });
twin("zip", "stream", (s) => [[s, ints()], { mode: "longest" }], { label: "(longest, source first)" });
twin("zip", "stream", (s) => [[ints(), s], { mode: "longest" }], { label: "(longest, source second)" });
twin("zip", "stream", (s) => [[s, ints()], { mode: "strict" }], { label: "(strict, source first)" });
twin("zip", "stream", (s) => [[ints(), s], { mode: "strict" }], { label: "(strict, source second)" });
twin("zipKeyed", "stream", (s) => [{ a: s, b: ints() }], { label: "(source first)" });
twin("zipKeyed", "stream", (s) => [{ a: ints(), b: s }], { label: "(source second)" });
twin(
  "reduce",
  "stream",
  (s, w) => [
    s,
    w((buffer: unknown[], x: number) => {
      buffer.push(x);
      return buffer;
    }),
  ],
  { cb: true },
);

// --- tee: the source closes once every branch has closed ---------------------
// Closing ONE branch no longer closes the shared source (#138), so the row hands the scenario a stream whose
// return()/break/error closes both branches; the source must then close exactly once. The single-branch case is
// covered in test/tee.test.ts.
add("teeSync", "sync", "stream", (s) => {
  const [a, b] = api.teeSync!(2)(s) as [Generator, Generator];
  return (function* () {
    try {
      yield* a;
    } finally {
      b.return(undefined);
    }
  })();
});
add("teeAsync", "async", "stream", (s) => {
  const [a, b] = api.teeAsync!(2)(s) as [AsyncGenerator, AsyncGenerator];
  return (async function* () {
    try {
      yield* a;
    } finally {
      await b.return(undefined);
    }
  })();
});

// --- concurrency, abort, combine ----------------------------------------------
add(
  "mapConcurrentAsync",
  "async",
  "stream",
  (s, w) =>
    api.mapConcurrentAsync!(
      w((x: number) => x),
      s,
      { concurrency: 2 },
    ),
  {
    label: "mapConcurrentAsync (ordered)",
    cb: true,
  },
);
add(
  "mapConcurrentAsync",
  "async",
  "stream",
  (s, w) =>
    api.mapConcurrentAsync!(
      w((x: number) => x),
      s,
      { concurrency: 2, ordered: false },
    ),
  { label: "mapConcurrentAsync (unordered)", cb: true },
);
add("prefetchAsync", "async", "stream", (s) => api.prefetchAsync!(2, s));
add("abortable", "async", "stream", (s) => api.abortable!(s), { label: "abortable (no signal)" });
add("abortable", "async", "stream", (s) => api.abortable!(s, new AbortController().signal), {
  label: "abortable (with signal)",
});
add("mergeAsync", "async", "stream", (s) => api.mergeAsync!(s));

// --- transducers, through transduceSync / transduceAsync -----------------------
const transducerRows: Array<[name: string, make: (w: Wrap) => unknown, cb?: boolean]> = [
  ["map", (w) => transducers.map!(w((x: number) => x)), true],
  ["filter", (w) => transducers.filter!(w(() => true)), true],
  ["reject", (w) => transducers.reject!(w(() => false)), true],
  ["tap", (w) => transducers.tap!(w(() => {})), true],
  ["take", () => transducers.take!(1000)],
  ["drop", () => transducers.drop!(1)],
  ["group", () => transducers.group!(2)],
  ["dedupe", (w) => transducers.dedupe!(w((x: number) => x)), true],
  ["interpose", () => transducers.interpose!(",")],
  ["partitionBy", (w) => transducers.partitionBy!(w((x: number) => Math.floor(x / 2))), true],
  ["takeWhile", (w) => transducers.takeWhile!(w(() => true)), true],
  ["dropWhile", (w) => transducers.dropWhile!(w((x: number) => x < 2)), true],
  ["flatMap", (w) => transducers.flatMap!(w((x: number) => [x, x])), true],
  ["window", () => transducers.window!(2)],
  ["distinct", (w) => transducers.distinct!(w((x: number) => x)), true],
  ["enumerate", () => transducers.enumerate!()],
  [
    "scan",
    (w) =>
      transducers.scan!(
        w((a: number, x: number) => a + x),
        0,
      ),
    true,
  ],
  [
    "accumulate",
    (w) =>
      transducers.accumulate!(
        w((a: number, x: number) => a + x),
        0,
      ),
    true,
  ],
];
for (const [name, make, cb] of transducerRows) {
  add(`transducers.${name}`, "sync", "stream", (s, w) => api.transduceSync!(make(w))(s), {
    label: `transducers.${name} via transduceSync`,
    cb,
  });
  add(`transducers.${name}`, "async", "stream", (s, w) => api.transduceAsync!(make(w))(s), {
    label: `transducers.${name} via transduceAsync`,
    cb,
  });
}
// cat takes iterables, so it follows a map that wraps each number
add(
  "transducers.cat",
  "sync",
  "stream",
  (s, w) => api.transduceSync!(transducers.map!(w((x: number) => [x])), transducers.cat)(s),
  { label: "transducers.cat via transduceSync", cb: true },
);
add(
  "transducers.cat",
  "async",
  "stream",
  (s, w) => api.transduceAsync!(transducers.map!(w((x: number) => [x])), transducers.cat)(s),
  { label: "transducers.cat via transduceAsync", cb: true },
);
// fromTransducer: the sync and async functions it returns
add("fromTransducer", "sync", "stream", (s) => api.fromTransducer!(transducers.group!(2)).sync(s), {
  label: "fromTransducer (sync)",
});
add("fromTransducer", "async", "stream", (s) => api.fromTransducer!(transducers.group!(2)).async(s), {
  label: "fromTransducer (async)",
});
add(
  "transduceSync",
  "sync",
  "stream",
  (s, w) =>
    api.transduceSync!(
      transducers.map!(w((x: number) => x)),
      transducers.filter!(() => true),
    )(s),
  {
    label: "transduceSync (two steps)",
    cb: true,
  },
);
add(
  "transduceAsync",
  "async",
  "stream",
  (s, w) =>
    api.transduceAsync!(
      transducers.map!(w((x: number) => x)),
      transducers.filter!(() => true),
    )(s),
  {
    label: "transduceAsync (two steps)",
    cb: true,
  },
);

// --- consumers ------------------------------------------------------------------
twin("some", "consumer", (s, w) => [w((x: number) => x === 2), s], { cb: true, short: true });
twin("every", "consumer", (s, w) => [w((x: number) => x < 2), s], { cb: true, short: true });
twin("find", "consumer", (s, w) => [w((x: number) => x === 2), s], { cb: true, short: true });
twin("forEach", "consumer", (s, w) => [w(() => {}), s], { cb: true });
twin("fold", "consumer", (s, w) => [w((a: number, x: number) => a + x), 0, s], { cb: true });
twin("first", "consumer", (s) => [s], { short: true, throwAt: 0 });
twin("nth", "consumer", (s) => [s, 2], { short: true });
twin("last", "consumer", (s) => [s]);
twin("quantify", "consumer", (s, w) => [s, w(() => true)], { cb: true });
twin("min", "consumer", (s, w) => [s, w((x: number) => x)], { cb: true });
twin("max", "consumer", (s, w) => [s, w((x: number) => x)], { cb: true });
twin("exhaust", "consumer", (s) => [s]);
add("exhaust", "sync", "consumer", (s) => api.exhaust!(s), { label: "exhaust (sync)" });
add("exhaust", "async", "consumer", (s) => api.exhaust!(s), { label: "exhaust (async)" });
add(
  "run",
  "async",
  "consumer",
  (s, w) =>
    api.run!(
      s,
      w(() => {}),
    ),
  { cb: true },
);
// firstAsync / nthAsync take a different path when a signal is given.
add("firstAsync", "async", "consumer", (s) => api.firstAsync!(s, undefined, { signal: new AbortController().signal }), {
  label: "firstAsync (with signal)",
  short: true,
  throwAt: 0,
});
add("nthAsync", "async", "consumer", (s) => api.nthAsync!(s, 2, undefined, { signal: new AbortController().signal }), {
  label: "nthAsync (with signal)",
  short: true,
});

// ---------------------------------------------------------------------------
// Exports with no row, and why
// ---------------------------------------------------------------------------

const exclusions: Record<string, string> = {
  // constants, values and types of values
  CHANNEL_END: "sentinel symbol",
  HALT: "sentinel symbol (exercised through the transducer rows)",
  HAULT: "alias of HALT",
  HALT_AFTER: "mark symbol (exercised through the take rows and halt-after.test.ts)",
  emptyAsync: "an empty iterator constant; takes no source",
  emptySync: "an empty iterator constant; takes no source",
  systemClock: "clock object; takes no source",
  channelDecorators:
    "namespace; its members wrap channels and emitters, not source iterables (see channel-decorators.test.ts)",
  transducers: "namespace; every member has a transduceSync/transduceAsync row",
  // helpers that do not take a source to close
  asyncFrom: "builds a generator from plain values; takes no source",
  syncFrom: "builds a generator from plain values; takes no source",
  countSync: "generator of numbers; takes no source",
  countAsync: "generator of numbers; takes no source",
  countBigSync: "generator of bigints; takes no source",
  countBigAsync: "generator of bigints; takes no source",
  repeatSync: "repeats a plain value; takes no source",
  repeatAsync: "repeats a plain value; takes no source",
  isAsyncIterable: "type guard; consumes nothing",
  isIterable: "type guard; consumes nothing",
  isAsyncIterator: "deprecated alias of isAsyncIterable; consumes nothing",
  isIterator: "deprecated alias of isIterable; consumes nothing",
  rangeSync: "generator of numbers; takes no source",
  rangeAsync: "generator of numbers; takes no source",
  exhaustable: "type guard; consumes nothing",
  pause: "a timer; takes no source",
  throwIfAborted: "signal check; takes no source",
  AsyncChannel: "class; a channel is its own source (see async-channel.test.ts)",
  transduce: "internal composition helper behind transduceSync/transduceAsync, which have rows",
  transducePush:
    "push-driven, holds no source iterator; pull behaviour is in pull-count.test.ts, vendoring in vendoring-contract.test.ts",
  // time and combine operators drive several sources from timers; they need a fake clock and controlled sources
  debounceAsync: "needs a clock; closing is covered by cleanup.test.ts",
  throttleAsync: "needs a clock; closing is covered by cleanup.test.ts",
  sampleAsync: "needs a clock and a trigger; closing is covered by cleanup.test.ts",
  latestAsync: "pumps its source eagerly; closing is covered by cleanup.test.ts with a controlled source",
  combineLatestAsync: "closing is covered by cleanup.test.ts with controlled sources",
  withLatestFromAsync: "closing is covered by cleanup.test.ts with controlled sources",
};

type Scenario = "return" | "break" | "short-circuit" | "callback throws" | "source throws";

// ---------------------------------------------------------------------------
// Known failures
// ---------------------------------------------------------------------------

/**
 * Rows that fail today. Key: `<row label> | <scenario>` or `<row label> | <scenario>/<kind>`.
 * Delete an entry in the change that fixes it, and the row turns on.
 */
const KNOWN: Record<string, string> = {};

const knownFor = (label: string, scenario: string, kind: Kind): string | undefined =>
  KNOWN[`${label} | ${scenario}/${kind}`] ?? KNOWN[`${label} | ${scenario}`] ?? KNOWN[`${label} | *`];

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------

const makeWrap = (throwOnSecondCall: boolean): Wrap => {
  return (fn) => {
    let calls = 0;
    return ((...args) => {
      if (throwOnSecondCall && calls++ === 1) throw new Error(CALLBACK_BOOM);
      return fn(...args);
    }) as typeof fn;
  };
};

const isAsyncOut = (value: unknown): value is AsyncIterable<unknown> => Symbol.asyncIterator in Object(value);

/** Pull two items by hand, then return(). */
const pullTwiceThenReturn = async (out: any): Promise<void> => {
  const it = isAsyncOut(out) ? out[Symbol.asyncIterator]() : out[Symbol.iterator]();
  await it.next();
  await it.next();
  await it.return?.();
};

/** A for-of that breaks after two items. */
const breakAfterTwo = async (out: any): Promise<void> => {
  let i = 0;
  if (isAsyncOut(out)) {
    for await (const _ of out) if (++i === 2) break;
  } else {
    for (const _ of out) if (++i === 2) break;
  }
};

/** Drain a stream completely (the callback or the source is expected to throw first). */
const drain = async (out: any): Promise<void> => {
  if (isAsyncOut(out)) for await (const _ of out);
  else for (const _ of out);
};

const closedOnce = async (src: Src): Promise<void> => {
  await flush(1);
  assert.equal(src.closed, 1, `source closed ${src.closed} times, expected exactly once`);
};

const neverClosed = async (src: Src): Promise<void> => {
  await flush(1);
  assert.equal(src.closed, 0, `a source that threw was closed ${src.closed} time(s)`);
};

const scenariosOf = (row: Row, kind: Kind): Scenario[] => {
  const out: Scenario[] = [];
  if (row.type === "stream") out.push("return", "break");
  if (row.type === "consumer" && row.short) out.push("short-circuit");
  if (row.cb) out.push("callback throws");
  // A generator's finally also runs when it throws by itself, so only plain objects can show "never closed".
  if (OBJECT_KINDS.includes(kind)) out.push("source throws");
  return out;
};

const runScenario = async (row: Row, kind: Kind, scenario: Scenario): Promise<void> => {
  const src = factories[kind](
    Number.POSITIVE_INFINITY,
    scenario === "source throws" ? { throwAt: row.throwAt ?? 2 } : undefined,
  );
  const wrap = makeWrap(scenario === "callback throws");
  switch (scenario) {
    case "return":
      await pullTwiceThenReturn(row.run(src, wrap));
      return closedOnce(src);
    case "break":
      await breakAfterTwo(row.run(src, wrap));
      return closedOnce(src);
    case "short-circuit":
      await row.run(src, wrap);
      return closedOnce(src);
    case "callback throws": {
      const attempt = async () => {
        const out = row.run(src, wrap);
        if (row.type === "stream") await drain(out);
        else await out;
      };
      await assert.rejects(attempt, { message: CALLBACK_BOOM });
      return closedOnce(src);
    }
    case "source throws": {
      const attempt = async () => {
        const out = row.run(src, wrap);
        if (row.type === "stream") await drain(out);
        else await out;
      };
      await assert.rejects(attempt, { message: SOURCE_BOOM });
      return neverClosed(src);
    }
  }
};

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

/** Each known row is run once; the todo test and the stale check below share the outcome. */
const knownRuns: Array<{ name: string; reason: string; outcome: () => Promise<unknown> }> = [];

for (const row of rows) {
  describe(row.label, () => {
    for (const kind of kindsFor[row.mode]) {
      for (const scenario of scenariosOf(row, kind)) {
        const known = knownFor(row.label, scenario, kind);
        if (!known) {
          test(`${scenario} (${kind} source)`, () => runScenario(row, kind, scenario));
          continue;
        }
        let cached: Promise<unknown> | undefined;
        // Rejections are settled into the value so an unobserved one cannot surface as an unhandled rejection.
        const outcome = (): Promise<unknown> =>
          (cached ??= runScenario(row, kind, scenario).then(
            () => ({ passed: true }),
            (error) => ({ passed: false, error }),
          ));
        knownRuns.push({ name: `${row.label} | ${scenario} (${kind} source)`, reason: known, outcome });
        test(`${scenario} (${kind} source)`, { todo: known }, async () => {
          const result = (await outcome()) as { passed: boolean; error?: unknown };
          if (!result.passed) throw result.error;
        });
      }
    }
  });
}

describe("completeness", () => {
  const rowNames = new Set(rows.map((row) => row.fn));

  test("every export has a matrix row or a documented exclusion", () => {
    const missing = Object.keys(lib).filter((name) => !rowNames.has(name) && !(name in exclusions));
    assert.deepEqual(missing, [], `exports with no cleanup-matrix row or exclusion: ${missing.join(", ")}`);
  });

  test("every transducer has a matrix row", () => {
    const missing = Object.keys(lib.transducers).filter((name) => !rowNames.has(`transducers.${name}`));
    assert.deepEqual(missing, [], `transducers with no cleanup-matrix row: ${missing.join(", ")}`);
  });

  test("exclusions are real exports with a reason, and do not shadow a row", () => {
    const exported = new Set(Object.keys(lib));
    for (const [name, reason] of Object.entries(exclusions)) {
      assert.ok(exported.has(name), `exclusion "${name}" is not an export`);
      assert.ok(reason.trim().length > 0, `exclusion "${name}" needs a reason`);
      assert.ok(!rowNames.has(name), `"${name}" has a row, so it should not be excluded`);
    }
  });

  test("every row names a real export", () => {
    for (const row of rows) {
      const real = row.fn.startsWith("transducers.")
        ? row.fn.slice("transducers.".length) in lib.transducers
        : row.fn in lib;
      assert.ok(real, `row "${row.label}" names a missing export ${row.fn}`);
    }
  });

  test("every KNOWN entry still fails (a passing todo row is a stale entry)", async () => {
    const stale: string[] = [];
    for (const { name, reason, outcome } of knownRuns) {
      if (((await outcome()) as { passed: boolean }).passed) stale.push(`${name}  [${reason}]`);
    }
    assert.deepEqual(stale, [], "these rows pass now: delete their KNOWN entries so they run as normal tests");
  });

  test("every KNOWN entry matches a row", () => {
    const labels = new Set(rows.map((row) => row.label));
    for (const key of Object.keys(KNOWN)) {
      const label = key.split(" | ")[0]!;
      assert.ok(labels.has(label), `KNOWN entry "${key}" matches no row`);
    }
  });
});
