# Vocabulary: chunk, window, partition, scan

The same idea has several names across Python, more-itertools, this package and the other
`@johnhenry` libraries, and one name (partition) means three different things. The behavior of
the names below agrees where they describe the same thing; nothing is renamed. Use this page to find the
function you mean.

| Idea | Here | Elsewhere | Notes |
|---|---|---|---|
| **Chunk / batch**: consecutive, non-overlapping groups of `n` items; the last may be short | `chunkedSync(iterable, size)` / `chunkedAsync`; the `group(n)` transducer | Python `itertools.batched`; more-itertools `chunked`; [`@johnhenry/temporals`](https://github.com/johnhenry/temporals) `chunks` (adjacent time intervals of a given width, not item counts) | `group(n)` is **not** `groupBySync` (that is runs by key, below). A `size` that is not an integer `>= 1` throws a `RangeError` |
| **Window**: overlapping groups of `n` consecutive items, advancing by one | `windowedSync(iterable, n)` / `windowedAsync`; `pairwiseSync` (`n = 2`); the `window(size, every = 1)` transducer | more-itertools `windowed`; `temporals` `windows` (sliding time intervals) | Only full windows are emitted. `n` must be an integer `>= 1` |
| **Partition (split by a test)**: two lists, the items that pass and those that do not | `partitionSync(predicate, iterable)` / `partitionAsync` | more-itertools `partition` | Eager: reads the whole source |
| **Partition (runs by key)**: consecutive items that share a key | the `partitionBy` transducer; `groupBySync` / `groupByAsync` yield `[key, items]` | Python `itertools.groupby` | Only adjacent runs; sort first to merge equal keys |
| **Partition (of a set or a number)**: the mathematical object | not in this package | `@johnhenry/math` `Combinatorics` counts set and integer partitions | Unrelated to the two above |
| **Scan / accumulate**: every running value of a fold | `scanSync(fn, init, iterable)` / `scanAsync`; the `scan(fn, init)` and `accumulate(fn, init)` transducers | Python `itertools.accumulate` (without a seed it starts from the first item; with `initial=` it emits the seed first); Rust `Iterator::scan` | Here the seed is **not** emitted: `[1, 2, 3]` with `+` and `0` gives `1, 3, 6`. The terminal fold to one value is `foldSync` / `foldAsync` |
| **One-shot**: can be iterated once; a second pass sees nothing | every iterator and generator, and so everything here | [`@johnhenry/temporals`](https://github.com/johnhenry/temporals) `Seq` is *re-iterable*: each pass starts over | `teeSync` / `teeAsync` split one source over several branches; `cycleSync` buffers its source to replay it |

## Iterable and iterator

An **iterable** has a `[Symbol.iterator]()` method (or `[Symbol.asyncIterator]()`) that returns an
**iterator**, an object with `next()`. Arrays, strings, Sets and Maps are re-iterable: each
`for...of` asks for a fresh iterator. A generator object is both an iterator and an iterable that
returns itself, so it can only be consumed once. `isIterable` and `isAsyncIterable` test for the
`Symbol.iterator` / `Symbol.asyncIterator` method; a bare `{ next() {} }` is an iterator but not an iterable, so
they return `false` for it. (The old names `isIterator` and `isAsyncIterator` did the same test.)
The functions here take iterables, and when they stop early they call `return()` on the iterator they
opened, so a generator's `finally` block runs.

## Argument order

The iterable comes first when the other argument is a size, count, index or key (`chunkedSync(iterable, size)`, `windowedSync(iterable, n)`); the function comes first when it transforms the elements (`scanSync(fn, init, iterable)`). See [Argument order](./python-itertools.md#argument-order).
