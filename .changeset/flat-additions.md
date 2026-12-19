---
"@johnhenry/iteration": minor
---

New flat functions, and two behavior changes.

- From the transducers (so closing and pull counts are the driver's): `chunkedSync`/`chunkedAsync(size, iterable)`, `scanSync`/`scanAsync(fn, init, iterable)`, `intersperseSync`/`intersperseAsync(separator, iterable)`, `tapSync`/`tapAsync(fn, iterable)`, `rejectSync`/`rejectAsync(predicate, iterable)`, and the async helpers that are not shipped natively: `mapAsync`, `filterAsync`, `flatMapAsync` (native shape, `fn(item, index)`). There is no `mapSync`/`filterSync`/`flatMapSync` (use the native `Iterator.prototype` helpers) and no `distinctSync` (that is `uniqueSync`).
- `roundRobinSync`/`roundRobinAsync(...iterables)` (one item from each live input in turn, until all have ended) and `interleaveSync`/`interleaveAsync(...iterables)` (stops when the shortest ends and closes the others). The async forms pull one input at a time, in turn. Open inputs are closed once on early exit; an input whose `next()` threw is not closed.
- `partitionSync`/`partitionAsync(predicate, iterable)`: eager, returns `[passing, failing]` (buffers the whole source).
- `rangeSync`/`rangeAsync(start, stop, step)`: half-open, shaped like the Stage 2 `Iterator.range`; numbers or bigints, a negative step when `stop < start`, infinite when `stop` is `Infinity`. Number bounds and steps beyond `Number.MAX_SAFE_INTEGER` in magnitude throw a `RangeError` (the values would repeat; use bigints), and `-0` is never yielded.
- `mapAsync`, `filterAsync`, `rejectAsync` and `partitionAsync` await what their callback returns, so an `async` predicate works.

Behavior changes:

- `countSync`, `countBigSync`, `countAsync` and `countBigAsync` throw a `RangeError` at the call when `inc` is not positive and finite (before, `inc <= 0` or `NaN` never ended) and a `TypeError` for a wrong type. The upper bound stays inclusive (`countSync(3)` is `0, 1, 2, 3`); use `rangeSync` for a half-open range.
- `windowedSync`/`windowedAsync` (and so `pairwise*`) throw a `RangeError` at the call unless `n` is an integer `>= 1` (before, `n = 0` yielded forever and `-1`, `1.5` and `NaN` silently yielded nothing).
- `windowedSync`/`windowedAsync`, `countSync`/`countAsync` (and the `Big` forms), `chunked*` and `range*` are plain functions that validate at the call and return a generator; they are no longer generator functions themselves (`windowedSync.constructor.name` is `Function`, was `GeneratorFunction`). What they return is still a generator.
