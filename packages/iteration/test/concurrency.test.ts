import assert from "node:assert/strict";
import { test } from "node:test";
import { mapConcurrentAsync, pause, prefetchAsync } from "../src/index.ts";

// For tests that wait for an event: without the event they would never end, so they fail by name after this long. It is
// no speed check, and far above what a loaded machine needs (#197).
const HANG_GUARD = { timeout: 30_000 };

const instrumentedSource = <T>(items: T[], delay = 0) => {
  // `whenClosed` rather than a pause: how long closing takes depends on the load of the machine (#197).
  const { promise: whenClosed, resolve: onClosed } = Promise.withResolvers<void>();
  const state = { closed: false, pulled: 0, whenClosed };
  const iterable = (async function* () {
    try {
      for (const item of items) {
        if (delay) await pause(delay);
        state.pulled++;
        yield item;
      }
    } finally {
      state.closed = true;
      onClosed();
    }
  })();
  return { iterable, state };
};

test("mapConcurrentAsync (ordered) preserves input order", async () => {
  // Reverse delays: earlier items finish later. Order must still hold.
  const delays = [50, 30, 10, 40, 20];
  const out: number[] = [];
  for await (const value of mapConcurrentAsync(
    async (i: number) => {
      await pause(delays[i]!);
      return i * 10;
    },
    [0, 1, 2, 3, 4],
    { concurrency: 5 },
  )) {
    out.push(value);
  }
  assert.deepStrictEqual(out, [0, 10, 20, 30, 40], "input order must be preserved");
});

test("mapConcurrentAsync (unordered) yields in completion order", HANG_GUARD, async () => {
  // Resolved by hand, not by timers: a stalled process can fire timers of different delays together (#197).
  const tasks = [0, 1, 2].map(() => Promise.withResolvers<void>());
  const completionOrder = [1, 2, 0];
  const started: number[] = [];
  const results = mapConcurrentAsync(
    async (i: number) => {
      started.push(i);
      await tasks[i]!.promise;
      return i;
    },
    [0, 1, 2],
    { concurrency: 3, ordered: false },
  );
  const out: number[] = [];
  for (const i of completionOrder) {
    const next = results.next();
    tasks[i]!.resolve(); // the only task that can finish now
    out.push((await next).value as number);
  }
  assert.deepStrictEqual(started, [0, 1, 2], "all three were in flight together");
  assert.deepStrictEqual(out, completionOrder, "completion order: first finished first");
  assert.strictEqual((await results.next()).done, true);
});

test("mapConcurrentAsync never exceeds the concurrency limit", async () => {
  let inFlight = 0;
  let peak = 0;
  const out: number[] = [];
  for await (const value of mapConcurrentAsync(
    async (i: number) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await pause(15);
      inFlight--;
      return i;
    },
    [1, 2, 3, 4, 5, 6, 7, 8],
    { concurrency: 3 },
  )) {
    out.push(value);
  }
  assert.deepStrictEqual(out, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.ok(peak <= 3, `at most 3 in flight (saw ${peak})`);
  assert.ok(peak >= 2, `should actually run concurrently (saw ${peak})`);
});

test("mapConcurrentAsync requires a valid concurrency", async () => {
  await assert.rejects(
    // biome-ignore format: single expression
    (async () => {
      for await (const _ of mapConcurrentAsync(
        (x: number) => x,
        [1],
        {} as never
      )) {
        void _;
      }
    })(),
    RangeError,
  );
});

test("mapConcurrentAsync propagates early consumer exit to the source", HANG_GUARD, async () => {
  const { iterable, state } = instrumentedSource([1, 2, 3, 4, 5, 6, 7, 8], 5);
  for await (const value of mapConcurrentAsync((x: number) => x, iterable, {
    concurrency: 2,
  })) {
    if (value === 2) break;
  }
  await state.whenClosed;
  assert.strictEqual(state.closed, true, "source must be closed via return()");
  assert.ok(state.pulled < 8, "source must not have been fully drained");
});

test("mapConcurrentAsync propagates fn errors and closes the source", HANG_GUARD, async () => {
  const { iterable, state } = instrumentedSource([1, 2, 3, 4, 5], 5);
  await assert.rejects(
    (async () => {
      for await (const _ of mapConcurrentAsync(
        async (x: number) => {
          if (x === 2) throw new Error("boom");
          return x;
        },
        iterable,
        { concurrency: 2 },
      )) {
        void _;
      }
    })(),
    /boom/,
  );
  await state.whenClosed;
  assert.strictEqual(state.closed, true, "source must be closed after fn error");
});

test("mapConcurrentAsync aborts promptly even while fn hangs", HANG_GUARD, async () => {
  const { iterable, state } = instrumentedSource([1, 2, 3], 0);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 30);
  await assert.rejects(
    (async () => {
      for await (const _ of mapConcurrentAsync(
        () => new Promise<never>(() => {}), // never settles, so the abort cannot have waited for it
        iterable,
        { concurrency: 2, signal: controller.signal },
      )) {
        void _;
      }
    })(),
    (err: unknown) => err instanceof Error && err.name === "AbortError",
  );
  await state.whenClosed;
  assert.strictEqual(state.closed, true, "source must be closed on abort");
});

test("prefetchAsync yields all items in order", async () => {
  const { iterable } = instrumentedSource([1, 2, 3, 4, 5], 5);
  const out: number[] = [];
  for await (const value of prefetchAsync(3, iterable)) {
    out.push(value);
  }
  assert.deepStrictEqual(out, [1, 2, 3, 4, 5]);
});

test("prefetchAsync reads ahead of a slow consumer (bounded)", async () => {
  const { iterable, state } = instrumentedSource([1, 2, 3, 4, 5, 6, 7, 8], 1);
  let maxLead = 0;
  let consumed = 0;
  for await (const value of prefetchAsync(3, iterable)) {
    consumed++;
    await pause(15); // slow consumer: producer should run ahead
    maxLead = Math.max(maxLead, state.pulled - consumed);
    void value;
  }
  assert.ok(maxLead >= 2, `producer should read ahead (lead ${maxLead})`);
  assert.ok(maxLead <= 4, `read-ahead must stay bounded near n (lead ${maxLead})`);
});

test("prefetchAsync(0) degenerates to plain iteration", async () => {
  const out: number[] = [];
  for await (const value of prefetchAsync(
    0,
    (async function* () {
      yield* [1, 2, 3];
    })(),
  )) {
    out.push(value);
  }
  assert.deepStrictEqual(out, [1, 2, 3]);
});

test("prefetchAsync propagates early consumer exit to the source", HANG_GUARD, async () => {
  const { iterable, state } = instrumentedSource([1, 2, 3, 4, 5, 6, 7, 8], 5);
  for await (const value of prefetchAsync(2, iterable)) {
    if (value === 2) break;
  }
  await state.whenClosed;
  assert.strictEqual(state.closed, true, "source must be closed via return()");
  assert.ok(state.pulled < 8, "source must not have been fully drained");
});

const throwingSource = (throwAt: number) => {
  const state = { pulled: 0, returns: 0 };
  const source: AsyncIterator<number> & AsyncIterable<number> = {
    async next() {
      const index = state.pulled++;
      if (index === throwAt) throw new Error("source boom");
      return { value: index, done: false };
    },
    async return() {
      state.returns++;
      return { value: undefined, done: true };
    },
    [Symbol.asyncIterator]() {
      return source;
    },
  };
  return { source, state };
};

for (const ordered of [true, false]) {
  test(`mapConcurrentAsync (ordered: ${ordered}) does not close a source whose next() threw`, async () => {
    const { source, state } = throwingSource(2);
    await assert.rejects(async () => {
      for await (const _ of mapConcurrentAsync((x: number) => x, source, { concurrency: 2, ordered })) {
        // drain
      }
    }, /source boom/);
    assert.equal(state.returns, 0);
  });

  test(`mapConcurrentAsync (ordered: ${ordered}) closes the source once when fn throws`, async () => {
    const { source, state } = throwingSource(Number.POSITIVE_INFINITY);
    await assert.rejects(async () => {
      for await (const _ of mapConcurrentAsync(
        (_x: number) => {
          throw new Error("fn boom");
        },
        source,
        { concurrency: 2, ordered },
      )) {
        // drain
      }
    }, /fn boom/);
    assert.equal(state.returns, 1);
  });
}

test("prefetchAsync does not close a source whose next() threw, but closes on early exit", async () => {
  const thrown = throwingSource(1);
  await assert.rejects(async () => {
    for await (const _ of prefetchAsync(2, thrown.source)) {
      // drain
    }
  }, /source boom/);
  assert.equal(thrown.state.returns, 0);

  const early = throwingSource(Number.POSITIVE_INFINITY);
  for await (const _ of prefetchAsync(2, early.source)) break;
  assert.equal(early.state.returns, 1);
});

test("prefetchAsync throws a RangeError for an n that is not an integer", async () => {
  for (const n of [Number.NaN, Number.POSITIVE_INFINITY, 1.5, "2", undefined]) {
    // The source is finite and never reached: before the check, Infinity filled memory with reads.
    let pulls = 0;
    const source = {
      [Symbol.iterator]: () => ({
        next: () => {
          if (++pulls > 100) throw new Error("kept reading");
          return { done: false as const, value: pulls };
        },
      }),
    };
    await assert.rejects(prefetchAsync(n as number, source).next(), RangeError, `n = ${n}`);
    assert.strictEqual(pulls, 0);
  }
});

test("mapConcurrentAsync throws a RangeError for a fractional concurrency", async () => {
  await assert.rejects(mapConcurrentAsync((x: number) => x, [1, 2], { concurrency: 1.5 }).next(), RangeError);
  const out: number[] = [];
  for await (const x of mapConcurrentAsync((x: number) => x, [1, 2], { concurrency: Number.POSITIVE_INFINITY })) {
    out.push(x);
  }
  assert.deepStrictEqual(out, [1, 2]);
});
