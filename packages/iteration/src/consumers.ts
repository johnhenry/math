/**
 * Terminal consumer operations: resolve an iterable to a single value (or a
 * Promise of one), rather than returning another iterable. Two families:
 *
 * - Iterator-Helper parity (some/every/find/forEach/fold): native ES2025
 *   Iterator Helpers give sync code `.some()`/`.every()`/`.find()`/
 *   `.forEach()`/`.reduce()` for free via Iterator.from(iterable); there is
 *   no shipped async equivalent (AsyncIterator helpers are TC39 Stage 2),
 *   so the async half here is hand-rolled.
 * - Summary/aggregate consumers (first/last/nth/quantify/min/max): not part
 *   of core Python itertools, but a near-universal expectation for any
 *   itertools-adjacent library (see itertools-ts's "summary" namespace);
 *   `quantify` specifically is a named recipe from Python's own itertools
 *   docs, not an invented name.
 *
 * House conventions:
 * - Async variants `await` their callback's return value (predicate/fn/keyFn
 *   may be async); sync variants do not, matching native Iterator Helpers'
 *   own non-awaiting behavior and every other sync callback in this library
 *   (groupBySync's keyFn, uniqueSync's keyFn, etc.).
 * - Required-callback functions put the callback first (matching
 *   itertools.ts: takeWhileSync(predicate, iterable)). Optional-callback
 *   functions put `iterable` first (matching Python's own builtin order:
 *   min(iterable, key=..., default=...)).
 * - find/first/last/nth/min/max return `undefined` (or a caller-supplied
 *   `defaultValue`) on an empty iterable/no match, rather than throwing --
 *   consistent with Array.prototype.find, deliberately diverging from
 *   Python's own min()/max() (which throw without a default).
 *
 * `fold` is named deliberately -- NOT `reduce` -- to avoid colliding with
 * reduceSync/reduceAsync in iterator-tools.ts, which are an internal
 * streaming primitive (yield each emitted item) rather than a terminal
 * reduce-to-one-value.
 */

import { abortable, type SignalOptions, throwIfAborted } from "./abort.ts";

type MaybePromise<T> = T | Promise<T>;
/** What the async consumers accept: an async iterable or a plain iterable. */
export type AnyAsyncIterable<T> = AsyncIterable<T> | Iterable<T>;

const maybeAbortable = <T>(iterable: AnyAsyncIterable<T>, signal?: AbortSignal): AnyAsyncIterable<T> =>
  signal ? abortable(iterable, signal) : iterable;

/**
 * True for a numeric NaN key. `NaN < x` and `NaN > x` are always false, so
 * without an explicit check a NaN key silently falls out of every
 * comparison instead of poisoning the result -- see minSync/maxSync.
 * @ignore
 */
const isNaNKey = (key: unknown): boolean => typeof key === "number" && Number.isNaN(key);

/**
 * True if any item satisfies predicate. Short-circuits on the first match.
 * @kind function
 * @name someSync
 */
export const someSync = <T>(predicate: (item: T) => boolean, iterable: Iterable<T>): boolean =>
  Iterator.from(iterable).some(predicate);

/**
 * Asynchronous dual of someSync. Short-circuits (a `return` inside
 * `for await...of` closes the underlying async iterator).
 * @kind function
 * @name someAsync
 */
export const someAsync = async <T>(
  predicate: (item: T) => MaybePromise<boolean>,
  iterable: AnyAsyncIterable<T>,
  { signal }: SignalOptions = {},
): Promise<boolean> => {
  for await (const item of maybeAbortable(iterable, signal)) {
    if (await predicate(item)) return true;
  }
  return false;
};

/**
 * True only if every item satisfies predicate. Short-circuits on the first
 * failure.
 * @kind function
 * @name everySync
 */
export const everySync = <T>(predicate: (item: T) => boolean, iterable: Iterable<T>): boolean =>
  Iterator.from(iterable).every(predicate);

/**
 * Asynchronous dual of everySync.
 * @kind function
 * @name everyAsync
 */
export const everyAsync = async <T>(
  predicate: (item: T) => MaybePromise<boolean>,
  iterable: AnyAsyncIterable<T>,
  { signal }: SignalOptions = {},
): Promise<boolean> => {
  for await (const item of maybeAbortable(iterable, signal)) {
    if (!(await predicate(item))) return false;
  }
  return true;
};

/**
 * The first item satisfying predicate, or undefined. Short-circuits.
 * @kind function
 * @name findSync
 */
export const findSync = <T>(predicate: (item: T) => boolean, iterable: Iterable<T>): T | undefined =>
  Iterator.from(iterable).find(predicate);

/**
 * Asynchronous dual of findSync.
 * @kind function
 * @name findAsync
 */
export const findAsync = async <T>(
  predicate: (item: T) => MaybePromise<boolean>,
  iterable: AnyAsyncIterable<T>,
  { signal }: SignalOptions = {},
): Promise<T | undefined> => {
  for await (const item of maybeAbortable(iterable, signal)) {
    if (await predicate(item)) return item;
  }
  return undefined;
};

/**
 * Call fn once per item, for side effects. Returns undefined.
 * @kind function
 * @name forEachSync
 */
export const forEachSync = <T>(fn: (item: T) => unknown, iterable: Iterable<T>): void =>
  Iterator.from(iterable).forEach(fn);

/**
 * Asynchronous dual of forEachSync. Distinct from `run` (iterator-tools.ts)
 * -- `run` is framed around "rendering a program" (reversed argument order,
 * `render` defaults to console.log); this is the itertools-parity-family
 * addition with the family's usual (fn, iterable) argument order.
 * @kind function
 * @name forEachAsync
 * @see run
 */
export const forEachAsync = async <T>(
  fn: (item: T) => unknown,
  iterable: AnyAsyncIterable<T>,
  { signal }: SignalOptions = {},
): Promise<void> => {
  for await (const item of maybeAbortable(iterable, signal)) {
    await fn(item);
  }
};

/**
 * Reduce iterable to a single value, given an explicit initial value
 * (unlike Array.prototype.reduce, `init` is required -- avoids replicating
 * reduce's "throws on empty array with no initial value" edge case).
 * Named `fold`, not `reduce`, to avoid colliding with reduceSync/reduceAsync
 * (iterator-tools.ts), which are an internal streaming primitive, not a
 * terminal reduce-to-one-value.
 * @kind function
 * @name foldSync
 */
export const foldSync = <T, Acc>(fn: (acc: Acc, item: T) => Acc, init: Acc, iterable: Iterable<T>): Acc =>
  Iterator.from(iterable).reduce(fn, init);

/**
 * Asynchronous dual of foldSync.
 * @kind function
 * @name foldAsync
 */
export const foldAsync = async <T, Acc>(
  fn: (acc: Acc, item: T) => MaybePromise<Acc>,
  init: Acc,
  iterable: AnyAsyncIterable<T>,
  { signal }: SignalOptions = {},
): Promise<Acc> => {
  let acc = init;
  for await (const item of maybeAbortable(iterable, signal)) {
    acc = await fn(acc, item);
  }
  return acc;
};

/**
 * The first item, or defaultValue if the iterable is empty. Closes the
 * source after taking the item.
 * @kind function
 * @name firstSync
 */
export const firstSync = <T, D = undefined>(iterable: Iterable<T>, defaultValue?: D): T | D =>
  nthSync(iterable, 0, defaultValue);

/**
 * Asynchronous dual of firstSync. Also accepts a sync iterable.
 * @kind function
 * @name firstAsync
 */
export const firstAsync = <T, D = undefined>(
  iterable: AnyAsyncIterable<T>,
  defaultValue?: D,
  options: SignalOptions = {},
): Promise<T | D> => nthAsync(iterable, 0, defaultValue, options);

/**
 * The last item, or defaultValue if the iterable is empty. Necessarily
 * consumes the entire iterable -- no way around it for a generic source.
 * @kind function
 * @name lastSync
 */
export const lastSync = <T, D = undefined>(iterable: Iterable<T>, defaultValue?: D): T | D => {
  let result: T | D = defaultValue as D;
  for (const item of iterable) {
    result = item;
  }
  return result;
};

/**
 * Asynchronous dual of lastSync.
 * @kind function
 * @name lastAsync
 */
export const lastAsync = async <T, D = undefined>(
  iterable: AnyAsyncIterable<T>,
  defaultValue?: D,
  { signal }: SignalOptions = {},
): Promise<T | D> => {
  let result: T | D = defaultValue as D;
  for await (const item of maybeAbortable(iterable, signal)) {
    result = item;
  }
  return result;
};

/** A valid `nth` index: a non-negative integer number (anything else means "not found"). @ignore */
const isIndex = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;

/**
 * The item at position n (0-indexed), or defaultValue if it is not found: `n` past the end, or
 * not a non-negative integer (negative, `NaN`, `Infinity`, `1.5`, a string, a bigint, ...). An index
 * is never an error and there is no negative indexing. An invalid `n` returns at once without
 * pulling from, or closing, the source. Otherwise pulls exactly n + 1 items and closes the source
 * after taking the nth.
 * @kind function
 * @name nthSync
 */
export const nthSync = <T, D = undefined>(iterable: Iterable<T>, n: number, defaultValue?: D): T | D => {
  if (!isIndex(n)) return defaultValue as D;
  let i = 0;
  for (const item of iterable) {
    if (i++ >= n) return item;
  }
  return defaultValue as D;
};

/**
 * Asynchronous dual of nthSync. Also accepts a sync iterable. With a
 * `signal`, rejects promptly when it aborts (even while awaiting a slow
 * source) and removes its abort listener when it returns.
 * @kind function
 * @name nthAsync
 */
export const nthAsync = async <T, D = undefined>(
  iterable: AnyAsyncIterable<T>,
  n: number,
  defaultValue?: D,
  { signal }: SignalOptions = {},
): Promise<T | D> => {
  if (!isIndex(n)) return defaultValue as D;
  if (!signal) {
    let i = 0;
    for await (const item of iterable) {
      if (i++ >= n) return item;
    }
    return defaultValue as D;
  }
  // Not `abortable`: that wrapper closes a source whose own next() threw and
  // keeps its listener registered until the wrapper is closed. Here the
  // listener lives exactly as long as this call, and the source is closed
  // only after a value was taken (or on abort), never after it threw.
  throwIfAborted(signal);
  const it =
    Symbol.asyncIterator in Object(iterable)
      ? (iterable as AsyncIterable<T>)[Symbol.asyncIterator]()
      : (iterable as Iterable<T>)[Symbol.iterator]();
  let onAbort: () => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason ?? new DOMException("This operation was aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
  });
  aborted.catch(() => {});
  try {
    for (let i = 0; ; i++) {
      let sourceThrew = false;
      const pending = (async () => {
        try {
          return await it.next();
        } catch (error) {
          sourceThrew = true;
          throw error;
        }
      })();
      pending.catch(() => {});
      let result: IteratorResult<T>;
      try {
        result = await Promise.race([pending, aborted]);
      } catch (error) {
        // Aborted while waiting: close the source without awaiting it (an
        // async generator queues return() behind its in-flight next()).
        // If the source itself threw, it is already finished: leave it.
        if (!sourceThrew) Promise.resolve(it.return?.()).catch(() => {});
        throw error;
      }
      if (result.done) return defaultValue as D;
      if (i >= n) {
        await it.return?.();
        return result.value;
      }
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
};

/**
 * Count items satisfying predicate (default: count all items). Named after
 * the `quantify(iterable, pred=bool)` recipe documented in Python's own
 * itertools docs -- not part of core itertools, but not an invented name
 * either. Deliberately not named `count`/`countSync`, which already mirror
 * Python's itertools.count (an integer *sequence generator*, unrelated).
 * @kind function
 * @name quantifySync
 */
export const quantifySync = <T>(iterable: Iterable<T>, predicate: (item: T) => boolean = () => true): number => {
  let count = 0;
  for (const item of iterable) {
    if (predicate(item)) count++;
  }
  return count;
};

/**
 * Asynchronous dual of quantifySync.
 * @kind function
 * @name quantifyAsync
 */
export const quantifyAsync = async <T>(
  iterable: AnyAsyncIterable<T>,
  predicate: (item: T) => MaybePromise<boolean> = () => true,
  { signal }: SignalOptions = {},
): Promise<number> => {
  let count = 0;
  for await (const item of maybeAbortable(iterable, signal)) {
    if (await predicate(item)) count++;
  }
  return count;
};

/**
 * The item with the minimum key (default: the item itself), or defaultValue
 * if the iterable is empty. Necessarily consumes the entire iterable.
 * Mirrors Python's builtin min(iterable, key=..., default=...), but
 * returns undefined rather than throwing when empty and no default is given.
 * A NaN key anywhere in the iterable poisons the result to NaN, matching
 * `Math.min`'s own NaN-poisoning convention (rather than silently dropping
 * out of every comparison and returning an unrelated wrong item).
 * @kind function
 * @name minSync
 */
export const minSync = <T, D = undefined>(
  iterable: Iterable<T>,
  keyFn: (item: T) => unknown = (x) => x,
  defaultValue?: D,
): T | D => {
  let best: T | undefined, bestKey: unknown;
  let found = false;
  let sawNaN = false;
  for (const item of iterable) {
    const key = keyFn(item);
    if (isNaNKey(key)) sawNaN = true;
    if (!found || (key as number) < (bestKey as number)) {
      best = item;
      bestKey = key;
      found = true;
    }
  }
  if (sawNaN) return NaN as unknown as T | D;
  return found ? (best as T) : (defaultValue as D);
};

/**
 * Asynchronous dual of minSync; keyFn may be async. Same NaN-poisoning
 * convention as minSync.
 * @kind function
 * @name minAsync
 */
export const minAsync = async <T, D = undefined>(
  iterable: AnyAsyncIterable<T>,
  keyFn: (item: T) => unknown = (x) => x,
  defaultValue?: D,
  { signal }: SignalOptions = {},
): Promise<T | D> => {
  let best: T | undefined, bestKey: unknown;
  let found = false;
  let sawNaN = false;
  for await (const item of maybeAbortable(iterable, signal)) {
    const key = await keyFn(item);
    if (isNaNKey(key)) sawNaN = true;
    if (!found || (key as number) < (bestKey as number)) {
      best = item;
      bestKey = key;
      found = true;
    }
  }
  if (sawNaN) return NaN as unknown as T | D;
  return found ? (best as T) : (defaultValue as D);
};

/**
 * The item with the maximum key (default: the item itself), or defaultValue
 * if the iterable is empty. Mirrors Python's builtin
 * max(iterable, key=..., default=...); see minSync for the
 * undefined-vs-throw divergence and the NaN-poisoning convention.
 * @kind function
 * @name maxSync
 */
export const maxSync = <T, D = undefined>(
  iterable: Iterable<T>,
  keyFn: (item: T) => unknown = (x) => x,
  defaultValue?: D,
): T | D => {
  let best: T | undefined, bestKey: unknown;
  let found = false;
  let sawNaN = false;
  for (const item of iterable) {
    const key = keyFn(item);
    if (isNaNKey(key)) sawNaN = true;
    if (!found || (key as number) > (bestKey as number)) {
      best = item;
      bestKey = key;
      found = true;
    }
  }
  if (sawNaN) return NaN as unknown as T | D;
  return found ? (best as T) : (defaultValue as D);
};

/**
 * Asynchronous dual of maxSync; keyFn may be async. Same NaN-poisoning
 * convention as minSync.
 * @kind function
 * @name maxAsync
 */
export const maxAsync = async <T, D = undefined>(
  iterable: AnyAsyncIterable<T>,
  keyFn: (item: T) => unknown = (x) => x,
  defaultValue?: D,
  { signal }: SignalOptions = {},
): Promise<T | D> => {
  let best: T | undefined, bestKey: unknown;
  let found = false;
  let sawNaN = false;
  for await (const item of maybeAbortable(iterable, signal)) {
    const key = await keyFn(item);
    if (isNaNKey(key)) sawNaN = true;
    if (!found || (key as number) > (bestKey as number)) {
      best = item;
      bestKey = key;
      found = true;
    }
  }
  if (sawNaN) return NaN as unknown as T | D;
  return found ? (best as T) : (defaultValue as D);
};
