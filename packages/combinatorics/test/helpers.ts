/** Shared test helpers: bounded reads and eager nested-loop reference implementations. */

/** Take at most `n` items, so a generator that wrongly never ends fails fast instead of hanging. */
export function takeN<T>(iterable: Iterable<T>, n: number): T[] {
  const out: T[] = [];
  if (n <= 0) return out;
  for (const x of iterable) {
    out.push(x);
    if (out.length >= n) break;
  }
  return out;
}

/** Bound used by the argument matrix: more than any valid case there produces, so exceeding it means a hang. */
export const BOUND = 1000;

/** The argument matrix every `r`/`n` parameter is run through. */
export const BAD_ARGS: Array<[string, unknown]> = [
  ["-1", -1],
  ["1.5", 1.5],
  ["NaN", Number.NaN],
  ["Infinity", Number.POSITIVE_INFINITY],
  ["-Infinity", Number.NEGATIVE_INFINITY],
  ['"2"', "2"],
  ["2n", 2n],
  ["null", null],
  ["{}", {}],
];

/** A plain-object one-shot iterable that records pulls and closes. */
export function oneShot<T>(items: T[]): { iterable: Iterable<T>; pulled: () => number; closed: () => number } {
  let i = 0;
  let closed = 0;
  const it: Iterator<T> & Iterable<T> = {
    next() {
      return i < items.length ? { value: items[i++], done: false } : { value: undefined, done: true };
    },
    return() {
      closed++;
      return { value: undefined, done: true };
    },
    [Symbol.iterator]() {
      return it;
    },
  };
  return { iterable: it, pulled: () => i, closed: () => closed };
}

/** Eager reference: Cartesian product by nested recursion, last pool varies fastest. */
export function refProduct<T>(pools: T[][]): T[][] {
  let acc: T[][] = [[]];
  for (const pool of pools) {
    const next: T[][] = [];
    for (const prefix of acc) for (const x of pool) next.push([...prefix, x]);
    acc = next;
  }
  return acc;
}

/** Eager reference: index tuples of length r in lexicographic order, filtered by `ok(prev, next)`. */
function refIndexTuples(n: number, r: number, ok: (prev: number[], next: number) => boolean): number[][] {
  const out: number[][] = [];
  const go = (prefix: number[]) => {
    if (prefix.length === r) {
      out.push(prefix);
      return;
    }
    for (let i = 0; i < n; i++) if (ok(prefix, i)) go([...prefix, i]);
  };
  go([]);
  return out;
}

export function refPermutations<T>(pool: T[], r: number = pool.length): T[][] {
  return refIndexTuples(pool.length, r, (p, i) => !p.includes(i)).map((t) => t.map((i) => pool[i]));
}

export function refCombinations<T>(pool: T[], r: number): T[][] {
  return refIndexTuples(pool.length, r, (p, i) => p.length === 0 || i > p[p.length - 1]).map((t) =>
    t.map((i) => pool[i]),
  );
}

export function refCombinationsWithReplacement<T>(pool: T[], r: number): T[][] {
  return refIndexTuples(pool.length, r, (p, i) => p.length === 0 || i >= p[p.length - 1]).map((t) =>
    t.map((i) => pool[i]),
  );
}

/** Seeded PRNG (mulberry32): deterministic property tests. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A sync iterable (its own iterator) that counts `next()` calls and `return()` calls, and can throw or be finite. */
export function closable(n = Number.POSITIVE_INFINITY, opts: { throwAt?: number } = {}) {
  const state = { pulled: 0, closed: 0, opened: 0 };
  const iterable: Iterable<number> = {
    [Symbol.iterator]() {
      state.opened++;
      let i = 0;
      return {
        next(): IteratorResult<number> {
          state.pulled++;
          if (i === opts.throwAt) throw new Error("boom");
          return i < n ? { value: i++, done: false } : { value: undefined, done: true };
        },
        return(): IteratorResult<number> {
          state.closed++;
          return { value: undefined, done: true };
        },
      };
    },
  };
  return { iterable, state };
}

/** Infinite natural numbers, one-shot generator. */
export function* nat(): Generator<number> {
  for (let i = 0; ; i++) yield i;
}

/**
 * An iterator (and iterable of itself) with an endless supply whose `return()`
 * records the call and throws `new Error(label)` when `failClose` is set.
 */
export function leaky(label: string, opts: { failClose?: boolean; length?: number } = {}) {
  const state = { pulled: 0, closed: 0, opened: 0 };
  let i = 0;
  const length = opts.length ?? Number.POSITIVE_INFINITY;
  const it: Iterator<number> & Iterable<number> = {
    next(): IteratorResult<number> {
      state.pulled++;
      return i < length ? { value: i++, done: false } : { value: undefined, done: true };
    },
    return(): IteratorResult<number> {
      state.closed++;
      if (opts.failClose) throw new Error(label);
      return { value: undefined, done: true };
    },
    [Symbol.iterator]() {
      state.opened++;
      return it;
    },
  };
  return { iterable: it as Iterable<number>, state };
}
