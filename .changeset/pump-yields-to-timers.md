---
"@johnhenry/iteration": patch
---

The eager pumps behind `throttleAsync`, `debounceAsync`, `sampleAsync`, `latestAsync`, `combineLatestAsync` and `withLatestFromAsync` now yield to the event loop after a few hundred consecutive items (or about 8 ms of continuous work). Before, a source that resolved on microtasks alone kept the pump in a loop that never reached a macrotask, so timers never fired: `throttleAsync(1, source)` over three million such items emitted 2 values instead of about a thousand, and an infinite source could not be aborted.

The yield uses the host's `setImmediate` / `MessageChannel` / `setTimeout` captured when the package loads, so fake timers installed later by a test framework (`mock.timers.enable()`, fake-timers libraries) do not make a pump over more than a few hundred microtask items wait for a tick that never comes. `Clock` gained an optional `yield(): Promise<void>`: behavior-relevant for hosts that inject a `clock` into `debounceAsync` / `throttleAsync`, because the time pumps use the clock's `yield()` when it is supplied (otherwise the captured real yield, which needs a real macrotask every few hundred consecutive items). The pump no longer throws where `performance` is undeclared, and in a host without `setImmediate` the `MessageChannel` port stays referenced while a yield is pending.
