/**
 * Python itertools-parity building blocks.
 *
 * Unlike the curried transducer factories in transducers.ts (which are
 * shaped `(...) => (conjoin) => (init, item) => ...` for composition inside
 * transduceSync/transduceAsync), the functions here are flat, direct
 * iterable-in/iterable-out generators -- matching Python's itertools
 * argument order (predicate/fn first, iterable(s) last) so porting a
 * Python recipe is close to mechanical.
 *
 * Where a sync function's behavior is fully covered by native ES2025
 * Iterator Helpers (Iterator.prototype.map/filter/...), it's implemented
 * as a thin wrapper around Iterator.from(iterable) rather than a hand-rolled
 * generator, to keep the maintenance surface small. Async counterparts are
 * always hand-rolled async generators, since AsyncIterator helpers are not
 * yet shipped (TC39 Stage 2).
 *
 * See docs/discussion/python-itertools.md for the full comparison to
 * Python's itertools module and the documented design divergences.
 */

import { closeAll, closeAllSync, type Entry, entryOf, pull } from "./internal.ts";
import { concatAsync, concatSync, zipAsync, zipSync } from "./iterator-tools.ts";
import { fromTransducer } from "./transduce.ts";
import * as transducers from "./transducers.ts";

/** Throw a RangeError unless `value` is an integer >= `min` (so not NaN, Infinity, a string or a bigint). */
const checkSize = (name: string, value: unknown, min: number): void => {
  if (typeof value === "number" && Number.isInteger(value) && value >= min) return;
  throw new RangeError(
    `${name}: expected an integer >= ${min}, got ${typeof value === "bigint" ? `${value}n` : String(value)}`,
  );
};

/** Throw a RangeError unless `value` is an integer >= `min`, or `Infinity` when `allowInfinity` is set. */
const checkCount = (name: string, label: string, value: unknown, min: number, allowInfinity: boolean): void => {
  if (
    typeof value === "number" &&
    ((Number.isInteger(value) && value >= min) || (allowInfinity && value === Infinity))
  ) {
    return;
  }
  throw new RangeError(
    `${name}: ${label} must be an integer >= ${min}${allowInfinity ? " or Infinity" : ""}, got ${
      typeof value === "bigint" ? `${value}n` : typeof value === "string" ? JSON.stringify(value) : String(value)
    }`,
  );
};

/**
 * Normalize islice's `(stop)`, `(start, stop)` or `(start, stop, step)` arguments (`null` and `undefined` mean
 * "none") and validate them: `start >= 0`, `stop >= 0` or `Infinity`, `step >= 1`, all integers.
 * @ignore
 */
const isliceBounds = (args: Array<number | null | undefined>): { start: number; stop: number; step: number } => {
  let start: number | null | undefined = 0;
  let stop: number | null | undefined = Infinity;
  let step: number | null | undefined = 1;
  if (args.length === 1) [stop] = args;
  else if (args.length === 2) [start, stop] = args;
  else if (args.length >= 3) [start, stop, step] = args;
  start ??= 0;
  stop ??= Infinity;
  step ??= 1;
  checkCount("islice", "start", start, 0, false);
  checkCount("islice", "stop", stop, 0, true);
  checkCount("islice", "step", step, 1, false);
  return { start, stop, step };
};

/**
 * Yield items while predicate holds; stop (without consuming further) at
 * the first item that fails it. Predicate-based complement to the
 * numeric `take` transducer.
 * @kind function
 * @name takeWhileSync
 */
export function* takeWhileSync<T>(predicate: (item: T) => boolean, iterable: Iterable<T>): Generator<T> {
  for (const item of iterable) {
    if (!predicate(item)) return;
    yield item;
  }
}

/**
 * Asynchronous dual of takeWhileSync.
 * @kind function
 * @name takeWhileAsync
 */
export async function* takeWhileAsync<T>(
  predicate: (item: T) => boolean,
  iterable: AsyncIterable<T> | Iterable<T>,
): AsyncGenerator<T> {
  for await (const item of iterable) {
    if (!predicate(item)) return;
    yield item;
  }
}

/**
 * Drop items while predicate holds, then yield everything else.
 * Predicate-based complement to the numeric `drop` transducer.
 * @kind function
 * @name dropWhileSync
 */
export function* dropWhileSync<T>(predicate: (item: T) => boolean, iterable: Iterable<T>): Generator<T> {
  let dropping = true;
  for (const item of iterable) {
    if (dropping && predicate(item)) continue;
    dropping = false;
    yield item;
  }
}

/**
 * Asynchronous dual of dropWhileSync.
 * @kind function
 * @name dropWhileAsync
 */
export async function* dropWhileAsync<T>(
  predicate: (item: T) => boolean,
  iterable: AsyncIterable<T> | Iterable<T>,
): AsyncGenerator<T> {
  let dropping = true;
  for await (const item of iterable) {
    if (dropping && predicate(item)) continue;
    dropping = false;
    yield item;
  }
}

/**
 * Select items from `iterable` for which the parallel `selectors` iterable
 * is truthy. Mirrors Python's itertools.compress(data, selectors).
 * @kind function
 * @name compressSync
 */
export function* compressSync<T>(iterable: Iterable<T>, selectors: Iterable<unknown>): Generator<T> {
  for (const [item, keep] of zipSync<[T, unknown]>([iterable, selectors])) {
    if (keep) yield item;
  }
}

/**
 * Asynchronous dual of compressSync.
 * @kind function
 * @name compressAsync
 */
export async function* compressAsync<T>(
  iterable: AsyncIterable<T> | Iterable<T>,
  selectors: AsyncIterable<unknown> | Iterable<unknown>,
): AsyncGenerator<T> {
  for await (const [item, keep] of zipAsync<[T, unknown]>([iterable, selectors])) {
    if (keep) yield item;
  }
}

function* windowedGen<T>(iterable: Iterable<T>, n: number): Generator<T[]> {
  const buf: T[] = [];
  for (const item of iterable) {
    buf.push(item);
    if (buf.length > n) buf.shift();
    if (buf.length === n) yield buf.slice();
  }
}

async function* windowedAsyncGen<T>(iterable: AsyncIterable<T> | Iterable<T>, n: number): AsyncGenerator<T[]> {
  const buf: T[] = [];
  for await (const item of iterable) {
    buf.push(item);
    if (buf.length > n) buf.shift();
    if (buf.length === n) yield buf.slice();
  }
}

/**
 * Yield overlapping windows of `n` consecutive items, each a fresh array; input shorter than `n`
 * yields nothing. `n` must be an integer `>= 1`: a `RangeError` is thrown at the call otherwise
 * (before this, `n = 0` yielded forever and `-1`, `1.5` or `NaN` silently yielded nothing).
 * @kind function
 * @name windowedSync
 */
export function windowedSync<T>(iterable: Iterable<T>, n: number): Generator<T[]> {
  checkSize("windowed", n, 1);
  return windowedGen(iterable, n);
}

/**
 * Asynchronous dual of windowedSync.
 * @kind function
 * @name windowedAsync
 */
export function windowedAsync<T>(iterable: AsyncIterable<T> | Iterable<T>, n: number): AsyncGenerator<T[]> {
  checkSize("windowed", n, 1);
  return windowedAsyncGen(iterable, n);
}

/**
 * Yield successive overlapping pairs. Mirrors Python 3.10+'s
 * itertools.pairwise -- a thin call to windowedSync(iterable, 2) so the
 * ring-buffer logic isn't duplicated.
 * @kind function
 * @name pairwiseSync
 */
export function* pairwiseSync<T>(iterable: Iterable<T>): Generator<[T, T]> {
  yield* windowedSync(iterable, 2) as Generator<[T, T]>;
}

/**
 * Asynchronous dual of pairwiseSync.
 * @kind function
 * @name pairwiseAsync
 */
export async function* pairwiseAsync<T>(iterable: AsyncIterable<T> | Iterable<T>): AsyncGenerator<[T, T]> {
  yield* windowedAsync(iterable, 2) as AsyncGenerator<[T, T]>;
}

/**
 * Group consecutive items sharing a key into `[key, items[]]` pairs.
 * Mirrors Python's itertools.groupby, but deliberately diverges from it:
 * Python's sub-iterators are lazy and invalidated by the next outer
 * `next()` call (a well-known footgun); this eagerly materializes each
 * run as an array instead, which is safer and matches what JS developers
 * expect. As in Python, only *consecutive* runs are grouped -- sort the
 * input first if you want all occurrences of a key merged globally.
 * @kind function
 * @name groupBySync
 */
export function* groupBySync<T, K = T>(
  iterable: Iterable<T>,
  keyFn: (item: T) => K = (x) => x as unknown as K,
): Generator<[K, T[]]> {
  let started = false;
  let currentKey: K | undefined;
  let bucket: T[] = [];
  for (const item of iterable) {
    const key = keyFn(item);
    if (started && Object.is(key, currentKey)) {
      bucket.push(item);
    } else {
      if (started) yield [currentKey as K, bucket];
      started = true;
      currentKey = key;
      bucket = [item];
    }
  }
  if (started) yield [currentKey as K, bucket];
}

/**
 * Asynchronous dual of groupBySync.
 * @kind function
 * @name groupByAsync
 */
export async function* groupByAsync<T, K = T>(
  iterable: AsyncIterable<T> | Iterable<T>,
  keyFn: (item: T) => K = (x) => x as unknown as K,
): AsyncGenerator<[K, T[]]> {
  let started = false;
  let currentKey: K | undefined;
  let bucket: T[] = [];
  for await (const item of iterable) {
    const key = keyFn(item);
    if (started && Object.is(key, currentKey)) {
      bucket.push(item);
    } else {
      if (started) yield [currentKey as K, bucket];
      started = true;
      currentKey = key;
      bucket = [item];
    }
  }
  if (started) yield [currentKey as K, bucket];
}

/**
 * Chain multiple iterables into one sequence. Mirrors Python's
 * itertools.chain(*iterables); an itertools-parity alias of concatSync.
 * @kind function
 * @name chainSync
 * @see flattenSync
 */
export const chainSync = concatSync;

/**
 * Asynchronous dual of chainSync; alias of concatAsync.
 * @kind function
 * @name chainAsync
 * @see flattenAsync
 */
export const chainAsync = concatAsync;

/**
 * Flatten one level of an iterable-of-iterables. Mirrors Python's
 * itertools.chain.from_iterable -- the single-arg counterpart to
 * chainSync's variadic form. Not recursive.
 * @kind function
 * @name flattenSync
 * @see chainSync
 */
export function* flattenSync<T>(iterableOfIterables: Iterable<Iterable<T>>): Generator<T> {
  for (const inner of iterableOfIterables) {
    yield* inner;
  }
}

/**
 * Asynchronous dual of flattenSync.
 * @kind function
 * @name flattenAsync
 * @see chainAsync
 */
export async function* flattenAsync<T>(
  iterableOfIterables: AsyncIterable<AsyncIterable<T> | Iterable<T>> | Iterable<AsyncIterable<T> | Iterable<T>>,
): AsyncGenerator<T> {
  for await (const inner of iterableOfIterables) {
    yield* inner;
  }
}

/**
 * Cycle through `iterable` forever, buffering it on the first pass so a
 * one-shot source (e.g. a generator) can still be replayed. Yields
 * nothing if the source is empty.
 * @kind function
 * @name cycleSync
 */
export function* cycleSync<T>(iterable: Iterable<T>): Generator<T> {
  const buffer: T[] = [];
  for (const item of iterable) {
    buffer.push(item);
    yield item;
  }
  while (buffer.length > 0) {
    yield* buffer;
  }
}

/**
 * Asynchronous dual of cycleSync.
 * @kind function
 * @name cycleAsync
 */
export async function* cycleAsync<T>(iterable: AsyncIterable<T> | Iterable<T>): AsyncGenerator<T> {
  const buffer: T[] = [];
  for await (const item of iterable) {
    buffer.push(item);
    yield item;
  }
  while (buffer.length > 0) {
    yield* buffer;
  }
}

/**
 * Yield `value` repeatedly, `times` times (default infinite). `times` must be an integer `>= 0` or
 * `Infinity`: a `RangeError` is thrown at the call otherwise.
 * @kind function
 * @name repeatSync
 */
export function repeatSync<T>(value: T, times = Infinity): Generator<T> {
  checkCount("repeat", "times", times, 0, true);
  return (function* () {
    for (let i = 0; i < times; i++) {
      yield value;
    }
  })();
}

/**
 * Asynchronous dual of repeatSync.
 * @kind function
 * @name repeatAsync
 */
export function repeatAsync<T>(value: T, times = Infinity): AsyncGenerator<T> {
  checkCount("repeat", "times", times, 0, true);
  return (async function* () {
    for (let i = 0; i < times; i++) {
      yield value;
    }
  })();
}

/**
 * Yield only the first occurrence of each key -- global, unbounded-memory
 * dedupe. Mirrors the `unique_everseen` recipe from Python's itertools docs.
 * @kind function
 * @name uniqueSync
 */
export function* uniqueSync<T, K = T>(
  iterable: Iterable<T>,
  keyFn: (item: T) => K = (x) => x as unknown as K,
): Generator<T> {
  const seen = new Set<K>();
  for (const item of iterable) {
    const key = keyFn(item);
    if (!seen.has(key)) {
      seen.add(key);
      yield item;
    }
  }
}

/**
 * Asynchronous dual of uniqueSync.
 * @kind function
 * @name uniqueAsync
 */
export async function* uniqueAsync<T, K = T>(
  iterable: AsyncIterable<T> | Iterable<T>,
  keyFn: (item: T) => K = (x) => x as unknown as K,
): AsyncGenerator<T> {
  const seen = new Set<K>();
  for await (const item of iterable) {
    const key = keyFn(item);
    if (!seen.has(key)) {
      seen.add(key);
      yield item;
    }
  }
}

/**
 * Yield `[index, value]` pairs, mirroring Python's builtin enumerate().
 * Implemented via native Iterator Helpers: Iterator.prototype.map's
 * callback receives `(value, index)`, unlike Array.prototype.map's
 * `(value, index, array)` -- confirmed present in ES2025.
 * @kind function
 * @name enumerateSync
 */
export function* enumerateSync<T>(iterable: Iterable<T>, start = 0): Generator<[number, T]> {
  yield* Iterator.from(iterable).map((value, index): [number, T] => [index + start, value]);
}

/**
 * Asynchronous dual of enumerateSync (hand-rolled -- no native
 * AsyncIterator helpers are shipped yet).
 * @kind function
 * @name enumerateAsync
 */
export async function* enumerateAsync<T>(
  iterable: AsyncIterable<T> | Iterable<T>,
  start = 0,
): AsyncGenerator<[number, T]> {
  let index = start;
  for await (const value of iterable) {
    yield [index++, value];
  }
}

/**
 * Call `fn` with each item's contents spread as arguments. Mirrors
 * Python's itertools.starmap.
 * @kind function
 * @name starmapSync
 */
export function* starmapSync<Args extends unknown[], R>(
  fn: (...args: Args) => R,
  iterableOfArgArrays: Iterable<Args>,
): Generator<R> {
  yield* Iterator.from(iterableOfArgArrays).map((args) => fn(...args));
}

/**
 * Asynchronous dual of starmapSync.
 * @kind function
 * @name starmapAsync
 */
export async function* starmapAsync<Args extends unknown[], R>(
  fn: (...args: Args) => R,
  iterableOfArgArrays: AsyncIterable<Args> | Iterable<Args>,
): AsyncGenerator<R> {
  for await (const args of iterableOfArgArrays) {
    yield fn(...args);
  }
}

/**
 * Zip iterators, continuing to the longest one and filling exhausted
 * ones with `fillValue`. Mirrors Python's itertools.zip_longest.
 * @deprecated Use `zipSync(iterables, { mode: "longest", padding })`, which also takes a
 * different padding value for each input. This is a thin wrapper over it; with no inputs
 * it is empty.
 * @kind function
 * @name zipLongestSync
 * @param fillValue value used once an input is exhausted
 * @param iteratorList iterables to zip
 */
export function zipLongestSync<T, F>(fillValue: F, ...iteratorList: Array<Iterable<T>>): Generator<Array<T | F>> {
  return zipSync(iteratorList, {
    mode: "longest",
    padding: iteratorList.map(() => fillValue),
  }) as unknown as Generator<Array<T | F>>;
}

/**
 * Asynchronous dual of zipLongestSync. Pulls the next value from every
 * input in parallel each round, like zipAsync.
 * @deprecated Use `zipAsync(iterables, { mode: "longest", padding })`.
 * @kind function
 * @name zipLongestAsync
 */
export function zipLongestAsync<T, F>(
  fillValue: F,
  ...iteratorList: Array<AsyncIterable<T> | Iterable<T>>
): AsyncGenerator<Array<T | F>> {
  return zipAsync(iteratorList, {
    mode: "longest",
    padding: iteratorList.map(() => fillValue),
  }) as unknown as AsyncGenerator<Array<T | F>>;
}

/**
 * General slicing over an iterable. Mirrors Python's itertools.islice
 * overloads: `isliceSync(iterable, stop)` or
 * `isliceSync(iterable, start, stop, step)`. `step` has no native
 * fast-path, so both sync and async are hand-rolled uniformly rather
 * than branching between a native-composed common case and a fallback.
 *
 * `null` and `undefined` mean "none" (start `0`, stop `Infinity`, step `1`). `start` and `stop` must be
 * integers `>= 0` (`stop` may be `Infinity`) and `step` an integer `>= 1`: a `RangeError` is thrown at
 * the call otherwise.
 * @kind function
 * @name isliceSync
 */
export function isliceSync<T>(iterable: Iterable<T>, ...args: Array<number | null | undefined>): Generator<T> {
  const { start, stop, step } = isliceBounds(args);
  return (function* () {
    if (stop <= 0) return;
    let i = 0;
    for (const item of iterable) {
      if (i >= start && (i - start) % step === 0) yield item;
      // Test the bound before pulling again; leaving the loop closes the source.
      if (++i >= stop) return;
    }
  })();
}

/**
 * Asynchronous dual of isliceSync.
 * @kind function
 * @name isliceAsync
 */
export function isliceAsync<T>(
  iterable: AsyncIterable<T> | Iterable<T>,
  ...args: Array<number | null | undefined>
): AsyncGenerator<T> {
  const { start, stop, step } = isliceBounds(args);
  return (async function* () {
    if (stop <= 0) return;
    let i = 0;
    for await (const item of iterable) {
      if (i >= start && (i - start) % step === 0) yield item;
      // Test the bound before pulling again; leaving the loop closes the source.
      if (++i >= stop) return;
    }
  })();
}

// ---------------------------------------------------------------------------------------------
// Flat forms of the stateful transducers. Each is derived from the transducer with
// `fromTransducer`, so the driver (transduceSync / transduceAsync) owns closing and pull counts:
// the source is closed on early exit and when a callback throws, and never when its own next()
// threw. The Async twins accept sync or async iterables.
//
// There is deliberately no `mapSync`, `filterSync` or `flatMapSync`: native `Iterator.prototype.map`,
// `.filter` and `.flatMap` already do that, with correct closing. The async helpers are not shipped
// yet, so `mapAsync`, `filterAsync` and `flatMapAsync` are here. There is no `distinctSync`: that is
// `uniqueSync`/`uniqueAsync` (global dedupe by key), and `dedupe` is the consecutive-only transducer.
// ---------------------------------------------------------------------------------------------

/**
 * Resolve the two argument orders of `chunked*`: `(iterable, size)` is canonical (like `windowedSync` and
 * Python's `batched`), `(size, iterable)` is the deprecated 0.2.x order. An iterable is never a number or
 * a bigint, so a numeric first argument is unambiguous. The size is validated at the call either way.
 * @ignore
 */
const chunkedArgs = <S>(first: unknown, second: unknown): { size: number; iterable: S } => {
  const legacy = typeof first === "number" || typeof first === "bigint";
  const size = (legacy ? first : second) as number;
  const iterable = (legacy ? second : first) as S;
  checkSize("chunked", size, 1);
  if (typeof iterable === "number" || typeof iterable === "bigint") {
    throw new TypeError("chunked: expected an iterable and a size, got two numbers");
  }
  return { size, iterable };
};

/**
 * Split an iterable into arrays of `size` items; the last one may be shorter. Python's
 * `itertools.batched`, more-itertools' `chunked`, and the `group` transducer. `size` must be an
 * integer `>= 1`: a `RangeError` is thrown at the call otherwise. The iterable comes first, like
 * `windowedSync`.
 * @kind function
 * @name chunkedSync
 * @param iterable source
 * @param size items per chunk
 * @see chunkedAsync
 */
export function chunkedSync<T>(iterable: Iterable<T>, size: number): Generator<T[]>;
/** @deprecated Pass the iterable first: `chunkedSync(iterable, size)`. This order is the 0.2.x signature and still works. */
export function chunkedSync<T>(size: number, iterable: Iterable<T>): Generator<T[]>;
export function chunkedSync<T>(first: Iterable<T> | number, second: Iterable<T> | number): Generator<T[]> {
  const { size, iterable } = chunkedArgs<Iterable<T>>(first, second);
  return fromTransducer(transducers.group<T>(size)).sync(iterable);
}

/**
 * Asynchronous dual of chunkedSync. Also accepts a sync iterable.
 * @kind function
 * @name chunkedAsync
 */
export function chunkedAsync<T>(iterable: AsyncIterable<T> | Iterable<T>, size: number): AsyncGenerator<T[]>;
/** @deprecated Pass the iterable first: `chunkedAsync(iterable, size)`. This order is the 0.2.x signature and still works. */
export function chunkedAsync<T>(size: number, iterable: AsyncIterable<T> | Iterable<T>): AsyncGenerator<T[]>;
export function chunkedAsync<T>(
  first: AsyncIterable<T> | Iterable<T> | number,
  second: AsyncIterable<T> | Iterable<T> | number,
): AsyncGenerator<T[]> {
  const { size, iterable } = chunkedArgs<AsyncIterable<T> | Iterable<T>>(first, second);
  return fromTransducer(transducers.group<T>(size)).async(iterable);
}

/**
 * Yield the running accumulation after each item: `fn(init, a)`, `fn(that, b)`, ... The seed itself is
 * not emitted. Python's `itertools.accumulate(iterable, fn, initial=init)` without the leading seed,
 * and the `scan` transducer.
 * @kind function
 * @name scanSync
 * @param fn combines the running value and an item into the next running value
 * @param init the running value before the first item
 * @param iterable source
 */
export function scanSync<T, A>(fn: (accumulated: A, item: T) => A, init: A, iterable: Iterable<T>): Generator<A> {
  return fromTransducer(transducers.scan<T, A>(fn, init)).sync(iterable);
}

/**
 * Asynchronous dual of scanSync.
 * @kind function
 * @name scanAsync
 */
export function scanAsync<T, A>(
  fn: (accumulated: A, item: T) => A,
  init: A,
  iterable: AsyncIterable<T> | Iterable<T>,
): AsyncGenerator<A> {
  return fromTransducer(transducers.scan<T, A>(fn, init)).async(iterable);
}

/**
 * Put `separator` between items: nothing before the first and nothing after the last. The
 * `interpose` transducer, more-itertools' `intersperse`.
 * @kind function
 * @name intersperseSync
 * @param separator value inserted between items
 * @param iterable source
 */
export function intersperseSync<T, S>(separator: S, iterable: Iterable<T>): Generator<T | S> {
  return fromTransducer(transducers.interpose<T, S>(separator)).sync(iterable);
}

/**
 * Asynchronous dual of intersperseSync.
 * @kind function
 * @name intersperseAsync
 */
export function intersperseAsync<T, S>(separator: S, iterable: AsyncIterable<T> | Iterable<T>): AsyncGenerator<T | S> {
  return fromTransducer(transducers.interpose<T, S>(separator)).async(iterable);
}

/**
 * Call `fn(item)` for its side effect and pass each item through unchanged. The `tap` transducer.
 * @kind function
 * @name tapSync
 * @param fn called with each item
 * @param iterable source
 */
export function tapSync<T>(fn: (item: T) => unknown, iterable: Iterable<T>): Generator<T> {
  return fromTransducer(transducers.tap<T>(fn)).sync(iterable);
}

/**
 * Asynchronous dual of tapSync. `fn` is synchronous: its result is not awaited.
 * @kind function
 * @name tapAsync
 */
export function tapAsync<T>(fn: (item: T) => unknown, iterable: AsyncIterable<T> | Iterable<T>): AsyncGenerator<T> {
  return fromTransducer(transducers.tap<T>(fn)).async(iterable);
}

/**
 * Drop the items for which `predicate` holds and yield the rest: the complement of
 * `Iterator.prototype.filter`, and Python's `itertools.filterfalse`.
 * @kind function
 * @name rejectSync
 * @param predicate items for which it is truthy are dropped
 * @param iterable source
 */
export function rejectSync<T>(predicate: (item: T) => unknown, iterable: Iterable<T>): Generator<T> {
  return fromTransducer(transducers.reject<T>(predicate as (item: T) => boolean)).sync(iterable);
}

/**
 * Asynchronous dual of rejectSync. `predicate` may be async: its result is awaited, like `mapAsync`.
 * @kind function
 * @name rejectAsync
 */
export function rejectAsync<T>(
  predicate: (item: T) => unknown,
  iterable: AsyncIterable<T> | Iterable<T>,
): AsyncGenerator<T> {
  if (typeof predicate !== "function") throw new TypeError("rejectAsync: expected a function as the first argument");
  return filterAwaiting((item) => predicate(item), false, iterable);
}

/**
 * The generator under `filterAsync` and `rejectAsync`: keeps the items whose awaited predicate result
 * is `keepWhen`. A `for await` loop owns closing: the source is closed on early exit and when the
 * predicate throws or rejects, and not when its own `next()` threw.
 * @ignore
 */
async function* filterAwaiting<T>(
  predicate: (item: T, index: number) => unknown,
  keepWhen: boolean,
  iterable: AsyncIterable<T> | Iterable<T>,
): AsyncGenerator<T> {
  let index = 0;
  for await (const item of iterable) {
    if (Boolean(await predicate(item, index++)) === keepWhen) yield item;
  }
}

/**
 * Async `map`, shaped like the native `Iterator.prototype.map`: `fn(item, index)`. A promise returned
 * by `fn` is awaited. There is no `mapSync`: use the native helper.
 * @kind function
 * @name mapAsync
 * @param fn maps an item (and its index) to a value, or a promise of one
 * @param iterable source
 */
export function mapAsync<T, U>(
  fn: (item: T, index: number) => U,
  iterable: AsyncIterable<T> | Iterable<T>,
): AsyncGenerator<Awaited<U>> {
  if (typeof fn !== "function") throw new TypeError("mapAsync: expected a function as the first argument");
  let index = 0;
  return fromTransducer(transducers.map<T, U>((item) => fn(item, index++))).async(iterable) as AsyncGenerator<
    Awaited<U>
  >;
}

/**
 * Async `filter`, shaped like the native `Iterator.prototype.filter`: `predicate(item, index)`. The
 * predicate may be async: its result is awaited, like `mapAsync`. There is no `filterSync`: use the
 * native helper.
 * @kind function
 * @name filterAsync
 * @param predicate decides whether an item is yielded
 * @param iterable source
 */
export function filterAsync<T, S extends T>(
  predicate: (item: T, index: number) => item is S,
  iterable: AsyncIterable<T> | Iterable<T>,
): AsyncGenerator<S>;
export function filterAsync<T>(
  predicate: (item: T, index: number) => unknown,
  iterable: AsyncIterable<T> | Iterable<T>,
): AsyncGenerator<T>;
export function filterAsync<T>(
  predicate: (item: T, index: number) => unknown,
  iterable: AsyncIterable<T> | Iterable<T>,
): AsyncGenerator<T> {
  if (typeof predicate !== "function") throw new TypeError("filterAsync: expected a function as the first argument");
  return filterAwaiting(predicate, true, iterable);
}

/**
 * Async `flatMap`, shaped like the native `Iterator.prototype.flatMap`: `fn(item, index)` returns a
 * synchronous iterable whose items are yielded in turn (a `take`-style early exit stops reading it and
 * closes it). It must be an iterable, not an async iterable; anything else is a `TypeError`. There is
 * no `flatMapSync`: use the native helper.
 * @kind function
 * @name flatMapAsync
 * @param fn maps an item (and its index) to an iterable of values
 * @param iterable source
 */
export function flatMapAsync<T, U>(
  fn: (item: T, index: number) => Iterable<U>,
  iterable: AsyncIterable<T> | Iterable<T>,
): AsyncGenerator<U> {
  if (typeof fn !== "function") throw new TypeError("flatMapAsync: expected a function as the first argument");
  let index = 0;
  return fromTransducer(transducers.flatMap<T, U>((item) => fn(item, index++))).async(iterable);
}

// ---------------------------------------------------------------------------------------------
// Scheduling over several inputs. Hand-written (a transducer has one input and cannot pull), with
// try/finally so the inputs that are still open are closed exactly once on early exit or an error,
// and an input whose own next() threw is never closed. The same iterator passed twice is pulled
// twice per round and closed once.
// ---------------------------------------------------------------------------------------------

interface SyncEntry<T> {
  it: Iterator<T>;
  done: boolean;
}

/** Open each input once; an input appearing twice (the same iterator) shares one entry. */
const openSync = <T>(iterables: Array<Iterable<T>>, entries: Array<SyncEntry<T>>): Array<SyncEntry<T>> => {
  const byIterator = new Map<Iterator<T>, SyncEntry<T>>();
  return iterables.map((iterable) => {
    const it = iterable[Symbol.iterator]();
    let entry = byIterator.get(it);
    if (!entry) {
      entry = { it, done: false };
      byIterator.set(it, entry);
      entries.push(entry);
    }
    return entry;
  });
};

const openAsync = <T>(iterables: Array<AsyncIterable<T> | Iterable<T>>, entries: Array<Entry<T>>): Array<Entry<T>> => {
  const byIterator = new Map<unknown, Entry<T>>();
  return iterables.map((iterable) => {
    const entry = entryOf(iterable);
    const known = byIterator.get(entry.it);
    if (known) return known;
    byIterator.set(entry.it, entry);
    entries.push(entry);
    return entry;
  });
};

const nextSync = <T>(entry: SyncEntry<T>): IteratorResult<T> => {
  try {
    const result = entry.it.next();
    if (result.done) entry.done = true;
    return result;
  } catch (error) {
    entry.done = true; // it threw: it is finished, never close it
    throw error;
  }
};

/**
 * Take one item from each input in turn, skipping inputs that have ended, until all have: round
 * robin scheduling (the `roundrobin` recipe in Python's itertools docs). `roundRobinSync([1, 2, 3], [4],
 * [5, 6])` yields `1, 4, 5, 2, 6, 3`. With no inputs it is empty.
 *
 * Not `zipSync` (which stops at the shortest and yields tuples) and not `interleaveSync` (which stops
 * at the shortest), and unlike `mergeAsync` the order is fixed by the inputs' positions, not by
 * which one is ready first. Each next() pulls exactly one item from one input. When the consumer
 * stops early or an input throws, the inputs still open are closed once; an input that threw is not.
 * Passing the same iterator twice pulls it twice per round and closes it once.
 * @kind function
 * @name roundRobinSync
 * @param iterables the inputs
 * @see interleaveSync
 */
export function* roundRobinSync<T>(...iterables: Array<Iterable<T>>): Generator<T> {
  const entries: Array<SyncEntry<T>> = [];
  try {
    const live = openSync(iterables, entries);
    while (live.length > 0) {
      for (let i = 0; i < live.length; ) {
        const entry = live[i]!;
        const result = entry.done ? ({ done: true } as IteratorResult<T>) : nextSync(entry);
        if (result.done) {
          live.splice(i, 1);
          continue;
        }
        yield result.value;
        i++;
      }
    }
  } finally {
    closeAllSync(entries);
  }
}

/**
 * Asynchronous dual of roundRobinSync; the inputs may be sync or async. Inputs are pulled one at a
 * time, in turn, awaiting each before the next: at most one next() is outstanding, so a slow input
 * holds up the others (fair and bounded, unlike `mergeAsync`, which takes whichever is ready first).
 * @kind function
 * @name roundRobinAsync
 */
export async function* roundRobinAsync<T>(...iterables: Array<AsyncIterable<T> | Iterable<T>>): AsyncGenerator<T> {
  const entries: Array<Entry<T>> = [];
  try {
    const live = openAsync(iterables, entries);
    while (live.length > 0) {
      for (let i = 0; i < live.length; ) {
        const entry = live[i]!;
        const result = entry.done ? ({ done: true } as IteratorResult<T>) : await pull(entry);
        if (result.done) {
          live.splice(i, 1);
          continue;
        }
        yield result.value;
        i++;
      }
    }
  } finally {
    await closeAll(entries);
  }
}

/**
 * Alternate between the inputs, one item from each in turn, and stop as soon as the shortest ends
 * (the others are closed): more-itertools' `interleave`. `interleaveSync([1, 2, 3], [4, 5])` yields
 * `1, 4, 2, 5`. With no inputs it is empty.
 *
 * A round is read completely before any of it is yielded, so an item read from an earlier input in
 * the round in which a later input ends is dropped (the `3` above is read and discarded). Use
 * `roundRobinSync` to keep everything. Inputs that are still open when it stops are closed once; an
 * input that threw is not.
 * @kind function
 * @name interleaveSync
 * @param iterables the inputs
 * @see roundRobinSync
 */
export function* interleaveSync<T>(...iterables: Array<Iterable<T>>): Generator<T> {
  const entries: Array<SyncEntry<T>> = [];
  try {
    const order = openSync(iterables, entries);
    while (order.length > 0) {
      const round: T[] = [];
      for (const entry of order) {
        const result = nextSync(entry);
        if (result.done) return;
        round.push(result.value);
      }
      yield* round;
    }
  } finally {
    closeAllSync(entries);
  }
}

/**
 * Asynchronous dual of interleaveSync; the inputs may be sync or async and are pulled one at a time,
 * in turn (see roundRobinAsync).
 * @kind function
 * @name interleaveAsync
 */
export async function* interleaveAsync<T>(...iterables: Array<AsyncIterable<T> | Iterable<T>>): AsyncGenerator<T> {
  const entries: Array<Entry<T>> = [];
  try {
    const order = openAsync(iterables, entries);
    while (order.length > 0) {
      const round: T[] = [];
      for (const entry of order) {
        const result = await pull(entry);
        if (result.done) return;
        round.push(result.value);
      }
      yield* round;
    }
  } finally {
    await closeAll(entries);
  }
}

// ---------------------------------------------------------------------------------------------
// partition: an eager consumer
// ---------------------------------------------------------------------------------------------

/**
 * Split an iterable in two: `[passing, failing]`, each in source order. **Eager**: it reads the whole
 * source and buffers every item, so it never ends on an infinite source and holds the whole input in
 * memory. (The `partitionBy` transducer is unrelated: it groups consecutive runs by key.)
 * @kind function
 * @name partitionSync
 * @param predicate items for which it is truthy go in the first array
 * @param iterable source
 */
export function partitionSync<T, S extends T>(
  predicate: (item: T) => item is S,
  iterable: Iterable<T>,
): [S[], Array<Exclude<T, S>>];
export function partitionSync<T>(predicate: (item: T) => unknown, iterable: Iterable<T>): [T[], T[]];
export function partitionSync<T>(predicate: (item: T) => unknown, iterable: Iterable<T>): [T[], T[]] {
  const passing: T[] = [];
  const failing: T[] = [];
  for (const item of iterable) (predicate(item) ? passing : failing).push(item);
  return [passing, failing];
}

/**
 * Asynchronous dual of partitionSync: a promise of `[passing, failing]`. Eager. `predicate` may be
 * async: its result is awaited.
 * @kind function
 * @name partitionAsync
 */
export function partitionAsync<T, S extends T>(
  predicate: (item: T) => item is S,
  iterable: AsyncIterable<T> | Iterable<T>,
): Promise<[S[], Array<Exclude<T, S>>]>;
export function partitionAsync<T>(
  predicate: (item: T) => unknown,
  iterable: AsyncIterable<T> | Iterable<T>,
): Promise<[T[], T[]]>;
export async function partitionAsync<T>(
  predicate: (item: T) => unknown,
  iterable: AsyncIterable<T> | Iterable<T>,
): Promise<[T[], T[]]> {
  const passing: T[] = [];
  const failing: T[] = [];
  for await (const item of iterable) ((await predicate(item)) ? passing : failing).push(item);
  return [passing, failing];
}

// ---------------------------------------------------------------------------------------------
// range
// ---------------------------------------------------------------------------------------------

type RangeNumeric = number | bigint;

function* rangeGen<N extends RangeNumeric>(start: N, stop: N | number, step: N, zero: N, one: N): Generator<N> {
  const ascending = stop > start;
  if (!ascending && !(stop < start)) return;
  if (ascending !== step > zero) return; // the step points away from stop
  // start + step * count, not repeated addition: no drift accumulates for fractional steps
  for (let count = zero; ; count = ((count as number) + (one as number)) as N) {
    const value = ((start as number) + (step as number) * (count as number)) as N;
    if (ascending ? value >= stop : value <= stop) return;
    yield (value === zero ? zero : value) as N; // never -0
  }
}

const startRange = <N extends RangeNumeric>(start: N, stop: N | number, step: N | undefined): Generator<N> => {
  const isBig = typeof start === "bigint";
  if (!isBig && typeof start !== "number") throw new TypeError("range: start must be a number or a bigint");
  if (typeof stop !== "number" && typeof stop !== "bigint")
    throw new TypeError("range: stop must be a number or a bigint");
  // a bigint start may run to an infinite (number) stop; otherwise both must be the same type
  if (
    typeof stop !== typeof start &&
    !(isBig && (stop === Number.POSITIVE_INFINITY || stop === Number.NEGATIVE_INFINITY))
  ) {
    throw new TypeError("range: start and stop must both be numbers or both be bigints");
  }
  if (Number.isNaN(start) || Number.isNaN(stop)) throw new RangeError("range: start and stop must not be NaN");
  if (typeof start === "number" && !Number.isFinite(start)) throw new RangeError("range: start must be finite");
  if (!isBig) {
    const unsafe = (n: unknown) => Math.abs(n as number) > Number.MAX_SAFE_INTEGER;
    if (unsafe(start) || (Number.isFinite(stop) && unsafe(stop)) || (step !== undefined && unsafe(step))) {
      throw new RangeError(
        "range: start, stop and step must not exceed Number.MAX_SAFE_INTEGER in magnitude (the values would repeat); use bigints",
      );
    }
  }
  const zero = (isBig ? 0n : 0) as N;
  const one = (isBig ? 1n : 1) as N;
  let by: N;
  if (step === undefined) by = (stop < start ? -one : one) as N;
  else {
    if (typeof step !== typeof start) throw new TypeError("range: step must be the same type as start");
    if (Number.isNaN(step) || (typeof step === "number" && !Number.isFinite(step)) || step === zero) {
      throw new RangeError(`range: step must be a non-zero, finite number, got ${String(step)}`);
    }
    by = step;
  }
  return rangeGen(start, stop, by, zero, one);
};

/**
 * The numbers from `start` up to, **not including**, `stop`, counting by `step`: Python's `range`,
 * shaped like the Stage 2 `Iterator.range(start, end, step)` proposal. (`countSync` is the
 * inclusive-bound sibling.)
 *
 * - `rangeSync(0, 5)` yields `0, 1, 2, 3, 4`; `rangeSync(0, 1, 0.1)` yields `0, 0.1, 0.2, ...` computed as
 *   `start + step * k`, so error does not accumulate.
 * - With no `step` it is `1` when `stop > start` and `-1` when `stop < start`: `rangeSync(0, -2)` yields
 *   `0, -1`. `rangeSync(5, 0, -2)` yields `5, 3, 1`. A `step` that points away from `stop` yields nothing.
 * - `stop = Infinity` (or `-Infinity` for a negative step) is an infinite sequence.
 * - `bigint`: when `start` is a bigint, `stop` and `step` are bigints too (`stop` may also be `Infinity`).
 * - `start`/`stop` that are `NaN`, an infinite `start`, and a `step` of zero or not finite throw a
 *   `RangeError` at the call; other type mismatches throw a `TypeError`.
 * - Numbers must stay within `Number.MAX_SAFE_INTEGER` in magnitude (`stop` may be infinite): beyond it
 *   consecutive values would repeat, so the call throws a `RangeError`. Use bigints for large ranges
 *   (`rangeSync(2n ** 53n, 2n ** 53n + 4n)`). A `-0` is never yielded: `rangeSync(-0, 2)` starts at `0`.
 * - Like `windowedSync` and `countSync`, `rangeSync` is a plain function that validates its arguments at
 *   the call and returns a generator; it is not itself a generator function.
 * @kind function
 * @name rangeSync
 * @param start first value
 * @param stop value at which to stop (not yielded)
 * @param step amount to add each time (default `1` or `-1`)
 * @see countSync
 */
export function rangeSync(start: number, stop: number, step?: number): Generator<number>;
export function rangeSync(start: bigint, stop: bigint | number, step?: bigint): Generator<bigint>;
export function rangeSync(start: RangeNumeric, stop: RangeNumeric, step?: RangeNumeric): Generator<RangeNumeric> {
  return startRange(start as bigint, stop as bigint, step as bigint | undefined);
}

/**
 * Asynchronous dual of rangeSync.
 * @kind function
 * @name rangeAsync
 */
export function rangeAsync(start: number, stop: number, step?: number): AsyncGenerator<number>;
export function rangeAsync(start: bigint, stop: bigint | number, step?: bigint): AsyncGenerator<bigint>;
export function rangeAsync(start: RangeNumeric, stop: RangeNumeric, step?: RangeNumeric): AsyncGenerator<RangeNumeric> {
  const sync = startRange(start as bigint, stop as bigint, step as bigint | undefined);
  return (async function* () {
    yield* sync;
  })();
}
