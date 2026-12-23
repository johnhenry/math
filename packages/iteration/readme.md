# @johnhenry/iteration

This module implements a number of asynchronous iterator building blocks inspired by constructs from [Python](https://docs.python.org/3/library/itertools.html), APL, Haskell, and SML. Each has been recast in a form suitable for JavaScript.

The module standardizes a core set of fast, memory efficient tools that are useful by themselves or in combination. Together, they form an “iterator algebra” making it possible to construct specialized tools succinctly and efficiently in pure JavaScript.

### Native Iterator Helpers interop

Since this library's original release, JavaScript gained native **Iterator Helpers** (`Iterator.prototype.map/filter/take/drop/flatMap/reduce/toArray/forEach/some/every/find`, `Iterator.from`, shipped as ES2025 in Node 22+ and current Chrome/Firefox/Safari), covering much of this library's original *synchronous* transformation story directly in the language. Where a sync function here is fully covered by a native helper, its implementation leans on `Iterator.from(iterable)` rather than a hand-rolled generator.

**Async Iterator helpers are not shipped** (no `AsyncIterator` global, and no `map` on async iterators, in Node 26.12), so the async half of this library remains hand-rolled and is where it continues to add the most value; every sync function here has an async dual for exactly this reason. See [docs/discussion/python-itertools.md](./docs/discussion/python-itertools.md) for the full design rationale and a function-by-function comparison to Python's `itertools`.

#### Native Iterator Helpers status (as of Node 26.12)

Checked with `node -e` on Node 26.12.1. "Native" means present on `Iterator` or `Iterator.prototype` in that release.

| Feature | Native in Node 26.12 | What this package does |
| --- | --- | --- |
| `Iterator.concat` | yes | ships its own `concatSync` / `concatAsync` (also `chainSync` / `chainAsync`), written by hand; it never calls the native method, and the async form has no native counterpart |
| `Iterator.zip`, `Iterator.zipKeyed` | **no** | ships its own `zipSync` / `zipAsync` and `zipKeyedSync` / `zipKeyedAsync`, shaped like the proposed `Iterator.zip(iterables, { mode, padding })`; it never calls a native one (the conformance test compares with it when an engine has it) |
| `Iterator.range` | **no** | ships its own `rangeSync` / `rangeAsync`, shaped like the proposal |
| `Iterator.prototype.chunks`, `.windows` | **no** | ships `chunkedSync` / `chunkedAsync` and `windowedSync` / `windowedAsync` (and the `group` and `window` transducers) |
| `Iterator.prototype.includes`, `.join` | **no** | no equivalent function; `someSync(x => x === v, it)` and `[...it].join()` do the job |
| `Iterator.prototype.map`, `filter`, `take`, `drop`, `flatMap` | yes | sync: no `mapSync` / `filterSync` / `flatMapSync` on purpose, use the native methods. Async: `mapAsync`, `filterAsync`, `flatMapAsync` are here (the `take` / `drop` transducers cover both) |
| `Iterator.prototype.reduce`, `toArray`, `forEach`, `some`, `every`, `find` | yes | sync: `foldSync`, `exhaustSync`, `forEachSync`, `someSync`, `everySync`, `findSync` mirror them (they accept any iterable, not only an iterator). Async: `foldAsync`, `exhaustAsync`, `forEachAsync`, `someAsync`, `everyAsync`, `findAsync`. (`reduceSync` / `reduceAsync` here are the streaming primitive under the transducers, not the native `reduce`) |
| `Iterator.from` | yes | used internally by some sync functions |
| `Iterator.prototype[Symbol.dispose]` | yes | not used: closing is done with `return()`, so generator `finally` blocks run in every engine |
| `AsyncIterator` helpers (`map`, `toArray`, ...) | **no** | everything async is hand-rolled |

When an engine gains one of the missing features, this package keeps its own implementation: its closing and
pull-count behavior is tested against a harness, and the signatures above are already the proposals' shape.

Requires **Node.js 26+** (`engines.node` is `>=26.0.0`; or an equivalent Iterator-Helpers-capable engine).

> **Provenance.** This library has been renamed twice, so its published history spans three names.
> It started life as [`async-itertools`](https://github.com/johnhenry/async-itertools) (now
> archived) — the 1.x releases and the "2.0" milestones described below (transducer rewrite,
> cancellation, bounded concurrency, backpressure) all happened under that name. It was then
> absorbed into a pure-TypeScript monorepo as `mallory-iteration`, with full git history preserved
> via `git subtree`. It now ships as **`@johnhenry/iteration`** from the
> [`johnhenry/math`](https://github.com/johnhenry/math) monorepo, restarted at `0.0.0` under the
> new scoped name — the version number is fresh, the code and its lineage are not.

## What's new in 0.3.0

See the [0.3.0 note](./docs/migration/0.3.0.md). In short:

- `chunkedSync(iterable, size)` and `chunkedAsync(iterable, size)`: the iterable comes first, like `windowedSync`
  and Python's `batched`. The 0.2.x order `chunkedSync(size, iterable)` still works and is `@deprecated`.
- `nthSync` / `nthAsync` return the default value for any index that is not a non-negative integer (`1.5`,
  `Infinity`, `"2"`, `null`, ...) without pulling from the source. Before, `1.5` returned the item at index 2 and
  `Infinity` read the whole source.
- `teeSync()` / `teeAsync()` without `num` still throw a `RangeError`, now worded "num is required: an integer >= 1".
- The license file ships as `LICENSE` (it was `MIT-LICENSE.txt`, with an older copyright line).
- New [Argument conventions](#argument-validation) for sizes, indices and argument order.

## What's new in 0.2.0

Several breaking changes: **see the [migration note](./docs/migration/0.2.0.md)** for every one, with
before and after. In short:

- `zipSync` / `zipAsync` take `zipSync([a, b], { mode, padding })`; the old positional call throws, and a
  one-argument call is re-read as a list of inputs. New `zipKeyedSync` / `zipKeyedAsync`.
- Closing one `teeSync` / `teeAsync` branch no longer closes the source until every branch has closed.
- `take(n)` stops after its nth item (new `HALT_AFTER`), so it pulls `n` items, not `n + 1`;
  `transducePush(...).halted` turns `true` on that push.
- Sizes and counts throw a `RangeError` at the call ([Argument validation](#argument-validation)).
- New: `chunked`, `scan`, `intersperse`, `tap`, `reject`, `roundRobin`, `interleave`, `partition`, `range`,
  `mapAsync` / `filterAsync` / `flatMapAsync`, six transducers, `fromTransducer`, `isIterable`.
- `require("@johnhenry/iteration")` works from CommonJS.

## What's new in 0.0.1

Additions for carrying **live values and events**. Every existing export keeps
its signature and default behaviour.

- **Combinators** (`@johnhenry/iteration/combine`): `mergeAsync`,
  `combineLatestAsync`, `withLatestFromAsync`, `latestAsync`, `sampleAsync`.
- **Time operators** (`@johnhenry/iteration/time`): `debounceAsync`,
  `throttleAsync`, with an injectable `clock`.
- **`transducePush`**: drive transducers one value at a time, with no iterator.
- **Options:** `teeSync`/`teeAsync` take `{ limit, overflow }`, and
  `AsyncChannel` takes `errors: "value" | "throw"`.
- **Fixes:** `zipSync`/`zipAsync`/`zipLongestSync`/`zipLongestAsync` now close
  every input when the zip ends, errors or is exited early, and concurrent
  `AsyncChannel#take()` calls are now served FIFO (a second waiting `take()`
  used to replace the first, which then never resolved).

## What's new in 2.0

- **Transducer protocol rewritten (memory-leak fix).** In the 1.x line the
  transduce engine threaded its accumulator as an iterable that every step
  wrapped in a fresh generator (`conjoin(init, item)`), retaining one
  generator object *per item processed* (~176 bytes/item) — unbounded heap
  growth on long streams. In 2.0 the accumulator is a plain array used as a
  **pending-emission buffer**: the innermost step pushes emitted items onto
  it and `reduceSync`/`reduceAsync` drain it after each step, so memory
  stays flat no matter how many items flow through. Observable behavior of
  `transduceSync`/`transduceAsync` and every built-in transducer is
  unchanged (composition order, the `.complete` flush protocol, and HALT
  early termination all work as before) — but **custom code that
  implemented the old step protocol directly** (calling
  `conjoinSync`/`conjoinAsync` as its inner reducer, or passing iterable
  accumulators to `reduceSync`/`reduceAsync`) must be updated: a step now
  receives the buffer array, calls its inner step (which pushes), and
  returns the buffer (or `HALT`). See `ReducerStep`/`Transducer` in
  `src/iterator-tools.ts`.
- **`HAULT` → `HALT`.** The early-termination sentinel is now spelled
  `HALT`; `HAULT` remains exported as a deprecated alias (same symbol).
- **TypeScript.** The library is now written in TypeScript and ships
  compiled ESM + `.d.ts` declarations from `dist/`. The transducer protocol
  is fully typed (`Transducer<In, Out>`), still with **zero runtime
  dependencies**.
- **AbortSignal support.** Async terminal consumers and `transduceAsync`
  accept an optional `{ signal }` (see below).
- **Bounded concurrency.** New `mapConcurrentAsync` and `prefetchAsync`
  (see below).
- **AsyncChannel backpressure.** `put()` now returns a promise that waits
  for capacity instead of throwing `"cache full"` (see below).

### Naming conventions (worth knowing before you alias/re-export)

Some names here are deliberate and easy to misread; downstream consumers
who remap names should keep these distinctions:

- **`countSync`/`countAsync`** (and `countBig*`) are **integer sequence
  generators**, mirroring Python's `itertools.count` — not "count the
  items" (that's `quantifySync`/`quantifyAsync`).
- **`reduceSync`/`reduceAsync`** are the **streaming primitive** under
  `transduce*` (they yield each emitted item); the **terminal**
  reduce-to-one-value operation is **`foldSync`/`foldAsync`**.
- **`group(n)`** (transducer) chunks by **fixed size**;
  **`groupBySync`/`groupByAsync`** (and the `partitionBy` transducer)
  group **consecutive runs by key**.

### CommonJS / `require()`

This package ships compiled ESM (`"type": "module"`, `dist/*.js` built from
TypeScript source) — but it's still directly usable from CommonJS. Node's
native `require(esm)` support (stable and unflagged since Node 22.12, so well
below this package's Node 26 floor) lets `require()` load an ES module
synchronously:

```javascript
const { countSync, someAsync } = require("@johnhenry/iteration");
```

No separate CJS build or `"require"` condition in `package.json`'s `exports` is needed or provided — `require(esm)` resolves through the same ESM files everything else uses. This is verified in CI (`scripts/require-esm-smoke-test.cjs`), not just documented.

## Installation

```bash
npm install @johnhenry/iteration
```

## Production

Generally, you'll use this library to transform existing iterators; but we provide a number of different methods to create iterators as well.

### `emptySync` & `emptyAsync`

Create empty iterators

```javascript
import { emptySync, emptyAsync } from "@johnhenry/iteration";
for (const a of emptySync) {
  // dream the impossible
}
for await (const a of emptyAsync) {
  // do the impossible!
}
```

### `countSync` & `countBigSync`; `countAsync` & `countBigAsync`

Create a sequence of integers. **The upper bound is inclusive**: `countSync(3)` yields `0, 1, 2, 3`,
not `0, 1, 2`. For a half-open range (Python's `range`) use [`rangeSync`](#rangesync--rangeasync).

```javascript
import {
  countSync,
  countBigSync,
  countAsync,
  countBigAsync,
} from "@johnhenry/iteration";
for (const a of countSync(0, 9)) {
  console.log(a);
} // logs 0, 1, 2, 3, 4, 5, 6, 7, 8, 9
for (const a of countBigSync(9n, 0n)) {
  console.log(a);
} // logs 9n, 8n, 7n, 6n, 5n, 4n, 3n, 2n, 1n, 0n
for await (const a of countAsync(0, 9)) {
  console.log(a);
} // logs 0, 1, 2, 3, 4, 5, 6, 7, 8, 9
for await (const a of countBigAsync(9n, 0n)) {
  console.log(a);
} // logs 9n, 8n, 7n, 6n, 5n, 4n, 3n, 2n, 1n, 0n
[...countSync(0, 4, 2)]; // [0, 2, 4]
[...countSync(4, 0, 2)]; // [4, 2, 0]: the increment is a magnitude, in either direction
```

`inc` must be positive and finite (a positive bigint for `countBig*`): `countSync(0, 3, 0)`, a negative
or `NaN` increment used to never end and now throw a `RangeError` at the call. A wrong type is a
`TypeError`.

### `syncFrom` & `asyncFrom`

Create iterators from given items

```javascript
import { syncFrom, asyncFrom } from "@johnhenry/iteration";
for (const a of syncFrom(1, 2, 3)) {
  console.log(a);
} // logs 1, 2, 3
for await (const a of asyncFrom(4, 5, 6)) {
  console.log(a);
} // logs 4, 5, 6
```

### `zipSync` & `zipAsync`

Zip several iterables together. The call is shaped like the native
`Iterator.zip(iterables, { mode, padding })`: one iterable of iterables, then an
options bag. `zipAsync` pulls the next value from every open input in parallel
each round, and accepts a mix of sync and async iterables.

```javascript
import { zipSync, zipAsync } from "@johnhenry/iteration";
for (const pair of zipSync([[1, 2, 3], ["a", "b", "c"]])) {
  console.log(pair);
} // logs [1,'a'], [2,'b'], [3,'c']
for await (const pair of zipAsync([[1, 2, 3], ["a", "b"]])) {
  console.log(pair);
} // logs [1,'a'], [2,'b'] -- stops at the shorter input

[...zipSync([[1, 2, 3], ["a"]], { mode: "longest", padding: [0, "-"] })];
// [[1,'a'],[2,'-'],[3,'-']]
[...zipSync([[1, 2], ["a"]], { mode: "strict" })]; // throws a TypeError
```

| `mode` | When inputs differ in length |
| --- | --- |
| `"shortest"` (default) | stops when any input ends and closes the others |
| `"longest"` | goes on until every input has ended; `padding` (an iterable) gives one value per input by position, a missing value is `undefined`; an input that ended is not closed |
| `"strict"` | throws a `TypeError` when the inputs do not all end together, after closing the ones still open |

With no inputs the zip is empty (as in Python and the native method). The
types keep the tuple: `zipSync([[1, 2], ["a", "b"]])` yields `[number, string]`,
and `mode: "longest"` adds the padding type (`T[K] | P`; the padding type is
`undefined` when there is none, and a padding iterable shorter than the input
list also yields `undefined` for the rest, which the type does not show).
Passing the same iterator twice advances it once per position, alternately,
as the native method does, and the zip calls its `return()` once per position
(twice) when it closes the inputs, as the native method does; `roundRobin` and
`interleave` close such an iterator once. Strings are accepted as inputs (the native method
rejects them).

`zipKeyedSync` / `zipKeyedAsync` take an object of iterables and yield
objects with the same keys (null-prototype objects, as `Iterator.zipKeyed`
makes). `padding` is an object keyed the same way.

```javascript
[...zipKeyedSync({ a: [0, 1], b: [3, 4, 5] }, { mode: "longest", padding: { a: -1 } })];
// [{ a: 0, b: 3 }, { a: 1, b: 4 }, { a: -1, b: 5 }]
```

When the zip ends (the shortest input runs out), when an input throws, when a
strict zip finds unequal lengths, or when the consumer exits early, every
input that has not ended is closed with `return()`, so generator `finally`
blocks and the resources they guard are released. An input that ended or
threw is not closed again. `zipAsync` does not take a `{ signal }`; wrap it in
`abortable` for cancellation.

**Migrating from the positional form.** `zipSync(a, b)` and `zipAsync(a, b)`
became `zipSync([a, b])` and `zipAsync([a, b])`. `zipLongestSync(fill, ...iterables)` and
`zipLongestAsync` keep working as deprecated wrappers over
`{ mode: "longest", padding }`; they now agree with `zipSync` that no inputs
gives an empty zip.

Which old calls fail, and which do not:

- **Throw a `TypeError` that names the new form:** every call with two or more
  arguments whose second argument is an iterable (arrays, strings, Sets, Maps,
  generators, async iterables), so `zipSync(a, b)` and `zipAsync(a, b, c)` with
  any kind of input; a first argument that is not an iterable (a string, a
  number, `undefined`, so `zipSync()` too); and a one-argument call whose
  elements are not iterable (`zipSync([1, 2, 3])`).
- **Do not throw; they are read as the new form:** a one-argument call whose
  argument is an iterable of iterables. The old `zipSync(["ab", "cd"])` gave
  `[["ab"], ["cd"]]` (each item in a one-element tuple); it now gives
  `[["a", "c"], ["b", "d"]]`, and `zipSync(arrayOfArrays)` now transposes it.
  Search your code for one-argument `zipSync`/`zipAsync` calls when upgrading.
- Calls that already used `zipLongest*` are unchanged.

The library always runs its own implementation; it does not branch to a
native `Iterator.zip`. The conformance test in `test/zip.test.ts` compares
`zipSync` with the native method whenever an engine has it, and also checks a
literal table of the proposal's behaviors everywhere.

## Transformation: transducers

This library employs transducers,
(see [this](https://clojure.org/reference/transducers)),
to transform iterators.

This library provides two methods
-- `transduceSync` and `transduceAsync` --
to apply transducers to synchronous
and asynchronous iterators.

```javascript
import { transduceSync } from "@johnhenry/iteration";
// import { transduceSync } from "@johnhenry/iteration/transduce";
for (const item of transduceSync(/*list of transducers*/)(/*some iterator*/)) {
  // do something with transduced item
}
```

```javascript
import { transduceAsync } from "@johnhenry/iteration";
// import { transduceAsync } from "@johnhenry/iteration/transduce";
for await (const item of transduceAsync(/*list of transducers*/)(/*some asynchronous iterator*/)) {
  // do something with transduced item
}
```

### Stopping early: `HALT` and `HALT_AFTER`

A step ends the stream in one of two ways:

- Returning `HALT` means "stop now and discard what this step emitted".
- Setting `buffer[HALT_AFTER] = true` on the buffer the step returns means
  "emit everything in the buffer, then stop". The driver
  (`transduceSync`, `transduceAsync`, `transducePush`) drains the buffer,
  clears the mark and closes the source without pulling it again.

`take(n)` uses `HALT_AFTER` on its nth item, so it pulls exactly `n` items
from the source (`take(0)` pulls none), and `transducePush(...).halted` is
`true` as soon as the nth item has been returned. Steps you write yourself
need no change: push onto the buffer and return it, or return `HALT`, as
before. A step that emits several items per input (like `interpose`) must
not drop the mark when it appends after the inner step has set it.

The mark that `take(0)` puts on the step function itself ("done before the
first item") is forwarded by the built-in transducers only. A transducer you
write that wraps `take(0)` (or any step that returns a new function) does not
forward it: the source is then pulled once and the pipeline halts on that
item, the same as `take` behaved before `HALT_AFTER`.

`take(n)`, `drop(n)` and `group(n)` throw a `RangeError` when the size is not
an integer `>= 0` (`group`: `>= 1`; `Infinity` is accepted by `take` and
`drop` only). The error is thrown when the transducer is created.

In addition, the library provides
a number of built-in transducers
that can be applied.

### `map`

Similar to [Array.prototype.map](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map),
maps items with a given transformation function.

```javascript
// import { transducers } from "@johnhenry/iteration";
// const { map } = transducers;
import { map } from "@johnhenry/iteration/transducers";
const addOne = map((x) => x + 1);
const abs = map(Math.abs);
for (const x of transduceSync(addOne, abs)([-3, -2, -1, 0, 1, 2, 3])) {
  console.log(x);
}
// logs: 2, 1, 0, 1, 2, 3, 4
```

### `filter`

Similar to [Array.prototype.filter](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/filter),
filters items that do not match a given predicate

```javascript
import { filter } from "@johnhenry/iteration/transducers";
const removeStrings = filter((x) => typeof x !== "string");
const keepPositive = filter((x) => x > 0);
for (const x of transduceSync(
  removeStrings,
  keepPositive
)(["alice", -3, -2, "bob", -1, 0, 1, "claire", 2, 3])) {
  console.log(x);
}
// logs: 1, 2, 3
```

### `accumulate`

Apply function successively to items in iterator.
Similar to `Array.prototype.reduce`.

```javascript
import { accumulate } from "@johnhenry/iteration/transducers";
const sum = accumulate((a, b) => a + b, 0);
for (const x of transduceSync(sum)([1, 2, 3, 4])) {
  console.log(x);
}
// logs: 1, 3, 6, 10
```

### `group`

Place items into groups of size N. A trailing, under-sized group is flushed
once the source is exhausted (via the transducer completion protocol — see
`transduceSync`/`transduceAsync`), wherever `group` sits in the pipeline:
every built-in transducer forwards the flush to the transducers after it.
(Before 0.0.1, the stateless built-ins did not, so `map(f)` followed by
`group(2)` silently dropped the trailing group.)

```javascript
import { group } from "@johnhenry/iteration/transducers";
const triplet = group(3);
for (const x of transduceSync(triplet)([1, 2, 3, 4, 5, 6, 7])) {
  console.log(x);
}
// logs: [1, 2, 3], [4, 5, 6], [7]
```

### `take`

Take only the first N items and drop the rest (see 'drop'). It reads exactly `N` items from the source
(see [Stopping early](#stopping-early-halt-and-halt_after)).

```javascript
import { take } from "@johnhenry/iteration/transducers";
const take5 = take(5);
for (const x of transduceSync(take5)([1, 2, 3, 4, 5, 6, 7, 8, 9])) {
  console.log(x);
}
// logs: 1, 2, 3, 4, 5
```

### `drop`

Drop the first N items and take the rest (see 'take'). Previously named
`reject` — renamed since `reject` now names the predicate-based complement
of `filter`, below.

```javascript
import { drop } from "@johnhenry/iteration/transducers";
const dropDozen = drop(12);
for (const x of transduceSync(dropDozen)([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14,
])) {
  console.log(x);
}
// logs 13, 14
```

### `reject`

Reject items matching a predicate and keep the rest — the complement of
`filter` (see 'filter'). Mirrors Python's `itertools.filterfalse`.

```javascript
import { reject } from "@johnhenry/iteration/transducers";
const rejectEven = reject((x) => x % 2 === 0);
for (const x of transduceSync(rejectEven)([1, 2, 3, 4, 5])) {
  console.log(x);
}
// logs 1, 3, 5
```

### `dedupe`

Skip consecutive duplicate items (by key). Mirrors the `unique_justseen`
recipe documented in Python's itertools docs — the transducer-pipeline,
adjacent-only counterpart to `uniqueSync`/`uniqueAsync` (which dedupe
globally, across the whole stream, not just neighboring items).

```javascript
import { dedupe } from "@johnhenry/iteration/transducers";
for (const x of transduceSync(dedupe())([1, 1, 2, 2, 1, 1, 3])) {
  console.log(x);
}
// logs 1, 2, 1, 3 -- note the non-adjacent 1s both survive
```

### `interpose`

Insert a separator between consecutive emitted items — not before the
first item, and not after the last.

```javascript
import { interpose } from "@johnhenry/iteration/transducers";
for (const x of transduceSync(interpose(","))([1, 2, 3])) {
  console.log(x);
}
// logs 1, ',', 2, ',', 3
```

### `partitionBy`

Group consecutive items sharing a key into arrays, emitting each completed
group as soon as the key changes. The transducer-pipeline counterpart to
`groupBySync`/`groupByAsync`; distinct from `group`, above, which chunks by
a fixed size rather than by a shared key. Like `group`, a trailing partial
run is flushed once the source completes.

```javascript
import { partitionBy } from "@johnhenry/iteration/transducers";
for (const x of transduceSync(partitionBy())([1, 1, 2, 1, 1])) {
  console.log(x);
}
// logs [1, 1], [2], [1, 1]
```

### `tap`

Call `fn(item)` for its side effect and pass the item through unchanged.
RxJS-style, for debugging or instrumenting a pipeline without altering its
values.

```javascript
import { tap } from "@johnhenry/iteration/transducers";
const logged = tap((x) => console.log("saw:", x));
for (const x of transduceSync(logged)([1, 2, 3])) {
  // "saw: 1", "saw: 2", "saw: 3" logged as a side effect;
  // x is still 1, 2, 3
}
```

### `takeWhile` and `dropWhile`

`takeWhile(predicate)` passes items while the predicate holds and stops at
the first item that fails it. That item is not emitted and the source is
closed without being read again. `dropWhile(predicate)` drops the leading
items that satisfy the predicate and passes everything after (the predicate
is not called again once an item has passed).

```javascript
import { takeWhile, dropWhile } from "@johnhenry/iteration/transducers";
[...transduceSync(takeWhile((x) => x < 3))([1, 2, 3, 1])]; // [1, 2]
[...transduceSync(dropWhile((x) => x < 3))([1, 2, 3, 1])]; // [3, 1]
```

### `flatMap` and `cat`

`flatMap(fn)` maps each item to a synchronous iterable (array, Set, string,
generator) and emits its elements in order. It handles outputs of any size in
linear time, and a `take(n)` after it stops reading the iterable (and closes
it) as soon as `n` items are out, so a `flatMap` that returns an infinite
generator is safe in front of a `take`. `cat` flattens one level: it is
`flatMap` with the identity function, and is a transducer itself, not a
function that returns one.

```javascript
import { flatMap, cat } from "@johnhenry/iteration/transducers";
[...transduceSync(flatMap((n) => Array(n).fill(n)))([1, 2, 3])]; // [1, 2, 2, 3, 3, 3]
[...transduceSync(cat)([[1, 2], [], [3]])]; // [1, 2, 3]
```

### `window`

`window(size, every = 1)` emits sliding windows of `size` consecutive items
as arrays, only once full: input shorter than `size` emits nothing, and there
is no trailing partial window (use `group` for chunks with a partial tail).
Each emission is a fresh array. A new window is emitted every `every` items;
with `every` larger than `size`, items between windows are skipped. Both
arguments must be integers `>= 1`, or a `RangeError` is thrown when the
transducer is created.

```javascript
import { window } from "@johnhenry/iteration/transducers";
[...transduceSync(window(3))([1, 2, 3, 4])]; // [[1, 2, 3], [2, 3, 4]]
[...transduceSync(window(2, 2))([1, 2, 3, 4, 5])]; // [[1, 2], [3, 4]]
```

### `distinct`

`distinct(keyFn = identity)` emits an item the first time its key is seen
anywhere in the stream. Unlike `dedupe`, which only skips *consecutive*
repeats, it remembers every key in a `Set` (SameValueZero equality), so
**its memory grows with the number of distinct keys**; do not point it at an
unbounded stream of unique keys. `held()` lists the remembered keys and
`drop(predicate)` forgets matching ones.

```javascript
import { distinct, dedupe } from "@johnhenry/iteration/transducers";
[...transduceSync(distinct())([1, 2, 1, 3, 2])]; // [1, 2, 3]
[...transduceSync(dedupe())([1, 1, 2, 1])]; // [1, 2, 1]
```

### `enumerate`

`enumerate(start = 0)` emits `[index, item]` pairs. `start` must be an integer.

```javascript
import { enumerate } from "@johnhenry/iteration/transducers";
[...transduceSync(enumerate(1))(["a", "b"])]; // [[1, "a"], [2, "b"]]
```

### `scan`

`scan(fn, init)` emits the running accumulation after every item. The seed
is **not** emitted, so the output has exactly as many items as the input:
`scan((a, x) => a + x, 0)` over `[1, 2, 3]` gives `1, 3, 6`. Rust's
`Iterator::scan` behaves the same way; Python's
`itertools.accumulate(xs, f, initial=0)` emits the seed first (`0, 1, 3, 6`).
`scan` is `accumulate(fn, init)` with both arguments required (`accumulate`
alone defaults to summing from 0), and its state is fresh for every run.

```javascript
import { scan } from "@johnhenry/iteration/transducers";
[...transduceSync(scan((a, x) => a + x, 0))([1, 2, 3])]; // [1, 3, 6]
```

### `fromTransducer`: one implementation, sync and async

`fromTransducer(t)` returns `{ sync, async }`: `sync(xs)` is
`transduceSync(t)(xs)` and `async(xs, options)` is `transduceAsync(t)(xs, options)`
(the async one accepts sync or async iterables, and the `signal` option). Use
it to write a stateful single-input operator once, as a transducer, and get
both iterable forms with the driver owning closing and pull counts.

```javascript
import { fromTransducer, transducers } from "@johnhenry/iteration";
const { sync: windowedSync, async: windowedAsync } = fromTransducer(transducers.window(2));
[...windowedSync([1, 2, 3])]; // [[1, 2], [2, 3]]
for await (const w of windowedAsync(asyncSource)) {
  // ...
}
```

Multiple different types of transducers can be applied.

```javascript
import { map, filter, take } from "@johnhenry/iteration/transducers";
const transformation = transduceSync(
  map((x) => x + 2),
  filter((x) => x % 2),
  take(4)
);
for (const x of transformation([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14,
])) {
  console.log(x);
}
// logs 3, 5, 7, 9
```

### `transducePush`: push values in, one at a time

`transducePush(...transducers)` runs the same transducers without an
iterator, for code that receives values by callback (an event handler, a
wire in a dataflow graph). It returns `{ step(value), complete(), halted }`:
`step` returns the items that value emitted, `complete()` flushes stateful
transducers (such as a trailing partial `group`), and `halted` turns true
once the pipeline has stopped: right after the push that emitted the last item
`take(n)` allows (that push still returns its items), or after a push where a
step returned `HALT`.

```javascript
import { transducePush, transducers } from "@johnhenry/iteration";
const { group, map } = transducers;
const pipe = transducePush(group(2), map((pair) => pair.join("+")));
socket.onmessage = (event) => pipe.step(event.data).forEach(send); // "a+b", "c+d", ...
socket.onclose = () => pipe.complete().forEach(send); // a trailing "e", if any
```

#### `held()` and `drop(predicate)`: see and let go of what a pipeline keeps

Stateful transducers keep items between steps: a half-full `group`,
`partitionBy`'s open run, `accumulate`'s running value, `dedupe`'s last key,
`window`'s items, `distinct`'s keys.
`pipe.held()` returns a copy of what is held (upstream stages first), and
`pipe.drop(predicate)` lets go of the held items `predicate` matches and returns
how many. Use it when something held must go (a value removed elsewhere, a
buffer that must not keep a large object alive).

```javascript
const pipe = transducePush(group(3));
pipe.step(a);
pipe.step(b);
pipe.held(); // [a, b]
pipe.drop((x) => x === a); // 1
pipe.step(c); // [] -- still waiting for a full group of 3
pipe.step(d); // [[b, c, d]]
```

Dropping never emits and never changes what is later emitted beyond leaving the
dropped items out:

- `group` keeps waiting for its full size (the batch stays that long), and
  `complete()` flushes what is left.
- `partitionBy` removes the items from its open run and re-derives the run's
  current key from its last surviving item (so a derived key never refers to a
  dropped item); a run left empty is closed without being emitted.
- `accumulate` can't un-fold one item, so when the predicate matches its running
  value it starts again from its initial value.
- `dedupe` holds the item its last key came from as well as the key (`held()`
  lists the item first, then the key unless it is the item itself). It forgets
  the key when the predicate matches either one, so the next item passes even if
  equal to it. This covers a key derived from the item as an object.
- Stateless transducers (`map`, `filter`, ...) hold nothing and pass the hooks
  through. A custom stateful transducer takes part by setting `held` and `drop`
  on its step (as it does `complete`) and calling the inner step's.

It uses the same composition order, `.complete` flush, `HALT` and `HALT_AFTER` as
`transduceSync`: pushing every item of `xs` and then calling `complete()`
returns exactly what `transduceSync(...)(xs)` yields. What it does **not**
do:

- It does not buffer or schedule anything: each `step` runs synchronously
  and returns its output. There is no async variant; a transducer is pure.
- After `HALT`, or after `complete()`, `step` ignores its value and returns
  `[]`; it does not throw. `complete()` is idempotent.
- Like `transduceSync`, it drops what a step that returns `HALT` emitted. A step that marks its
  buffer with `HALT_AFTER` (as `take` does on its nth item) keeps what it emitted: `step` returns
  those items and `halted` is `true` after that push.

### Early termination: `HALT`

A step may return the `HALT` sentinel to stop consumption of the source and
discard what that step emitted. To stop *after* emitting (this is how `take`
works), mark the buffer with `HALT_AFTER` instead: see
[Stopping early](#stopping-early-halt-and-halt_after). Renamed from the
misspelled `HAULT` in 2.0; `HAULT` is still exported as a deprecated alias of
the same symbol.

```javascript
import { HALT, HALT_AFTER } from "@johnhenry/iteration";
```

### The step protocol (writing custom transducers)

As of 2.0, the accumulator is a plain array used as a *pending-emission
buffer*: the innermost step ("emit") pushes emitted items onto it and
returns it, and `reduceSync`/`reduceAsync` drain the buffer after each
step. A transducer transforms a step consuming its output type into a step
consuming its input type:

```typescript
type Transducer<In, Out> = (next: ReducerStep<Out>) => ReducerStep<In>;
// a ReducerStep<In> is (buffer, item: In, iterator?) => buffer | HALT,
// optionally carrying a .complete(buffer) => buffer flush method
```

Custom stateful transducers can flush buffered state once the source
iterator completes by attaching a `.complete(init)` method to the step
function they return (see `group`, above, for a worked example, and note
that `.complete` must cascade to the inner step's own `.complete`) — see
`reduceSync`/`reduceAsync` in `src/iterator-tools.ts` for the protocol.
A custom *stateless* transducer has nothing to flush, but must still pass
the flush on, or a stateful transducer after it never sees it: copy the
inner step's `.complete` onto the step you return
(`if (next.complete) step.complete = next.complete;`), as every built-in
does.

> **Migrating from 2.0:** the old protocol threaded an *iterable*
> accumulator that each step wrapped in a new generator via
> `conjoin(init, item)` — which retained one generator per item processed
> and leaked ~176 bytes/item on long streams. If you wrote a custom
> transducer with the standard curried shape
> (`(conjoin) => (init, item) => conjoin(init, item)` etc.) it keeps
> working unchanged; only code that constructed accumulator iterables
> itself, or called `reduceSync`/`reduceAsync` with an iterable `init`,
> needs updating to the array-buffer protocol.

## Python itertools parity (`@johnhenry/iteration/itertools`)

Flat, non-curried building blocks mirroring functions from Python's
[`itertools`](https://docs.python.org/3/library/itertools.html) module —
unlike the transducer factories above, these take the iterable(s) directly
and return a generator. Each has a sync and async form. The argument order follows one
rule: the iterable comes first when the other argument is a size, count, index or key
(`windowedSync(iterable, n)`, `chunkedSync(iterable, size)`, `isliceSync(iterable, ...)`), and the
function, predicate, separator or seed comes first when it transforms the elements
(`takeWhileSync(predicate, iterable)`, `scanSync(fn, init, iterable)`), as in Python. See
[Argument conventions](#argument-validation) and [Argument order](./docs/discussion/python-itertools.md#argument-order). See
[docs/discussion/python-itertools.md](./docs/discussion/python-itertools.md)
for the full comparison table and documented design divergences.

```javascript
import {
  takeWhileSync,
  dropWhileSync,
  compressSync,
  pairwiseSync,
  windowedSync,
  groupBySync,
  chainSync,
  flattenSync,
  cycleSync,
  repeatSync,
  uniqueSync,
  enumerateSync,
  starmapSync,
  zipLongestSync,
  isliceSync,
  // ...and their `*Async` duals: takeWhileAsync, dropWhileAsync, etc.
} from "@johnhenry/iteration";
// or: import { ... } from "@johnhenry/iteration/itertools";

takeWhileSync((x) => x < 3, [1, 2, 3, 4, 1]); // yields 1, 2
dropWhileSync((x) => x < 3, [1, 2, 3, 4, 1]); // yields 3, 4, 1
compressSync(["a", "b", "c", "d"], [1, 0, 1, 0]); // yields 'a', 'c'
[...pairwiseSync([1, 2, 3, 4])]; // [[1,2],[2,3],[3,4]]
[...windowedSync([1, 2, 3, 4, 5], 3)]; // [[1,2,3],[2,3,4],[3,4,5]]
[...groupBySync([1, 1, 2, 1])]; // [[1,[1,1]],[2,[2]],[1,[1]]] -- consecutive runs only
[...chainSync([1, 2], [3, 4])]; // [1,2,3,4]
[...flattenSync([[1, 2], [3, 4]])]; // [1,2,3,4]
[...isliceSync(cycleSync([1, 2, 3]), 7)]; // [1,2,3,1,2,3,1]
[...repeatSync("x", 3)]; // ['x','x','x']
[...uniqueSync([1, 1, 2, 3, 2, 1])]; // [1,2,3]
[...enumerateSync(["a", "b"])]; // [[0,'a'],[1,'b']]
[...starmapSync((a, b) => a + b, [[1, 2], [3, 4]])]; // [3,7]
[...zipLongestSync(null, [1, 2, 3], ["a", "b"])]; // [[1,'a'],[2,'b'],[3,null]] (deprecated: zipSync([...], { mode: "longest", padding }))
[...isliceSync([1, 2, 3, 4, 5, 6, 7, 8], 1, 8, 2)]; // [2,4,6,8]
```

### More flat functions

Derived from the transducers above with `fromTransducer`, so the driver owns closing and pull counts
(the source is closed on early exit and when a callback throws, and never when its own `next()`
threw). The Async twins take sync or async iterables. Callbacks of the Sync twins are synchronous. In
the Async twins, `mapAsync`, `filterAsync`, `rejectAsync` and `partitionAsync` await what the callback
returns, so an `async` predicate works (`filterAsync(async (x) => x > 2, [1, 2, 3, 4])` yields `3, 4`);
`tapAsync` and `flatMapAsync` callbacks stay synchronous.

```javascript
import {
  chunkedSync, scanSync, intersperseSync, tapSync, rejectSync,
  mapAsync, filterAsync, flatMapAsync,
} from "@johnhenry/iteration";

[...chunkedSync([1, 2, 3, 4, 5], 2)]; // [[1,2],[3,4],[5]]   (the last chunk may be short)
[...scanSync((a, x) => a + x, 0, [1, 2, 3])]; // [1, 3, 6]   (the seed is not emitted)
[...intersperseSync(",", ["a", "b", "c"])]; // ["a", ",", "b", ",", "c"]
[...rejectSync((x) => x % 2, [1, 2, 3, 4])]; // [2, 4]   (Python's filterfalse)
[...tapSync(console.log, [1, 2])]; // [1, 2], logging each
for await (const x of mapAsync(async (x, i) => x * i, asyncSource)) {}
```

- `chunkedSync(iterable, size)` throws a `RangeError` at the call unless `size` is an integer `>= 1`. The
  0.2.x order `chunkedSync(size, iterable)` still works (a numeric first argument selects it, since an iterable is
  never a number) and is `@deprecated`; two numbers throw a `TypeError`.
  `windowedSync(iterable, n)` checks `n` the same way (it used to yield forever for `0` and nothing
  for `-1`, `1.5` or `NaN`).
- `windowedSync`/`windowedAsync`, `countSync`/`countAsync` (and the `Big` forms), `chunked*` and
  `range*` are plain functions that validate their arguments at the call and return a generator. They are
  not generator functions themselves (`windowedSync.constructor.name` is `Function`), though what they
  return is a generator.
- **No `mapSync`, `filterSync`, `flatMapSync`**: native `Iterator.prototype.map/filter/flatMap` already
  do that and close their source correctly. The async helpers are not shipped yet, so `mapAsync`,
  `filterAsync` and `flatMapAsync` are here, with the native shape (`fn(item, index)`).
  `flatMapAsync`'s `fn` returns a *sync* iterable.
- **No `distinctSync`**: global dedupe by key is `uniqueSync`/`uniqueAsync`; consecutive-only is the
  `dedupe` transducer.

#### `roundRobinSync` / `interleaveSync` (and `Async`)

Take one item from each input in turn.

```javascript
[...roundRobinSync([1, 2, 3], [4], [5, 6])]; // [1, 4, 5, 2, 6, 3]  skips inputs that have ended
[...interleaveSync([1, 2, 3], [4, 5])];       // [1, 4, 2, 5]        stops when the SHORTEST ends
```

- `roundRobin` keeps everything (Python's `roundrobin` recipe). `interleave` is more-itertools'
  `interleave`: it reads a whole round before yielding from it, so an item read from an earlier input in
  the round where a later one ends is dropped, and it closes the other inputs. With no inputs both are
  empty.
- Neither is `zip` (which yields tuples) nor `mergeAsync` (which takes whichever input is ready first;
  these have a fixed order). The Async versions pull **one input at a time, in turn**, awaiting each
  before the next, so at most one `next()` is outstanding: fair and bounded, but a slow input holds up
  the rest.
- Closing: when the consumer stops or an input throws, every input still open is closed once; an input
  that ended is not, and one whose `next()` threw is not. The same iterator passed twice is pulled twice
  per round and closed once.

#### `partitionSync` / `partitionAsync`

`partitionSync(predicate, iterable)` returns `[passing, failing]` arrays. **It is eager**: it reads the
whole source and holds all of it in memory, so it never returns for an infinite source
(`partitionAsync` returns a promise). It is unrelated to the `partitionBy` transducer, which groups
consecutive runs by key. A type-guard predicate narrows both arrays.

```javascript
partitionSync((x) => x > 2, [1, 5, 2, 3]); // [[5, 3], [1, 2]]
```

#### `rangeSync` & `rangeAsync`

`rangeSync(start, stop, step)` is half-open (`stop` is not yielded), shaped like the Stage 2
`Iterator.range` proposal. `countSync` is the inclusive one.

```javascript
[...rangeSync(0, 5)]; // [0, 1, 2, 3, 4]
[...rangeSync(5, 0, -2)]; // [5, 3, 1]
[...rangeSync(0, -2)]; // [0, -1]   (the default step is -1 when stop < start)
[...rangeSync(0, 1, 0.1)]; // start + step * k, so no drift: [0, 0.1, 0.2, 0.30000000000000004, ...]
[...rangeSync(0n, 3n)]; // [0n, 1n, 2n]
rangeSync(0, Infinity); // infinite
```

A step that points away from `stop` yields nothing. A step of `0`, `NaN` or an infinite step, `NaN`
bounds and an infinite `start` throw a `RangeError` at the call; mixing numbers and bigints throws a
`TypeError` (a bigint `start` may take an infinite `stop`).

Number ranges must stay within `Number.MAX_SAFE_INTEGER` in magnitude (`start`, a finite `stop` and
`step`): beyond it consecutive values would repeat (`2 ** 53 + 1 === 2 ** 53`), so the call throws a
`RangeError`. Use bigints for big ranges: `[...rangeSync(2n ** 53n, 2n ** 53n + 4n)]`. A `-0` is never
yielded (`rangeSync(-0, 2)` starts at `0`).

## Argument validation

One rule for sizes, counts and bounds: an argument that is not valid throws a **`RangeError` at the call**,
before the first item is pulled (not at the first `next()`, and never by silently yielding nothing, the wrong
number of items, or forever). The exceptions in timing are `mapConcurrentAsync` (`concurrency`) and
`prefetchAsync` (`n`): they are async generators, so their `RangeError` arrives from the first `next()`.

**Argument conventions.** The same three rules hold in `@johnhenry/iteration` and `@johnhenry/combinatorics`.

1. **Sizes and counts** (`take`, `drop`, `group`, `windowedSync`'s `n`, `chunkedSync`'s `size`, `isliceSync`'s bounds, `repeatSync`'s `times`, `teeSync`'s `num`, `rangeSync`'s `step`, `countSync`'s `inc`): an invalid one makes iteration throw a `RangeError` at the call. In combinatorics, `r` is a size, and an invalid `r` yields nothing (or `0n` from a count).
2. **Indices** (`nthSync` / `nthAsync` in iteration, the `nth*` functions in combinatorics): never an error. An invalid, non-integer, negative (there is no negative indexing) or out-of-range index means "not found": iteration returns the default value (`undefined` unless you pass one), combinatorics returns `undefined`.
3. **Argument order**: the iterable comes first when the other argument is a size, count, index or key (`isliceSync`, `windowedSync`, `chunkedSync`, `groupBySync`, `nthSync`, `enumerateSync`, `uniqueSync`, every combinatorics function); the function, predicate, separator or seed comes first when it transforms the elements (`takeWhileSync`, `dropWhileSync`, `starmapSync`, `tapSync`, `rejectSync`, `scanSync`, `intersperseSync`, `mapAsync`, `filterAsync`). This is Python's own rule: `islice`, `batched` and `groupby` take the iterable first, `takewhile` and `starmap` the function.

See also the [Argument conventions in `@johnhenry/combinatorics`](https://opensource.johnhenry.me/combinatorics/guide/#related-packages).

| Function | Valid | Notes |
| --- | --- | --- |
| `take(n)`, `drop(n)` | integer `>= 0`, or `Infinity` | thrown when the transducer is created |
| `group(n)`, `chunkedSync` / `chunkedAsync(it, size)` | integer `>= 1` | `Infinity` is not accepted; the size-first order is deprecated |
| `window(size, every)`, `windowedSync` / `windowedAsync(it, n)`, `pairwise*` | integer `>= 1` | |
| `isliceSync` / `isliceAsync(it, start, stop, step)` | `start`, `stop` integer `>= 0` (`stop` may be `Infinity`); `step` integer `>= 1` | `null` and `undefined` mean "none" (`isliceSync(it, null, null, 2)`) |
| `repeatSync` / `repeatAsync(value, times)` | integer `>= 0`, or `Infinity` | `undefined` (the default) is `Infinity` |
| `teeSync` / `teeAsync(num)` | integer `>= 1` | there is no default: `teeSync()` throws "num is required: an integer >= 1" (an explicit size, like `take` and `chunked`) |
| `nthSync` / `nthAsync(it, n)` | integer `>= 0` | **never an error**: any other `n` (`-1`, `1.5`, `NaN`, `Infinity`, `"2"`, `2n`, `null`, `undefined`) returns the default value without touching the source |
| `countSync` / `countAsync` (and `Big`) | `inc` positive and finite | a wrong type for `inc` is a `TypeError` |
| `rangeSync` / `rangeAsync` | finite, non-zero step; number bounds within `Number.MAX_SAFE_INTEGER` | mixing numbers and bigints is a `TypeError` |
| `mapConcurrentAsync` `concurrency` | integer `>= 1`, or `Infinity` | from the first `next()` |
| `prefetchAsync(n)` | integer (`n <= 0` is plain iteration) | from the first `next()` |
| `new AsyncChannel({ limit })` | integer `>= 0`, or `Infinity` | thrown by the constructor |

A string, a bigint, `NaN`, a fraction and a negative number are all invalid wherever an integer is
required. These functions are plain functions that validate and then return a generator, so they are not
generator functions themselves (`windowedSync.constructor.name` is `"Function"`). The enumerators in
`@johnhenry/combinatorics` follow a different rule, see [Related packages](#related-packages).

## Combinatorics — `@johnhenry/combinatorics`

`product`, `permutations`, `combinations` and `combinationsWithReplacement` are not part of this package.
They live in [`@johnhenry/combinatorics`](https://opensource.johnhenry.me/combinatorics/guide/) (published on npm; source in `packages/combinatorics`
of this repository), together with `diagonalProduct`, `dependentProduct`, power sets, exact `bigint` counts and
random access. `@johnhenry/math` had the same four generators as `Combinatorics.*` statics; they were removed in
`@johnhenry/math` 0.4.0. The counting functions
(`Combinatorics.factorial`, `binomial`, `permutationsCount`, ...) stay in `@johnhenry/math`.

```javascript
import { combinations, combinationsCount } from "@johnhenry/combinatorics";

[...combinations([1, 2, 3], 2)]; // [[1,2],[1,3],[2,3]]
combinationsCount(3, 2); // 3n, the count of exactly the above
```

The `Async` duals were dropped rather than moved: they only wrapped "materialize the source, then run the same
sync generator" (these algorithms are inherently collect-then-compute, in Python too), so `exhaustAsync` from
this package plus the sync generator gives the identical result. `@johnhenry/combinatorics` is synchronous only,
but `product` pulls its first input lazily, so an infinite first input streams. To move off `Combinatorics.*`,
see "Migrating from `Combinatorics.*`" in the
[combinatorics README](https://opensource.johnhenry.me/combinatorics/guide/#migrating-from-combinatorics-in-johnhenrymath).

## Terminal consumers (`@johnhenry/iteration/consumers`)

Resolve an iterable to a single value (or a `Promise` of one), rather than
another iterable. Two families:

- **Iterator-Helper parity** — `someSync`/`everySync`/`findSync`/
  `forEachSync`/`foldSync` mirror native ES2025 `Iterator.prototype.some/
  every/find/forEach/reduce` (which sync code already gets for free via
  `Iterator.from(iterable)`); the `*Async` duals hand-roll the same behavior
  since `AsyncIterator` helpers aren't shipped yet. `foldSync`/`foldAsync`
  are named `fold`, not `reduce`, to avoid colliding with this library's own
  `reduceSync`/`reduceAsync` (an internal streaming primitive, not a
  terminal reduce-to-one-value). `someSync`/`someAsync`/`everySync`/
  `everyAsync`/`findSync`/`findAsync` all short-circuit — they won't
  exhaust an infinite source once the answer is known.
- **Summary/aggregate consumers** — `firstSync`/`lastSync`/`nthSync`/
  `quantifySync`/`minSync`/`maxSync`, borrowed from Python builtins/
  itertools-recipes and other itertools-adjacent libraries' "summary"
  namespaces. `quantifySync`/`quantifyAsync` (count items matching a
  predicate) are named after the `quantify` recipe documented in Python's
  own itertools docs — deliberately *not* `count`, which already means
  something else here (`countSync` mirrors `itertools.count`, an integer
  sequence generator; see [`countSync` & `countBigSync`](#countsync--countbigsync-countasync--countbigasync),
  above). `findSync`/`firstSync`/`lastSync`/`nthSync`/`minSync`/`maxSync`
  return `undefined` (or a caller-supplied `defaultValue`) on an
  empty/no-match input rather than throwing — this deliberately diverges
  from Python's own `min()`/`max()`, which throw without a `default`.

```javascript
import {
  someSync, everySync, findSync, forEachSync, foldSync,
  firstSync, lastSync, nthSync, quantifySync, minSync, maxSync,
  // ...and their `*Async` duals
} from "@johnhenry/iteration";
// or: import { ... } from "@johnhenry/iteration/consumers";

someSync((x) => x > 2, [1, 2, 3]); // true
everySync((x) => x > 0, [1, 2, 3]); // true
findSync((x) => x > 1, [1, 2, 3]); // 2
foldSync((a, b) => a + b, 0, [1, 2, 3, 4]); // 10
firstSync([1, 2, 3]); // 1
lastSync([1, 2, 3]); // 3
nthSync([10, 20, 30, 40], 2); // 30
nthSync([10, 20, 30, 40], 1.5, "none"); // "none"  (an index is never an error)
quantifySync([1, 2, 3, 4], (x) => x % 2 === 0); // 2
minSync(["abc", "a", "ab"], (s) => s.length); // 'a'
maxSync(["abc", "a", "ab"], (s) => s.length); // 'abc'
```

Need every item collected into an array instead? That's `exhaustSync`/
`exhaustAsync` (below) — no separate `toArraySync`/`toArrayAsync` alias is
provided.

### Cancellation: `{ signal }` (new in 2.0)

Every async terminal consumer (`someAsync`, `everyAsync`, `findAsync`,
`forEachAsync`, `foldAsync`, `firstAsync`, `lastAsync`, `nthAsync`,
`quantifyAsync`, `minAsync`, `maxAsync`) accepts an optional trailing
`{ signal }` options bag, and the function returned by `transduceAsync`
accepts one as a second argument. On abort, the source iterator is closed
(`iterator.return()` is propagated upstream) and the operation rejects with
the signal's reason — an `"AbortError"` `DOMException` by default:

```javascript
import { lastAsync, transduceAsync, transducers } from "@johnhenry/iteration";

const controller = new AbortController();
setTimeout(() => controller.abort(), 1000);

try {
  await lastAsync(slowInfiniteStream(), undefined, { signal: controller.signal });
} catch (err) {
  err.name; // 'AbortError'
}

// transduceAsync: pass { signal } when applying the pipeline to a source
const pipeline = transduceAsync(transducers.map((x) => x + 1));
for await (const item of pipeline(source, { signal: controller.signal })) {
  // ...
}
```

The underlying `abortable(iterable, signal)` async-generator wrapper is
exported too (also at `@johnhenry/iteration/abort`) if you want the same prompt,
`return()`-propagating cancellation around any `for await` loop.

## Bounded concurrency (`@johnhenry/iteration/concurrency`, new in 2.0)

### `mapConcurrentAsync`

`mapConcurrentAsync(fn, iterable, { concurrency, ordered = true, signal })`
maps `fn` over an (a)sync iterable with up to `concurrency` invocations in
flight at once. With `ordered: true` (default) results are yielded in input
order; with `ordered: false`, in completion order. The source is only
pulled while there is spare capacity (backpressure), `{ signal }` aborts
promptly even mid-`fn`, and early consumer exit / `fn` errors / abort all
close the source via `iterator.return()`.

```javascript
import { mapConcurrentAsync } from "@johnhenry/iteration";
// or: import { mapConcurrentAsync } from "@johnhenry/iteration/concurrency";

for await (const page of mapConcurrentAsync(
  (url) => fetch(url).then((r) => r.text()),
  urls,
  { concurrency: 4 }
)) {
  console.log(page.length); // input order; pass ordered: false for completion order
}
```

### `prefetchAsync`

`prefetchAsync(n, iterable)` eagerly keeps up to `n` reads in flight ahead
of the consumer in a bounded buffer, overlapping a slow producer with a
slow consumer. `n <= 0` degenerates to plain iteration; any other non-integer
`n` (including `Infinity` and `NaN`) throws a `RangeError`. Early consumer exit
closes the source via `iterator.return()`.

```javascript
import { prefetchAsync } from "@johnhenry/iteration";

for await (const record of prefetchAsync(8, slowDatabaseCursor())) {
  await expensiveProcessing(record); // next 8 reads already in flight
}
```

## Live values and events (`@johnhenry/iteration/combine`, new in 0.0.1)

Combinators for sources that produce values over time: UI events, sockets,
channels, sensors. Shared rules:

- Inputs may be async or sync iterables.
- Each takes an optional `{ signal }`. On abort it rejects with the signal's
  reason (an `"AbortError"` `DOMException` by default).
- Each closes (`return()`) every input that has not ended when it ends, when
  an input errors (the error is rethrown), when the signal aborts, and when
  the consumer exits early. An input whose `next()` is still pending is
  closed without waiting for that `next()` to settle, so a stalled source
  cannot block cleanup.
- Like every generator here, nothing starts until the first `next()`.

The "latest value" combinators (`combineLatestAsync`, `withLatestFromAsync`,
`latestAsync`, `sampleAsync`) drain some inputs **eagerly**: they keep
pulling whether or not the consumer is reading, and keep only the newest
value. That is the point for live values, but it means they do **not**
apply backpressure to those inputs, and a synchronous infinite iterable
given as one of those inputs would be drained forever. Give them event
sources, not generators of unbounded data.

Eager pumps yield to the event loop: after a few hundred consecutive items
(or about 8 ms of continuous work) a pump waits for a macrotask
(`setImmediate`, else a `MessageChannel`, else `setTimeout(0)`). So a source
that resolves on microtasks alone cannot starve timers, abort signals or I/O
callbacks. The host functions are captured when the package loads, so a test
framework that fakes the global `setImmediate`/`setTimeout` afterwards (for
example `mock.timers.enable()`) does not stall a pump. The `MessageChannel`
port is kept referenced while a yield is pending (an unref'd port could let a
host without `setImmediate` exit or hang mid-yield) and unref'd when idle.

### `mergeAsync`

`mergeAsync(...iterables, { signal })` yields each value as it arrives from
any input, and ends when every input has ended.

```javascript
import { mergeAsync } from "@johnhenry/iteration";
// or: import { mergeAsync } from "@johnhenry/iteration/combine";
for await (const event of mergeAsync(clicks, keypresses, { signal })) {
  handle(event);
}
```

It does **not** read ahead: each input has at most one `next()` pending, and
an input is asked for its next value only after its previous one has been
consumed. Inputs that are ready at the same moment are served in rotation,
so one fast (or synchronous) input cannot starve the rest. It does not tag
values with their input; map each input first if you need that.

### `combineLatestAsync`

`combineLatestAsync(inputs, { signal, initial, endOn })`: `inputs` is an
array or a record of iterables, and each output is a snapshot of the same
shape holding every input's latest value. A snapshot is emitted whenever an
input yields, once every input has a value.

```javascript
import { combineLatestAsync } from "@johnhenry/iteration";
for await (const { width, theme } of combineLatestAsync(
  { width: widths, theme: themes },
  { initial: { theme: "light" } },
)) {
  render(width, theme);
}
```

- **Latest wins:** while the consumer is busy, the snapshots it would have
  received coalesce into one, holding the newest values.
- `initial` supplies starting values for some or all inputs. It does **not**
  emit on its own: the first snapshot still waits for an input to yield.
- `endOn: "all"` (default) ends once every input has ended; `"any"` ends as
  soon as one does. A snapshot still pending is delivered first. Either way,
  an input that ends without ever having a value (and no `initial`) ends the
  output at once, since no complete snapshot could follow.
- It does **not** emit every intermediate combination, and it does not
  compare values: an input that yields the same value again still produces
  a snapshot. Each snapshot is a fresh object. An input error drops a
  snapshot that was still pending.

### `withLatestFromAsync`

`withLatestFromAsync(source, others, { signal })` pairs each value of
`source` with the latest value of each of `others` (an array or a record),
yielding `[value, snapshot]`. This is the "an event samples values" pattern.

```javascript
import { withLatestFromAsync } from "@johnhenry/iteration";
for await (const [click, { price, qty }] of withLatestFromAsync(buyClicks, { price: prices, qty: quantities })) {
  placeOrder(price, qty);
}
```

`source` is pulled as the consumer reads; `others` are drained eagerly.
Values of `others` do **not** produce output by themselves. Source values that
arrive before every one of `others` has a value are **dropped**, not
buffered. An input in `others` that ends keeps its last value. The output
ends when `source` ends.

### `latestAsync`

`latestAsync(iterable, { signal })` conflates a source: it drains the source
eagerly and keeps only the newest value not yet read. `next()` returns that
value, or waits for the next one.

```javascript
import { latestAsync } from "@johnhenry/iteration";
for await (const position of latestAsync(pointerMoves)) {
  await expensiveRender(position); // never falls behind: stale positions are skipped
}
```

It does **not** repeat a value: each value is returned at most once, so a
consumer faster than the source waits. It ends after the source ends and
its last value has been read. A source error is rethrown on the next read,
and an unread value is dropped. Closing it closes the source.

### `sampleAsync`

`sampleAsync(source, trigger, { signal })`: on each `trigger` value, yields
the latest `source` value, if the source has produced one yet.

```javascript
import { sampleAsync } from "@johnhenry/iteration";
for await (const position of sampleAsync(pointerMoves, animationFrames)) {
  draw(position);
}
```

Unlike RxJS `sample`, it does **not** skip a trigger when the source has not
changed since the last one: the same value is yielded again. Triggers that
fire before the source has a value yield nothing. The source is drained
eagerly and the trigger is pulled as the consumer reads. It ends when the
trigger ends; a source that ends keeps its last value.

## Time operators (`@johnhenry/iteration/time`, new in 0.0.1)

`debounceAsync` and `throttleAsync` drain their source eagerly (timing
depends on when values arrive, not on when you read them) and queue what
they emit until it is read. Like the other eager pumps they yield to the event
loop every few hundred items, so a source that resolves on microtasks alone
cannot starve their timers. Both take `{ clock, signal }`. On abort, a source
error or consumer exit they clear their timer and close the source.

`clock` is `{ setTimeout(callback, ms), clearTimeout(handle), now() }`, and
defaults to `systemClock` (the host's timers and `performance.now()`). Pass
your own to drive them from a test's fake clock or from a host scheduler;
`now()` must share the time base of the delays given to `setTimeout`.
`clock` may also carry an optional `yield(): Promise<void>`; the time pumps
then use it instead of the real macrotask whenever they give timers a turn.
This matters for hosts that inject a clock: with a virtual clock whose time only
advances when told to, resolve `yield()` by advancing it, otherwise the pump
needs a real macrotask every few hundred consecutive items.

### `debounceAsync`

`debounceAsync(ms, iterable, { clock, signal })` emits a value only after
`ms` has passed with no newer value: a burst becomes its last value, `ms`
after the burst ends. When the source ends, a value still waiting is
emitted at once.

```javascript
import { debounceAsync } from "@johnhenry/iteration";
// or: import { debounceAsync } from "@johnhenry/iteration/time";
for await (const query of debounceAsync(250, searchInputs)) {
  search(query);
}
```

It has no `leading` or `maxWait` option: nothing is emitted during a burst
that never pauses. A source error is rethrown after the values already
emitted, and a value still waiting for its quiet period is dropped.

### `throttleAsync`

`throttleAsync(ms, iterable, { leading, trailing, clock, signal })` emits at
most one value per `ms` window. A value arriving while no window is open
opens one, and with `leading` (default `true`) is emitted at once. With
`trailing` (default `true`), the newest value that arrived during the
window is emitted when it closes, which opens the next window. When the
source ends, a trailing value still waiting is emitted at once.

```javascript
import { throttleAsync } from "@johnhenry/iteration";
for await (const position of throttleAsync(16, pointerMoves)) {
  draw(position); // at most one per 16 ms, and always the final position
}
```

`leading` and `trailing` cannot both be `false` (a `RangeError`). The
defaults match lodash's `throttle`, not RxJS `throttleTime` (whose
`trailing` defaults to `false`). It does **not** align windows to wall-clock
boundaries, and a source error drops a trailing value still waiting.

## Utilities

This library provides a number of iterator related utilities.

### `pause`

`pause(milliseconds, value?)` returns a promise that resolves with `value` after the delay.

```javascript
import { pause } from "@johnhenry/iteration";
console.log(await pause(100, "done")); // "done"
```

### `throwIfAborted`

`throwIfAborted(signal?)` throws the signal's `reason` (an `"AbortError"` `DOMException` by default) when the
signal has already aborted, and does nothing otherwise, including when there is no signal.

```javascript
import { throwIfAborted } from "@johnhenry/iteration";
const controller = new AbortController();
throwIfAborted(controller.signal); // nothing
controller.abort();
try {
  throwIfAborted(controller.signal);
} catch (error) {
  console.log(error.name); // "AbortError"
}
```

### `isIterable` & `isAsyncIterable` & `exhaustable`

Test whether a value is an iterable (has a callable `Symbol.iterator`), an
async iterable (has a callable `Symbol.asyncIterator`), or either.

```javascript
import { isIterable, isAsyncIterable, exhaustable } from "@johnhenry/iteration";
const iterator = (function* () {})();
const asyncIterator = (async function* () {})();
const block = {};
console.log(isIterable(iterator)); // true
console.log(isIterable([])); // true
console.log(isIterable("abc")); // true
console.log(isAsyncIterable(iterator)); // false
console.log(exhaustable(iterator)); // true
console.log(isIterable(asyncIterator)); // false
console.log(isAsyncIterable(asyncIterator)); // true
console.log(exhaustable(asyncIterator)); // true
console.log(isIterable(block)); // false
console.log(isIterable({ next() {} })); // false: a bare iterator is not iterable
console.log(isAsyncIterable(block)); // false
console.log(exhaustable(block)); // false
```

`isIterator` and `isAsyncIterator` are deprecated aliases of `isIterable` and
`isAsyncIterable`. Despite their names they always tested for iterables
(`isIterator([])` is `true`, `isIterator({ next() {} })` is `false`), so the
new names say what they do. The old names keep working.

### `exhaust` & `exhaustSync` & `exhaustAsync`

Exhaust all items from an iterable into an array: this library's "collect to an array"
(`toArray`) operation; see [Terminal consumers](#terminal-consumers-johnhenryiterationconsumers)
for other ways to resolve an iterable to a single value.
Warning: a one-shot source (a generator) is used up; an array can be read again.

```javascript
import { exhaust, exhaustSync, exhaustAsync } from "@johnhenry/iteration";
const iterator = [1, 2, 3];
const aIterator = (async function* () {
  yield 4;
  yield 5;
  yield 6;
})();
const oneTwoThree = exhaust(iterator); // [1, 2, 3]
const oneTwoThreeB = exhaustSync(iterator); // [1, 2, 3]  (an array can be read again)
const fourFiveSix = await exhaust(aIterator); // [4, 5, 6]
const again = await exhaustAsync(aIterator); // []  (the generator was used up by the line above)
```

### `teeSync` & `teeAsync`

Tee iterator onto n other iterators.
Warning: the branches consume the source you pass in. Read through the branches, not the source.

**Changed in 0.2.0:** closing one branch (`return()`, or a `break` out of a loop over it) no longer closes the
source. The source is closed once, when every branch has closed, and never when it ended or threw by itself.
Before, `[a, b] = teeSync(2)(source); a.return()` closed the source and silently truncated `b`; code that
relied on one branch to close the source must now close every branch. `num` must be an integer `>= 1`.
See the [migration note](./docs/migration/0.2.0.md#teesync-and-teeasync-the-source-closes-when-every-branch-has-closed)
and the [tee tutorial](./docs/tutorial/tee.md).

```javascript
import { teeAsync, transduceAsync, transducers } from "@johnhenry/iteration";
const { map, filter } = transducers;
const iterator = (async function* () {
  yield 1;
  yield 2;
  yield 3;
})();

const [i0, i1, i2] = teeAsync(3)(iterator);

for await (const x of i0) {
  console.log(x);
} // logs 1, 2, 3

for await (const x of transduceAsync(map((x) => x - 1))(i1)) {
  console.log(x);
} // logs 0, 1, 2

for await (const x of transduceAsync(filter((x) => x > 2))(i2)) {
  console.log(x);
} // logs 3
```

By default a branch that falls behind buffers without limit. Pass
`{ limit, overflow }` as a second argument to bound each branch's unread
items (new in 0.0.1):

```javascript
const [ui, log] = teeAsync(2, { limit: 100, overflow: "wait" })(events);
```

- `"wait"` (the `teeAsync` default when a `limit` is given): a branch that
  wants a new item waits until the slowest branch has room, which is true
  backpressure. Read the branches concurrently: draining one to the end
  while another sits unread stalls once that one holds `limit` items.
- `"drop-oldest"`: the item is delivered, and a full branch discards its
  oldest unread item, so each branch keeps its newest `limit`.
- `"error"` (the `teeSync` default when a `limit` is given): the pull throws
  a `RangeError` instead of growing a buffer past `limit`.

`teeSync` cannot block, so it does **not** support `"wait"` (a `TypeError`).
`limit` must be an integer `>= 1`. A branch you are not going to read should
be closed with `return()`: a closed branch stops receiving items and no
longer counts toward the limit.

### `AsyncChannel`

AsyncChannel is an experimental primitive object: producers `put()` items, consumers `take()` them or
iterate the channel with `for await`.

```javascript
import { AsyncChannel, CHANNEL_END } from "@johnhenry/iteration";

const channel = new AsyncChannel();
await channel.put("a");
await channel.break(); // end the channel

await channel.take(); // "a"
(await channel.take()) === CHANNEL_END; // true
```

`break()` queues the `CHANNEL_END` symbol behind the items already put. `take()` resolves with it, and
`for await` stops there without yielding it.

The constructor takes one optional object:

| Option | Default | Meaning |
| --- | --- | --- |
| `limit` | `Infinity` | how many items are held before `put()` waits: an integer `>= 0`, or `Infinity` |
| `cache` | `[]` | items already in the channel (only the first `limit` are kept) |
| `transform` | identity | applied (and awaited) to each item passed to `put()` |
| `debug` | none | called with `"put"`, `"take"`, `"break"` or `"throw"` for each of those calls |
| `errors` | `"value"` | how a queued `throw()` reaches a later `take()` (see below) |

`channel.pending()` is `true` while a `take()` is waiting for an item.

**Backpressure (new in 2.0):** `put(item)` returns a `Promise<void>` that
resolves once the channel has accepted the item — immediately while a taker
is waiting or the cache is under `limit`, otherwise **when a later `take()`
frees a slot**. It no longer throws `"cache full"` at capacity. Blocked
producers release in FIFO order, `break()` queues behind already-waiting
producers (the end marker can't overtake their items), and `limit: 0`
behaves as a rendezvous channel (each `put` waits for its `take`).

```javascript
const bounded = new AsyncChannel({ limit: 100 });
await bounded.put(item); // suspends the producer while the channel is full
```

**Concurrent takers (fixed in 0.0.1):** several `take()` calls waiting at
once are served in call order, one item each. Before 0.0.1 the channel kept
a single waiting-taker slot, so a second `take()` replaced the first, which
then never resolved. `break()` and `throw()` likewise reach only the
longest-waiting taker; the others keep waiting.

**Errors (`errors` option, new in 0.0.1):** `throw(message)` queues an error.
A `take()` already waiting when it is called always rejects. For a later
`take()`, the `errors` option decides:

```javascript
const lenient = new AsyncChannel(); // errors: "value" (default, unchanged)
await lenient.throw("bad");
await lenient.take(); // resolves with an Error object; iteration yields it

const strict = new AsyncChannel({ errors: "throw" });
await strict.throw("bad");
await strict.take(); // rejects with the Error; `for await` throws
```

With `"throw"`, only errors queued by `throw()` reject. An `Error` passed to
`put()` is still delivered as a value. The error does **not** close the
channel: items queued after it are still delivered.

```javascript
// file://declare.mjs
import { AsyncChannel } from "@johnhenry/iteration";
export const c = new AsyncChannel();
setTimeout(async () => {
  for await (const i of c) {
    console.log(i);
  }
});
```

Put items directly on an async channel.

```javascript
// file://use.mjs
import { c } from "./declare.mjs";
c.put("hello"); //logs "hello"
c.put("world"); //logs "world"
```

Automatically place items onto channels via decorators

```javascript
// file://use-websocket.mjs
import { c } from "./declare.mjs";
import { withWebSocket } from "@johnhenry/iteration/channel-decorators";
const socket = new WebSocket(/*ws url*/);
withWebSocket(c, socket);
```

```javascript
// file://use-event-emitter.mjs
import { c } from "./declare.mjs";
import { withEmitter } from "@johnhenry/iteration/channel-decorators";
const source = new EventSource(/*sse url*/);
withEmitter(c, source, "message"); // each item is a MessageEvent
```

`withEmitter(channel, emitter, data = "data", end = "end", error = "error")` listens with `addListener`
(a Node `EventEmitter`) or, if there is none, `addEventListener` (any `EventTarget`). An `EventSource` has no
`"end"` event, so call `c.break()` yourself when you close it. An error that arrives as an event object is
queued as an `Error` carrying the event's `message`, or `"<type> event"` when it has none.

## Related packages

- **[`@johnhenry/combinatorics`](https://opensource.johnhenry.me/combinatorics/guide/)** lives in the same repository, as `packages/combinatorics`.
  It enumerates products, permutations and combinations lazily as plain generators. Both packages follow the
  [Argument conventions](#argument-validation): sizes throw here and yield nothing (or `0n`) there, and an invalid
  index is "not found" in both (the default value here, `undefined` there). For example `chunkedSync(it, 0)` and
  `windowedSync(it, 0)` throw a `RangeError`, while `permutations([1, 2, 3], 1.5)` yields nothing, `nthProduct`
  returns `undefined` for an out-of-range index and the counts return `0n`.
- **[`@johnhenry/math`](../math)** has the counting functions (`Combinatorics.binomial`, `permutationsCount`,
  `factorial`, ...), which throw a `RangeError` for invalid arguments (the odd one out: math counts throw, combinatorics counts return `0n`). Its `Combinatorics.product`,
  `permutations`, `combinations` and `combinationsWithReplacement` enumerators were removed in 0.4.0 in favor of
  `@johnhenry/combinatorics`.
- **[`@johnhenry/temporals`](https://github.com/johnhenry/temporals)** `Seq` is a *re-iterable* lazy sequence:
  each pass starts over. Everything in this package consumes a *one-shot* iterable (a generator is used up
  by one pass; `teeSync` / `teeAsync` and `cycleSync` are how to read one source more than once).

The names for chunking, windowing and partitioning differ between these libraries; see the
[vocabulary page](./docs/discussion/vocabulary.md).
