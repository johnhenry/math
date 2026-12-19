import { closeAll, closeAllSync, entryOf, pull } from "./internal.ts";

/**
 * Sentinel returned by a reducer step to stop consumption of the source
 * iterator (early termination -- see the `take` transducer).
 */
export const HALT: unique symbol = Symbol("HALT");
/** The type of {@link HALT}. */
export type Halt = typeof HALT;

/**
 * "Emit these, then stop." A step sets `buffer[HALT_AFTER] = true` on the
 * buffer it returns to say: keep everything in the buffer (including this
 * step's own emissions), then stop consuming the source. The drivers
 * (reduceSync, reduceAsync, transducePush) drain the buffer, clear the mark
 * and close the source. Returning {@link HALT} keeps its older meaning:
 * stop and discard what this step emitted. A step *function* carrying the
 * mark (set by `take(0)`, forwarded by the steps wrapped around it) means
 * "done before the first item": the source is never pulled.
 */
export const HALT_AFTER: unique symbol = Symbol("HALT_AFTER");

/**
 * @deprecated Misspelled legacy alias of {@link HALT} (pre-2.1 name).
 * Kept for backwards compatibility; prefer HALT.
 */
export { HALT as HAULT };

/**
 * The transducer step protocol (v2.1, "pending-emission buffer").
 *
 * The accumulator is a plain array used as a pending-emission buffer: the
 * innermost step ("emit" -- see transduce.ts) pushes emitted items onto it
 * and returns it. A step may instead return {@link HALT} to terminate
 * consumption of the source early. A stateful step (e.g. `group`,
 * `partitionBy`) may carry a `complete` method, invoked once after the
 * source is exhausted (or halted) to flush buffered state; `complete`
 * implementations must cascade to their inner step's own `complete` (see
 * transducers.ts).
 */
export interface ReducerStep<in In> {
  (buffer: unknown[], item: In, iterator?: Iterable<In> | AsyncIterable<In>): unknown[] | Halt;
  complete?: (buffer: unknown[]) => unknown[];
  /** Set on the step itself: the pipeline is done before the first item (`take(0)`). */
  [HALT_AFTER]?: true;
  /**
   * What this step (and the steps after it) keep between calls: a half-full
   * `group`, `partitionBy`'s open run, `accumulate`'s running value,
   * `dedupe`'s last key. Steps that keep nothing omit it. Cascades like
   * `complete`.
   */
  held?: () => unknown[];
  /**
   * Let go of the held items for which `predicate` is true, and return how
   * many were let go. It never emits, and never changes what is later
   * emitted beyond leaving the dropped items out. Cascades like `complete`.
   */
  drop?: (predicate: (held: unknown) => boolean) => number;
}

/** A pending-emission buffer, possibly carrying the {@link HALT_AFTER} mark. */
type MarkedBuffer = unknown[] & { [HALT_AFTER]?: true };

/**
 * A transducer: transforms a step that consumes `Out` items into a step
 * that consumes `In` items. Produced by the factories in transducers.ts
 * (map, filter, take, group, ...), consumed by transduceSync/transduceAsync
 * (left-to-right composition as written).
 */
export type Transducer<In, Out> = (next: ReducerStep<Out>) => ReducerStep<In>;

/**
 * Create a promise that fulfills after a given number of milliseconds
 * The primary purpose of this is to allow pausing of asynchronous functions
 * @kind function
 * @name pause
 * @param milliseconds time in milliseconds before value is resolved
 * @param value value given
 * @returns Promise fulfilled with given value
 * @example <caption>Pause a function for 5000 milliseconds</caption>
 * ```javascript
 * import { pause } from '...';
 * (async ()=>{
 *  console.log('hello');
 *  await pause(5000);
 *  console.log('there.');
 * })();
 * ```
 */
export const pause = <T = undefined>(milliseconds: number, value?: T): Promise<T> =>
  new Promise((resolve) => setTimeout(resolve as (value?: T) => void, milliseconds, value));

/**
 * Streaming reduce for iterators -- the engine under transduceSync.
 *
 * Protocol (v2.1): the accumulator (`init`) is a plain array used as a
 * *pending-emission buffer*, not a threaded iterable. The innermost step
 * ("emit" -- see transduce.ts) pushes emitted items onto the buffer and
 * returns it; after each step call the buffer is drained (yielded out and
 * cleared in place). This replaces the v2.0 protocol, in which the
 * accumulator was an iterable that each step wrapped in a fresh generator
 * (`conjoin(init, item)`) -- that formed an ever-growing generator chain
 * retaining ~176 bytes per item processed, i.e. unbounded heap growth on
 * long streams.
 *
 * Preserved semantics:
 * - Left-to-right composition order as written in transduceSync(...fns).
 * - If `step` carries a `.complete(init)` method (the transducer completion
 *   protocol -- see transducers.ts's `group`/`partitionBy`), it is invoked
 *   once after the source iterator is exhausted (or halted), letting
 *   stateful transducers flush buffered state (e.g. a trailing,
 *   under-sized `group`).
 * - HALT early termination: a step returning HALT stops consumption of
 *   the source; emissions buffered during the halting step itself are
 *   discarded (as in v2.0, where the halting step's accumulator chain was
 *   dropped), then `.complete` still flushes.
 * - HALT_AFTER: a step that sets `buffer[HALT_AFTER] = true` on the buffer
 *   it returns gets everything in that buffer emitted, then the source is
 *   closed without another pull (`take(n)` uses it on its nth item). A step
 *   function carrying the mark means the source is never pulled.
 * @kind function
 * @name reduceSync
 * @param iterator source iterable
 * @param step reducer/transducer step function
 * @param init pending-emission buffer (defaults to a fresh array)
 * @param ignore_halt ignore when HALT is passed
 * @returns generator yielding each emitted item
 */
export const reduceSync = function* <In, Out = unknown>(
  iterator: Iterable<In>,
  step: ReducerStep<In>,
  init: unknown[] = [],
  ignore_halt = false,
): Generator<Out> {
  if (!ignore_halt && step[HALT_AFTER]) {
    // Done before the first item (take(0)): close the source without pulling it.
    iterator[Symbol.iterator]().return?.();
    iterator = [];
  }
  for (const item of iterator) {
    const next = step(init, item, iterator);
    if (!ignore_halt && next === HALT) {
      init.length = 0;
      delete (init as MarkedBuffer)[HALT_AFTER];
      break;
    }
    if (next === HALT) continue; // ignore_halt: keep the buffer, carry on
    init = next as unknown[];
    // HALT_AFTER: drain what is buffered, then stop (the break closes the source).
    const marked = !!(init as MarkedBuffer)[HALT_AFTER];
    if (marked) delete (init as MarkedBuffer)[HALT_AFTER];
    const stop = marked && !ignore_halt;
    // Index drain (linear). The common case (one emission) skips the try/finally;
    // otherwise `finally` trims exactly the consumed prefix, so an early
    // return()/throw() leaves the same leftovers a shift() loop would.
    if (init.length === 1) {
      const only = init[0] as Out;
      init.length = 0;
      yield only;
    } else if (init.length > 1) {
      let i = 0;
      try {
        while (i < init.length) yield init[i++] as Out;
      } finally {
        if (i === init.length) init.length = 0;
        else init.splice(0, i);
      }
    }
    if (stop) break;
  }
  if (step.complete) {
    init = step.complete(init);
    delete (init as MarkedBuffer)[HALT_AFTER];
    // Index drain, as above.
    let i = 0;
    try {
      while (i < init.length) yield init[i++] as Out;
    } finally {
      if (i === init.length) init.length = 0;
      else init.splice(0, i);
    }
  }
};

/**
 * Streaming reduce for asynchronous iterators -- the engine under
 * transduceAsync. See reduceSync for the pending-emission-buffer protocol
 * (v2.1), the `.complete` flush protocol, and HALT semantics -- all
 * identical here, just async.
 * @kind function
 * @name reduceAsync
 * @param iterator source (async) iterable
 * @param step reducer/transducer step function
 * @param init pending-emission buffer (defaults to a fresh array)
 * @param ignore_halt ignore when HALT is passed
 * @returns async generator yielding each emitted item
 */
export const reduceAsync = async function* <In, Out = unknown>(
  iterator: AsyncIterable<In> | Iterable<In>,
  step: ReducerStep<In>,
  init: unknown[] = [],
  ignore_halt = false,
): AsyncGenerator<Out> {
  if (!ignore_halt && step[HALT_AFTER]) {
    // Done before the first item (take(0)): close the source without pulling it.
    const it =
      Symbol.asyncIterator in Object(iterator)
        ? (iterator as AsyncIterable<In>)[Symbol.asyncIterator]()
        : (iterator as Iterable<In>)[Symbol.iterator]();
    await it.return?.();
    iterator = [];
  }
  for await (const item of iterator) {
    const next = step(init, item, iterator);
    if (!ignore_halt && next === HALT) {
      init.length = 0;
      delete (init as MarkedBuffer)[HALT_AFTER];
      break;
    }
    if (next === HALT) continue; // ignore_halt: keep the buffer, carry on
    init = next as unknown[];
    // HALT_AFTER: drain what is buffered, then stop (the break closes the source).
    const marked = !!(init as MarkedBuffer)[HALT_AFTER];
    if (marked) delete (init as MarkedBuffer)[HALT_AFTER];
    const stop = marked && !ignore_halt;
    // Index drain (linear). The common case (one emission) skips the try/finally;
    // otherwise `finally` trims exactly the consumed prefix, so an early
    // return()/throw() leaves the same leftovers a shift() loop would.
    if (init.length === 1) {
      const only = init[0] as Out;
      init.length = 0;
      yield only;
    } else if (init.length > 1) {
      let i = 0;
      try {
        while (i < init.length) yield init[i++] as Out;
      } finally {
        if (i === init.length) init.length = 0;
        else init.splice(0, i);
      }
    }
    if (stop) break;
  }
  if (step.complete) {
    init = step.complete(init);
    delete (init as MarkedBuffer)[HALT_AFTER];
    // Index drain, as above.
    let i = 0;
    try {
      while (i < init.length) yield init[i++] as Out;
    } finally {
      if (i === init.length) init.length = 0;
      else init.splice(0, i);
    }
  }
};

/**
 * Concatinates sequence of synchronous iterables
 * @kind function
 * @name concatSync
 * @param iterators iterators
 * @returns iterator generating sequence of combined from given iterables; empty iterator if nothing is passed
 */
export const concatSync = function* <T>(...iterators: Array<Iterable<T>>): Generator<T> {
  for (const iterator of iterators) {
    yield* iterator;
  }
};

/**
 * Appends items to synchronous iterator
 * @kind function
 * @name conjoinSync
 * @param iterator iterator
 * @param itemList items to be appended
 * @returns copy of initial iterator with items appended
 */
export const conjoinSync = function* <T>(iterator?: Iterable<T>, ...itemList: T[]): Generator<T> {
  if (iterator) {
    yield* iterator;
  }
  yield* itemList;
};

/**
 * Concatinates sequence of asynchronous iterables
 * @kind function
 * @name concatAsync
 * @param iterators iterators
 * @returns iterator generating sequence of combined from given iterables; empty iterator if nothing is passed
 */
export const concatAsync = async function* <T>(...iterators: Array<AsyncIterable<T> | Iterable<T>>): AsyncGenerator<T> {
  for (const iterator of iterators) {
    yield* iterator;
  }
};

/**
 * Appends items to asynchronous iterator
 * @kind function
 * @name conjoinAsync
 * @param iterator iterator
 * @param itemList items to be appended
 * @returns copy of initial iterator with items appended
 */
export const conjoinAsync = async function* <T>(
  iterator?: AsyncIterable<T> | Iterable<T>,
  ...itemList: T[]
): AsyncGenerator<T> {
  if (iterator) {
    yield* iterator;
  }
  yield* itemList;
};

/**
 * How a zip treats inputs of different lengths (the same three modes as the
 * native `Iterator.zip`): `"shortest"` stops when any input ends and closes
 * the rest; `"longest"` goes on until every input has ended, using `padding`
 * for the ones that have; `"strict"` throws a `TypeError` when the inputs do
 * not all end together.
 */
export type ZipMode = "shortest" | "longest" | "strict";

/** Options for {@link zipSync} and {@link zipAsync}. `padding` is read only in `"longest"` mode. */
export interface ZipOptions {
  mode?: ZipMode;
  padding?: Iterable<unknown>;
}

type ZipSyncInputs<T extends readonly unknown[]> = { [K in keyof T]: Iterable<T[K]> };
type ZipAsyncInputs<T extends readonly unknown[]> = { [K in keyof T]: AsyncIterable<T[K]> | Iterable<T[K]> };
type ZipElement<I> = I extends Iterable<infer E> ? E : never;
type ZipAsyncElement<I> = I extends AsyncIterable<infer E> ? E : I extends Iterable<infer E> ? E : never;
type ZipSyncRecord<T> = { [K in keyof T]: Iterable<T[K]> };
type ZipAsyncRecord<T> = { [K in keyof T]: AsyncIterable<T[K]> | Iterable<T[K]> };

/** The call signatures of {@link zipSync}. */
export interface ZipSync {
  <T extends readonly unknown[], P = undefined>(
    iterables: ZipSyncInputs<T>,
    options: { mode: "longest"; padding?: Iterable<P> },
  ): Generator<{ [K in keyof T]: T[K] | P }>;
  <T extends readonly unknown[]>(
    iterables: ZipSyncInputs<T>,
    options?: { mode?: "shortest" | "strict"; padding?: Iterable<unknown> },
  ): Generator<T>;
  <T extends readonly unknown[]>(iterables: ZipSyncInputs<T>, options?: ZipOptions): Generator<readonly unknown[]>;
  // Any other iterable of iterables (a Set, a generator): rows are arrays of the element type.
  <I extends Iterable<unknown>, P = undefined>(
    iterables: Iterable<I>,
    options: { mode: "longest"; padding?: Iterable<P> },
  ): Generator<Array<ZipElement<I> | P>>;
  <I extends Iterable<unknown>>(
    iterables: Iterable<I>,
    options?: { mode?: "shortest" | "strict"; padding?: Iterable<unknown> },
  ): Generator<Array<ZipElement<I>>>;
  <I extends Iterable<unknown>>(iterables: Iterable<I>, options?: ZipOptions): Generator<readonly unknown[]>;
}

/** The call signatures of {@link zipAsync}. */
export interface ZipAsync {
  <T extends readonly unknown[], P = undefined>(
    iterables: ZipAsyncInputs<T>,
    options: { mode: "longest"; padding?: Iterable<P> },
  ): AsyncGenerator<{ [K in keyof T]: T[K] | P }>;
  <T extends readonly unknown[]>(
    iterables: ZipAsyncInputs<T>,
    options?: { mode?: "shortest" | "strict"; padding?: Iterable<unknown> },
  ): AsyncGenerator<T>;
  <T extends readonly unknown[]>(
    iterables: ZipAsyncInputs<T>,
    options?: ZipOptions,
  ): AsyncGenerator<readonly unknown[]>;
  // Any other iterable of iterables (a Set, a generator): rows are arrays of the element type.
  <I extends AsyncIterable<unknown> | Iterable<unknown>, P = undefined>(
    iterables: Iterable<I>,
    options: { mode: "longest"; padding?: Iterable<P> },
  ): AsyncGenerator<Array<ZipAsyncElement<I> | P>>;
  <I extends AsyncIterable<unknown> | Iterable<unknown>>(
    iterables: Iterable<I>,
    options?: { mode?: "shortest" | "strict"; padding?: Iterable<unknown> },
  ): AsyncGenerator<Array<ZipAsyncElement<I>>>;
  <I extends AsyncIterable<unknown> | Iterable<unknown>>(
    iterables: Iterable<I>,
    options?: ZipOptions,
  ): AsyncGenerator<readonly unknown[]>;
}

/**
 * What a `mode: "longest"` keyed zip yields: a key whose input ended gets its entry from
 * `padding`, or `undefined` when `padding` has no (required) entry for it.
 */
type ZipKeyedLongest<T, Pad> = {
  [K in keyof T]: K extends keyof Pad
    ? Record<never, never> extends Pick<Pad, K>
      ? T[K] | Pad[K] | undefined
      : T[K] | Pad[K]
    : T[K] | undefined;
};

/** The call signatures of {@link zipKeyedSync}. */
export interface ZipKeyedSync {
  <T extends object, Pad extends { [K in keyof T]?: unknown } = Record<never, never>>(
    iterables: ZipSyncRecord<T>,
    options: { mode: "longest"; padding?: Pad },
  ): Generator<ZipKeyedLongest<T, Pad>>;
  <T extends object>(
    iterables: ZipSyncRecord<T>,
    options?: { mode?: "shortest" | "strict"; padding?: object },
  ): Generator<T>;
  <T extends object>(
    iterables: ZipSyncRecord<T>,
    options?: { mode?: ZipMode; padding?: object },
  ): Generator<Record<keyof T, unknown>>;
}

/** The call signatures of {@link zipKeyedAsync}. */
export interface ZipKeyedAsync {
  <T extends object, Pad extends { [K in keyof T]?: unknown } = Record<never, never>>(
    iterables: ZipAsyncRecord<T>,
    options: { mode: "longest"; padding?: Pad },
  ): AsyncGenerator<ZipKeyedLongest<T, Pad>>;
  <T extends object>(
    iterables: ZipAsyncRecord<T>,
    options?: { mode?: "shortest" | "strict"; padding?: object },
  ): AsyncGenerator<T>;
  <T extends object>(
    iterables: ZipAsyncRecord<T>,
    options?: { mode?: ZipMode; padding?: object },
  ): AsyncGenerator<Record<keyof T, unknown>>;
}

/**
 * Zips synchronous iterables, shaped like the native `Iterator.zip(iterables, options)`.
 *
 * ```js
 * [...zipSync([[1, 2, 3], ["a", "b", "c"]])];                          // [[1,'a'],[2,'b'],[3,'c']]
 * [...zipSync([[1, 2, 3], ["a"]], { mode: "longest", padding: [0, "-"] })]; // [[1,'a'],[2,'-'],[3,'-']]
 * ```
 *
 * With `mode: "shortest"` (the default) the zip ends when any input ends and
 * closes the others. With `"longest"` it goes on until every input has ended;
 * the `padding` iterable gives one value per input by position (a missing
 * value is `undefined`), and an input that ended is not closed. With
 * `"strict"` it throws a `TypeError`, after closing the rest, when the inputs
 * have different lengths. No inputs gives an empty zip. An input that throws
 * is not closed again; every other input is closed once, as it is when the
 * consumer exits early. An iterator passed twice is advanced once per
 * position, alternately, and gets `return()` once per position (twice) when the
 * zip closes it, as the native `Iterator.zip` does; `roundRobin` and
 * `interleave` close such an iterator once.
 *
 * The old positional call `zipSync(a, b)` throws a `TypeError` naming the new form;
 * the old one-argument call `zipSync(x)` is silently read as the new form when `x` is an
 * iterable of iterables (see the readme).
 * @kind function
 * @name zipSync
 * @param iterables an iterable of iterables
 * @param options `{ mode, padding }`
 * @returns an iterator of arrays, one value from each input
 */
export const zipSync = ((...args: unknown[]) => {
  const { inputs, mode, padding } = zipPrepare("zipSync", args, false);
  return zipRunSync(inputs as Iterable<unknown>[], mode, padding, zipSelf);
}) as ZipSync;

/**
 * Zips asynchronous iterables (dual of {@link zipSync}); inputs may be async
 * or sync iterables. Pulls the next value from every open input in parallel
 * each round. Takes no `{ signal }`; wrap it in `abortable` to cancel.
 * @kind function
 * @name zipAsync
 * @param iterables an iterable of (async or sync) iterables
 * @param options `{ mode, padding }`
 * @returns an async iterator of arrays, one value from each input
 */
export const zipAsync = ((...args: unknown[]) => {
  const { inputs, mode, padding } = zipPrepare("zipAsync", args, true);
  return zipRunAsync(inputs as Array<AsyncIterable<unknown> | Iterable<unknown>>, mode, padding, zipSelf);
}) as ZipAsync;

/**
 * Like {@link zipSync}, for an object of iterables: yields objects with the same keys
 * (null-prototype objects, as the native `Iterator.zipKeyed` makes). Own enumerable keys
 * whose value is not `undefined` take part; `padding` is an object keyed the same way.
 * @kind function
 * @name zipKeyedSync
 */
export const zipKeyedSync = ((...args: unknown[]) => {
  const { keys, inputs, mode, padding } = zipPrepareKeyed("zipKeyedSync", args, false);
  return zipRunSync(inputs as Iterable<unknown>[], mode, padding, (values) => zipRecord(keys, values));
}) as ZipKeyedSync;

/**
 * Asynchronous dual of {@link zipKeyedSync}.
 * @kind function
 * @name zipKeyedAsync
 */
export const zipKeyedAsync = ((...args: unknown[]) => {
  const { keys, inputs, mode, padding } = zipPrepareKeyed("zipKeyedAsync", args, true);
  return zipRunAsync(inputs as Array<AsyncIterable<unknown> | Iterable<unknown>>, mode, padding, (values) =>
    zipRecord(keys, values),
  );
}) as ZipKeyedAsync;

const zipSelf = (values: unknown[]): unknown[] => values;

const zipRecord = (keys: PropertyKey[], values: unknown[]): object => {
  const record = Object.create(null);
  for (let i = 0; i < keys.length; i++) record[keys[i]!] = values[i];
  return record;
};

const zipIsObject = (value: unknown): value is Record<PropertyKey, unknown> =>
  (typeof value === "object" && value !== null) || typeof value === "function";

const zipIsIterable = (value: unknown, allowAsync: boolean): boolean =>
  (zipIsObject(value) || typeof value === "string") &&
  (typeof (value as Iterable<unknown>)[Symbol.iterator] === "function" ||
    (allowAsync && typeof (value as unknown as AsyncIterable<unknown>)[Symbol.asyncIterator] === "function"));

const zipOldForm = (name: string, why: string): TypeError =>
  new TypeError(
    `${name}: ${why}. ${name} takes one iterable of iterables and an optional options object, as in ${name}([a, b]) ` +
      `or ${name}([a, b], { mode: "longest", padding: [0, 0] }); the positional form ${name}(a, b) was removed.`,
  );

/** Validate `{ mode, padding }`; the padding is returned unread. */
const zipOptions = (name: string, options: unknown): { mode: ZipMode; padding: unknown } => {
  if (options === undefined) return { mode: "shortest", padding: undefined };
  if (!zipIsObject(options)) throw new TypeError(`${name}: options must be an object`);
  const mode = options.mode === undefined ? "shortest" : options.mode;
  if (mode !== "shortest" && mode !== "longest" && mode !== "strict") {
    throw new TypeError(`${name}: mode must be "shortest", "longest" or "strict", not ${String(mode)}`);
  }
  return { mode, padding: mode === "longest" ? options.padding : undefined };
};

/** Up to `count` padding values from an iterable (closing it if it has more); missing values are undefined. */
const zipPaddingList = (name: string, padding: unknown, count: number): unknown[] => {
  const list: unknown[] = [];
  if (padding === undefined) {
    for (let i = 0; i < count; i++) list.push(undefined);
    return list;
  }
  if (!zipIsIterable(padding, false)) throw new TypeError(`${name}: padding must be an iterable`);
  const it = (padding as Iterable<unknown>)[Symbol.iterator]();
  let exhausted = false;
  for (let i = 0; i < count; i++) {
    if (!exhausted) {
      const step = it.next();
      if (step.done) exhausted = true;
      else list.push(step.value);
    }
    if (exhausted) list.push(undefined);
  }
  if (!exhausted) it.return?.();
  return list;
};

const zipPrepare = (name: "zipSync" | "zipAsync", args: unknown[], allowAsync: boolean) => {
  const [iterables, options] = args;
  if (args.length > 2) throw zipOldForm(name, `got ${args.length} arguments`);
  if (!zipIsObject(iterables) || !zipIsIterable(iterables, false)) {
    throw zipOldForm(name, "the first argument is not an iterable of iterables");
  }
  if (zipIsIterable(options, true)) throw zipOldForm(name, "the second argument is an iterable, not an options object");
  const { mode, padding } = zipOptions(name, options);
  const inputs = [...(iterables as unknown as Iterable<unknown>)];
  for (const input of inputs) {
    if (!zipIsIterable(input, allowAsync)) {
      throw zipOldForm(name, "an element of the first argument is not an iterable");
    }
  }
  return { inputs, mode, padding: mode === "longest" ? zipPaddingList(name, padding, inputs.length) : [] };
};

const zipPrepareKeyed = (name: "zipKeyedSync" | "zipKeyedAsync", args: unknown[], allowAsync: boolean) => {
  const [record, options] = args;
  if (!zipIsObject(record)) throw new TypeError(`${name}: the first argument must be an object of iterables`);
  const { mode, padding } = zipOptions(name, options);
  const keys: PropertyKey[] = [];
  const inputs: unknown[] = [];
  for (const key of Reflect.ownKeys(record)) {
    if (!Object.prototype.propertyIsEnumerable.call(record, key)) continue;
    const value = record[key];
    if (value === undefined) continue;
    if (!zipIsIterable(value, allowAsync)) throw new TypeError(`${name}: the value of ${String(key)} is not iterable`);
    keys.push(key);
    inputs.push(value);
  }
  if (mode !== "longest") return { keys, inputs, mode, padding: [] };
  if (padding !== undefined && !zipIsObject(padding)) throw new TypeError(`${name}: padding must be an object`);
  return {
    keys,
    inputs,
    mode,
    padding: keys.map((key) => (padding === undefined ? undefined : (padding as Record<PropertyKey, unknown>)[key])),
  };
};

const zipLengthMismatch = (): TypeError => new TypeError("zip: the inputs have different lengths (mode: strict)");

function* zipRunSync(
  inputs: Iterable<unknown>[],
  mode: ZipMode,
  padding: unknown[],
  finish: (values: unknown[]) => unknown,
): Generator<unknown> {
  const entries: Array<{ it: Iterator<unknown>; done: boolean }> = [];
  try {
    for (const input of inputs) entries.push({ it: input[Symbol.iterator](), done: false });
    if (entries.length === 0) return;
    while (true) {
      const values: unknown[] = [];
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]!;
        if (entry.done) {
          values.push(padding[i]); // longest mode only: this input has ended
          continue;
        }
        let step: IteratorResult<unknown>;
        try {
          step = entry.it.next();
        } catch (error) {
          entry.done = true; // an iterator that threw is not closed again
          throw error;
        }
        if (!step.done) {
          values.push(step.value);
          continue;
        }
        entry.done = true;
        if (mode === "shortest") return;
        if (mode === "strict") {
          if (i !== 0) throw zipLengthMismatch();
          for (let k = 1; k < entries.length; k++) {
            const other = entries[k]!;
            let next: IteratorResult<unknown>;
            try {
              next = other.it.next();
            } catch (error) {
              other.done = true;
              throw error;
            }
            if (!next.done) throw zipLengthMismatch();
            other.done = true;
          }
          return;
        }
        if (entries.every((e) => e.done)) return;
        values.push(padding[i]);
      }
      yield finish(values);
    }
  } finally {
    // Close every input that has not ended: when the zip ends early, when a
    // strict zip finds unequal lengths, when an input throws, and when the
    // consumer exits early.
    closeAllSync(entries);
  }
}

async function* zipRunAsync(
  inputs: Array<AsyncIterable<unknown> | Iterable<unknown>>,
  mode: ZipMode,
  padding: unknown[],
  finish: (values: unknown[]) => unknown,
): AsyncGenerator<unknown> {
  const entries: Array<ReturnType<typeof entryOf<unknown>>> = [];
  try {
    for (const input of inputs) entries.push(entryOf(input));
    if (entries.length === 0) return;
    while (true) {
      // Pull every open input in parallel; an input that has ended is not pulled again.
      const results = await Promise.all(entries.map((entry) => (entry.done ? undefined : pull(entry))));
      const ended = results.filter((result) => result?.done).length;
      if (mode === "shortest" && ended > 0) return;
      if (mode === "strict" && ended > 0) {
        if (ended === entries.length) return;
        throw zipLengthMismatch();
      }
      if (mode === "longest" && entries.every((entry) => entry.done)) return;
      yield finish(results.map((result, i) => (result && !result.done ? result.value : padding[i])));
    }
  } finally {
    // Close every input that has not ended, on every way out (see zipRunSync).
    await closeAll(entries);
  }
}

/**
 * "run" iterator as a program
 * @kind function
 * @name run
 * @param program iterator
 * @param render function to render output from iterator
 */
export const run = async <T>(
  program: AsyncIterable<T> | Iterable<T>,
  render: (output: T) => unknown = console.log,
): Promise<void> => {
  for await (const output of program) {
    await render(output);
  }
};

/** Yield the given values, in order, as a synchronous generator. */
export const syncFrom = function* <T>(...stuff: T[]): Generator<T> {
  for (const thing of stuff) {
    yield thing;
  }
};
/** Yield the given values, in order, as an async generator. */
export const asyncFrom = async function* <T>(...stuff: T[]): AsyncGenerator<T> {
  for (const thing of stuff) {
    yield thing;
  }
};
