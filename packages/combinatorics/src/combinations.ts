import { MAX_TUPLE, toPool, validR } from "./internal.ts";

/**
 * `r`-length combinations of `input` without replacement, in input order
 * (`itertools.combinations`): positions are chosen, so equal values at different
 * positions are distinct.
 *
 * - An invalid `r` yields NOTHING: anything that is not a `number`, an integer,
 *   `>= 0` (`-1`, `1.5`, `NaN`, `Infinity`, `undefined`, `"2"`, `2n`; `-0` is 0). `r` above `2**32 - 1` (the longest array) is
 *   the same, answered with an empty sequence, not a throw.
 *   It never throws and never loops. This deliberately differs from Python, which
 *   raises for a negative `r`, and from `Combinatorics.binomial(3, 1.5)` in
 *   `@johnhenry/math`, which throws a `RangeError`: an enumerator answers "none"
 *   where a counting function reports a programmer error.
 * - `r` greater than the input length yields nothing; `r = 0` yields one empty tuple.
 * - The input is buffered (drained completely) before the first yield and is not
 *   left open; if its iteration throws, the error propagates and nothing is yielded.
 * - Every tuple is a fresh array. Iterative, no recursion.
 */
export function* combinations<T>(input: Iterable<T>, r: number): Generator<T[]> {
  const pool = toPool(input);
  const n = pool.length;
  if (!validR(r) || r > n) return;
  const indices = Array.from({ length: r }, (_, i) => i);
  yield indices.map((i) => pool[i]);
  while (true) {
    let i = r - 1;
    while (i >= 0 && indices[i] === i + n - r) i--;
    if (i < 0) return;
    indices[i] += 1;
    for (let j = i + 1; j < r; j++) indices[j] = indices[j - 1] + 1;
    yield indices.map((idx) => pool[idx]);
  }
}

/**
 * `r`-length combinations of `input` WITH replacement, in input order
 * (`itertools.combinations_with_replacement`). The same invalid-`r` rule, buffering,
 * error and fresh-tuple behaviour as {@link combinations}. Unlike `combinations`,
 * `r` may exceed the input length (`combinationsWithReplacement([1, 2], 3)` has 4
 * results); an empty input yields nothing unless `r = 0`. An `r` above `2**24`
 * yields nothing: building a much longer tuple can abort the process.
 */
export function* combinationsWithReplacement<T>(input: Iterable<T>, r: number): Generator<T[]> {
  const pool = toPool(input);
  const n = pool.length;
  if (!validR(r) || r > MAX_TUPLE) return;
  if (n === 0 && r > 0) return;
  const indices: number[] = new Array(r).fill(0);
  yield indices.map((i) => pool[i]);
  while (true) {
    let i = r - 1;
    while (i >= 0 && indices[i] === n - 1) i--;
    if (i < 0) return;
    const value = indices[i] + 1;
    for (let j = i; j < r; j++) indices[j] = value;
    yield indices.map((idx) => pool[idx]);
  }
}
