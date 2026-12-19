import { binom, toCount, toR } from "./bigint.ts";

/**
 * Counting companions to the enumerators. Each returns the exact number of items
 * the matching generator yields, as a `bigint` (exact beyond 2^53). Counts accept
 * `bigint | number` for `n` and the lengths. The package rule applies to every
 * argument: anything invalid yields `0n`, never a throw, consistent with the
 * enumerator yielding nothing. `n` and the lengths must be non-negative integers
 * (a `bigint` or an integral `number`); `r` must be a `number`, an integer and
 * `>= 0` (`-0` is 0; `2n` and `"2"` are invalid), as for the enumerators.
 * Cost is O(r) BigInt operations (O(k) for `productCount`).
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
export function permutationsCount(n: bigint | number, r?: number): bigint {
  const N = toCount(n);
  if (N === undefined) return 0n;
  const R = r === undefined || r === null ? N : toR(r);
  if (R === undefined || R > N) return 0n;
  let result = 1n;
  for (let i = 0n; i < R; i++) result *= N - i;
  return result;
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

/** Size of `powerSet(input)` for an input of length `n`: `2n ** n`. */
export function powerSetCount(n: bigint | number): bigint {
  const N = toCount(n);
  return N === undefined ? 0n : 2n ** N;
}
