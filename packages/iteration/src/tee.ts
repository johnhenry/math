const DONE = Symbol("DONE");

/**
 * Optional bound on how far branches may drift apart. Without it (the
 * default), a branch that falls behind buffers without limit.
 */
export interface TeeOptions {
  /** Most items a branch may hold unread (an integer >= 1). */
  limit: number;
  /**
   * What happens when a branch pulls a new item while another branch
   * already holds `limit` unread items:
   * - `"wait"` (teeAsync only): the pulling branch waits until the slowest
   *   open branch reads (true backpressure); closed branches are ignored;
   * - `"drop-oldest"`: the item is delivered and that branch's oldest
   *   unread item is discarded, so each branch keeps its newest `limit`;
   * - `"error"`: the pull throws a RangeError instead.
   */
  overflow?: "wait" | "drop-oldest" | "error";
}

/** teeSync cannot block, so it supports every overflow mode except "wait". */
export interface TeeSyncOptions extends TeeOptions {
  overflow?: "drop-oldest" | "error";
}

const validate = (name: string, options: TeeOptions, allowWait: boolean): Required<TeeOptions> => {
  const { limit, overflow = allowWait ? "wait" : "error" } = options;
  if (!(limit === Infinity || (Number.isInteger(limit) && limit >= 1))) {
    throw new RangeError(`${name}: limit must be an integer >= 1`);
  }
  if (overflow === "wait" && !allowWait) {
    throw new TypeError(`${name}: overflow "wait" needs to block, which only teeAsync can do`);
  }
  if (overflow !== "wait" && overflow !== "drop-oldest" && overflow !== "error") {
    throw new TypeError(`${name}: unknown overflow mode ${String(overflow)}`);
  }
  return { limit, overflow };
};

/** `num` is required and must be an integer >= 1 (a tee with no branch has nowhere to put an item). */
const checkBranches = (name: string, num: unknown): void => {
  if (typeof num === "number" && Number.isInteger(num) && num >= 1) return;
  if (num === undefined) throw new RangeError(`${name}: num is required: an integer >= 1`);
  throw new RangeError(
    `${name}: num must be an integer >= 1, got ${typeof num === "bigint" ? `${num}n` : typeof num === "string" ? JSON.stringify(num) : String(num)}`,
  );
};

const overflowError = (name: string, limit: number): RangeError =>
  new RangeError(`${name}: a branch already holds ${limit} unread items (overflow: "error")`);

/**
 * Reference counting for the shared source: it is closed once, when the last
 * open branch closes, and never when it ended or threw by itself.
 * @ignore
 */
const refCount = (num: number, closeSource: () => unknown) => {
  const open: boolean[] = new Array(num).fill(true);
  let remaining = num;
  let finished = false;
  return {
    open,
    /** The source ended or threw: it must not be closed any more. */
    finish: () => {
      finished = true;
    },
    /** Close branch i (idempotent); returns the source's return() result when this was the last one. */
    close: (i: number, release: () => void): unknown => {
      if (!open[i]) return undefined;
      open[i] = false;
      release();
      remaining--;
      if (remaining === 0 && !finished) {
        finished = true;
        return closeSource();
      }
      return undefined;
    },
  };
};

/**
 * Close a branch even before its first next() (whose generator body, and
 * finally block, never runs). `onClose` may return a promise to wait for.
 */
const trackClose = <G extends Generator<unknown> | AsyncGenerator<unknown>>(gen: G, onClose: () => unknown): G => {
  // throw() before the first next() ends the generator without running its finally block, so it
  // needs the same close tracking as return().
  for (const method of ["return", "throw"] as const) {
    const original = gen[method].bind(gen) as (value?: unknown) => unknown;
    (gen as unknown as Record<string, (value?: unknown) => unknown>)[method] = (value?: unknown) => {
      const closing = onClose();
      return closing instanceof Promise ? closing.then(() => original(value)) : original(value);
    };
  }
  return gen;
};

/** teeAsync accepts sync iterables too; values are awaited like `for await` does. */
const asyncSource = <T>(iterable: AsyncIterable<T> | Iterable<T>): AsyncIterator<T> => {
  if (Symbol.asyncIterator in Object(iterable)) return (iterable as AsyncIterable<T>)[Symbol.asyncIterator]();
  const it = (iterable as Iterable<T>)[Symbol.iterator]();
  return {
    next: async () => {
      const x = it.next();
      return x.done ? x : { done: false, value: await x.value };
    },
    return: it.return ? async (value?: unknown) => it.return!(value) as IteratorResult<T> : undefined,
  } as AsyncIterator<T>;
};

/**
 * Create a function that tees a synchronous iterable onto `num` independent iterators.
 *
 * Closing one branch (`return()`, or a `break` out of a loop) does not close
 * the shared source. The source is closed once, when every branch has closed
 * (a branch that ran to the end counts as closed), unless it already ended or
 * threw by itself. A closed branch stops buffering items.
 *
 * @param num number of iterators to create (an integer `>= 1`; a `RangeError` is thrown at the call otherwise)
 * @param options `{ limit, overflow }`: bound how far branches may drift apart
 * @returns a function that takes the source iterable and returns an array of `num` generators
 * @see teeAsync
 * @example <caption>Split an iterator into 2</caption>
 * ```javascript
 * import { teeSync, countSync } from '@johnhenry/iteration';
 * const [a, b] = teeSync(2)(countSync(0, 2));
 * [...a]; // [0, 1, 2]
 * [...b]; // [0, 1, 2]
 * ```
 */
export const teeSync = (num: number, options?: TeeSyncOptions) => {
  checkBranches("teeSync", num);
  return <T>(iterable: Iterable<T>): Array<Generator<T>> => {
    const { limit, overflow } = options ? validate("teeSync", options, false) : { limit: Infinity, overflow: "error" };
    const source = iterable[Symbol.iterator]();
    const buffers: T[][] = new Array(num).fill(null).map(() => []);
    const refs = refCount(num, () => source.return?.());
    const { open } = refs;
    // The error the source threw, rethrown to every branch that pulls afterwards (never pull a failed source again).
    let failure: { error: unknown } | undefined;

    const next = (i: number): T | typeof DONE => {
      const buffer = buffers[i] as T[];
      if (buffer.length !== 0) {
        return buffer.shift() as T;
      }
      if (overflow === "error" && buffers.some((b, j) => j !== i && open[j] && b.length >= limit)) {
        throw overflowError("teeSync", limit);
      }
      if (failure) throw failure.error; // the source already threw: every branch sees that error
      let x: IteratorResult<T>;
      try {
        x = source.next();
      } catch (error) {
        refs.finish(); // a source that threw is already finished: never return() it
        failure = { error };
        throw error;
      }
      if (x.done) {
        refs.finish();
        return DONE;
      }
      for (let j = 0; j < buffers.length; j++) {
        if (j === i || !open[j]) continue;
        const other = buffers[j] as T[];
        other.push(x.value);
        if (other.length > limit) other.shift(); // drop-oldest
      }
      return x.value;
    };

    return buffers.map((buffer, i) => {
      const close = () => refs.close(i, () => (buffer.length = 0));
      return trackClose(
        (function* () {
          try {
            for (;;) {
              const x = next(i);
              if (x === DONE) break;
              yield x;
            }
          } finally {
            close();
          }
        })(),
        close,
      );
    });
  };
};

/**
 * Create a function that tees an async (or sync) iterable onto `num` independent async iterators.
 *
 * Closing one branch (`return()`, or a `break` out of a loop) does not close
 * the shared source. The source is closed once, when every branch has closed
 * (a branch that ran to the end counts as closed), unless it already ended or
 * threw by itself. A closed branch stops buffering items.
 *
 * @param num number of iterators to create (an integer `>= 1`; a `RangeError` is thrown at the call otherwise)
 * @param options `{ limit, overflow }`: bound how far branches may drift apart
 * @returns a function that takes the source iterable and returns an array of `num` async generators
 * @see teeSync
 * @example <caption>Split an iterator into 4 </caption>
 * ```javascript
 * import { teeAsync, countAsync } from '@johnhenry/iteration';
 * const streams = teeAsync(4)(countAsync(0, Infinity))
 * for await (const num of streams[0]){
 *   console.info(num);
 * };
 * ```
 */
export const teeAsync = (num: number, options?: TeeOptions) => {
  checkBranches("teeAsync", num);
  return <T>(iterable: AsyncIterable<T> | Iterable<T>): Array<AsyncGenerator<T>> => {
    const { limit, overflow } = options ? validate("teeAsync", options, true) : { limit: Infinity, overflow: "error" };
    const source = asyncSource(iterable);
    const buffers: T[][] = new Array(num).fill(null).map(() => []);
    const refs = refCount(num, () => source.return?.());
    const { open } = refs;

    // Guards against the check-then-act race between "is my buffer empty"
    // and "pull from source": if two branches both call next() while their
    // buffers are empty in the same logical turn, only the first should
    // actually call source.next(); the rest must ride along on that single
    // in-flight pull and then re-check their (now-populated) buffer, rather
    // than each independently issuing their own source.next() call.
    let inFlight: Promise<unknown> | null = null;
    let sourceDone = false;
    // The error the source threw, rethrown to every branch that pulls afterwards (never pull a failed source again).
    let failure: { error: unknown } | undefined;
    // Branches blocked by overflow "wait", woken whenever a buffer shrinks
    // or a branch closes.
    let waiters: Array<() => void> = [];
    const wake = () => {
      const ready = waiters;
      waiters = [];
      for (const resolve of ready) resolve();
    };
    const full = (i: number) => buffers.some((b, j) => j !== i && open[j] && b.length >= limit);

    const next = async (i: number): Promise<T | typeof DONE> => {
      if (!open[i]) return DONE; // closed while waiting: pull nothing more on this branch's behalf
      const buffer = buffers[i] as T[];
      if (buffer.length !== 0) {
        const value = buffer.shift() as T;
        wake();
        return value;
      }
      if (sourceDone) {
        return DONE;
      }
      if (failure) throw failure.error;
      if (inFlight) {
        // Someone else is already pulling for this turn -- wait for it, then
        // re-evaluate: our buffer will have been fed by the puller (unless
        // the source is now exhausted).
        await inFlight;
        return next(i);
      }
      if (full(i)) {
        if (overflow === "error") throw overflowError("teeAsync", limit);
        if (overflow === "wait") {
          await new Promise<void>((resolve) => waiters.push(resolve));
          return next(i);
        }
      }
      const pull = (async (): Promise<T | typeof DONE> => {
        let x: IteratorResult<T>;
        try {
          x = await source.next();
        } catch (error) {
          refs.finish(); // a source that threw is already finished: never return() it
          failure = { error };
          throw error;
        }
        if (x.done) {
          sourceDone = true;
          refs.finish();
          return DONE;
        }
        for (let j = 0; j < buffers.length; j++) {
          if (j === i || !open[j]) continue;
          const other = buffers[j] as T[];
          other.push(x.value);
          if (other.length > limit) other.shift(); // drop-oldest
        }
        return x.value;
      })();
      inFlight = pull;
      try {
        return await pull;
      } finally {
        inFlight = null;
      }
    };

    return buffers.map((buffer, i) => {
      const close = () => {
        const closing = refs.close(i, () => (buffer.length = 0));
        wake();
        return closing;
      };
      return trackClose(
        (async function* () {
          try {
            for (;;) {
              const x = await next(i);
              if (x === DONE) break;
              yield x;
            }
          } finally {
            await close();
          }
        })(),
        close,
      );
    });
  };
};
