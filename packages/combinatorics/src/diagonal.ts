/**
 * One input of the diagonal product: an iterator plus a sliding window of the
 * values still reachable. Several positions that received the same iterator
 * object share one `Source` (tee semantics).
 */
class Source {
  readonly it: Iterator<unknown>;
  buf: unknown[] = [];
  /** Absolute index of `buf[0]`. */
  base = 0;
  done = false;
  /** Total length once known, else Infinity. */
  len = Number.POSITIVE_INFINITY;
  /** Lowest index any position of this source can still need (scratch, recomputed per shell). */
  lo = Number.POSITIVE_INFINITY;

  constructor(it: Iterator<unknown>) {
    this.it = it;
  }

  /** Is there an element at absolute index `i`? Pulls from the iterator as needed. */
  has(i: number): boolean {
    while (this.base + this.buf.length <= i && !this.done) {
      let r: IteratorResult<unknown>;
      try {
        r = this.it.next();
      } catch (e) {
        this.done = true; // a source that threw is finished and is never closed
        throw e;
      }
      if (r.done) {
        this.done = true;
        this.len = this.base + this.buf.length;
      } else {
        this.buf.push(r.value);
      }
    }
    return i < this.base + this.buf.length;
  }

  get(i: number): unknown {
    return this.buf[i - this.base];
  }

  /** Drop everything below absolute index `i`, in batches so the cost stays amortised O(1) per value. */
  evictBelow(i: number): void {
    const k = i - this.base;
    if (k >= 64 && k >= this.buf.length >> 1) {
      this.buf.splice(0, k);
      this.base = i;
    }
  }

  /** `return()` the iterator unless it already finished or threw. Errors from `return()` are swallowed. */
  close(): void {
    if (this.done) return;
    this.done = true;
    try {
      this.it.return?.();
    } catch {
      // cleanup must not mask the original outcome
    }
  }
}

/**
 * Fair Cartesian product: enumerates tuples by increasing index sum
 * ("shells": `[0,0]`, then `[0,1]` and `[1,0]`, then `[0,2]`, `[1,1]`, `[2,0]`, ...),
 * so it works with infinite inputs, where {@link product} would never return.
 *
 * **Guarantee.** A tuple whose indices sum to `s` is yielded no later than position
 * `C(s + n, n) - 1` (zero-based), where `n` is the number of inputs. So each tuple
 * is reached after a bounded, input-independent number of others. Shells are
 * yielded in order of `s`. **Order within a shell is not part of the contract.**
 *
 * - **Lazy.** Nothing runs until the first `next()`. Inputs are pulled only as
 *   far as the current shell needs.
 * - **Zero inputs** yield one empty tuple. **Any empty input** yields nothing and
 *   terminates even beside infinite inputs, but only after emptiness is confirmed:
 *   the first element of each distinct input is pulled, left to right, stopping at
 *   the first empty one.
 * - **Identity sharing.** Inputs are keyed by their iterator object
 *   (`input[Symbol.iterator]()`). The same generator or iterator in several
 *   positions shares one cache, so `diagonalProduct(g, g)` is the product of the
 *   sequence `g` yields with itself. Arrays and other re-iterables give an
 *   independent iterator per position.
 * - **Cache.** Only values that can still be reached are kept (a sliding window per
 *   input). With `n` infinite inputs, after `N` tuples each holds about
 *   `(n! * N)^(1/n)` values (`sqrt(2N)` for `n = 2`). A finite sibling keeps the
 *   cache of an infinite input tiny (about the size of that sibling).
 * - **Cleanup.** On early exit (`return()`, `break`) or error, every source still
 *   open is closed exactly once. A source whose own `next()` threw, and one that
 *   finished, is not closed. If a later `[Symbol.iterator]()` call throws, the
 *   ones already opened are closed.
 * - A non-iterable input throws a `TypeError` from the first `next()` (like
 *   {@link product}, nothing runs at call time).
 * - Iterative; recursion depth never depends on the data.
 */
export function* diagonalProduct<T extends unknown[]>(...inputs: { [K in keyof T]: Iterable<T[K]> }): Generator<T> {
  const byIterator = new Map<Iterator<unknown>, Source>();
  const unique: Source[] = [];
  const dims: Source[] = [];
  try {
    for (const input of inputs as ReadonlyArray<Iterable<unknown>>) {
      // inside the try: if a later [Symbol.iterator]() throws, the earlier ones are closed
      if (input == null || typeof input[Symbol.iterator] !== "function") {
        throw new TypeError("diagonalProduct: every input must be iterable");
      }
      const it = input[Symbol.iterator]();
      let source = byIterator.get(it);
      if (source === undefined) {
        source = new Source(it);
        byIterator.set(it, source);
        unique.push(source);
      }
      dims.push(source);
    }
    const n = dims.length;
    if (n === 0) {
      yield [] as unknown as T;
      return;
    }
    for (const d of dims) if (!d.has(0)) return; // any empty input means an empty product

    const idx: number[] = new Array(n).fill(0);
    // suffixMax[k] = sum of the max indices of dims k..n-1 (Infinity if any is unknown)
    const suffixMax: number[] = new Array(n + 1).fill(0);
    const start = (k: number, rem: number): number =>
      Math.max(0, suffixMax[k + 1] === Number.POSITIVE_INFINITY ? 0 : rem - suffixMax[k + 1]);

    for (let s = 0; ; s++) {
      suffixMax[n] = 0;
      for (let k = n - 1; k >= 0; k--) suffixMax[k] = suffixMax[k + 1] + (dims[k].len - 1);
      if (suffixMax[0] !== Number.POSITIVE_INFINITY && s > suffixMax[0]) return;
      // Window: input k can never again need an index below s - (sum of the others' max indices).
      for (const u of unique) u.lo = Number.POSITIVE_INFINITY;
      for (let k = 0; k < n; k++) {
        let others = 0;
        for (let d = 0; d < n; d++) if (d !== k) others += dims[d].len - 1;
        const lo = others === Number.POSITIVE_INFINITY ? 0 : Math.max(0, s - others);
        if (lo < dims[k].lo) dims[k].lo = lo;
      }
      for (const u of unique) if (u.lo !== Number.POSITIVE_INFINITY && u.lo > 0) u.evictBelow(u.lo);

      let any = false;
      // Iterative odometer over the compositions of s; idx[n-1] is the remainder.
      let k = 0;
      let rem = s;
      idx[0] = start(0, s);
      while (true) {
        if (k === n - 1) {
          if (dims[k].has(rem)) {
            idx[k] = rem;
            any = true;
            const out: unknown[] = new Array(n);
            for (let d = 0; d < n; d++) out[d] = dims[d].get(idx[d]);
            yield out as T;
          }
          k--;
          if (k < 0) break;
          rem += idx[k];
          idx[k]++;
          continue;
        }
        if (idx[k] > rem || !dims[k].has(idx[k])) {
          k--;
          if (k < 0) break;
          rem += idx[k];
          idx[k]++;
          continue;
        }
        rem -= idx[k];
        k++;
        if (k < n - 1) idx[k] = start(k, rem);
      }
      if (!any) {
        for (const d of dims) d.has(s);
        if (dims.every((d) => d.done)) return;
      }
    }
  } finally {
    for (const u of unique) u.close();
  }
}
