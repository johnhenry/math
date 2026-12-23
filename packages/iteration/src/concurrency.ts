/**
 * Bounded-concurrency helpers: mapConcurrentAsync (parallel map over an
 * (a)sync iterable with a concurrency limit) and prefetchAsync (eager
 * read-ahead into a bounded buffer). Both propagate cancellation/early
 * consumer exit upstream via iterator.return().
 */

import { type SignalOptions, throwIfAborted } from "./abort.ts";
import { abortReason, getIterator } from "./internal.ts";

/** Options for `mapConcurrentAsync`. */
export interface MapConcurrentOptions extends SignalOptions {
  /** Maximum number of `fn` invocations in flight at once (required, >= 1). */
  concurrency: number;
  /**
   * true (default): yield results in input order.
   * false: yield results in completion order.
   */
  ordered?: boolean;
}

/**
 * Map `fn` over `iterable` with up to `concurrency` invocations in flight
 * at once. With `ordered: true` (the default) results are yielded in input
 * order; with `ordered: false` they are yielded in completion order.
 *
 * - Backpressure: at most `concurrency` results are held; the source is
 *   only pulled while there is spare in-flight capacity.
 * - Cancellation: an optional `signal` aborts promptly (rejecting with the
 *   signal's reason, an "AbortError" DOMException by default) even while
 *   awaiting a slow `fn` or source; the source iterator is closed via
 *   `return()`.
 * - Early exit / error: breaking out of the loop, or an `fn` rejection,
 *   also closes the source via `return()`.
 * @kind function
 * @name mapConcurrentAsync
 */
export const mapConcurrentAsync = async function* <In, Out>(
  fn: (item: In) => Out | Promise<Out>,
  iterable: AsyncIterable<In> | Iterable<In>,
  { concurrency, ordered = true, signal }: MapConcurrentOptions,
): AsyncGenerator<Out> {
  if (!(concurrency === Infinity || (Number.isInteger(concurrency) && concurrency >= 1))) {
    throw new RangeError("mapConcurrentAsync: concurrency must be >= 1 and an integer (or Infinity)");
  }
  throwIfAborted(signal);
  const it = getIterator(iterable);

  let onAbort: (() => void) | undefined;
  const aborted = signal
    ? new Promise<never>((_, reject) => {
        onAbort = () => reject(abortReason(signal));
        signal.addEventListener("abort", onAbort, { once: true });
      })
    : undefined;
  aborted?.catch(() => {});
  const race = <T>(promise: Promise<T>): Promise<T> => (aborted ? Promise.race([promise, aborted]) : promise);

  let sourceDone = false;
  // A source whose own next() threw is finished: the iterator protocol says not to call return() on it.
  // (An abort that merely beat a pending next() is not a throw, so the source is still closed then.)
  let sourceThrew = false;
  const pull = (): Promise<IteratorResult<In>> => {
    try {
      return Promise.resolve(it.next()).catch((error) => {
        sourceThrew = true;
        throw error;
      });
    } catch (error) {
      sourceThrew = true;
      throw error;
    }
  };
  try {
    if (ordered) {
      const queue: Array<Promise<Out>> = [];
      while (true) {
        while (!sourceDone && queue.length < concurrency) {
          const r = await race(pull());
          if (r.done) {
            sourceDone = true;
            break;
          }
          const task = (async () => fn(r.value))();
          task.catch(() => {}); // handled when shifted; avoid unhandledRejection
          queue.push(task);
        }
        if (queue.length === 0) {
          return;
        }
        yield await race(queue.shift() as Promise<Out>);
      }
    } else {
      type Tagged = [Promise<unknown>, Out];
      const pending = new Set<Promise<Tagged>>();
      const add = (value: In) => {
        let self!: Promise<Tagged>;
        self = (async () => {
          const out = await fn(value);
          return [self, out] as Tagged;
        })();
        self.catch(() => {}); // handled via the race below
        pending.add(self);
      };
      while (true) {
        while (!sourceDone && pending.size < concurrency) {
          const r = await race(pull());
          if (r.done) {
            sourceDone = true;
            break;
          }
          add(r.value);
        }
        if (pending.size === 0) {
          return;
        }
        const [task, out] = await race(Promise.race(pending));
        pending.delete(task as Promise<Tagged>);
        yield out;
      }
    }
  } finally {
    if (signal && onAbort) {
      signal.removeEventListener("abort", onAbort);
    }
    if (!sourceDone && !sourceThrew && it.return) {
      // Close the source on abort, error, or early consumer exit --
      // fire-and-forget so a hung source can't block the rejection.
      Promise.resolve(it.return()).catch(() => {});
    }
  }
};

/**
 * Eagerly pull up to `n` items ahead of the consumer into a bounded
 * buffer, so a slow consumer overlaps with a slow producer. `n <= 0`
 * degenerates to plain iteration. Early consumer exit (or an error)
 * closes the source via `return()`. Any other `n` that is not an integer
 * (`NaN`, `Infinity`, `1.5`, `"2"`, `undefined`) throws a `RangeError` on the
 * first `next()`.
 * @kind function
 * @name prefetchAsync
 */
export const prefetchAsync = async function* <T>(
  n: number,
  iterable: AsyncIterable<T> | Iterable<T>,
): AsyncGenerator<T> {
  if (n <= 0) {
    yield* iterable;
    return;
  }
  if (!Number.isInteger(n)) {
    throw new RangeError("prefetchAsync: n must be an integer");
  }
  const it = getIterator(iterable);
  const buffer: Array<Promise<IteratorResult<T>> | IteratorResult<T>> = [];
  let done = false;
  let sourceThrew = false; // a source whose next() threw is finished: do not call return() on it
  const pull = () => {
    let p: Promise<IteratorResult<T>>;
    try {
      p = Promise.resolve(it.next());
    } catch (error) {
      p = Promise.reject(error);
    }
    p.catch(() => {
      sourceThrew = true; // also keeps the rejection handled until shifted
    });
    buffer.push(p);
  };
  try {
    for (let i = 0; i < n; i++) {
      pull();
    }
    while (true) {
      const r = await (buffer.shift() as Promise<IteratorResult<T>>);
      if (r.done) {
        done = true;
        return;
      }
      pull(); // keep n reads in flight while the consumer works
      yield r.value;
    }
  } finally {
    if (!done && !sourceThrew && it.return) {
      Promise.resolve(it.return()).catch(() => {});
    }
  }
};
