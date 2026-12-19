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

/** `n choose k` for `n >= 0`, `k >= 0`; `0n` when `k > n`. Exact. */
export function binom(n: bigint, k: bigint): bigint {
  if (k < 0n || k > n) return 0n;
  const kk = k > n - k ? n - k : k;
  let result = 1n;
  for (let i = 0n; i < kk; i++) result = (result * (n - i)) / (i + 1n);
  return result;
}
