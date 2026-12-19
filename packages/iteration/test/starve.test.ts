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
