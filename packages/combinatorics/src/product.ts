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

/**
 * Cartesian product of the inputs, in Python's `itertools.product` order: the
 * LAST input varies fastest.
 *
 * - Zero inputs yield exactly one empty tuple; any empty input yields nothing.
 * - Every tuple is a fresh array, typed as a tuple: `product([1, 2], ["a"])` is
 *   a `Generator<[number, string]>`.
 * - **Buffering.** Like CPython, all inputs are drained completely before the
 *   first tuple is produced (so an infinite input never returns, and a finite
 *   input iterator is exhausted, not left open). Nothing runs until the first
 *   `next()`. If an input's iteration throws, the error propagates and nothing is
 *   yielded.
 * - **Identity sharing.** Each distinct input object is buffered once. Passing
 *   the same one-shot generator or iterator in several positions, as in
 *   `product(g, g)`, gives the same result as `product(arr, arr)` for
 *   `arr = [...g]`, rather than an empty second copy. (To get independent copies
 *   of a one-shot source, pass separate iterators.)
 */
export function* product<T extends unknown[]>(...inputs: { [K in keyof T]: Iterable<T[K]> }): Generator<T> {
  const pools = bufferByIdentity(inputs as ReadonlyArray<Iterable<unknown>>);
  yield* productOfPools(pools) as Generator<T>;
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
