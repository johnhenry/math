import { toIndex } from "./bigint.ts";
import { combinations } from "./combinations.ts";
import { toPool } from "./internal.ts";
import { nthCombination } from "./nth.ts";

/**
 * Every subset of `input`, as fresh arrays, ordered by size and then
 * lexicographically by position (Python's `powerset` recipe: `combinations(s, r)`
 * for `r = 0..n`). `powerSet([1, 2, 3])` is `[], [1], [2], [3], [1,2], [1,3],
 * [2,3], [1,2,3]`. Subsets are of positions, so equal values at different
 * positions are distinct subsets. The input is buffered once, on the first
 * `next()`. Count: {@link powerSetCount}.
 */
export function* powerSet<T>(input: Iterable<T>): Generator<T[]> {
  const pool = toPool(input);
  for (let r = 0; r <= pool.length; r++) yield* combinations(pool, r);
}

/**
 * The subset at `index` of {@link powerSet}, without enumerating. Same index and
 * `undefined` rules as `nthCombination`.
 */
export function nthPowerSet<T>(input: Iterable<T>, index: bigint | number): T[] | undefined {
  let i = toIndex(index);
  if (i === undefined) return undefined;
  const pool = toPool(input);
  const n = BigInt(pool.length);
  // C(n, r + 1) = C(n, r) * (n - r) / (r + 1): one multiplication per size, no recomputation.
  let count = 1n;
  for (let r = 0n; r <= n; r++) {
    if (i < count) return nthCombination(pool, i, Number(r));
    i -= count;
    count = (count * (n - r)) / (r + 1n);
  }
  return undefined;
}
