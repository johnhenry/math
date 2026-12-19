type Numeric = number | bigint;

/** The increment must be a positive, finite number (or a positive bigint): anything else never ends. */
const checkIncrement = (inc: unknown, zero: Numeric): void => {
  if (typeof inc !== typeof zero) throw new TypeError(`count: expected the increment to be a ${typeof zero}`);
  if (!((inc as number) > (zero as number)) || (typeof inc === "number" && !Number.isFinite(inc))) {
    throw new RangeError(`count: expected a positive, finite increment, got ${String(inc)}`);
  }
};

const count = <N extends Numeric>(zero: N, one: N) => {
  function* run(min: N, max: N | undefined, inc: N): Generator<N> {
    if (max === undefined) {
      if (min < zero) {
        max = zero;
      } else {
        max = min;
        min = zero;
      }
    }

    if (min < max) {
      for (let i = min; i <= max; i = ((i as number) + (inc as number)) as N) {
        yield i;
      }
    } else if (min > max) {
      for (let i = min; i >= max; i = ((i as number) - (inc as number)) as N) {
        yield i;
      }
    } else {
      yield min;
    }

    return;
  }
  // A plain function, so a bad increment throws at the call and not at the first next().
  return (min: N = zero, max?: N, inc: N = one): Generator<N> => {
    checkIncrement(inc, zero);
    return run(min, max, inc);
  };
};

/**
 * Create a sequence of numbers.
 *
 * **The upper bound is inclusive**: `countSync(3)` yields `0, 1, 2, 3` and `countSync(0, 4, 2)` yields
 * `0, 2, 4`. For a half-open range (Python's `range`, the `Iterator.range` proposal) use `rangeSync`.
 * With one argument the sequence runs from 0 to that number; with two or more, from `min` to `max`,
 * counting down when `max < min`. `inc` is a magnitude and applies in either direction.
 *
 * `inc` must be a positive, finite number (a positive bigint for `countBigSync`): a `RangeError` is
 * thrown at the call otherwise (before this, `inc <= 0` or `NaN` never ended), and a `TypeError` for
 * the wrong type.
 * @kind function
 * @name countSync
 * @param min number at which to start iteration
 * @param max last number of the sequence (inclusive)
 * @param inc increment (positive and finite)
 * @see countAsync
 * @example <caption>Log an infinite sequence of numbers starting with 5 </caption>
 * ```javascript
 * import { countSync } from '@johnhenry/iteration';
 * for(const num of countSync(5, Infinity)){
 *   console.log(num);
 * }
 * ```
 */
export const countSync = count<number>(0, 1);
/**
 * Create a synchronous sequence of bigints. Like {@link countSync}, the upper bound is inclusive.
 * @param min bigint at which to start iteration
 * @param max last bigint of the sequence (inclusive)
 * @param inc increment (positive; a `RangeError` is thrown at the call otherwise)
 * @see countBigAsync
 */
export const countBigSync = count<bigint>(0n, 1n);
/**
 * Create an asynchronous sequence of numbers
 * @kind function
 * @name countAsync
 * @param min number at which to start iteration
 * @param max last number of the sequence (inclusive)
 * @param inc increment (positive and finite; a `RangeError` is thrown at the call otherwise)
 * @see countSync
 * @example <caption>Log an infinite sequence of numbers starting with 5 </caption>
 * ```javascript
 * import { countAsync } from '@johnhenry/iteration';
 * for await(const num of countAsync(5, Infinity)){
 *   console.log(num);
 * }
 * ```
 */
export const countAsync = (min = 0, max?: number, inc = 1): AsyncGenerator<number> => {
  const sync = countSync(min, max, inc);
  return (async function* () {
    yield* sync;
  })();
};
// min/inc default to undefined here (not 0/1) so countBigSync's own
// BigInt defaults (bound via count(0n, 1n)) actually apply -- a Number
// default of 0/1 would flow straight through and crash the first time
// `min += inc` mixed a BigInt with a Number.
/**
 * Create an asynchronous sequence of bigints. Like {@link countSync}, the upper bound is inclusive.
 * @param min bigint at which to start iteration
 * @param max last bigint of the sequence (inclusive)
 * @param inc increment (positive; a `RangeError` is thrown at the call otherwise)
 * @see countBigSync
 */
export const countBigAsync = (min?: bigint, max?: bigint, inc?: bigint): AsyncGenerator<bigint> => {
  const sync = countBigSync(min, max, inc);
  return (async function* () {
    yield* sync;
  })();
};
