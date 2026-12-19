import assert from "node:assert/strict";
import { test } from "node:test";
import {
  combineLatestAsync,
  debounceAsync,
  latestAsync,
  sampleAsync,
  throttleAsync,
  withLatestFromAsync,
} from "../src/index.ts";
import { yieldOps } from "../src/internal.ts";

/** A source that resolves on microtasks only; counts pulls and closes. */
const micro = (n: number) => {
  const state = { pulled: 0, closed: 0 };
  const iterable = (async function* () {
    try {
      for (let i = 0; i < n; i++) {
        state.pulled++;
        yield i;
      }
    } finally {
      state.closed++;
    }
  })();
  return { state, iterable };
};

const realSetTimeout = globalThis.setTimeout;

const N = 100_000;

/** True once a 5 ms timer has fired; records how many pulls had happened. */
const timerProbe = (state: { pulled: number }) => {
  const probe = { firedAt: null as number | null };
  setTimeout(() => {
    probe.firedAt = state.pulled;
  }, 5);
  return probe;
};

test("throttleAsync lets timers fire while a microtask-only source is drained", async () => {
  const src = micro(N);
  const probe = timerProbe(src.state);
  const before = yieldOps.count;
  let out = 0;
  for await (const _ of throttleAsync(1, src.iterable)) out++;
  assert.ok(probe.firedAt !== null && probe.firedAt < N, `timer fired during the pump (at ${probe.firedAt})`);
  assert.ok(yieldOps.count > before, "the pump yielded to the event loop");
  assert.ok(out > 5, `emitted more than a handful of values (${out})`);
  assert.strictEqual(src.state.pulled, N);
});

test("debounceAsync lets timers fire while a microtask-only source is drained", async () => {
  const src = micro(N);
  const probe = timerProbe(src.state);
  const out: number[] = [];
  for await (const v of debounceAsync(1, src.iterable)) out.push(v);
  assert.ok(probe.firedAt !== null && probe.firedAt < N, "timer fired during the pump");
  assert.strictEqual(out.at(-1), N - 1, "the last value is still emitted");
  assert.deepStrictEqual(
    out,
    [...out].sort((a, b) => a - b),
    "values stay in order",
  );
});

test("latestAsync, sampleAsync, combineLatestAsync, withLatestFromAsync let timers fire", async () => {
  const makers: Array<(src: AsyncIterable<number>) => AsyncIterable<unknown>> = [
    (s) => latestAsync(s),
    (s) =>
      sampleAsync(
        s,
        (async function* () {
          await new Promise((r) => setTimeout(r, 20));
          yield 1;
        })(),
      ),
    (s) => combineLatestAsync([s]),
    (s) =>
      withLatestFromAsync(
        (async function* () {
          await new Promise((r) => setTimeout(r, 20));
          yield 1;
        })(),
        [s],
      ),
  ];
  for (const make of makers) {
    const src = micro(N);
    const probe = timerProbe(src.state);
    for await (const _ of make(src.iterable));
    assert.ok(probe.firedAt !== null && probe.firedAt < N, `timer fired while draining (at ${probe.firedAt})`);
    assert.strictEqual(src.state.closed, 1, "source closed once");
  }
});

test("an infinite microtask-only source still terminates promptly on abort", async () => {
  const infinite = (state: { closed: number }) =>
    (async function* () {
      try {
        for (let i = 0; ; i++) yield i;
      } finally {
        state.closed++;
      }
    })();
  for (const make of [
    (s: AsyncIterable<number>, signal: AbortSignal) => throttleAsync(1, s, { signal }),
    (s: AsyncIterable<number>, signal: AbortSignal) => debounceAsync(1, s, { signal }),
    (s: AsyncIterable<number>, signal: AbortSignal) => latestAsync(s, { signal }),
  ]) {
    const state = { closed: 0 };
    const ac = new AbortController();
    setTimeout(() => ac.abort(new Error("stop")), 20);
    const run = (async () => {
      for await (const _ of make(infinite(state), ac.signal));
    })();
    await assert.rejects(run, /stop/);
    assert.strictEqual(state.closed, 1, "source closed once");
  }
});

test("consumer exit after a yielded pump closes the source once", async () => {
  const src = micro(N);
  for await (const _ of throttleAsync(1, src.iterable)) break;
  assert.strictEqual(src.state.closed, 1);
});

// --- Review fixes: fake timers, injected clock yield, undeclared performance, no-setImmediate host ---

test("pumps still finish under node:test fake timers (setImmediate is faked)", async (t) => {
  t.mock.timers.enable({ apis: ["setImmediate", "setTimeout", "Date"] });
  const { iterable } = micro(1000);
  const out: number[] = [];
  const done = (async () => {
    for await (const v of debounceAsync(10, iterable)) out.push(v);
    return "ended";
  })();
  const outcome = await Promise.race([done, new Promise((r) => realSetTimeout(() => r("PENDING"), 500))]);
  assert.strictEqual(outcome, "ended");
  assert.deepStrictEqual(out, [999]);
});

test("a clock that supplies yield() owns the pump's yield", async () => {
  let yields = 0;
  const clock = {
    setTimeout: (cb: () => void, ms: number) => setTimeout(cb, ms),
    clearTimeout: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>),
    now: () => 0, // frozen: only the item count can make the pump yield
    yield: () => {
      yields++;
      return Promise.resolve();
    },
  };
  const { iterable } = micro(2000);
  const out: number[] = [];
  for await (const v of throttleAsync(10, iterable, { clock })) out.push(v);
  assert.ok(yields >= 2, `the clock's yield was used (${yields} calls)`);
});

test("the pump does not need a declared `performance`", async () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "performance");
  // biome-ignore lint/performance/noDelete: the point is an undeclared global
  delete (globalThis as { performance?: unknown }).performance;
  try {
    assert.strictEqual(typeof performance, "undefined");
    const { iterable } = micro(600);
    const seen: number[] = [];
    for await (const v of latestAsync(iterable)) seen.push(v);
    assert.ok(seen.length >= 1);
  } finally {
    if (saved) Object.defineProperty(globalThis, "performance", saved);
  }
});

test("yieldToMacrotask resolves through a MessageChannel in a host without setImmediate", async () => {
  const g = globalThis as { setImmediate?: unknown };
  const saved = g.setImmediate;
  g.setImmediate = undefined;
  try {
    const fresh = (await import(`../src/internal.ts?no-set-immediate=${Date.now()}`)) as typeof import("../src/internal.ts");
    const outcome = await Promise.race([
      fresh.yieldToMacrotask().then(() => "resolved"),
      new Promise((r) => realSetTimeout(() => r("PENDING"), 500)),
    ]);
    assert.strictEqual(outcome, "resolved");
  } finally {
    g.setImmediate = saved;
  }
});
