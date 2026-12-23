import assert from "node:assert/strict";

/** A one-shot async iterable over the given items. */
export const asyncFromArray = <T>(items: T[]): AsyncGenerator<T> =>
  (async function* () {
    for (const item of items) yield item;
  })();

/** Collect any (a)sync iterable into an array. */
export const collect = async <T>(iterable: AsyncIterable<T> | Iterable<T>): Promise<T[]> => {
  const out: T[] = [];
  for await (const item of iterable) {
    out.push(item);
  }
  return out;
};

/**
 * node:test replacement for the old pop-quiz `eventualequal` assertion:
 * exhausts `actual` (sync or async) and deep-compares to `expected`.
 */
export const eventualEqual = async <T>(
  actual: AsyncIterable<T> | Iterable<T>,
  expected: T[],
  message?: string,
): Promise<void> => {
  assert.deepStrictEqual(await collect(actual), expected, message);
};

/** Let every pending microtask (and promise chain) run. */
export const flush = async (rounds = 3): Promise<void> => {
  for (let i = 0; i < rounds; i++) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
};

/**
 * A hand-driven async source: `push`/`end`/`error` feed it, and `returned`
 * counts calls to its `return()` (recorded synchronously, so a test can
 * check it as soon as a combinator has closed it).
 */
export interface Controlled<T> {
  iterable: AsyncIterable<T> & AsyncIterator<T>;
  push(value: T): void;
  end(): void;
  error(error: unknown): void;
  /** How many times return() was called. */
  readonly returned: number;
  /** How many times next() was called. */
  readonly pulls: number;
}

export const controlled = <T>(): Controlled<T> => {
  type Item = { result: IteratorResult<T> } | { error: unknown };
  const queue: Item[] = [];
  let waiting: { resolve: (r: IteratorResult<T>) => void; reject: (e: unknown) => void } | undefined;
  let returned = 0;
  let pulls = 0;
  let finished = false;
  const deliver = (item: Item) => {
    if (waiting) {
      const w = waiting;
      waiting = undefined;
      if ("error" in item) w.reject(item.error);
      else w.resolve(item.result);
    } else {
      queue.push(item);
    }
  };
  const iterable: AsyncIterable<T> & AsyncIterator<T> = {
    next() {
      pulls++;
      const item = queue.shift();
      if (item) return "error" in item ? Promise.reject(item.error) : Promise.resolve(item.result);
      if (finished) return Promise.resolve({ value: undefined, done: true });
      return new Promise((resolve, reject) => {
        waiting = { resolve, reject };
      });
    },
    return(value?: unknown) {
      returned++;
      finished = true;
      queue.length = 0;
      deliver({ result: { value: undefined, done: true } });
      return Promise.resolve({ value, done: true } as IteratorResult<T>);
    },
    [Symbol.asyncIterator]() {
      return this;
    },
  };
  return {
    iterable,
    push: (value) => deliver({ result: { value, done: false } }),
    end: () => {
      finished = true;
      deliver({ result: { value: undefined, done: true } });
    },
    error: (error) => {
      finished = true;
      deliver({ error });
    },
    get returned() {
      return returned;
    },
    get pulls() {
      return pulls;
    },
  };
};

/**
 * A deterministic clock for the time operators: time only moves when
 * `advance` is called, and nothing waits on real time.
 */
export class FakeClock {
  time = 0;
  private nextId = 0;
  readonly timers = new Map<number, { at: number; fn: () => void }>();
  now = (): number => this.time;
  setTimeout = (fn: () => void, ms: number): number => {
    const id = ++this.nextId;
    this.timers.set(id, { at: this.time + ms, fn });
    return id;
  };
  clearTimeout = (id: unknown): void => {
    this.timers.delete(id as number);
  };
  /** Move time forward by `ms`, firing due timers in order. */
  async advance(ms: number): Promise<void> {
    const end = this.time + ms;
    await flush();
    while (true) {
      let due: [number, { at: number; fn: () => void }] | undefined;
      for (const entry of this.timers) {
        if (entry[1].at <= end && (!due || entry[1].at < due[1].at)) due = entry;
      }
      if (!due) break;
      this.timers.delete(due[0]);
      this.time = due[1].at;
      due[1].fn();
      await flush();
    }
    this.time = end;
    await flush();
  }
}

// ---------------------------------------------------------------------------
// Closable sources: instrumented iterables for cleanup and pull-count tests.
// ---------------------------------------------------------------------------

/** Options shared by every closable source. */
export interface ClosableOptions {
  /** Zero-based index of the next() call that throws (the source then counts as finished). */
  throwAt?: number;
  /**
   * Safety net: a source pulled more than this many times throws a "runaway" error
   * instead of spinning forever, so an operator that never stops pulling fails fast.
   */
  maxPulls?: number;
}

/** What every closable source records. `closed` counts return() calls (or finally runs for generators). */
export interface Probe {
  /** Number of next() calls made on the source. */
  readonly pulled: number;
  /** Number of times the source was closed. */
  readonly closed: number;
  /** True once the source threw its `throwAt` error. */
  readonly thrown: boolean;
}

export type ClosableSync = Iterator<number> & Iterable<number> & Probe;
export type ClosableAsync = AsyncIterator<number> & AsyncIterable<number> & Probe;

/** The error a closable source throws at `throwAt`. */
export const SOURCE_BOOM = "source boom";
/** The error an operator under test throws from a user callback. */
export const CALLBACK_BOOM = "callback boom";

const RUNAWAY = (maxPulls: number) => new Error(`runaway source: pulled more than ${maxPulls} times`);

/**
 * A plain-object sync source (not a generator) yielding 0, 1, 2, ... for `n`
 * items (infinite by default). Records `pulled` and `closed` (return() calls).
 * Like a generator, it is finished after it ends, throws or is closed.
 */
export const closable = (n = Number.POSITIVE_INFINITY, options: ClosableOptions = {}): ClosableSync => {
  const { throwAt, maxPulls = 100_000 } = options;
  let pulled = 0;
  let closed = 0;
  let thrown = false;
  let finished = false;
  const source = {
    next(): IteratorResult<number> {
      const index = pulled++;
      if (finished) return { value: undefined, done: true };
      if (pulled > maxPulls) {
        finished = true;
        throw RUNAWAY(maxPulls);
      }
      if (index === throwAt) {
        finished = true;
        thrown = true;
        throw new Error(SOURCE_BOOM);
      }
      if (index >= n) {
        finished = true;
        return { value: undefined, done: true };
      }
      return { value: index, done: false };
    },
    return(value?: unknown): IteratorResult<number> {
      closed++;
      finished = true;
      return { value: value as undefined, done: true };
    },
    [Symbol.iterator]() {
      return source;
    },
    get pulled() {
      return pulled;
    },
    get closed() {
      return closed;
    },
    get thrown() {
      return thrown;
    },
  };
  return source as ClosableSync;
};

/** Asynchronous twin of {@link closable}: next() and return() return promises. */
export const closableAsync = (n = Number.POSITIVE_INFINITY, options: ClosableOptions = {}): ClosableAsync => {
  const inner = closable(n, options);
  const source = {
    async next(): Promise<IteratorResult<number>> {
      return inner.next();
    },
    async return(value?: unknown): Promise<IteratorResult<number>> {
      return (inner.return as (v?: unknown) => IteratorResult<number>)(value);
    },
    [Symbol.asyncIterator]() {
      return source;
    },
    get pulled() {
      return inner.pulled;
    },
    get closed() {
      return inner.closed;
    },
    get thrown() {
      return inner.thrown;
    },
  };
  return source as ClosableAsync;
};

/**
 * A generator source with a `finally` block, so a close shows up as `closed`.
 * `pulled` counts next() calls on the generator object. Note a generator's
 * `finally` also runs when it ends or throws by itself, so `closed` is only
 * a close signal while the source is still running; tests use `closable`
 * for "a source that threw is never closed".
 */
export const closableGen = (n = Number.POSITIVE_INFINITY, options: ClosableOptions = {}): ClosableSync => {
  const { throwAt, maxPulls = 100_000 } = options;
  const state = { pulled: 0, closed: 0, thrown: false };
  const gen = (function* () {
    try {
      for (let i = 0; i < n; i++) {
        if (state.pulled > maxPulls) throw RUNAWAY(maxPulls);
        if (i === throwAt) {
          state.thrown = true;
          throw new Error(SOURCE_BOOM);
        }
        yield i;
      }
    } finally {
      state.closed++;
    }
  })();
  const next = gen.next.bind(gen);
  Object.defineProperties(gen, {
    next: {
      value: (...args: [] | [unknown]) => {
        state.pulled++;
        return next(...args);
      },
    },
    pulled: { get: () => state.pulled },
    closed: { get: () => state.closed },
    thrown: { get: () => state.thrown },
  });
  return gen as unknown as ClosableSync;
};

/** Asynchronous twin of {@link closableGen}. */
export const closableAsyncGen = (n = Number.POSITIVE_INFINITY, options: ClosableOptions = {}): ClosableAsync => {
  const { throwAt, maxPulls = 100_000 } = options;
  const state = { pulled: 0, closed: 0, thrown: false };
  const gen = (async function* () {
    try {
      for (let i = 0; i < n; i++) {
        if (state.pulled > maxPulls) throw RUNAWAY(maxPulls);
        if (i === throwAt) {
          state.thrown = true;
          throw new Error(SOURCE_BOOM);
        }
        yield i;
      }
    } finally {
      state.closed++;
    }
  })();
  const next = gen.next.bind(gen);
  Object.defineProperties(gen, {
    next: {
      value: (...args: [] | [unknown]) => {
        state.pulled++;
        return next(...args);
      },
    },
    pulled: { get: () => state.pulled },
    closed: { get: () => state.closed },
    thrown: { get: () => state.thrown },
  });
  return gen as unknown as ClosableAsync;
};

/**
 * Read at most `n` items from `iterable` with manual next() calls, then close
 * it with return() (as a consumer that stops early would). Safe on infinite
 * output. Pass an async iterable to get a promise.
 */
export function takeN<T>(iterable: Iterable<T>, n: number): T[];
export function takeN<T>(iterable: AsyncIterable<T>, n: number): Promise<T[]>;
export function takeN<T>(iterable: Iterable<T> | AsyncIterable<T>, n: number): T[] | Promise<T[]> {
  if (Symbol.asyncIterator in Object(iterable)) {
    return (async () => {
      const it = (iterable as AsyncIterable<T>)[Symbol.asyncIterator]();
      const out: T[] = [];
      while (out.length < n) {
        const r = await it.next();
        if (r.done) return out;
        out.push(r.value);
      }
      await it.return?.();
      return out;
    })();
  }
  const it = (iterable as Iterable<T>)[Symbol.iterator]();
  const out: T[] = [];
  while (out.length < n) {
    const r = it.next();
    if (r.done) return out;
    out.push(r.value);
  }
  it.return?.();
  return out;
}

/**
 * Wall-clock bounds are not reliable on a loaded shared machine: a linear run that takes 0.1 s on
 * an idle machine has been seen to take 12 to 21 s of wall time when the process is starved (#180),
 * and the old 1500 ms and 10 s bounds both failed that way with nothing wrong. The quadratic cost
 * these tests guard against comes from `Array.prototype.shift()` on a large buffer, so count those
 * calls instead: the count is the same under any load. Only arrays longer than SHIFT_THRESHOLD are
 * counted, so unrelated small shifts (test runner, streams) never register. A
 * `while (buf.length) yield buf.shift()` drain makes about n counted calls; the index drain makes
 * none.
 *
 * `cpuMs` is the CPU time (user + system) this process used during `run`. Time spent waiting for a
 * busy machine is not in it, so a bound on it (CPU_BACKSTOP_MS) stays as a backstop against other
 * quadratic shapes without failing under load. `ms` is the wall time, for messages only.
 */
const SHIFT_THRESHOLD = 1000;
export const CPU_BACKSTOP_MS = 20_000;
export const countLargeShifts = async <T>(
  run: () => T | Promise<T>,
): Promise<{ result: T; shifts: number; ms: number; cpuMs: number }> => {
  const original = Array.prototype.shift;
  let shifts = 0;
  Array.prototype.shift = function (this: unknown[]) {
    if (this.length > SHIFT_THRESHOLD) shifts++;
    return original.call(this);
  } as typeof Array.prototype.shift;
  const t0 = performance.now();
  const cpu0 = process.cpuUsage();
  try {
    const result = await run();
    const cpu = process.cpuUsage(cpu0);
    return { result, shifts, ms: performance.now() - t0, cpuMs: (cpu.user + cpu.system) / 1000 };
  } finally {
    Array.prototype.shift = original;
  }
};
