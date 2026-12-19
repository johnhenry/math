/** Anything a maker may return: an array, a generator, a Set, or any other iterable (empty prunes the subtree). */
type Next<Args extends unknown[], R> = (...prefix: Args) => Iterable<R>;

/**
 * Depth-first product in which each later dimension is generated FROM the earlier
 * values. `dependentProduct(first, (a) => nextIterable, (a, b) => nextIterable2, ...)`
 * yields `[a, b, c, ...]`: for every `a` of `first`, every `b` of `maker1(a)`, for
 * every such pair every `c` of `maker2(a, b)`, and so on. Each maker receives all
 * values chosen so far as spread arguments and returns an iterable: an array, a
 * generator, a `Set`, anything iterable.
 *
 * - **Pruning.** A maker that returns an empty iterable cuts that whole subtree;
 *   nothing below it is generated. This is how to express "pairs `a < b`", valid
 *   sizes per colour, N-queens style placements, and so on.
 * - **Order and laziness.** Depth first, in the order of each iterable (the last
 *   dimension varies fastest, as in `product`). Lazy at every level: only the
 *   iterators on the current path are open, nothing is buffered, makers run only
 *   when their prefix is reached, and nothing runs until the first `next()`.
 *   Iterative (an explicit stack of iterators): the number of dimensions is not
 *   limited by the call stack.
 * - **Zero makers.** `dependentProduct(first)` yields one-element tuples.
 * - **Infinite iterables.** Allowed at any level when the consumer takes a bounded
 *   prefix. But the search is depth first and NOT fair: an infinite level below the
 *   first value starves every later value of the levels above it (the first
 *   dimension never advances past its first element while a deeper level is
 *   infinite). For independent infinite dimensions use a diagonal product instead.
 * - **Closing.** If the consumer stops early (`return()`, `break`) or throws, or a
 *   maker throws, every open iterator on the path is closed exactly once, deepest
 *   first. An iterator whose own `next()` threw is never closed, and one that ran
 *   to completion is not closed either.
 * - **Non-iterables.** The first input and every maker result must be iterable;
 *   anything else (including `undefined` from a forgotten `return`) throws a
 *   `TypeError` from `next()`, after closing the open iterators.
 * - Every tuple is a fresh array.
 */
export function dependentProduct<A>(first: Iterable<A>): Generator<[A]>;
export function dependentProduct<A, B>(first: Iterable<A>, next: Next<[A], B>): Generator<[A, B]>;
export function dependentProduct<A, B, C>(
  first: Iterable<A>,
  next1: Next<[A], B>,
  next2: Next<[A, B], C>,
): Generator<[A, B, C]>;
export function dependentProduct<A, B, C, D>(
  first: Iterable<A>,
  next1: Next<[A], B>,
  next2: Next<[A, B], C>,
  next3: Next<[A, B, C], D>,
): Generator<[A, B, C, D]>;
export function dependentProduct<A, B, C, D, E>(
  first: Iterable<A>,
  next1: Next<[A], B>,
  next2: Next<[A, B], C>,
  next3: Next<[A, B, C], D>,
  next4: Next<[A, B, C, D], E>,
): Generator<[A, B, C, D, E]>;
export function dependentProduct<A, B, C, D, E, F>(
  first: Iterable<A>,
  next1: Next<[A], B>,
  next2: Next<[A, B], C>,
  next3: Next<[A, B, C], D>,
  next4: Next<[A, B, C, D], E>,
  next5: Next<[A, B, C, D, E], F>,
): Generator<[A, B, C, D, E, F]>;
export function dependentProduct(
  first: Iterable<unknown>,
  ...next: Array<(...prefix: any[]) => Iterable<unknown>>
): Generator<unknown[]>;
export function* dependentProduct(
  first: Iterable<unknown>,
  ...makers: Array<(...prefix: unknown[]) => Iterable<unknown>>
): Generator<unknown[]> {
  const depth = makers.length + 1;
  const stack: Array<Iterator<unknown>> = [];
  const prefix: unknown[] = [];

  const open = (level: number): Iterator<unknown> => {
    const iterable = level === 0 ? first : makers[level - 1](...prefix);
    if (iterable == null || typeof iterable[Symbol.iterator] !== "function") {
      throw new TypeError(
        level === 0
          ? "dependentProduct: first input must be iterable"
          : `dependentProduct: maker ${level} must return an iterable`,
      );
    }
    return iterable[Symbol.iterator]();
  };

  let failed = false;
  try {
    stack.push(open(0));
    while (stack.length > 0) {
      const level = stack.length - 1;
      let step: IteratorResult<unknown>;
      try {
        step = stack[level].next();
      } catch (error) {
        stack.pop(); // the source threw itself: never close it
        throw error;
      }
      if (step.done) {
        stack.pop(); // finished on its own: nothing to close
        continue;
      }
      prefix.length = level;
      prefix.push(step.value);
      if (level === depth - 1) yield prefix.slice();
      else stack.push(open(level + 1));
    }
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    closeAll(stack, failed);
  }
}

/** Close every open iterator, deepest first, each once. An error already in flight wins; otherwise the first close failure is thrown. */
function closeAll(stack: Array<Iterator<unknown>>, failed: boolean): void {
  let closeError: unknown;
  let closeFailed = false;
  while (stack.length > 0) {
    const it = stack.pop() as Iterator<unknown>;
    try {
      it.return?.();
    } catch (error) {
      if (!closeFailed) {
        closeFailed = true;
        closeError = error;
      }
    }
  }
  if (closeFailed && !failed) throw closeError;
}
