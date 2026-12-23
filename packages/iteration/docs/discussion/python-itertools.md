# Comparison to Python's Itertools Library

## Design philosophy

Python's [`itertools`](https://docs.python.org/3/library/itertools.html) is a
single module of synchronous iterator building blocks. Python does have an
async iterator protocol (`__aiter__`/`__anext__`, `async for`), but its
standard library ships no async counterpart of `itertools`, so there's
nothing to compare the async half against on the Python side. That split is
this library's actual point of divergence from Python: **every function here
comes in a sync and an async form**, and the async half is the part with no
Python standard-library counterpart at all.

That split also lines up with where the JavaScript language itself has
moved since this library's original 2019 release. ES2025 shipped native
**Iterator Helpers** (`Iterator.prototype.map/filter/take/drop/flatMap/
reduce/toArray/forEach/some/every/find`, `Iterator.from`) — largely covering
what a hand-rolled *synchronous* itertools port would otherwise need to
provide. **Async Iterator helpers are still TC39 Stage 2** (unshipped), so
there's no native equivalent for the async side yet. Concretely:

- Where a sync function below is fully expressible via native Iterator
  Helpers, it's implemented as a thin wrapper around `Iterator.from(iterable)`
  (e.g. `enumerateSync`, `starmapSync`) rather than a hand-rolled generator.
- `takeWhile`/`dropWhile` have **no** native equivalent (`Iterator.prototype`
  ships `take`/`drop`, numeric only) so both sync and async forms are
  hand-rolled.
- Every async function is hand-rolled, since there's nothing native to lean
  on yet.

This makes the library's real ongoing value proposition the **async** half —
the sync half increasingly exists for API symmetry and Python-familiarity
rather than because JavaScript needs it anymore.

## Comparison table

| Python (`itertools`) | Sync | Async | Notes |
|---|---|---|---|
| `count` | `countSync`, `countBigSync` | `countAsync`, `countBigAsync` | the upper bound is **inclusive** (`countSync(3)` yields `0, 1, 2, 3`) and `inc` is a positive magnitude (a `RangeError` for `0`, a negative or `NaN`); for a half-open range use `rangeSync` |
| `chain` | `chainSync` | `chainAsync` | alias of `concatSync`/`concatAsync`; variadic form |
| `chain.from_iterable` | `flattenSync` | `flattenAsync` | single iterable-of-iterables argument; one level only, not recursive |
| `zip` (builtin, stops at shortest) | `zipSync([a, b])` | `zipAsync([a, b])` | one iterable of iterables plus `{ mode, padding }`, like the native `Iterator.zip`; `mode: "strict"` is Python's `strict=True`; `zipAsync` pulls from every input in parallel each round, not sequentially |
| `zip_longest` | `zipSync([a, b], { mode: "longest", padding })` | `zipAsync(..., { mode: "longest", padding })` | per-input padding values; `zipLongestSync(fillValue, ...iterables)` is a deprecated wrapper |
| `islice` | `isliceSync` | `isliceAsync` | same overload shape: `(iterable, stop)` or `(iterable, start, stop, step)`; `null`/`undefined` mean "none"; `start`/`stop` integers `>= 0` (`stop` may be `Infinity`), `step` an integer `>= 1`, else a `RangeError` at the call. The iterable comes first, as in Python |
| `takewhile` / `dropwhile` | `takeWhileSync` / `dropWhileSync` | `takeWhileAsync` / `dropWhileAsync` | direct ports; predicate-based complements to this library's numeric `take`/`drop` transducers |
| `compress` | `compressSync` | `compressAsync` | direct port — filters by a parallel boolean iterable rather than a predicate function |
| `filterfalse` | `rejectSync` (and the `reject` transducer) | `rejectAsync` | the predicate-based complement of `filter`; callbacks are synchronous |
| `groupby` | `groupBySync` | `groupByAsync` | **diverges** — see below |
| `pairwise` (3.10+) | `pairwiseSync` | `pairwiseAsync` | — |
| more-itertools `windowed` | `windowedSync(iterable, n)` | `windowedAsync` | sliding windows of `n`; iterable first (see [argument order](#argument-order)); a `RangeError` at the call unless `n` is an integer `>= 1` |
| `batched` (3.12+); more-itertools `chunked` | `chunkedSync(iterable, size)` (and the `group` transducer) | `chunkedAsync` | fixed-size chunks, the last may be short; `RangeError` for a `size` that is not an integer `>= 1`; distinct from `groupBySync`/`groupByAsync` below |
| `accumulate` | `scanSync(fn, init, iterable)` (and the `scan` transducer) | `scanAsync` | emits each running value, not the seed; Python's `initial=` form without the leading seed |
| `roundrobin` (recipe) | `roundRobinSync(...iterables)` | `roundRobinAsync` | one item from each live input in turn, skipping the ones that ended; the async form pulls one input at a time, in turn |
| more-itertools `interleave` | `interleaveSync(...iterables)` | `interleaveAsync` | like `roundRobin` but stops when the shortest ends (`chain.from_iterable(zip(*its))`), closing the others |
| more-itertools `intersperse` | `intersperseSync(sep, iterable)` (and the `interpose` transducer) | `intersperseAsync` | — |
| more-itertools `partition` | `partitionSync(pred, iterable)` | `partitionAsync` | eager: returns `[passing, failing]` arrays, buffers the whole source |
| `range` (builtin) | `rangeSync(start, stop, step)` | `rangeAsync` | half-open, shaped like the Stage 2 `Iterator.range`; `countSync` is the inclusive-bound one |
| `map` / `filter` (builtins) | native `Iterator.prototype.map/filter/flatMap` | `mapAsync` / `filterAsync` / `flatMapAsync` | no `mapSync`, `filterSync` or `flatMapSync` on purpose: the native helpers cover them and close correctly |
| `unique_everseen` (recipe in Python's `itertools` docs); more-itertools `unique_everseen` / `distinct` | `uniqueSync` | `uniqueAsync` | global, unbounded-memory dedupe by key; there is no `distinctSync`, and consecutive-only is the `dedupe` transducer |
| `product` | — (in `@johnhenry/combinatorics`: `product`) | — | sync only; the combinatorics `product` pulls its first input lazily and buffers the others |
| `permutations` | — (in `@johnhenry/combinatorics`: `permutations`) | — | `r` optional (defaults to full length) |
| `combinations` | — (in `@johnhenry/combinatorics`: `combinations`) | — | — |
| `combinations_with_replacement` | — (in `@johnhenry/combinatorics`: `combinationsWithReplacement`) | — | — |
| `cycle` | `cycleSync` | `cycleAsync` | buffers a one-shot source (e.g. a generator) on first pass so it can be replayed |
| `repeat` | `repeatSync` | `repeatAsync` | `times` optional, defaults to infinite; otherwise an integer `>= 0` (a `RangeError` at the call for anything else) |
| `starmap` | `starmapSync` | `starmapAsync` | — |
| `enumerate` (builtin, not `itertools`) | `enumerateSync` | `enumerateAsync` | included here for parity/completeness even though Python's `enumerate` isn't in `itertools` proper |
| `some`/`every`/`find`/`forEach`/`reduce` (builtin `Iterator.prototype` methods, not `itertools`) | `someSync`/`everySync`/`findSync`/`forEachSync`/`foldSync` | `someAsync`/`everyAsync`/`findAsync`/`forEachAsync`/`foldAsync` | mirrors native ES2025 `Iterator.prototype` terminal methods, extended to async; `fold` is named to avoid colliding with this library's own `reduceSync`/`reduceAsync` (see below) |
| `min`/`max`/`next` (builtins, not `itertools`) | `minSync`/`maxSync`/`firstSync` | `minAsync`/`maxAsync`/`firstAsync` | `min`/`max` take an optional `key` function, matching Python's builtin argument order; see below for the empty-input divergence |
| *(no core equivalent — a list/collection idiom)* | `lastSync`/`nthSync` | `lastAsync`/`nthAsync` | — |
| *(recipe: `quantify`)* | `quantifySync` | `quantifyAsync` | named after the `quantify(iterable, pred=bool)` recipe documented in Python's own itertools docs; deliberately not named `count`, which already means something else here (see below) |
| *(recipe: `unique_justseen`)* | `dedupe` (transducer) | via `transduceAsync` | consecutive-only dedupe; the transducer-pipeline counterpart to `uniqueSync`/`uniqueAsync`'s global dedupe |
| *(no core equivalent — Clojure-inspired)* | `interpose` (transducer) | via `transduceAsync` | insert a separator between items |
| *(no core equivalent — the transducer-pipeline counterpart of `groupby`)* | `partitionBy` (transducer) | via `transduceAsync` | groups consecutive runs by key, like `groupBySync`, but as a composable pipeline stage rather than a standalone generator; distinct from the fixed-size `group` |
| *(no core equivalent — RxJS-inspired)* | `tapSync` (and the `tap` transducer) | `tapAsync` | side-effect-only pass-through, for debugging a pipeline |

## Design divergences

### `groupBySync`/`groupByAsync` vs. Python's `groupby`

Python's `itertools.groupby(iterable, key=None)` yields `(key, sub_iterator)`
pairs for *consecutive* runs sharing a key. Its sub-iterators are lazy and
are **invalidated by the next call to `next()`** on the outer iterator — a
well-documented footgun (materializing a sub-iterator from a prior group
after advancing past it silently yields nothing).

This library's `groupBySync`/`groupByAsync` eagerly materialize each run as
a plain array — `[key, items[]]` — instead. This is a deliberate safety
trade-off: no invalidation footgun, at the cost of holding one run's items
in memory at a time (the same memory profile Python's own docs recommend
falling back to, via `list(sub_iterator)`, whenever you need to keep a
group around).

Like Python's version, grouping is by **consecutive runs only** — it will
not merge non-adjacent occurrences of the same key. Sort the input first
(by the same key function) if you want every occurrence of a key merged
into a single group.

### Combinatorics lives in `@johnhenry/combinatorics`, not here

`product`, `permutations`, `combinations`, and `combinationsWithReplacement`
are no longer part of this package, and the `Async` variants were dropped.
They are in [`@johnhenry/combinatorics`](https://opensource.johnhenry.me/combinatorics/guide/) (`packages/combinatorics`
in this repository, published on npm). The `Combinatorics.product`, `.permutations`, `.combinations` and
`.combinationsWithReplacement` statics in `@johnhenry/math` were removed in
`@johnhenry/math` 0.4.0; the counting functions (`Combinatorics.factorial`, `binomial`, ...) stay there.

They are inherently "materialize fully, then compute" algorithms, as in
Python (CPython's own docs note that `product()` completely consumes its
input iterables before producing any output), so apart from the first input
of `product`, which streams, they buffer their inputs before yielding and never
resolve on an unbounded source. For an async source, collect it with
`exhaustAsync` from this package and pass the array to the sync enumerator.

### `quantify` avoids colliding with `count`, and `fold` avoids colliding with `reduce`

Two of the "terminal consumer" additions (`src/consumers.ts`) needed names
other than their most obvious ones, because this library already uses those
names for something else:

- "Count items matching a predicate" would naturally be called `count`, but
  `countSync`/`countAsync`/`countBigSync`/`countBigAsync` already exist and
  mirror Python's `itertools.count` — an integer *sequence generator*, not
  an aggregator. Reusing the name for a completely different operation
  would be a real footgun, so `quantifySync`/`quantifyAsync` borrow the name
  of the actual documented Python recipe for this operation instead
  (`quantify` from the itertools docs' recipes section) rather than
  inventing a new one.
- "Reduce an iterable to one value" would naturally be called `reduce`, but
  `reduceSync`/`reduceAsync` (`src/iterator-tools.ts`) already exist and
  are *not* a terminal reduce — they're an internal streaming primitive
  used by the transducer machinery that `yield*`s each intermediate result
  rather than returning a single final value. The terminal version is named
  `foldSync`/`foldAsync` instead, and requires an explicit `init` argument
  (unlike `Array.prototype.reduce`, which allows omitting it and using the
  first item as the seed) to sidestep replicating `reduce`'s well-known
  "throws on an empty array with no initial value" edge case.

### `find`/`first`/`last`/`nth`/`min`/`max` return `undefined`, not throw, on empty input

Python's builtin `min()`/`max()` raise `ValueError` on an empty iterable
unless a `default` is supplied. This library's `minSync`/`maxSync` (and
`findSync`/`firstSync`/`lastSync`/`nthSync`, none of which have a direct
Python `itertools`/builtin equivalent to diverge from, but are held to the
same house rule) return `undefined` instead, matching
`Array.prototype.find`'s behavior and this library's own native-mirrored
`findSync`. A caller-supplied `defaultValue` argument is always available
when `undefined` isn't the desired fallback.

### Native Iterator Helpers vs. Python's C-implemented iterator objects

Python's `itertools` functions are implemented in C for performance and
memory efficiency. This library's sync functions instead compose on top of
native ES2025 `Iterator.prototype` helpers where a helper directly covers
the behavior (see "Design philosophy," above) — meaning some of this
library's own hand-rolled code has, over its lifetime, been *replaced* by
just calling into the language runtime, rather than the more typical
trajectory of a userland library growing more of its own implementation
over time.

## Migration notes (coming from Python)

- **Naming convention**: every function is suffixed `Sync` or `Async`
  (`takeWhileSync`/`takeWhileAsync`) rather than Python's single name — pick
  the one matching your iterable's kind (or check with `isIterable`/
  `isAsyncIterable`/`exhaustable` from the core exports).
- **Argument order**: see [Argument order](#argument-order) below. The
  predicate/function-taking functions (`takeWhileSync(predicate, iterable)`,
  `starmapSync(fn, iterableOfArgArrays)`) take the function first, as
  Python's `takewhile` and `starmap` do, but the order is not uniform.
- **Currying**: the *transducer* functions in `@johnhenry/iteration/transducers`
  (`map`, `filter`, `take`, `drop`, `reject`, `group`, `accumulate`, `takeWhile`,
  `dropWhile`, `flatMap`, `dedupe`, `distinct`, `enumerate`, `scan`, `interpose`,
  `partitionBy`, `window`, `tap`, and `cat`, which is a ready-made transducer rather
  than a factory) are mostly curried factories meant for composition inside `transduceSync`/
  `transduceAsync` — a different shape from the flat itertools-parity
  functions above, and closer to Clojure's transducers than to Python's
  itertools. Don't expect `map(fn)(iterable)` to work the way
  `takeWhileSync(predicate, iterable)` does; transducers need to go through
  `transduceSync`/`transduceAsync`.

## Argument order

One rule, and it is Python's own: the iterable comes first when the other argument is a size, count,
index or key; the function, predicate, separator or seed comes first when it transforms the elements.

| Shape | Functions |
|---|---|
| iterable first (the other argument is a size, count, index or key) | `isliceSync(iterable, ...)`, `windowedSync(iterable, n)` (and `pairwiseSync`), `chunkedSync(iterable, size)`, `groupBySync(iterable, key?)`, `nthSync(iterable, n)`, `enumerateSync(iterable, start?)`, `uniqueSync(iterable, key?)`, `compressSync(data, selectors)`, `cycleSync(iterable)` |
| function, predicate, separator or seed first (it transforms the elements) | `takeWhileSync(predicate, iterable)`, `dropWhileSync`, `starmapSync(fn, iterable)`, `scanSync(fn, init, iterable)`, `intersperseSync(separator, iterable)`, `tapSync`, `rejectSync`, `partitionSync(predicate, iterable)`, `mapAsync`/`filterAsync`/`flatMapAsync(fn, iterable)` |
| options bag | `zipSync(iterables, { mode, padding })` |

Python agrees: `islice(iterable, ...)`, `batched(iterable, n)` and `groupby(iterable, key)` take the iterable first;
`takewhile(predicate, iterable)`, `starmap(fn, iterable)` and `filterfalse(predicate, iterable)` take the function
first. Before 0.3.0, `chunkedSync(size, iterable)` was the exception; it now takes the iterable first, and the old
order still works but is `@deprecated`. `quantifySync(iterable, predicate)` (older than 0.2.0) also takes its
predicate second, which is not this rule; it is unchanged.
