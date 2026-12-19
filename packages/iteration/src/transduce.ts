import { abortable, type SignalOptions } from "./abort.ts";
import { HALT, HALT_AFTER, type ReducerStep, reduceAsync, reduceSync, type Transducer } from "./iterator-tools.ts";

/**
 * The innermost reducer step ("emit"): pushes an emitted item onto the
 * pending-emission buffer (the accumulator) and returns the buffer.
 * Replaces the v2.0 innermost step (conjoinSync/conjoinAsync), which
 * wrapped the previous accumulator in a fresh generator per item --
 * forming an ever-growing generator chain and leaking ~176 bytes per item
 * on long streams. See reduceSync (iterator-tools.ts) for the full
 * protocol description.
 */
const emit: ReducerStep<unknown> = (buffer, item) => {
  buffer.push(item);
  return buffer;
};

/**
 * Transduce -- low-level plumbing kept for protocol experimentation:
 * `reduce(itemCollection, reducer(lastreducer), init)`.
 * @kind function
 * @name transduce
 * @ignore
 */
export const transduce = <Source, Result>(
  itemCollection: Source,
  reducer: (last: ReducerStep<never>) => ReducerStep<never>,
  lastreducer: ReducerStep<never>,
  init: unknown[],
  reduce: (itemCollection: Source, step: ReducerStep<never>, init: unknown[]) => Result,
): Result => reduce(itemCollection, reducer(lastreducer), init);

/**
 * Compose Functions
 * @kind function
 * @name composeFunctions
 * @ignore
 */
const composeFunctions =
  (...functions: Array<Transducer<unknown, unknown>>) =>
  (input: ReducerStep<unknown>): ReducerStep<unknown> =>
    functions.reduceRight((input, func) => func(input), input);

/**
 * Create a function that transduces an asynchronous iterator from a list
 * of transducer functions. Transducers compose left to right as written:
 * the first listed transducer sees source items first.
 * @kind function
 * @name transduceAsync
 * @param transducers list of transducers
 * @see transducers
 * @see transduceSync
 * @example <caption>Asynchronously log transduced numbers </caption>
 * ```javascript
 * import { transduceAsync, transducers, countAsync } from '@johnhenry/iteration';
 * const {
 *     map,
 *     filter,
 *     take,
 * } = transducers;
 * const LIMIT = 2 ** 2;
 * const transduce = transduceAsync(
 *     filter(x => x % 2),
 *     map(x => x + 1),
 *     take(LIMIT),
 * );
 * for await (const result of transduce(countAsync(Infinity))) {
 *   console.log(result);
 * }
 * ```
 */
export function transduceAsync<A, B>(
  t1: Transducer<A, B>,
): (itemCollection: AsyncIterable<A> | Iterable<A>, options?: SignalOptions) => AsyncGenerator<B>;
export function transduceAsync<A, B, C>(
  t1: Transducer<A, B>,
  t2: Transducer<B, C>,
): (itemCollection: AsyncIterable<A> | Iterable<A>, options?: SignalOptions) => AsyncGenerator<C>;
export function transduceAsync<A, B, C, D>(
  t1: Transducer<A, B>,
  t2: Transducer<B, C>,
  t3: Transducer<C, D>,
): (itemCollection: AsyncIterable<A> | Iterable<A>, options?: SignalOptions) => AsyncGenerator<D>;
export function transduceAsync<A, B, C, D, E>(
  t1: Transducer<A, B>,
  t2: Transducer<B, C>,
  t3: Transducer<C, D>,
  t4: Transducer<D, E>,
): (itemCollection: AsyncIterable<A> | Iterable<A>, options?: SignalOptions) => AsyncGenerator<E>;
export function transduceAsync<A, B, C, D, E, F>(
  t1: Transducer<A, B>,
  t2: Transducer<B, C>,
  t3: Transducer<C, D>,
  t4: Transducer<D, E>,
  t5: Transducer<E, F>,
): (itemCollection: AsyncIterable<A> | Iterable<A>, options?: SignalOptions) => AsyncGenerator<F>;
export function transduceAsync(
  ...functions: Array<Transducer<any, any>>
): (itemCollection: AsyncIterable<unknown> | Iterable<unknown>, options?: SignalOptions) => AsyncGenerator<unknown>;
export function transduceAsync(...functions: Array<Transducer<any, any>>) {
  return (itemCollection: AsyncIterable<unknown> | Iterable<unknown>, { signal }: SignalOptions = {}) => {
    const step = composeFunctions(...functions)(emit);
    // A pipeline that is done before its first item (take(0)) pulls nothing, so there is
    // nothing to abort; hand the source itself to reduceAsync, which closes it. Wrapping it
    // in the (unstarted) abortable generator would leave it open.
    const source = signal && !step[HALT_AFTER] ? abortable(itemCollection, signal) : itemCollection;
    return reduceAsync(source, step, []);
  };
}

/**
 * Create a function that transduces a synchronous iterator from a list
 * of transducer functions. Transducers compose left to right as written:
 * the first listed transducer sees source items first.
 * @kind function
 * @name transduceSync
 * @param transducers list of transducers
 * @see transducers
 * @see transduceAsync
 * @example <caption>Synchronously log transduced numbers </caption>
 * ```javascript
 * import { transduceSync, transducers, countSync } from '@johnhenry/iteration';
 * const {
 *     map,
 *     filter,
 *     take,
 * } = transducers;
 * const LIMIT = 2 ** 2;
 * const transduce = transduceSync(
 *     filter(x => x % 2),
 *     map(x => x + 1),
 *     take(LIMIT),
 * );
 * for (const result of transduce(countSync(Infinity))) {
 *   console.log(result);
 * }
 * ```
 */
export function transduceSync<A, B>(t1: Transducer<A, B>): (itemCollection: Iterable<A>) => Generator<B>;
export function transduceSync<A, B, C>(
  t1: Transducer<A, B>,
  t2: Transducer<B, C>,
): (itemCollection: Iterable<A>) => Generator<C>;
export function transduceSync<A, B, C, D>(
  t1: Transducer<A, B>,
  t2: Transducer<B, C>,
  t3: Transducer<C, D>,
): (itemCollection: Iterable<A>) => Generator<D>;
export function transduceSync<A, B, C, D, E>(
  t1: Transducer<A, B>,
  t2: Transducer<B, C>,
  t3: Transducer<C, D>,
  t4: Transducer<D, E>,
): (itemCollection: Iterable<A>) => Generator<E>;
export function transduceSync<A, B, C, D, E, F>(
  t1: Transducer<A, B>,
  t2: Transducer<B, C>,
  t3: Transducer<C, D>,
  t4: Transducer<D, E>,
  t5: Transducer<E, F>,
): (itemCollection: Iterable<A>) => Generator<F>;
export function transduceSync(
  ...functions: Array<Transducer<any, any>>
): (itemCollection: Iterable<unknown>) => Generator<unknown>;
export function transduceSync(...functions: Array<Transducer<any, any>>) {
  return (itemCollection: Iterable<unknown>) => reduceSync(itemCollection, composeFunctions(...functions)(emit), []);
}

/**
 * A push-driven transducer pipeline: feed values in one at a time with
 * `step`, and flush with `complete` when the input ends.
 */
export interface PushTransducer<In, Out> {
  /**
   * Run one value through the pipeline and return what it emitted (often
   * zero or one item; `group` and friends may emit several). Returns `[]`
   * once the pipeline has halted or completed.
   */
  step(value: In): Out[];
  /**
   * Flush stateful transducers (`.complete`, e.g. a trailing partial
   * `group`) and return what they emitted. Call it once when the input
   * ends, or after `halted` becomes true. Later calls return `[]`.
   */
  complete(): Out[];
  /**
   * What the stateful transducers keep between steps, upstream first: a
   * half-full `group`'s items, `partitionBy`'s open run, `accumulate`'s
   * running value, `dedupe`'s last key. A copy: changing it changes nothing.
   */
  held(): unknown[];
  /**
   * Let go of the held items `predicate` matches, and return how many. For a
   * caller that must stop an operator keeping something (a value removed
   * elsewhere). It never emits and never changes what is later emitted
   * beyond leaving the dropped items out: a `group` still waits for its full
   * size, a `partitionBy` run left empty is closed without being emitted,
   * `accumulate` starts again from its initial value, and `dedupe` forgets
   * its key (so an equal item passes once).
   */
  drop(predicate: (held: unknown) => boolean): number;
  /** True once the pipeline has stopped: a transducer returned HALT, or `take(n)` emitted its nth item (the push that did returns its items; later pushes return `[]`). */
  readonly halted: boolean;
}

/**
 * Drive transducers by pushing values in, with no iterator: for code that
 * receives values by callback (an event handler, a wire in a dataflow
 * graph). Uses the same left-to-right composition order, `.complete` flush
 * protocol and HALT semantics as transduceSync:
 * `transduceSync(...t)(xs)` yields exactly what pushing each `x` through
 * `step` and then calling `complete()` returns.
 *
 * Like transduceSync, the items emitted by the step that returns HALT are
 * discarded, while a step that marks the buffer HALT_AFTER (`take(n)` on its
 * nth item) has its items returned and `halted` is true straight away.
 * @kind function
 * @name transducePush
 * @example
 * ```javascript
 * import { transducePush, transducers } from '@johnhenry/iteration';
 * const { map, group } = transducers;
 * const pipe = transducePush(map((x) => x * 10), group(2));
 * pipe.step(1); // []
 * pipe.step(2); // [[10, 20]]
 * pipe.step(3); // []
 * pipe.complete(); // [[30]]
 * ```
 */
export function transducePush<A, B>(t1: Transducer<A, B>): PushTransducer<A, B>;
export function transducePush<A, B, C>(t1: Transducer<A, B>, t2: Transducer<B, C>): PushTransducer<A, C>;
export function transducePush<A, B, C, D>(
  t1: Transducer<A, B>,
  t2: Transducer<B, C>,
  t3: Transducer<C, D>,
): PushTransducer<A, D>;
export function transducePush<A, B, C, D, E>(
  t1: Transducer<A, B>,
  t2: Transducer<B, C>,
  t3: Transducer<C, D>,
  t4: Transducer<D, E>,
): PushTransducer<A, E>;
export function transducePush<A, B, C, D, E, F>(
  t1: Transducer<A, B>,
  t2: Transducer<B, C>,
  t3: Transducer<C, D>,
  t4: Transducer<D, E>,
  t5: Transducer<E, F>,
): PushTransducer<A, F>;
export function transducePush(...functions: Array<Transducer<any, any>>): PushTransducer<unknown, unknown>;
export function transducePush(...functions: Array<Transducer<any, any>>): PushTransducer<unknown, unknown> {
  const step = composeFunctions(...functions)(emit);
  // A step carrying the mark is done before its first item (take(0)).
  let halted = !!step[HALT_AFTER];
  let completed = false;
  return {
    step(value) {
      if (halted || completed) return [];
      const out = step([], value);
      if (out === HALT) {
        halted = true;
        return [];
      }
      // HALT_AFTER: this push's emissions are returned, and nothing more is taken.
      if ((out as unknown[] & { [HALT_AFTER]?: true })[HALT_AFTER]) {
        delete (out as unknown[] & { [HALT_AFTER]?: true })[HALT_AFTER];
        halted = true;
      }
      return out;
    },
    complete() {
      if (completed) return [];
      completed = true;
      if (!step.complete) return [];
      const out = step.complete([]);
      delete (out as unknown[] & { [HALT_AFTER]?: true })[HALT_AFTER];
      return out;
    },
    held() {
      return step.held ? step.held() : [];
    },
    drop(predicate) {
      return step.drop ? step.drop(predicate) : 0;
    },
    get halted() {
      return halted;
    },
  };
}

/**
 * Turn one transducer into ready-made iterable functions, so a single
 * implementation of a stateful operator serves sync and async callers and the
 * driver owns closing and pull counts. `sync(xs)` is `transduceSync(t)(xs)` and
 * `async(xs, options)` is `transduceAsync(t)(xs, options)`; the async one
 * takes sync or async iterables. State is fresh for every call.
 * @kind function
 * @name fromTransducer
 * @param transducer the transducer to wrap
 * @returns `{ sync, async }`
 * @example
 * ```javascript
 * import { fromTransducer, transducers } from '@johnhenry/iteration';
 * const { sync: windowedSync, async: windowedAsync } = fromTransducer(transducers.window(2));
 * [...windowedSync([1, 2, 3])]; // [[1, 2], [2, 3]]
 * ```
 */
export const fromTransducer = <A, B>(
  transducer: Transducer<A, B>,
): {
  sync: (itemCollection: Iterable<A>) => Generator<B>;
  async: (itemCollection: AsyncIterable<A> | Iterable<A>, options?: SignalOptions) => AsyncGenerator<B>;
} => ({
  sync: (itemCollection) => transduceSync(transducer)(itemCollection),
  async: (itemCollection, options) => transduceAsync(transducer)(itemCollection, options),
});
