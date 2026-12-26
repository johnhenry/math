# @johnhenry/iteration

## 0.4.0

### Minor Changes

- 2dcc55f: - `withEmitter` accepts an `EventTarget` (such as an `EventSource`) as well as a Node `EventEmitter`.
  - Invalid sizes now throw a `RangeError`: `prefetchAsync(n)` for a positive or `NaN` `n` that is not an integer (`Infinity` used to run out of memory), `new AsyncChannel({ limit })` unless `limit` is an integer `>= 0` or `Infinity` (`NaN` or `-1` used to block every `put()`), and `mapConcurrentAsync` for a fractional `concurrency`.
  - `withEmitter` and `withWebSocket` queue an error event as an `Error` carrying its `message` (or `"<type> event"`) instead of `[object Event]`.
  - Documentation: `CHANNEL_END`, the `AsyncChannel` options, `pause`, `throwIfAborted`, a subpath table, and corrections to the guide.

## 0.3.0

### Minor Changes

- 00449cc: API consistency, with one deprecation and one behavior fix. Upgrade note: `packages/iteration/docs/migration/0.3.0.md`.

  - `chunkedSync(iterable, size)` / `chunkedAsync(iterable, size)`: the iterable comes first, like `windowedSync` and Python's `batched`. The 0.2.x order `chunkedSync(size, iterable)` still works as a `@deprecated` overload (a numeric first argument selects it; two numbers throw a `TypeError`; the `RangeError` for an invalid size at the call is unchanged).
  - `nthSync` / `nthAsync`: an index that is not a non-negative integer (`1.5`, `Infinity`, `"2"`, `2n`, `null`, `undefined`, `NaN`, negative) returns the default value without pulling from or closing the source. Before, `1.5` returned the item at index 2 (the next integer up), `"2"`/`2n` were coerced, `null` returned index 0, and `Infinity` read the whole source (forever on an infinite one) before returning the default.
  - `teeSync()` / `teeAsync()` without `num` still throw a `RangeError`; the message now says `num is required: an integer >= 1`.
  - The license file ships as `LICENSE` (the repository's MIT text), replacing `MIT-LICENSE.txt` with its older copyright line.
  - Docs: one "Argument conventions" paragraph (sizes throw, indices are "not found", the iterable comes first for a size/count/index/key and the function first for a transform), shared word for word with `@johnhenry/combinatorics`.

## 0.2.1

### Patch Changes

- 111ef3a: Docs: the iteration README and the Python `itertools` discussion no longer say `@johnhenry/combinatorics` is planned or that enumeration lives in `@johnhenry/math`; they link the published package. The "Related packages" sections of both READMEs now state the argument rules concretely (iteration 0.2.0 throws `RangeError` for invalid sizes at the call; combinatorics yields an empty sequence, `undefined` or `0n` for an invalid `r` or index), and the combinatorics migration section notes that `@johnhenry/math` 0.3.1 already has the invalid-`r` fix.

## 0.2.0

### Minor Changes

- d36bbb2: New flat functions, and two behavior changes.

  - From the transducers (so closing and pull counts are the driver's): `chunkedSync`/`chunkedAsync(size, iterable)`, `scanSync`/`scanAsync(fn, init, iterable)`, `intersperseSync`/`intersperseAsync(separator, iterable)`, `tapSync`/`tapAsync(fn, iterable)`, `rejectSync`/`rejectAsync(predicate, iterable)`, and the async helpers that are not shipped natively: `mapAsync`, `filterAsync`, `flatMapAsync` (native shape, `fn(item, index)`). There is no `mapSync`/`filterSync`/`flatMapSync` (use the native `Iterator.prototype` helpers) and no `distinctSync` (that is `uniqueSync`).
  - `roundRobinSync`/`roundRobinAsync(...iterables)` (one item from each live input in turn, until all have ended) and `interleaveSync`/`interleaveAsync(...iterables)` (stops when the shortest ends and closes the others). The async forms pull one input at a time, in turn. Open inputs are closed once on early exit; an input whose `next()` threw is not closed.
  - `partitionSync`/`partitionAsync(predicate, iterable)`: eager, returns `[passing, failing]` (buffers the whole source).
  - `rangeSync`/`rangeAsync(start, stop, step)`: half-open, shaped like the Stage 2 `Iterator.range`; numbers or bigints, a negative step when `stop < start`, infinite when `stop` is `Infinity`. Number bounds and steps beyond `Number.MAX_SAFE_INTEGER` in magnitude throw a `RangeError` (the values would repeat; use bigints), and `-0` is never yielded.
  - `mapAsync`, `filterAsync`, `rejectAsync` and `partitionAsync` await what their callback returns, so an `async` predicate works.

  Behavior changes:

  - `countSync`, `countBigSync`, `countAsync` and `countBigAsync` throw a `RangeError` at the call when `inc` is not positive and finite (before, `inc <= 0` or `NaN` never ended) and a `TypeError` for a wrong type. The upper bound stays inclusive (`countSync(3)` is `0, 1, 2, 3`); use `rangeSync` for a half-open range.
  - `windowedSync`/`windowedAsync` (and so `pairwise*`) throw a `RangeError` at the call unless `n` is an integer `>= 1` (before, `n = 0` yielded forever and `-1`, `1.5` and `NaN` silently yielded nothing).
  - `windowedSync`/`windowedAsync`, `countSync`/`countAsync` (and the `Big` forms), `chunked*` and `range*` are plain functions that validate at the call and return a generator; they are no longer generator functions themselves (`windowedSync.constructor.name` is `Function`, was `GeneratorFunction`). What they return is still a generator.

- 626c631: Breaking: the `take` transducer stops after its nth item, and sizes are validated.

  - New `HALT_AFTER` symbol. A step that sets `buffer[HALT_AFTER] = true` on the buffer it returns means "emit these, then stop"; `reduceSync`, `reduceAsync` and `transducePush` drain the buffer, clear the mark and close the source. `HALT` keeps its meaning (stop, discard the halting step's emissions), and steps that push onto the buffer and return it work unchanged.
  - `take(n)` marks its nth item, so it pulls exactly `n` items instead of `n + 1`. `take(0)` pulls nothing (the source is closed unread). `filter(...)` then `take(1)` now finishes on an infinite source right after the match. `interpose(",")` then `take(2)` over `"abc"` gives `["a", ","]` (before, the separator was discarded).
  - `transducePush(...).halted` is `true` right after the push that emitted the nth item (before, one push later), and that push still returns its items. `transducePush(take(0)).halted` is `true` from the start. Migration: code that waited for a push that returned `[]` or for `halted` to flip on item `n + 1` should read `halted` after each push; `complete()` still works after halting.
  - `take`, `drop` and `group` throw `RangeError` when created with an invalid size: negative, `NaN`, non-integer, or not a number (`take(Infinity)` and `drop(Infinity)` are allowed; `group(0)` and `group(Infinity)` throw). Before, such values silently produced empty or odd output.

- d8ce039: Uniform argument validation, and documentation for the 0.2.0 release.

  - `isliceSync` / `isliceAsync` throw a `RangeError` at the call unless `start` and `stop` are integers `>= 0` (`stop` may be `Infinity`; `null` and `undefined` mean "none") and `step` is an integer `>= 1`. Before, `isliceSync(x, 1.5)` yielded two items, `NaN` yielded everything and a negative `stop` yielded nothing.
  - `repeatSync` / `repeatAsync` throw a `RangeError` at the call unless `times` is an integer `>= 0` or `Infinity` (`undefined` is still `Infinity`). Before, `repeatSync("x", 1.5)` yielded two items.
  - `teeSync` / `teeAsync` throw a `RangeError` at the call unless `num` is an integer `>= 1`, and `num` no longer has a default of `0`. Before, `teeSync(1.5)(x)` threw "Invalid array length" and `teeSync(0)(x)` returned `[]`.
  - These functions are now plain functions that validate and return a generator, like `windowedSync`, `countSync` and `rangeSync`.
  - Docs: a single migration note for 0.2.0 (`docs/migration/0.2.0.md`), a table of which native Iterator Helpers exist in Node 26.12 and what this package does about each, "Argument validation" and "Related packages" sections, a vocabulary page, a statement of the mixed argument order (`windowedSync(iterable, n)` against `chunkedSync(size, iterable)`), corrected `HALT` / `HALT_AFTER` passages, a corrected `exhaust` example and "Releasing" section. The generated reference no longer starts with a link back to the readme.

- a0264e2: Add `isIterable` and `isAsyncIterable`, the correctly named versions of `isIterator` and `isAsyncIterator`. The old functions always tested for an iterable (`isIterator([])` is `true`, `isIterator({ next() {} })` is `false`), so they are now `@deprecated` aliases of the new names with identical behavior. Nothing is removed or changed for existing callers.
- b96e0ac: `teeSync` and `teeAsync`: closing one branch (`return()`, or a `break` out of a loop) no longer closes the shared source. The source is now closed exactly once, when every branch has closed, and never when it ended or threw by itself. A closed branch frees its buffer and no longer counts toward `limit` or `overflow`, so it cannot block `"wait"` backpressure or trigger `"drop-oldest"` / `"error"` for the others. `teeAsync` now also accepts a sync iterable instead of throwing a `TypeError`.

  Breaking for 0.x: before, `[a, b] = teeSync(2)(source); a.return()` closed the source and silently truncated `b`. Code that relied on one branch's `return()` to close the source must now close every branch.

  A source error is now rethrown to every branch that pulls after it (after draining what was buffered), instead of only the branch that pulled first; `branch.throw()` before the first `next()` counts as closing that branch; and in `"wait"` mode a `return()` on a branch blocked on overflow ends it at once without pulling another item.

- 6dc32e8: New transducers and a sharing helper.

  - `takeWhile(predicate)` (stops at the first failing item, which is not emitted; the source is closed without being read again), `dropWhile(predicate)`.
  - `flatMap(fn)` (`fn` returns an iterable; linear for any output size, and a `take` after it stops reading and closes the iterable) and `cat` (flatten one level; a transducer value, not a function).
  - `window(size, every = 1)`: sliding windows of arrays, only when full, a fresh array each time; `RangeError` at creation unless both arguments are integers `>= 1`.
  - `distinct(keyFn?)`: global dedupe by key with a `Set` (memory grows with the number of distinct keys; `dedupe` stays consecutive-only).
  - `enumerate(start = 0)` emitting `[index, item]`.
  - `scan(fn, init)`: every running accumulation, not the seed; `accumulate(fn, init)` with both arguments required.
  - `fromTransducer(t)` returns `{ sync, async }`, equal to `transduceSync(t)` and `transduceAsync(t)`, so a stateful operator can be written once as a transducer.

  `window` and `distinct` take part in `held()`/`drop()` on `transducePush`.

- fc5b5ad: Breaking: `zipSync` and `zipAsync` take an iterable of iterables and an options bag, shaped like the native `Iterator.zip(iterables, { mode, padding })`.

  ```js
  // before
  zipSync([1, 2, 3], ["a", "b"]);
  zipAsync(a, b, c);
  zipLongestSync(0, [1, 2, 3], ["a"]);

  // after
  zipSync([
    [1, 2, 3],
    ["a", "b"],
  ]);
  zipAsync([a, b, c]);
  zipSync([[1, 2, 3], ["a"]], { mode: "longest", padding: [0, 0] });
  ```

  - `mode` is `"shortest"` (the default, as before), `"longest"` (`padding` is an iterable with one value per input by position; a missing one is `undefined`; an input that ended is not closed) or `"strict"` (a `TypeError`, after closing the open inputs, when the lengths differ).
  - Types keep the tuple: `zipSync([[1, 2], ["a", "b"]])` yields `[number, string]`; `mode: "longest"` adds the padding type.
  - With no inputs the zip is empty. `zipSync()` used to be an endless stream of `[]`; `zipLongestSync(fill)` already was empty.
  - New `zipKeyedSync` / `zipKeyedAsync`: an object of iterables in, objects with the same keys out (null-prototype objects, like `Iterator.zipKeyed`); `padding` is an object.
  - The old positional call `zipSync(a, b)` (two or more arguments with an iterable second one), `zipSync()` and a non-iterable first argument throw a `TypeError` that names the new form (`zipSync([a, b])`). A one-argument call is not caught when its argument is an iterable of iterables: the old `zipSync(["ab", "cd"])` (`[["ab"], ["cd"]]`) now transposes to `[["a", "c"], ["b", "d"]]`, and `zipSync(arrayOfArrays)` transposes too. Search for one-argument calls when upgrading.
  - Types: any iterable of iterables is accepted (an array keeps the tuple; a `Set` or a generator gives `T[]` rows). `zipKeyedSync`/`zipKeyedAsync` with `mode: "longest"` type a key without a padding entry as `T[K] | undefined`.
  - An iterator passed twice gets `return()` once per position (twice) when the zip closes its inputs, as the native method does; `roundRobin` and `interleave` close it once.
  - `zipLongestSync(fill, ...iterables)` and `zipLongestAsync` keep their signature and are `@deprecated` thin wrappers over `{ mode: "longest", padding }`.
  - Closing and pull behavior are unchanged: an input that threw is never closed again, the rest are closed once on error or early exit, and `zipAsync` pulls every open input in parallel. `compressSync`/`compressAsync` use the new form internally.
  - Run on this library's own implementation in every engine; the conformance test compares with the native `Iterator.zip` when an engine has it.

  Migration for consumers: wrap the inputs in an array (`zipAsync(a, b)` becomes `zipAsync([a, b])`), and replace `zipLongest*` at your leisure. Code pinned to an older version is not affected.

### Patch Changes

- 700508b: `firstSync`/`firstAsync` and `nthSync`/`nthAsync` now close the source (`return()`) after taking the value, and no longer pull past it (`nth` reads exactly n + 1 items). `firstAsync` accepts sync iterables without a signal, and `firstAsync`/`nthAsync` with a `signal` remove their abort listener when they return and no longer close a source whose own `next()` threw. A negative or `NaN` `n` in `nth` still returns the default value. Refs #130.
- 02823ae: Docs: remove references to the `@johnhenry/iteration/combinatorics` subpath and the `productAsync`/`permutationsAsync`/`combinationsAsync` functions, which no longer exist (enumeration is `Combinatorics.*` in `@johnhenry/math`; a dedicated `@johnhenry/combinatorics` package is planned). The stated Node floor is now 26, matching `engines.node`. Adds a test that every `@johnhenry/iteration/<subpath>` named in the docs is a real export.
- a1171dd: `require("@johnhenry/iteration")` (and every subpath) works from CommonJS: the `exports` map had no `"require"`/`"default"` condition, so Node threw `ERR_PACKAGE_PATH_NOT_EXPORTED` even though `require(esm)` is supported; each entry now has a `"default"` condition pointing at the same file, and the smoke test loads the package by name instead of by path. README fixes: the `emptySync`/`emptyAsync` example used them as functions, the async `teeAsync` example iterated with `for…of` and a `transduce` that does not exist, and the `filter` example used `map`. `docs/reference.md` is now generated from the JSDoc (`npm run docs`) and covers every export; a test fails if it goes stale. Added JSDoc for the exports that had none, and moved the `teeSync`/`teeAsync` docs onto the functions. Internal: the `zipKeyed*` signatures no longer use the `{}` type.
- e4c5309: `mapConcurrentAsync`, `prefetchAsync` and `abortable` (with a signal) no longer call `return()` on a source whose own `next()` threw, matching the iterator protocol and the rest of the package. Every other exit still closes the source once.
- c6e4ae9: `islice`, `dropWhile` and `groupBy` (sync and async) now close their source when the consumer stops early or a callback throws, and leave it alone when the source's own `next()` threw. `islice` tests its bound before pulling, so `islice(src, 3)` reads exactly three items and `islice(src, 0)` reads none. `isliceAsync`, `dropWhileAsync` and `groupByAsync` now accept synchronous iterables as well as async ones.
- c58ec23: `reduceSync`/`reduceAsync` (and so `transduceSync`/`transduceAsync`) drain a step's pending emissions by index instead of `Array#shift()`, so a step that emits many items at once is linear rather than quadratic (100k items: about 1.6 s down to under 50 ms). Emission order, `.complete` flush, HALT behavior and the shared buffer are unchanged.
- 5623fdf: The eager pumps behind `throttleAsync`, `debounceAsync`, `sampleAsync`, `latestAsync`, `combineLatestAsync` and `withLatestFromAsync` now yield to the event loop after a few hundred consecutive items (or about 8 ms of continuous work). Before, a source that resolved on microtasks alone kept the pump in a loop that never reached a macrotask, so timers never fired: `throttleAsync(1, source)` over three million such items emitted 2 values instead of about a thousand, and an infinite source could not be aborted.

  The yield uses the host's `setImmediate` / `MessageChannel` / `setTimeout` captured when the package loads, so fake timers installed later by a test framework (`mock.timers.enable()`, fake-timers libraries) do not make a pump over more than a few hundred microtask items wait for a tick that never comes. `Clock` gained an optional `yield(): Promise<void>`: behavior-relevant for hosts that inject a `clock` into `debounceAsync` / `throttleAsync`, because the time pumps use the clock's `yield()` when it is supplied (otherwise the captured real yield, which needs a real macrotask every few hundred consecutive items). The pump no longer throws where `performance` is undeclared, and in a host without `setImmediate` the `MessageChannel` port stays referenced while a yield is pending.

## 0.1.1

### Patch Changes

- be09888: `held()`/`drop(predicate)` no longer leave a dropped item referenced by derived keys. `partitionBy` re-derives its open run's key from the run's last surviving item after a drop, and `dedupe` keeps the item its last key came from so `drop(predicate)` tests that item (as well as the key) and forgets the key when it matches. Neither makes an operator emit early.

## 0.1.0

### Minor Changes

- 5a0fb11: `transducePush` pipelines have `held()` and `drop(predicate)`, to see and let go of what stateful transducers keep between steps (a half-full `group`, `partitionBy`'s open run, `accumulate`'s running value, `dedupe`'s last key). Dropping never emits early or changes a batch beyond leaving the dropped items out. `ReducerStep` gains optional `held`/`drop`, cascaded like `complete`.

## 0.0.1

### Patch Changes

- 7b1ca17: Live values and events (#83). Non-breaking: every existing export keeps its signature and default behaviour; new behaviour comes only from new exports and new optional arguments.

  - **New combinators** (`@johnhenry/iteration/combine`): `mergeAsync(...iterables, { signal })`, `combineLatestAsync(inputs, { signal, initial, endOn })` (array or record inputs, latest-wins coalescing), `withLatestFromAsync(source, others, { signal })`, `latestAsync(iterable, { signal })` (conflation), and `sampleAsync(source, trigger, { signal })`. Each closes every input on end, error, abort, and early consumer exit.
  - **New time operators** (`@johnhenry/iteration/time`): `debounceAsync(ms, iterable, { clock, signal })` and `throttleAsync(ms, iterable, { leading, trailing, clock, signal })`, with an injectable `Clock` (`{ setTimeout, clearTimeout, now }`, default `systemClock`).
  - **`transducePush(...transducers)`** returns `{ step, complete, halted }` to drive transducers one value at a time, with the same composition order, `.complete` flush and `HALT` as `transduceSync`.
  - **New options:** `teeSync`/`teeAsync` take an optional `{ limit, overflow: "wait" | "drop-oldest" | "error" }` (default still unbounded; `"wait"` is `teeAsync`-only). `AsyncChannel` takes `errors: "value" | "throw"` (default `"value"`, the existing behaviour).
  - **Fix:** `zipSync`, `zipAsync`, `zipLongestSync` and `zipLongestAsync` now close (`return()`) every input that has not ended when the zip ends, an input throws, or the consumer exits early. Previously the other inputs were left open.
  - **Fix:** concurrent `AsyncChannel#take()` calls are served FIFO. Previously a second waiting `take()` replaced the first, which never resolved. The same single-slot state also lost the next `put()` after `throw()` rejected a waiting `take()`; that is fixed too.

- 58fdc16: Fix #85: the stateless built-in transducers (`map`, `filter`, `take`, `drop`, `reject`, `tap`, `dedupe`, `interpose`, `accumulate`) now forward the `.complete` flush to the transducers after them, as the README's step protocol already requires ("`.complete` must cascade to the inner step's own `.complete`"). Previously each returned a step with no `.complete`, so a stateful transducer placed after one of them never flushed: `transduceSync(map(f), group(2))([1, 2, 3])` yielded `[[1, 2]]` and silently dropped the trailing `[3]`. The same applied to `partitionBy`, `transduceAsync` and `transducePush`. Pipelines like these now also yield the trailing items that were previously dropped (here, `[[1, 2], [3]]`). Pipelines whose stateful transducer comes first, or that have none, are unchanged.
