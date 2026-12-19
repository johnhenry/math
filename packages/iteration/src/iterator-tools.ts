import { closeAll, closeAllSync, entryOf, pull } from "./internal.ts";

/**
 * Sentinel returned by a reducer step to stop consumption of the source
 * iterator (early termination -- see the `take` transducer).
 */
export const HALT: unique symbol = Symbol("HALT");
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
 * Zips synchronous iterators
 * @kind function
 * @name zipSync
 * @param iteratorList iterators
 * @returns an iterator who's members are the members of the given iterators zipped sequencially
 */
export const zipSync = function* <T>(...iteratorList: Array<Iterable<T>>): Generator<T[]> {
  const entries = iteratorList.map((iterator) => ({ it: iterator[Symbol.iterator](), done: false }));
  try {
    outer: while (true) {
      const result: T[] = [];
      for (const entry of entries) {
        let step: IteratorResult<T>;
        try {
          step = entry.it.next();
        } catch (error) {
          entry.done = true; // an iterator that threw is not closed again
          throw error;
        }
        if (step.done) {
          entry.done = true;
          break outer;
        }
        result.push(step.value);
      }
      yield result;
    }
  } finally {
    // Close every input that has not ended -- when the shortest input ends,
    // when an input throws, and when the consumer exits early.
    closeAllSync(entries);
  }
};

/**
 * Zips asynchronous iterators (dual of zipSync).
 * Pulls the next value from every input in parallel each round (rather than
 * sequentially awaiting one at a time), stopping as soon as any input is
 * exhausted -- matching zipSync's stop-at-shortest semantics.
 * @kind function
 * @name zipAsync
 * @param iteratorList (async or sync) iterators
 * @returns an async iterator who's members are the members of the given iterators zipped sequencially
 */
export const zipAsync = async function* <T>(
  ...iteratorList: Array<AsyncIterable<T> | Iterable<T>>
): AsyncGenerator<T[]> {
  const entries = iteratorList.map((iterator) => entryOf(iterator));
  try {
    while (true) {
      const results = await Promise.all(entries.map((entry) => pull(entry)));
      if (results.some(({ done }) => done)) {
        break;
      }
      yield results.map(({ value }) => value as T);
    }
  } finally {
    // Close every input that has not ended -- when the shortest input ends,
    // when an input rejects, and when the consumer exits early.
    await closeAll(entries);
  }
};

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

export const syncFrom = function* <T>(...stuff: T[]): Generator<T> {
  for (const thing of stuff) {
    yield thing;
  }
};
export const asyncFrom = async function* <T>(...stuff: T[]): AsyncGenerator<T> {
  for (const thing of stuff) {
    yield thing;
  }
};
