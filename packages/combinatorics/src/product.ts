import { assertIterable, bufferByIdentity, closeAll, MAX_TUPLE, toPool, validR } from "./internal.ts";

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
 *   If its `return()` throws: an error already in flight wins and the `return()`
 *   error is swallowed; on a plain early exit the `return()` error is rethrown.
 * - **Identity sharing.** Keyed by the input OBJECT: each distinct input object is
 *   buffered once (its `[Symbol.iterator]()` is called once). Passing the
 *   same array, set, generator or iterator in several positions, as in
 *   `product(g, g)`, gives the same result as `product(arr, arr)` for
 *   `arr = [...g]`, rather than an empty second copy. Distinct objects are
 *   distinct inputs even if they happen to wrap one iterator. If the first input's
 *   identity also appears in a later position it is buffered fully first, so that
 *   call is not lazy. (To get independent copies of a one-shot source, pass
 *   separate iterators.)
 * - **Non-iterables.** Every input must be iterable (strings are; numbers,
 *   `null` and array-likes such as `{ length: 2 }` are not), or a `TypeError` is
 *   thrown from the first `next()`. Later inputs are all checked before any of them
 *   is drained.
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

  const it: Iterator<unknown> = firstBuffered !== undefined ? firstBuffered[Symbol.iterator]() : openFirst(first);
  let open = firstBuffered === undefined;
  let failing = false;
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
  } catch (error) {
    failing = true;
    throw error;
  } finally {
    if (open) closeAll([it], failing);
  }
}

function openFirst(first: Iterable<unknown>): Iterator<unknown> {
  assertIterable(first, "product: first input");
  return first[Symbol.iterator]();
}

/**
 * The `n`-fold Cartesian power of one input: all ordered `n`-tuples drawn from it
 * with replacement (`product(input, input, ..., input)`, `n` times). Last position
 * varies fastest. `n = 0` yields one empty tuple. An invalid `n` (negative,
 * non-integer, `NaN`, `Infinity`, not a number, ...) yields nothing, like an
 * invalid `r` elsewhere in this package, and so does an `n` above `2**24`
 * (building a much longer tuple can abort the process; a documented practical
 * limit, not a throw). An empty input with `n > 0` yields nothing at once. The input is
 * buffered once.
 *
 * This replaces Python's `product(x, repeat=n)`; an options bag would be
 * ambiguous with the variadic iterables of {@link product}.
 */
export function* cartesianPower<T>(input: Iterable<T>, n: number): Generator<T[]> {
  const pool = toPool(input);
  if (!validR(n) || n > MAX_TUPLE) return;
  if (n > 0 && pool.length === 0) return;
  yield* productOfPools(new Array<T[]>(n).fill(pool));
}

/** Alias of {@link cartesianPower}: `r`-length ordered selections with replacement. */
export const permutationsWithReplacement = cartesianPower;
