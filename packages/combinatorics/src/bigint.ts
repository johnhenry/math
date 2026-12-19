/** BigInt helpers shared by the counting and random-access modules. Not exported from the package. */

import { validR } from "./internal.ts";

/** A count-like argument (`n`, a length) as a non-negative BigInt, or `undefined` when invalid. */
export function toCount(x: unknown): bigint | undefined {
  if (typeof x === "bigint") return x >= 0n ? x : undefined;
  if (typeof x === "number" && Number.isInteger(x) && x >= 0) return BigInt(x);
  return undefined;
}

/** An index as a non-negative BigInt, or `undefined` for anything else (negatives are not supported). */
export const toIndex = toCount;

/** `r` under the package rule (a `number`, integer, `>= 0`) as a BigInt, or `undefined`. */
export function toR(r: unknown): bigint | undefined {
  return validR(r) ? BigInt(r) : undefined;
}

/**
 * The product `lo * (lo + 1) * ... * hi` (`1n` for an empty range), by balanced
 * splitting: multiplying big halves together is far cheaper than growing one
 * running product a small factor at a time.
 */
export function rangeProduct(lo: bigint, hi: bigint): bigint {
  if (lo > hi) return 1n;
  if (hi - lo < 16n) {
    let result = 1n;
    for (let x = lo; x <= hi; x++) result *= x;
    return result;
  }
  const mid = (lo + hi) / 2n;
  return rangeProduct(lo, mid) * rangeProduct(mid + 1n, hi);
}

/** `n choose k` for `n >= 0`, `k >= 0`; `0n` when `k > n`. Exact. */
export function binom(n: bigint, k: bigint): bigint {
  if (k < 0n || k > n) return 0n;
  const kk = k > n - k ? n - k : k;
  return rangeProduct(n - kk + 1n, n) / rangeProduct(1n, kk);
}
