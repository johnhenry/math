---
"@johnhenry/iteration": patch
---

The eager pumps behind `throttleAsync`, `debounceAsync`, `sampleAsync`, `latestAsync`, `combineLatestAsync` and `withLatestFromAsync` now yield to the event loop after a few hundred consecutive items (or about 8 ms of continuous work). Before, a source that resolved on microtasks alone kept the pump in a loop that never reached a macrotask, so timers never fired: `throttleAsync(1, source)` over three million such items emitted 2 values instead of about a thousand, and an infinite source could not be aborted.
