import { bufferByIdentity, toPool, validR } from "./internal.ts";

/** Odometer over already-buffered pools. Last pool varies fastest. Iterative, fresh tuple per yield. */
function* productOfPools<T>(pools: ReadonlyArray<ReadonlyArray<T>>): Generator<T[]> {
  const k = pools.length;
  for (const pool of pools) if (pool.length === 0) return;
  const indices: number[] = new Array(k).fill(0);
  while (true) {
    const tuple: T[] = new Array(k);
    for (let i = 0; i < k; i++) tuple[i] = pools[i][indices[i]];
    yield tuple;
    let i = k - 1;
    while (i >= 0) {
      indices[i]++;
      if (indices[i] < pools[i].length) break;
      indices[i] = 0;
      i--;
    }
    if (i < 0) return;
  }
}

/** Open an iterator over `input`, or throw a `TypeError` if it is not iterable. */
function openIterator<T>(input: Iterable<T>, what: string): Iterator<T> {
  if (input == null || typeof (input as Iterable<T>)[Symbol.iterator] !== "function") {
    throw new TypeError(`${what} must be iterable`);
  }
  return input[Symbol.iterator]();
}

/**
 * Cartesian product of the inputs, in Python's `itertools.product` order: the
 * LAST input varies fastest.
 *
 * - Zero inputs yield exactly one empty tuple; any empty input yields nothing.
 * - Every tuple is a fresh array, typed as a tuple: `product([1, 2], ["a"])` is
 *   a `Generator<[number, string]>`.
 * - **Lazy first input, buffered later inputs** (as Rust's `cartesian_product`).
 *   The FIRST input is consumed lazily, one element at a time, so
 *   `product(naturals, [1, 2])` streams `[0, 1], [0, 2], [1, 1], ...`. Every LATER
 *   input is drained completely, once, before the first tuple (an infinite later
 *   input never returns). The later inputs are buffered before the first input is
 *   opened: if one of them is empty, or throws, the first input is never opened.
 *   Nothing runs until the first `next()`. With a single input, one-element
 *   tuples stream lazily.
 * - **Closing.** If the consumer stops early (`return()`, `break`) or throws, the
 *   first input's iterator is closed exactly once. An input whose own `next()`
 *   threw is never closed, and one that ran to completion is not closed either.
 * - **Identity sharing.** Each distinct input object is buffered once. Passing the
 *   same one-shot generator or iterator in several positions, as in
 *   `product(g, g)`, gives the same result as `product(arr, arr)` for
 *   `arr = [...g]`, rather than an empty second copy. If the first input's
 *   identity also appears in a later position it is buffered fully first, so that
 *   call is not lazy. (To get independent copies of a one-shot source, pass
 *   separate iterators.)
 * - **Non-iterables.** The first input must be iterable or a `TypeError` is thrown
 *   on the first `next()`; later inputs are buffered with `Array.from`, so
 *   `null`/`undefined` throw `TypeError` and array-likes are accepted.
 *
 * To enumerate several infinite inputs fairly, use a diagonal product; to make
 * later dimensions depend on earlier values, use {@link dependentProduct}.
 */
export function* product<T extends unknown[]>(...inputs: { [K in keyof T]: Iterable<T[K]> }): Generator<T> {
  const all = inputs as ReadonlyArray<Iterable<unknown>>;
  if (all.length === 0) {
    yield [] as unknown as T;
    return;
  }
  const first = all[0];
  const laterInputs = all.slice(1);
  let firstBuffered: unknown[] | undefined;
  let later: unknown[][];
  if (laterInputs.includes(first)) {
    // Shared identity: buffer everything (first input first), then it is no longer lazy.
    const pools = bufferByIdentity(all);
    firstBuffered = pools[0];
    later = pools.slice(1);
  } else {
    later = bufferByIdentity(laterInputs);
  }
  for (const pool of later) if (pool.length === 0) return;
  const k = later.length;
  const indices: number[] = new Array(k).fill(0);

  const it: Iterator<unknown> =
    firstBuffered !== undefined ? firstBuffered[Symbol.iterator]() : openIterator(first, "product: first input");
  let open = firstBuffered === undefined;
  try {
    while (true) {
      let step: IteratorResult<unknown>;
      try {
        step = it.next();
      } catch (error) {
        open = false; // the source threw itself: never close it
        throw error;
      }
      if (step.done) {
        open = false;
        return;
      }
      indices.fill(0);
      while (true) {
        const tuple: unknown[] = new Array(k + 1);
        tuple[0] = step.value;
        for (let i = 0; i < k; i++) tuple[i + 1] = later[i][indices[i]];
        yield tuple as T;
        let i = k - 1;
        while (i >= 0) {
          indices[i]++;
          if (indices[i] < later[i].length) break;
          indices[i] = 0;
          i--;
        }
        if (i < 0) break;
      }
    }
  } finally {
    if (open) it.return?.();
  }
}

/**
 * The `n`-fold Cartesian power of one input: all ordered `n`-tuples drawn from it
 * with replacement (`product(input, input, ..., input)`, `n` times). Last position
 * varies fastest. `n = 0` yields one empty tuple. An invalid `n` (negative,
 * non-integer, `NaN`, `Infinity`, not a number, ...) yields nothing, like an
 * invalid `r` elsewhere in this package, and so does an `n` above `2**32 - 1`
 * (a tuple that long cannot be an array; a documented practical limit, not a
 * throw). An empty input with `n > 0` yields nothing at once. The input is
 * buffered once.
 *
 * This replaces Python's `product(x, repeat=n)`; an options bag would be
 * ambiguous with the variadic iterables of {@link product}.
 */
export function* cartesianPower<T>(input: Iterable<T>, n: number): Generator<T[]> {
  const pool = toPool(input);
  if (!validR(n)) return;
  if (n > 0 && pool.length === 0) return;
  yield* productOfPools(new Array<T[]>(n).fill(pool));
}

/** Alias of {@link cartesianPower}: `r`-length ordered selections with replacement. */
export const permutationsWithReplacement = cartesianPower;
