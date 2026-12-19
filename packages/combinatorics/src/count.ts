import { binom, rangeProduct, toCount, toR } from "./bigint.ts";

/**
 * Counting companions to the enumerators. Each returns the exact number of items
 * the matching generator yields, as a `bigint` (exact beyond 2^53). Counts accept
 * `bigint | number` for `n` and the lengths. The package rule applies to every
 * argument: anything invalid yields `0n`, consistent with the enumerator yielding
 * nothing. `n` and the lengths must be non-negative integers (a `bigint` or an
 * integral `number`); `r` must be a `number`, an integer, `>= 0` and at most
 * `2**32 - 1` (`-0` is 0; `2n` and `"2"` are invalid), as for the enumerators.
 * The one exception to "never a throw": a result too large for a `bigint` cannot be
 * represented, so {@link powerSetCount} throws a `RangeError` for it (only
 * `powerSetCount(n)` with `n` beyond about 2**30 can reach that limit). Cost: a
 * balanced product of O(r) factors (O(k) multiplications for `productCount`), so it
 * is dominated by BigInt arithmetic on the size of the result.
 */

/** Size of `product(...)` over inputs of the given lengths: their product. `productCount()` is `1n`; any zero or invalid length gives `0n`. */
export function productCount(...lengths: Array<bigint | number>): bigint {
  let total = 1n;
  for (const length of lengths) {
    const l = toCount(length);
    if (l === undefined) return 0n;
    total *= l;
  }
  return total;
}

/** Size of `permutations(input, r)` for an input of length `n`: `n! / (n - r)!`. `r` defaults to `n` (`undefined` and `null`). */
export function permutationsCount(n: bigint | number, r?: number | null): bigint {
  const N = toCount(n);
  if (N === undefined) return 0n;
  const R = r === undefined || r === null ? N : toR(r);
  if (R === undefined || R > N) return 0n;
  return rangeProduct(N - R + 1n, N);
}

/** Size of `combinations(input, r)` for an input of length `n`: `n choose r`. */
export function combinationsCount(n: bigint | number, r: number): bigint {
  const N = toCount(n);
  const R = toR(r);
  if (N === undefined || R === undefined) return 0n;
  return binom(N, R);
}

/** Size of `combinationsWithReplacement(input, r)` for an input of length `n`: `(n + r - 1) choose r` (`1n` for `n = r = 0`, `0n` for `n = 0 < r`). */
export function combinationsWithReplacementCount(n: bigint | number, r: number): bigint {
  const N = toCount(n);
  const R = toR(r);
  if (N === undefined || R === undefined) return 0n;
  if (N === 0n) return R === 0n ? 1n : 0n;
  return binom(N + R - 1n, R);
}

/**
 * Size of `powerSet(input)` for an input of length `n`: `2n ** n`. Invalid `n` is `0n`.
 * Throws a `RangeError` when `2 ** n` is too large for a `bigint` (an engine limit of
 * about 2**30 bits): that count cannot be represented, so it is reported rather than
 * disguised. No input that long can exist, so this only affects a bare number.
 */
export function powerSetCount(n: bigint | number): bigint {
  const N = toCount(n);
  if (N === undefined) return 0n;
  try {
    return 2n ** N;
  } catch (error) {
    if (error instanceof RangeError) {
      throw new RangeError(`powerSetCount: 2 ** ${N} is too large to represent as a bigint`);
    }
    throw error;
  }
}
