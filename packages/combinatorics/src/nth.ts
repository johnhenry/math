import { binom, toIndex } from "./bigint.ts";
import { bufferByIdentity, MAX_TUPLE, toPool, validR } from "./internal.ts";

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
 * - Arguments are checked BEFORE the input is touched: an invalid `index` or `r`
 *   returns `undefined` without pulling a single item from the input.
 * - Inputs are drained once up front; one-shot iterators are buffered, not left
 *   open. Each call re-buffers its input, so pass an array when calling in a loop.
 *   `nthProduct` keys inputs by the input OBJECT, like `product`: the same object
 *   twice is one input.
 * - Every result is a fresh array. Cost is near-linear in the input size (binomials
 *   are updated incrementally, never recomputed) plus BigInt arithmetic on the
 *   index and the counts, which grows with the size of the answer (for example
 *   `nthCombination(range(4000), 0, 2000)` takes tens of milliseconds, and
 *   `nthPermutation(range(80000), 0)` a few tens).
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
export function nthPermutation<T>(input: Iterable<T>, index: bigint | number, r?: number | null): T[] | undefined {
  let i = toIndex(index);
  if (i === undefined) return undefined;
  if (r !== undefined && r !== null && !validR(r)) return undefined;
  const pool = toPool(input);
  const n = pool.length;
  const size = r === undefined || r === null ? n : r;
  if (size > n) return undefined;
  // Mixed radix: digit j has radix n - j, the last digit varies fastest. The index is in
  // range exactly when nothing is left over after the last digit.
  const digits: number[] = new Array(size);
  for (let j = size - 1; j >= 0; j--) {
    const radix = BigInt(n - j);
    digits[j] = Number(i % radix);
    i /= radix;
  }
  if (i !== 0n) return undefined;
  // Pick the d-th still-unused position with a Fenwick tree: O(log n) per digit.
  const tree = new Int32Array(n + 1);
  for (let k = 1; k <= n; k++) {
    tree[k] += 1;
    const parent = k + (k & -k);
    if (parent <= n) tree[parent] += tree[k];
  }
  let top = 1;
  while (top * 2 <= n) top *= 2;
  const out: T[] = new Array(size);
  for (let j = 0; j < size; j++) {
    let remaining = digits[j] + 1;
    let pos = 0;
    for (let step = top; step > 0; step >>= 1) {
      const next = pos + step;
      if (next <= n && tree[next] < remaining) {
        pos = next;
        remaining -= tree[next];
      }
    }
    // pos is zero-based index of the chosen position (1-based pos + 1)
    out[j] = pool[pos];
    for (let k = pos + 1; k <= n; k += k & -k) tree[k] -= 1;
  }
  return out;
}

/** The item at `index` of `combinations(input, r)`. */
export function nthCombination<T>(input: Iterable<T>, index: bigint | number, r: number): T[] | undefined {
  let i = toIndex(index);
  if (i === undefined || !validR(r)) return undefined;
  const pool = toPool(input);
  const n = pool.length;
  if (r > n) return undefined;
  if (r === 0) return i === 0n ? [] : undefined;
  // `cur` is C(m, k): the number of combinations whose current element is position c,
  // where m = n - 1 - c positions follow it and k = r - 1 - j are still to choose. It is
  // updated in place as c and j advance, so every binomial costs one multiplication.
  let m = n - 1;
  let cur = binom(BigInt(m), BigInt(r - 1));
  if (i >= (cur * BigInt(n)) / BigInt(r)) return undefined;
  const out: T[] = new Array(r);
  let c = 0;
  for (let j = 0; j < r; j++) {
    const k = r - 1 - j;
    if (k === 0) {
      out[j] = pool[c + Number(i)];
      break;
    }
    while (i >= cur) {
      i -= cur;
      cur = m > 0 ? (cur * BigInt(m - k)) / BigInt(m) : 0n; // C(m - 1, k)
      m--;
      c++;
    }
    out[j] = pool[c];
    cur = (cur * BigInt(k)) / BigInt(m); // C(m - 1, k - 1)
    m--;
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
  if (i === undefined || !validR(r) || r > MAX_TUPLE) return undefined; // as the enumerator
  const pool = toPool(input);
  const n = pool.length;
  if (r === 0) return i === 0n ? [] : undefined;
  if (n === 0) return undefined;
  // `cur` is C(M, k): multisets of size k drawn from the n - c positions at or after c,
  // with M = n - c + k - 1, updated in place as c and j advance.
  let M = n + r - 2;
  let cur = binom(BigInt(M), BigInt(r - 1));
  if (i >= (cur * BigInt(M + 1)) / BigInt(r)) return undefined; // C(M + 1, r)
  const out: T[] = new Array(r);
  let c = 0;
  for (let j = 0; j < r; j++) {
    const k = r - 1 - j;
    if (k === 0) {
      out[j] = pool[c + Number(i)];
      break;
    }
    while (i >= cur) {
      i -= cur;
      cur = (cur * BigInt(M - k)) / BigInt(M); // C(M - 1, k)
      M--;
      c++;
    }
    out[j] = pool[c];
    cur = (cur * BigInt(k)) / BigInt(M); // C(M - 1, k - 1)
    M--;
  }
  return out;
}
