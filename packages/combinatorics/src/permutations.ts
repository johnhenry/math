import { toPool, validR } from "./internal.ts";

/**
 * `r`-length permutations (ordered, without replacement) of `input`, in
 * `itertools.permutations` order: lexicographic by position in the input, so
 * equal values at different positions are treated as distinct.
 *
 * - `r` defaults to the input length (`undefined` and `null` mean that).
 * - An invalid `r` yields NOTHING: anything that is not a `number`, an integer
 *   and `>= 0` (`-1`, `1.5`, `NaN`, `Infinity`, `"2"`, `2n`; `-0` is 0). `r` above `2**32 - 1` (the longest array) is
 *   the same: a practical limit, answered with an empty sequence, not a throw. It never
 *   throws and never loops. This deliberately differs from Python, which raises
 *   for a negative `r`, and from `Combinatorics.binomial(3, 1.5)` in
 *   `@johnhenry/math`, which throws a `RangeError`: an enumerator answers "none"
 *   where a counting function reports a programmer error.
 * - `r` greater than the input length yields nothing; `r = 0` yields one empty tuple.
 * - The input is buffered (drained completely) before the first yield and is not
 *   left open; if its iteration throws, the error propagates and nothing is yielded.
 * - Every tuple is a fresh array. Iterative, no recursion.
 */
export function* permutations<T>(input: Iterable<T>, r?: number | null): Generator<T[]> {
  const pool = toPool(input);
  const n = pool.length;
  const size: unknown = r === undefined || r === null ? n : r;
  if (!validR(size) || size > n) return;
  const indices = Array.from({ length: n }, (_, i) => i);
  const cycles = Array.from({ length: size }, (_, i) => n - i);
  yield pick(pool, indices, size);
  if (n === 0) return;
  while (true) {
    let advanced = false;
    for (let i = size - 1; i >= 0; i--) {
      cycles[i] -= 1;
      if (cycles[i] === 0) {
        // rotate indices[i..] left by one
        const first = indices[i];
        for (let k = i; k < n - 1; k++) indices[k] = indices[k + 1];
        indices[n - 1] = first;
        cycles[i] = n - i;
      } else {
        const j = cycles[i];
        const tmp = indices[i];
        indices[i] = indices[n - j];
        indices[n - j] = tmp;
        yield pick(pool, indices, size);
        advanced = true;
        break;
      }
    }
    if (!advanced) return;
  }
}

function pick<T>(pool: T[], indices: number[], r: number): T[] {
  const out: T[] = new Array(r);
  for (let i = 0; i < r; i++) out[i] = pool[indices[i]];
  return out;
}
