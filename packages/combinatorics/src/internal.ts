/** Shared helpers. Not exported from the package. */

/** The largest `r` the arguments accept (the longest array length). Counts use this bound. */
export const MAX_R = 2 ** 32 - 1;

/**
 * The longest tuple the enumerators build when `r` is not bounded by the input (`cartesianPower` and
 * the with-replacement forms). Allocating tuples far longer than this aborts the whole process with a
 * V8 out-of-memory error that cannot be caught, long before the array-length limit.
 */
export const MAX_TUPLE = 2 ** 24;

/**
 * True when `r` is a `number`, an integer, `>= 0` (`-0` included) and at most
 * {@link MAX_R}. Everything else is "invalid r" and yields nothing.
 */
export function validR(r: unknown): r is number {
  return typeof r === "number" && Number.isInteger(r) && r >= 0 && r <= MAX_R;
}

/** True when `input` has a callable `[Symbol.iterator]` (strings included; numbers and array-likes are not). */
export function isIterable(input: unknown): input is Iterable<unknown> {
  return input != null && typeof (input as { [Symbol.iterator]?: unknown })[Symbol.iterator] === "function";
}

/** Throw a `TypeError` unless `input` is iterable. The one check every input goes through. */
export function assertIterable(input: unknown, what = "input"): void {
  if (!isIterable(input)) throw new TypeError(`${what} must be iterable`);
}

/** Drain an iterable into a fresh array. Throws a `TypeError` for a non-iterable, else whatever the iterable throws. */
export function toPool<T>(input: Iterable<T>): T[] {
  assertIterable(input);
  return Array.from(input);
}

/**
 * Buffer every input once per distinct input OBJECT. Passing the same one-shot
 * iterator (or generator) in several positions therefore sees the same items
 * in each position, exactly as if the same array had been passed. Inputs are
 * drained left to right, in order of first appearance.
 */
export function bufferByIdentity<T>(inputs: ReadonlyArray<Iterable<T>>): T[][] {
  for (let i = 0; i < inputs.length; i++) assertIterable(inputs[i], `product input ${i}`);
  const seen = new Map<Iterable<T>, T[]>();
  const pools: T[][] = [];
  for (const input of inputs) {
    let pool = seen.get(input);
    if (pool === undefined) {
      pool = toPool(input);
      seen.set(input, pool);
    }
    pools.push(pool);
  }
  return pools;
}

/**
 * Close every iterator in `iterators` exactly once (duplicates by identity are
 * closed once), in the given order, then apply the package's cleanup-error policy:
 *
 * - If an error is already in flight (`failing`), it wins: any error thrown by a
 *   `return()` is swallowed.
 * - On a plain early exit there is no error in flight: every iterator is still
 *   closed, then the FIRST `return()` error is rethrown (later ones are dropped).
 */
export function closeAll(iterators: Iterable<Iterator<unknown>>, failing: boolean): void {
  let first: unknown;
  let caught = false;
  for (const it of new Set(iterators)) {
    try {
      it.return?.();
    } catch (error) {
      if (!caught) {
        caught = true;
        first = error;
      }
    }
  }
  if (caught && !failing) throw first;
}
