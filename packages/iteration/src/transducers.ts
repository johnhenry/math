/**
 * Functions that return transducers
 * @kind namespace
 * @name transducerReturners
 * @see transduceSync
 * @see transduceAsync
 */

import { HALT, HALT_AFTER, type ReducerStep, type Transducer } from "./iterator-tools.ts";

/**
 * Give a stateless transducer's step the inner step's `.complete`, so the
 * end-of-source flush cascades through it to a stateful transducer further
 * down the pipeline (e.g. the trailing partial group in
 * `transduceSync(map(f), group(2))`). A stateless step has nothing of its
 * own to flush, so it forwards the inner `.complete` unchanged. Without
 * this, `reduceSync`/`reduceAsync`/`transducePush` only ever saw the
 * outermost step, which had no `.complete`, and the flush was lost.
 * @ignore
 */
const forwardComplete = <In>(
  next: Pick<ReducerStep<never>, "complete" | "held" | "drop" | typeof HALT_AFTER>,
  step: ReducerStep<In>,
): ReducerStep<In> => {
  if (next.complete) step.complete = next.complete;
  if (next.held) step.held = next.held;
  if (next.drop) step.drop = next.drop;
  if (next[HALT_AFTER]) step[HALT_AFTER] = true;
  return step;
};

/**
 * Give a stateful step `held`/`drop` over its own state, then the inner
 * step's, so the hooks cascade the way `.complete` does. `own` lists the
 * step's held items; `ownDrop` lets go of the ones `predicate` matches and
 * returns how many.
 * @ignore
 */
const holding = <In>(
  next: Pick<ReducerStep<never>, "held" | "drop" | typeof HALT_AFTER>,
  step: ReducerStep<In>,
  own: () => unknown[],
  ownDrop: (predicate: (held: unknown) => boolean) => number,
): ReducerStep<In> => {
  step.held = () => [...own(), ...(next.held ? next.held() : [])];
  step.drop = (predicate) => ownDrop(predicate) + (next.drop ? next.drop(predicate) : 0);
  if (next[HALT_AFTER]) step[HALT_AFTER] = true;
  return step;
};

/**
 * Throw a RangeError unless `value` is a number usable as a size: an integer
 * `>= min` (Infinity allowed only when `allowInfinity`).
 * @ignore
 */
const checkSize = (name: string, value: unknown, min: number, allowInfinity: boolean): void => {
  if (typeof value === "number" && value >= min && (Number.isInteger(value) || (allowInfinity && value === Infinity)))
    return;
  throw new RangeError(
    `${name}: expected an integer >= ${min}${allowInfinity ? " (or Infinity)" : ""}, got ${String(value)}`,
  );
};

/** Remove, in place, the items of `list` that `predicate` matches; returns how many. */
const dropFrom = (list: unknown[], predicate: (held: unknown) => boolean): number => {
  let kept = 0;
  let dropped = 0;
  for (const item of list) {
    if (predicate(item)) dropped++;
    else list[kept++] = item;
  }
  list.length = kept;
  return dropped;
};

/**
 * Create a transducer that maps values
 * @kind function
 * @name map
 * @param transform transformation function applied to each item
 * @returns transducer
 */
export const map =
  <In, Out>(transform: (item: In) => Out): Transducer<In, Out> =>
  (conjoin) =>
    forwardComplete(conjoin, (init, item) => conjoin(init, transform(item)));

/**
 * Create a transducer that filters values
 * @kind function
 * @name filter
 * @param predicate boolean function to determine if an item is emitted
 * @returns transducer
 */
export const filter =
  <In>(predicate: (item: In) => boolean): Transducer<In, In> =>
  (conjoin) =>
    forwardComplete(conjoin, (init, item) => (predicate(item) ? conjoin(init, item) : init));

/**
 * Create a transducer that passes on the first `limit` values and then
 * stops. It stops right after emitting its last item (the source is not
 * pulled again); `take(0)` pulls nothing. Throws a `RangeError` for a
 * `limit` that is not a non-negative integer (or Infinity).
 * @kind function
 * @name take
 * @param limit maximum total items to emit
 * @returns transducer
 */
export const take = <In>(limit: number): Transducer<In, In> => {
  checkSize("take", limit, 0, true);
  return (conjoin) => {
    let amount = 0;
    const step: ReducerStep<In> = (init, item) => {
      if (amount >= limit) return HALT;
      amount++;
      const out = conjoin(init, item);
      if (out !== HALT && amount === limit) (out as unknown[] & { [HALT_AFTER]?: true })[HALT_AFTER] = true;
      return out;
    };
    forwardComplete(conjoin, step);
    if (limit === 0) step[HALT_AFTER] = true;
    return step;
  };
};

/**
 * Create a transducer that drops the first N values
 * before begining to yield
 * @kind function
 * @name drop
 * @param limit number of leading items to drop
 * @returns transducer
 * @see reject
 */
export const drop = <In>(limit: number): Transducer<In, In> => {
  checkSize("drop", limit, 0, true);
  return (conjoin) => {
    let amount = 0;
    return forwardComplete(conjoin, (init, item) => {
      const pass = amount >= limit;
      amount++;
      return pass ? conjoin(init, item) : init;
    });
  };
};

/**
 * Create a transducer that rejects values matching a predicate.
 * The complement of `filter`.
 * @kind function
 * @name reject
 * @param predicate boolean function; matching items are dropped
 * @returns transducer
 * @see filter
 * @see drop
 */
export const reject =
  <In>(predicate: (item: In) => boolean): Transducer<In, In> =>
  (conjoin) =>
    forwardComplete(conjoin, (init, item) => (predicate(item) ? init : conjoin(init, item)));

/**
 * Create a transducer that groups items by quantity before emitting.
 * Note: this currently returns arrays -- would sets make more sense?
 * Any trailing items that don't fill a complete group are flushed as a
 * final, shorter group when the source iterator completes (see the
 * `.complete` transducer protocol in transduce.ts/iterator-tools.ts).
 * @kind function
 * @name group
 * @param limit size of group
 * @returns transducer
 */
export const group = <In>(limit: number): Transducer<In, In[]> => {
  checkSize("group", limit, 1, false);
  return (conjoin) => {
    const partition: In[] = [];
    const step: ReducerStep<In> = (init, item) => {
      partition.push(item);
      if (partition.length === limit) {
        return conjoin(init, partition.splice(0, limit));
      }
      return init;
    };
    step.complete = (init) => {
      const out = partition.length > 0 ? conjoin(init, partition.splice(0)) : init;
      const buffer = out === HALT ? init : out;
      return conjoin.complete ? conjoin.complete(buffer) : buffer;
    };
    return holding(
      conjoin,
      step,
      () => [...partition],
      (predicate) => dropFrom(partition, predicate),
    );
  };
};

/**
 * Create a transducer that accumulates items into a result and emits them
 * Similar to #Array.reduce
 * @kind function
 * @name accumulate
 * @param func accumulation function
 * @param initial initial accumulation value
 * @returns transducer
 */
export const accumulate =
  <In, Acc = In>(
    func: (accumulated: Acc, item: In) => Acc = (a, b) =>
      ((a as unknown as number) + (b as unknown as number)) as unknown as Acc,
    initial: Acc = 0 as unknown as Acc,
  ): Transducer<In, Acc> =>
  (conjoin) => {
    // Fresh per (conjoin) invocation -- i.e. per transduce run, matching
    // every other stateful transducer in this file (take's `amount`,
    // group's `partition`, etc). Mutating the outer `initial` parameter
    // directly here would carry accumulated state over into the *next*
    // transduce run that reuses this same accumulate(...) instance.
    let accumulated = initial;
    let has = false;
    return holding(
      conjoin,
      forwardComplete(conjoin, (init, item) => {
        accumulated = func(accumulated, item);
        has = true;
        return conjoin(init, accumulated);
      }),
      () => (has ? [accumulated] : []),
      (predicate) => {
        if (!has || !predicate(accumulated)) return 0;
        accumulated = initial;
        has = false;
        return 1;
      },
    );
  };

/**
 * Create a transducer that skips consecutive duplicate items (by key).
 * Mirrors the `unique_justseen` recipe documented in Python's itertools
 * docs -- the transducer-pipeline, adjacent-only counterpart to
 * itertools.ts's global, unbounded-memory uniqueSync/uniqueAsync.
 * @kind function
 * @name dedupe
 * @param keyFn maps an item to the key duplicates are compared by
 * @returns transducer
 * @see uniqueSync
 */
export const dedupe =
  <In>(keyFn: (item: In) => unknown = (x) => x): Transducer<In, In> =>
  (conjoin) => {
    let hasLast = false;
    let lastKey: unknown;
    // The item lastKey was derived from, kept so drop() can test it too: a
    // derived key (an object built from the item) may hold the item alive.
    let lastItem: In | undefined;
    return holding(
      conjoin,
      forwardComplete(conjoin, (init, item) => {
        const key = keyFn(item);
        if (hasLast && Object.is(key, lastKey)) {
          return init;
        }
        hasLast = true;
        lastKey = key;
        lastItem = item;
        return conjoin(init, item);
      }),
      () => (hasLast ? (Object.is(lastItem, lastKey) ? [lastKey] : [lastItem, lastKey]) : []),
      (predicate) => {
        if (!hasLast) return 0;
        const sameValue = Object.is(lastItem, lastKey);
        if (!predicate(lastItem) && (sameValue || !predicate(lastKey))) return 0;
        hasLast = false;
        lastKey = undefined;
        lastItem = undefined;
        return 1;
      },
    );
  };

/**
 * Create a transducer that inserts `separator` between consecutive
 * emitted items -- not before the first item, and not after the last.
 * @kind function
 * @name interpose
 * @param separator value inserted between items
 * @returns transducer
 */
export const interpose =
  <In, Sep = In>(separator: Sep): Transducer<In, In | Sep> =>
  (conjoin) => {
    let started = false;
    return forwardComplete(conjoin, (init, item) => {
      if (started) {
        const out = conjoin(init, separator);
        if (out === HALT) {
          return HALT;
        }
        init = out;
        // The separator was the last item wanted (take(n) downstream): keep it, drop the item.
        if ((init as unknown[] & { [HALT_AFTER]?: true })[HALT_AFTER]) return init;
      }
      started = true;
      return conjoin(init, item);
    });
  };

/**
 * Create a transducer that groups consecutive items sharing a key into
 * arrays, emitting each completed group as soon as the key changes.
 * The transducer-pipeline counterpart to groupBySync/groupByAsync
 * (itertools.ts); distinct from `group`, above, which chunks by a fixed
 * size rather than by a shared key. Any trailing group is flushed when the
 * source iterator completes, following the same `.complete` protocol as
 * `group`.
 * @kind function
 * @name partitionBy
 * @param keyFn maps an item to the key runs are grouped by
 * @returns transducer
 * @see groupBySync
 * @see group
 */
export const partitionBy =
  <In>(keyFn: (item: In) => unknown = (x) => x): Transducer<In, In[]> =>
  (conjoin) => {
    let hasCurrent = false;
    let currentKey: unknown;
    let bucket: In[] = [];
    const step: ReducerStep<In> = (init, item) => {
      const key = keyFn(item);
      if (!hasCurrent) {
        hasCurrent = true;
        currentKey = key;
        bucket = [item];
        return init;
      }
      if (Object.is(key, currentKey)) {
        bucket.push(item);
        return init;
      }
      const out = conjoin(init, bucket);
      currentKey = key;
      bucket = [item];
      return out;
    };
    step.complete = (init) => {
      const out = bucket.length > 0 ? conjoin(init, bucket) : init;
      const buffer = out === HALT ? init : out;
      return conjoin.complete ? conjoin.complete(buffer) : buffer;
    };
    return holding(
      conjoin,
      step,
      () => (hasCurrent ? [...bucket] : []),
      (predicate) => {
        const dropped = dropFrom(bucket, predicate);
        if (hasCurrent && bucket.length === 0) {
          // A run with nothing left isn't open: the next item starts a fresh
          // one, and complete() has no empty run to flush.
          hasCurrent = false;
          currentKey = undefined;
        } else if (dropped > 0) {
          // The key may have been derived from a dropped item: re-derive it
          // from the run's last survivor so nothing references what was dropped.
          currentKey = keyFn(bucket[bucket.length - 1] as In);
        }
        return dropped;
      },
    );
  };

/**
 * Create a transducer that calls `fn(item)` for its side effect and passes
 * the item through unchanged. RxJS-style, for debugging/instrumenting a
 * pipeline without altering its values.
 * @kind function
 * @name tap
 * @param fn called with each item, for side effects
 * @returns transducer
 */
export const tap =
  <In>(fn: (item: In) => unknown): Transducer<In, In> =>
  (conjoin) =>
    forwardComplete(conjoin, (init, item) => {
      fn(item);
      return conjoin(init, item);
    });

/**
 * Create a transducer that passes items on while `predicate` holds and stops
 * at the first item that fails it. The failing item is not emitted, and the
 * source is closed without being read again. Items emitted earlier by the
 * same step (a `flatMap` upstream) are kept. The transducer counterpart to
 * `takeWhileSync`/`takeWhileAsync`.
 * @kind function
 * @name takeWhile
 * @param predicate boolean function; the first item for which it is false ends the stream
 * @returns transducer
 * @see dropWhile
 * @see take
 */
export const takeWhile =
  <In>(predicate: (item: In) => boolean): Transducer<In, In> =>
  (conjoin) => {
    // Remembered, like take's count: an upstream `.complete` flush (partitionBy, group) or a
    // step that dropped the mark can call this step again after it has stopped.
    let done = false;
    return forwardComplete(conjoin, (init, item) => {
      if (done) return HALT;
      if (predicate(item)) return conjoin(init, item);
      done = true;
      // Emit what the buffer holds, then stop (HALT would discard it).
      (init as unknown[] & { [HALT_AFTER]?: true })[HALT_AFTER] = true;
      return init;
    });
  };

/**
 * Create a transducer that drops items while `predicate` holds and passes
 * everything from the first item that fails it onward (the predicate is not
 * called again after that). The transducer counterpart to
 * `dropWhileSync`/`dropWhileAsync`.
 * @kind function
 * @name dropWhile
 * @param predicate boolean function; items are dropped while it is true
 * @returns transducer
 * @see takeWhile
 * @see drop
 */
export const dropWhile = <In>(predicate: (item: In) => boolean): Transducer<In, In> => {
  return (conjoin) => {
    let dropping = true;
    return forwardComplete(conjoin, (init, item) => {
      if (dropping && predicate(item)) return init;
      dropping = false;
      return conjoin(init, item);
    });
  };
};

/**
 * Create a transducer that maps each item to an iterable and emits every
 * element of it, in order. Output size is unbounded and linear: elements go
 * straight onto the emission buffer. If a later step stops early (`take(n)`
 * downstream), the rest of the iterable is not read and it is closed. `fn`
 * must return a synchronous iterable (an array, Set, string, generator);
 * anything else throws a `TypeError`.
 * @kind function
 * @name flatMap
 * @param fn maps an item to an iterable of items to emit
 * @returns transducer
 * @see cat
 */
export const flatMap =
  <In, Out>(fn: (item: In) => Iterable<Out>): Transducer<In, Out> =>
  (conjoin) =>
    forwardComplete(conjoin, (init, item) => {
      for (const element of fn(item)) {
        const out = conjoin(init, element);
        if (out === HALT) return HALT;
        init = out;
        // A later step wants nothing more: keep the mark, stop reading (the break closes the iterable).
        if ((init as unknown[] & { [HALT_AFTER]?: true })[HALT_AFTER]) break;
      }
      return init;
    });

/**
 * A transducer that flattens one level: each item must be an iterable, and
 * its elements are emitted in order. `flatMap` with the identity function.
 * It is a transducer itself, not a function that returns one: write
 * `transduceSync(cat)`, not `transduceSync(cat())`.
 * @kind constant
 * @name cat
 * @see flatMap
 */
export const cat: Transducer<Iterable<unknown>, unknown> = flatMap((item: Iterable<unknown>) => item);

/**
 * Create a transducer that emits sliding windows of `size` consecutive
 * items, as arrays, once full: nothing is emitted for fewer than `size`
 * items (there is no trailing partial window), and each emission is a fresh
 * array that the caller may keep or change. After the first window, a new
 * one is emitted every `every` items (`every = 1`: fully overlapping;
 * `every = size`: the same as `group` without the partial tail; larger than
 * `size`: items between windows are skipped). Holds up to `size` items;
 * `held()`/`drop()` see them. Throws a `RangeError` at creation unless both
 * arguments are integers `>= 1`.
 * @kind function
 * @name window
 * @param size items per window
 * @param every how many new items between emissions (default 1)
 * @returns transducer
 * @see group
 */
export const window = <In>(size: number, every = 1): Transducer<In, In[]> => {
  checkSize("window", size, 1, false);
  checkSize("window every", every, 1, false);
  return (conjoin) => {
    const items: In[] = [];
    // Items still needed before the next emission.
    let pending = size;
    const step: ReducerStep<In> = (init, item) => {
      items.push(item);
      if (items.length > size) items.shift();
      if (pending > 0) pending--;
      if (pending === 0 && items.length === size) {
        pending = every;
        return conjoin(init, items.slice());
      }
      return init;
    };
    return holding(
      conjoin,
      forwardComplete(conjoin, step),
      () => [...items],
      (predicate) => dropFrom(items, predicate),
    );
  };
};

/**
 * Create a transducer that emits each item the first time its key is seen,
 * anywhere in the stream (the global counterpart of the consecutive-only
 * `dedupe`). Keys are compared with a `Set` (SameValueZero: `NaN` equals
 * `NaN`), and every distinct key is remembered for the whole run, so memory
 * grows with the number of distinct keys: do not use it on an unbounded
 * stream of unique keys. `held()` lists the keys and `drop()` forgets the
 * ones its predicate matches (an equal item then passes again).
 * @kind function
 * @name distinct
 * @param keyFn maps an item to the key duplicates are compared by
 * @returns transducer
 * @see dedupe
 * @see uniqueSync
 */
export const distinct =
  <In>(keyFn: (item: In) => unknown = (x) => x): Transducer<In, In> =>
  (conjoin) => {
    const seen = new Set<unknown>();
    return holding(
      conjoin,
      forwardComplete(conjoin, (init, item) => {
        const key = keyFn(item);
        if (seen.has(key)) return init;
        seen.add(key);
        return conjoin(init, item);
      }),
      () => [...seen],
      (predicate) => {
        let dropped = 0;
        for (const key of [...seen]) {
          if (predicate(key)) {
            seen.delete(key);
            dropped++;
          }
        }
        return dropped;
      },
    );
  };

/**
 * Create a transducer that emits `[index, item]` pairs, counting from
 * `start` (default 0). Throws a `RangeError` at creation unless `start` is
 * an integer. The transducer counterpart to `enumerateSync`/`enumerateAsync`.
 * @kind function
 * @name enumerate
 * @param start index of the first item
 * @returns transducer
 */
export const enumerate = <In>(start = 0): Transducer<In, [number, In]> => {
  if (!Number.isInteger(start)) throw new RangeError(`enumerate: expected an integer start, got ${String(start)}`);
  return (conjoin) => {
    let index = start;
    return forwardComplete(conjoin, (init, item) => conjoin(init, [index++, item]));
  };
};

/**
 * Create a transducer that folds items into a running value and emits the
 * value after every item: `scan(f, 0)` over `[1, 2, 3]` with addition emits
 * `1, 3, 6`. The seed itself is **not** emitted, and the output has exactly
 * as many items as the input. Rust's `Iterator::scan` and Python's
 * `itertools.accumulate(xs, f, initial=0)` differ here: the latter emits the
 * seed first (`0, 1, 3, 6`); to get that, put the seed in front of the
 * source. This is `accumulate(fn, init)` with both arguments required (it has
 * defaults for summing from 0); the state is fresh for each run. Throws a
 * `TypeError` at creation if `fn` is not a function.
 * @kind function
 * @name scan
 * @param fn combines the running value and an item into the next running value
 * @param init the running value before the first item (not emitted)
 * @returns transducer
 * @see accumulate
 */
export const scan = <In, Acc>(fn: (accumulated: Acc, item: In) => Acc, init: Acc): Transducer<In, Acc> => {
  if (typeof fn !== "function") throw new TypeError("scan: expected a function as the first argument");
  return accumulate(fn, init);
};
