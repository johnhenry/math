import { binom, toIndex } from "./bigint.ts";
import { combinationsCount, combinationsWithReplacementCount, permutationsCount } from "./count.ts";
import { bufferByIdentity, toPool, validR } from "./internal.ts";

/**
 * Random access: the item at position `index` of the matching enumerator,
 * computed directly (no enumeration). The order is EXACTLY the enumerator's:
 * lexicographic by position in the input, last position varying fastest.
 *
 * - `index` is a `bigint` or a `number` (integers only). Out of range or invalid
 *   (negative, non-integer, `NaN`, `Infinity`, a string, `undefined`, at or beyond
 *   the count) returns `undefined`, like `Array.prototype.at` on a missing index.
 *   It never throws for `index`. Negative indices do NOT count from the end.
 * - An invalid `r` (see the package rule) returns `undefined`, since the
 *   enumerator would yield nothing.
 * - Inputs are drained once up front; one-shot iterators are buffered, not left
 *   open. Each call re-buffers its input, so pass an array when calling in a loop.
 * - Every result is a fresh array. Cost is linear in the input size plus the BigInt
 *   arithmetic on the index.
 */

/** The item at `index` of `product(...inputs)` (last input varies fastest). `nthProduct([], 0)` is `[]`. */
export function nthProduct<T extends unknown[]>(
  inputs: readonly [...{ [K in keyof T]: Iterable<T[K]> }],
  index: bigint | number,
): T | undefined {
  let i = toIndex(index);
  if (i === undefined) return undefined;
  const pools = bufferByIdentity(inputs as ReadonlyArray<Iterable<unknown>>);
  const out: unknown[] = new Array(pools.length);
  for (let k = pools.length - 1; k >= 0; k--) {
    const len = BigInt(pools[k].length);
    if (len === 0n) return undefined;
    out[k] = pools[k][Number(i % len)];
    i /= len;
  }
  return i === 0n ? (out as T) : undefined;
}

/** The item at `index` of `permutations(input, r)`. `r` defaults to the input length (`undefined`/`null`). */
export function nthPermutation<T>(input: Iterable<T>, index: bigint | number, r?: number): T[] | undefined {
  let i = toIndex(index);
  if (i === undefined) return undefined;
  const pool = toPool(input);
  const n = pool.length;
  const size: unknown = r === undefined || r === null ? n : r;
  if (!validR(size) || size > n) return undefined;
  if (i >= permutationsCount(n, size)) return undefined;
  // Mixed radix: digit j has radix n - j, the last digit varies fastest.
  const digits: number[] = new Array(size);
  for (let j = size - 1; j >= 0; j--) {
    const radix = BigInt(n - j);
    digits[j] = Number(i % radix);
    i /= radix;
  }
  const remaining = pool.map((_, k) => k);
  return digits.map((d) => pool[remaining.splice(d, 1)[0]]);
}

/** The item at `index` of `combinations(input, r)`. */
export function nthCombination<T>(input: Iterable<T>, index: bigint | number, r: number): T[] | undefined {
  let i = toIndex(index);
  if (i === undefined || !validR(r)) return undefined;
  const pool = toPool(input);
  const n = pool.length;
  if (r > n || i >= combinationsCount(n, r)) return undefined;
  const out: T[] = new Array(r);
  let c = 0;
  for (let j = 0; j < r; j++) {
    const rest = BigInt(r - 1 - j);
    // number of combinations whose j-th element is position c: choose the rest from what follows c
    for (;;) {
      const count = binom(BigInt(n - 1 - c), rest);
      if (i < count) break;
      i -= count;
      c++;
    }
    out[j] = pool[c];
    c++;
  }
  return out;
}

/** The item at `index` of `combinationsWithReplacement(input, r)`. */
export function nthCombinationWithReplacement<T>(
  input: Iterable<T>,
  index: bigint | number,
  r: number,
): T[] | undefined {
  let i = toIndex(index);
  if (i === undefined || !validR(r)) return undefined;
  const pool = toPool(input);
  const n = pool.length;
  if (i >= combinationsWithReplacementCount(n, r)) return undefined;
  const out: T[] = new Array(r);
  let c = 0;
  for (let j = 0; j < r; j++) {
    const rest = BigInt(r - 1 - j);
    // multisets of size `rest` drawn from the n - c positions at or after c
    for (;;) {
      const count = rest === 0n ? 1n : binom(BigInt(n - c) + rest - 1n, rest);
      if (i < count) break;
      i -= count;
      c++;
    }
    out[j] = pool[c];
  }
  return out;
}
