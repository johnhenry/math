---
"@johnhenry/iteration": minor
---

- `withEmitter` accepts an `EventTarget` (such as an `EventSource`) as well as a Node `EventEmitter`.
- Invalid sizes now throw a `RangeError`: `prefetchAsync(n)` for a positive or `NaN` `n` that is not an integer (`Infinity` used to run out of memory), `new AsyncChannel({ limit })` unless `limit` is an integer `>= 0` or `Infinity` (`NaN` or `-1` used to block every `put()`), and `mapConcurrentAsync` for a fractional `concurrency`.
- `withEmitter` and `withWebSocket` queue an error event as an `Error` carrying its `message` (or `"<type> event"`) instead of `[object Event]`.
- Documentation: `CHANNEL_END`, the `AsyncChannel` options, `pause`, `throwIfAborted`, a subpath table, and corrections to the guide.
