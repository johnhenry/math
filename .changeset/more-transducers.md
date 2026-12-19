---
"@johnhenry/iteration": minor
---

New transducers and a sharing helper.

- `takeWhile(predicate)` (stops at the first failing item, which is not emitted; the source is closed without being read again), `dropWhile(predicate)`.
- `flatMap(fn)` (`fn` returns an iterable; linear for any output size, and a `take` after it stops reading and closes the iterable) and `cat` (flatten one level; a transducer value, not a function).
- `window(size, every = 1)`: sliding windows of arrays, only when full, a fresh array each time; `RangeError` at creation unless both arguments are integers `>= 1`.
- `distinct(keyFn?)`: global dedupe by key with a `Set` (memory grows with the number of distinct keys; `dedupe` stays consecutive-only).
- `enumerate(start = 0)` emitting `[index, item]`.
- `scan(fn, init)`: every running accumulation, not the seed; `accumulate(fn, init)` with both arguments required.
- `fromTransducer(t)` returns `{ sync, async }`, equal to `transduceSync(t)` and `transduceAsync(t)`, so a stateful operator can be written once as a transducer.

`window` and `distinct` take part in `held()`/`drop()` on `transducePush`.
