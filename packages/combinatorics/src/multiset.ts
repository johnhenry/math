import { binom } from "./bigint.ts";
import { toPool, validR } from "./internal.ts";

/**
 * Multiset enumeration: equal values collapse. "Equal" is SameValueZero, the
 * comparison of `Map` keys and `Array.prototype.includes`: `NaN` equals `NaN`,
 * `+0` equals `-0`, objects are equal only by identity. It is NOT deep equality
 * (`{a:1}` and another `{a:1}` are different values) and it is not `===` (it
 * treats `NaN` as equal to itself). The yielded value for a class is its first
 * occurrence in the input (so `[0, -0]` yields `0`).
 *
 * Order: lexicographic by the rank of each value's first appearance in the input.
 * Every result is a fresh array. The input is buffered once on the first `next()`.
 * Invalid `r` follows the package rule: nothing is yielded (counts are `0n`).
 */

interface Classes<T> {
  values: T[];
  counts: number[];
  n: number;
}

function classify<T>(pool: T[]): Classes<T> {
  const index = new Map<T, number>();
  const values: T[] = [];
  const counts: number[] = [];
  for (const x of pool) {
    let k = index.get(x);
    if (k === undefined) {
      k = values.length;
      index.set(x, k);
      values.push(x);
      counts.push(0);
    }
    counts[k]++;
  }
  return { values, counts, n: pool.length };
}

/**
 * Distinct `r`-length arrangements of the multiset `input`. `r` defaults to the
 * input length (`undefined`/`null`). `distinctPermutations([1, 1, 2])` yields 3
 * arrangements, where `permutations([1, 1, 2])` yields 6 positional ones.
 * `r` greater than the input length yields nothing.
 */
export function* distinctPermutations<T>(input: Iterable<T>, r?: number): Generator<T[]> {
  const { values, counts, n } = classify(toPool(input));
  const size: unknown = r === undefined || r === null ? n : r;
  if (!validR(size) || size > n) return;
  if (size === 0) {
    yield [];
    return;
  }
  const m = values.length;
  const left = counts.slice();
  const cur: number[] = new Array(size).fill(-1);
  let depth = 0;
  while (depth >= 0) {
    if (cur[depth] >= 0) left[cur[depth]]++;
    let c = cur[depth] + 1;
    while (c < m && left[c] === 0) c++;
    if (c >= m) {
      cur[depth] = -1;
      depth--;
      continue;
    }
    cur[depth] = c;
    left[c]--;
    if (depth === size - 1) yield cur.map((k) => values[k]);
    else depth++;
  }
}

/**
 * Distinct `r`-length sub-multisets of `input`, each as a non-decreasing run of
 * value ranks (`distinctCombinations([1, 1, 2], 2)` is `[1,1], [1,2]`). `r` is
 * required. `r` greater than the input length yields nothing.
 */
export function* distinctCombinations<T>(input: Iterable<T>, r: number): Generator<T[]> {
  const { values, counts, n } = classify(toPool(input));
  if (!validR(r) || r > n) return;
  if (r === 0) {
    yield [];
    return;
  }
  const m = values.length;
  const left = counts.slice();
  const cur: number[] = new Array(r).fill(-1);
  let depth = 0;
  while (depth >= 0) {
    if (cur[depth] >= 0) left[cur[depth]]++;
    // may repeat the previous value (while copies remain) or move to a later one
    let c = cur[depth] >= 0 ? cur[depth] + 1 : depth > 0 ? cur[depth - 1] : 0;
    while (c < m && left[c] === 0) c++;
    if (c >= m) {
      cur[depth] = -1;
      depth--;
      continue;
    }
    cur[depth] = c;
    left[c]--;
    if (depth === r - 1) yield cur.map((k) => values[k]);
    else depth++;
  }
}

/** Number of items {@link distinctPermutations} yields, exact (multinomial for the default `r`). `0n` for an invalid `r`. */
export function distinctPermutationsCount<T>(input: Iterable<T>, r?: number): bigint {
  const { counts, n } = classify(toPool(input));
  const size: unknown = r === undefined || r === null ? n : r;
  if (!validR(size) || size > n) return 0n;
  // f[j]: arrangements of length j from the classes seen so far.
  let f: bigint[] = new Array(size + 1).fill(0n);
  f[0] = 1n;
  for (const c of counts) {
    const g: bigint[] = new Array(size + 1).fill(0n);
    for (let j = 0; j <= size; j++) {
      let sum = 0n;
      for (let k = 0; k <= Math.min(c, j); k++) sum += binom(BigInt(j), BigInt(k)) * f[j - k];
      g[j] = sum;
    }
    f = g;
  }
  return f[size];
}

/** Number of items {@link distinctCombinations} yields, exact. `0n` for an invalid `r`. */
export function distinctCombinationsCount<T>(input: Iterable<T>, r: number): bigint {
  const { counts, n } = classify(toPool(input));
  if (!validR(r) || r > n) return 0n;
  let f: bigint[] = new Array(r + 1).fill(0n);
  f[0] = 1n;
  for (const c of counts) {
    const g: bigint[] = new Array(r + 1).fill(0n);
    for (let j = 0; j <= r; j++) {
      let sum = 0n;
      for (let k = 0; k <= Math.min(c, j); k++) sum += f[j - k];
      g[j] = sum;
    }
    f = g;
  }
  return f[r];
}
