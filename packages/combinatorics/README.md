# @johnhenry/combinatorics

Enumerate, count and index Cartesian products, permutations and combinations (with and
without replacement), power sets and multisets as plain generators, in Python `itertools`
order. Pure ESM, zero runtime dependencies, `product` is typed as a tuple.

```bash
npm install @johnhenry/combinatorics
```

Requires Node.js >= 26 (the `engines` field). Part of the [`@johnhenry/math` family](https://github.com/johnhenry/math); it is the home of the generators that `@johnhenry/math` exposed as `Combinatorics.*` statics before 0.4.0 (see "Migrating from `Combinatorics.*`").

**CommonJS:** `require("@johnhenry/combinatorics")` works (the entry and every subpath) through Node's `require(esm)`: the package is ESM-only and ships no CJS build, so it can be `require()`d only because none of its modules uses top-level `await`. Any entry point that did would throw `ERR_REQUIRE_ASYNC_MODULE`.

```ts
import {
  product, diagonalProduct, permutations, combinations,
  combinationsWithReplacement, cartesianPower, nthPermutation, permutationsCount,
} from "@johnhenry/combinatorics";

[...product([1, 2], ["a", "b"])];            // [[1,"a"],[1,"b"],[2,"a"],[2,"b"]]   Generator<[number, string]>
[...permutations([1, 2, 3], 2)];             // [[1,2],[1,3],[2,1],[2,3],[3,1],[3,2]]
[...combinations("ABC", 2)];                 // [["A","B"],["A","C"],["B","C"]]
[...combinationsWithReplacement([1, 2], 2)]; // [[1,1],[1,2],[2,2]]
[...cartesianPower([0, 1], 3)];              // all 8 bit triples

function* naturals() { for (let i = 0; ; i++) yield i; }
// both inputs are infinite, so take a bounded prefix: the first 6 pairs
const firstPairs = [];
for (const pair of diagonalProduct(naturals(), naturals())) {
  firstPairs.push(pair);
  if (firstPairs.length === 6) break;
}
firstPairs;                                  // [[0,0],[0,1],[1,0],[0,2],[1,1],[2,0]]

permutationsCount(25);                       // 15511210043330985984000000n  (exact bigint)
nthPermutation([..."ABCD"], 5);              // ["A","D","C","B"]  (the 6th, found without enumerating)
```

## API

| Function | Yields | Notes |
|---|---|---|
| `product(...inputs)` | tuples, last input varies fastest | `Generator<[A, B, ...]>`. Zero inputs: one empty tuple. Any empty input: nothing. The first input is lazy, later inputs are buffered |
| `dependentProduct(first, ...makers)` | tuples whose later dimensions are built from the earlier values | Depth first, lazy at every level, prunes on empty. Typed for 1 to 6 dimensions |
| `diagonalProduct(...inputs)` | the tuples of `product`, by increasing index sum | Fair: works with infinite inputs. `Generator<[A, B, ...]>` |
| `cartesianPower(input, n)` | all `n`-tuples from `input` with replacement | `n = 0`: one empty tuple. Replaces Python's `product(x, repeat=n)` |
| `permutationsWithReplacement` | | Documented alias of `cartesianPower` |
| `permutations(input, r?)` | `r`-length ordered selections, no replacement | `r` defaults to the input length (`undefined`/`null`) |
| `combinations(input, r)` | `r`-length selections in input order, no replacement | |
| `combinationsWithReplacement(input, r)` | `r`-length selections in input order, with replacement | `r` may exceed the input length |
| `powerSet(input)` | every subset, by size then position | |
| `distinctPermutations(input, r?)`, `distinctCombinations(input, r)` | multiset versions: equal values collapse | See "Power sets and multisets" |

Counts (exact `bigint`) and random access by index are covered in "Counts and random
access" below. Every function is also importable from a subpath:
`@johnhenry/combinatorics/product`, `/diagonal`, `/dependent`, `/permutations`,
`/combinations`, `/count`, `/nth`, `/powerset` and `/multiset`.

Positions are what is chosen, not values: `permutations([1, 1])` yields `[1, 1]` twice,
as Python does. Every yielded tuple is a fresh array you may mutate. All enumerators are
iterative (no recursion limit).

## Rules every function shares

**Invalid `r` (and `n`) yields nothing.** `r` is valid only if it is a `number`, an
integer, `>= 0` and at most `2**32 - 1` (`-0` counts as 0). Anything else (`-1`, `1.5`,
`NaN`, `Infinity`, `"2"`, `2n`, `undefined` where `r` is required) yields an empty
sequence: it never throws and never loops. `permutations` alone treats `undefined`/`null` as
"full length". For `permutations` and `combinations`, `r` greater than the input length is
also empty. `cartesianPower` and `combinationsWithReplacement` (where `r` is not bounded by the
input) also have a practical limit of `2**24`: building much longer tuples can abort the whole
process with an out-of-memory error that no `try` can catch, so a larger `r` yields nothing
(`nthCombinationWithReplacement` returns `undefined`) rather than throwing. The counting
functions are not limited this way. An empty input with
`r > 0` is answered at once whatever `r` is (`cartesianPower([], 1e8)` is instant). This
differs on purpose from Python, which raises for a negative `r`: there are no objects of that
size, so the enumerator answers "none".

**Inputs must be iterable.** A string, array, set, generator or any object with
`[Symbol.iterator]` is fine. A number, `null`, `undefined` or an array-like such as
`{ length: 2 }` throws a `TypeError` from the first `next()`, in every function and at every
position (later inputs of `product` are all checked before any is drained). Nothing runs
until the first `next()`.

**Identity is keyed by the input object.** Everywhere an input can be passed twice
(`product`, `diagonalProduct`, `nthProduct`), an input object is opened once (its
`[Symbol.iterator]()` is called once) and shares one buffer across positions. So
`product(g, g)` with one generator in both positions equals `product(arr, arr)` for
`arr = [...g]`, instead of an exhausted empty second copy, and a re-iterable passed twice is
read once. Distinct objects are distinct inputs, even if they wrap one iterator (that
iterator is still closed once). To get independent copies of a one-shot source, pass separate
iterators.

**Cleanup.** When a generator stops early (`return()`, `break`) or fails, every source it has
open is closed exactly once (an iterator that appears more than once is still closed once).
A source whose own `next()` threw is never closed, and one that ran to its end is not closed
either. If a source's `return()` throws: an error already in flight wins and the `return()`
error is swallowed; on a plain early exit every source is still closed, then the first
`return()` error, in closing order, is rethrown. Closing order: `diagonalProduct` leftmost
first, `dependentProduct` deepest first, `product` has only its first input to close.

## Buffering and laziness

**`permutations`, `combinations`, `cartesianPower`** drain their input completely before the
first result (CPython does the same). An infinite input never returns; a finite input
iterator is exhausted, never left open; if its iteration throws, that error propagates from
the first `next()` and nothing is yielded. Memory is bounded by the input sizes, not by the
number of results.

**`product` is lazy in its first input** (as Rust's `cartesian_product`). The first input is
consumed one element at a time, so `product(naturals, [1, 2])` streams `[0,1], [0,2],
[1,1], [1,2], [2,1], ...`. Every later input is buffered completely, once, before the first
tuple. Order is Python's: the last input varies fastest.

- The later inputs are buffered first. If any is empty, or throws while buffering, the first
  input is never opened (and so never needs closing).
- One input: one-element tuples stream lazily. Zero inputs: one empty tuple.
- If the first input's object also appears in a later position it is buffered fully first,
  so that call is not lazy.
- Only the first input is lazy. An infinite later input never finishes buffering, and a
  product of several infinite inputs is not fair: use `diagonalProduct`.

**`dependentProduct(first, ...makers)`** generates later dimensions from earlier values.
Each maker receives every value chosen so far as spread arguments and returns an iterable
(array, generator, `Set`, ...):

```ts
import { dependentProduct } from "@johnhenry/combinatorics";

// pairs a < b
[...dependentProduct([1, 2, 3], (a) => [1, 2, 3].filter((b) => b > a))];
// [[1,2],[1,3],[2,3]]                                  Generator<[number, number]>

// valid sizes per colour: the size list depends on the colour
const sizes: Record<string, string[]> = { red: ["S", "M"], blue: ["L"], green: [] };
[...dependentProduct(Object.keys(sizes), (c) => sizes[c]!, (_c, s) => [s + "!"])];
// [["red","S","S!"],["red","M","M!"],["blue","L","L!"]]   (green is pruned)
```

- **Pruning.** A maker returning an empty iterable cuts that whole subtree, so backtracking
  searches (N-queens style: each maker returns only the safe columns) never visit dead
  branches. See
  [`examples/08-lazy-and-dependent.mjs`](https://github.com/johnhenry/math/blob/main/examples/08-lazy-and-dependent.mjs)
  (and [`examples/07-combinatorics.mjs`](https://github.com/johnhenry/math/blob/main/examples/07-combinatorics.mjs) for the
  enumerators and counts); the examples are in the repository, not in the npm package.
- **Depth first and lazy at every level.** Only the iterators on the current path are open;
  nothing is buffered, makers run only when their prefix is reached. Iterative with an
  explicit stack, so depth is not limited by the call stack. `dependentProduct(first)` with
  no makers yields one-element tuples.
- **Cost.** Each maker receives the whole prefix as spread arguments, so a step at depth `d`
  costs O(d) to build that call. Deep searches pay that per node; this is accepted rather
  than hidden behind a shared mutable prefix.
- **Infinite iterables.** Fine at any level if the consumer takes a bounded prefix, but the
  search is depth first and not fair: an infinite level starves every later value of the
  levels above it. For independent infinite dimensions use `diagonalProduct`.
- **Non-iterables.** The first input and each maker result must be iterable; anything else
  (for instance `undefined` from a maker that forgot to `return`) throws a `TypeError` from
  `next()` after closing the open iterators.
- Typed overloads give precise tuples for 1 to 6 dimensions (each maker's parameters are the
  earlier element types); more dimensions fall back to `Generator<unknown[]>`.

## Fair (diagonal) product

`product` never reaches the later tuples of an infinite first input's neighbours, and with
several infinite inputs it never gets past the first value of all but one. `diagonalProduct`
enumerates by increasing **index sum** instead (shells: `[0,0]`; `[0,1]`, `[1,0]`;
`[0,2]`, `[1,1]`, `[2,0]`; ...), pulling lazily.

```ts
import { diagonalProduct } from "@johnhenry/combinatorics";

function* naturals() { for (let i = 0; ; i++) yield i; }
const pairs = diagonalProduct(naturals(), ["a", "b"]);   // Generator<[number, string]>
// [0,"a"], [0,"b"] / [1,"a"] ... every pair appears, though the first input never ends
```

- **Fairness guarantee.** A tuple whose indices sum to `s` is yielded no later than
  position `C(s + n, n) - 1` (zero-based; `n` is the number of inputs), whatever the
  input sizes. Every tuple of a shell appears before any tuple of a later shell.
- **Order within a shell is unspecified.** Only the shell order is part of the contract.
- **Cache size.** Only values that can still be reached are kept (a sliding window per
  input). With `n` infinite inputs, after `N` tuples each input holds about
  `(n! * N)^(1/n)` values: `sqrt(2N)` for two (about 2,000 values after 2 million tuples),
  about 230 for three. A finite input next to an infinite one keeps the infinite one's
  cache tiny. Finite inputs are bounded by their length.
- **Empty inputs.** No inputs: one empty tuple. Any empty input: nothing, and it terminates
  even beside infinite inputs. Emptiness is confirmed by pulling the first element of each
  distinct input, left to right, stopping at the first empty one.
- **The same input object in several positions** shares one cache (tee semantics), per the
  identity rule above: `diagonalProduct(g, g)` is the product of `g`'s sequence with itself.

## Counts and random access

Most enumerators have an exact counting companion and a way to jump straight to the item at
a given position. Motivation: scrub-safe access by index, e.g. an animation that shows
"permutation k of n" for any frame of a parameter sweep, in any order, without enumerating
from the start.

| Enumerator | Count | Item at an index |
|---|---|---|
| `product` (and `cartesianPower`, `diagonalProduct`: same set) | `productCount(...lengths)` | `nthProduct(inputs, index)` (`product` order only) |
| `permutations` | `permutationsCount(n, r?)` | `nthPermutation(input, index, r?)` |
| `combinations` | `combinationsCount(n, r)` | `nthCombination(input, index, r)` |
| `combinationsWithReplacement` | `combinationsWithReplacementCount(n, r)` | `nthCombinationWithReplacement(input, index, r)` |
| `powerSet` | `powerSetCount(n)` | `nthPowerSet(input, index)` |
| `distinctPermutations`, `distinctCombinations` | `distinctPermutationsCount(input, r?)`, `distinctCombinationsCount(input, r)` (take the items, not a length) | none |
| `dependentProduct` | none (the size depends on the makers) | none |

```ts
import { nthProduct, productCount } from "@johnhenry/combinatorics";

nthProduct([[0, 1], ["a", "b", "c"]], 4);    // [1, "b"]   typed as [number, string] | undefined
productCount(2, 3);                          // 6n
```

**Ordering guarantee.** `nthX(input, i)` is exactly the `i`-th item (from 0) that the
matching enumerator yields, for every `i` below the count: lexicographic by position in the
input, last position varying fastest. This is property-tested against the enumerators.

**BigInt everywhere.** Indices and the `n`/length arguments are `bigint | number`; counts are
always `bigint`, exact beyond 2^53. `nthProduct` over 40 dimensions of length 10 works at
index `10n ** 40n - 1n`. `r` stays a plain `number` with the package rule (`2n` is not a
valid `r`).

**Out of range is `undefined`, not an error** (like `Array.prototype.at`). A negative,
non-integer, `NaN`, infinite, non-numeric or too-large index returns `undefined`; so does an
invalid `r`. Negative indices do **not** count from the end. The count functions return `0n`
for invalid arguments, consistent with "yields nothing". The one count that can throw:
`powerSetCount(n)` throws a `RangeError` when `2 ** n` is too large for a `bigint` (n beyond
about 2^30); that size cannot be represented, so it is reported rather than disguised.

**Arguments are checked before the input is touched.** An invalid index or `r` returns
`undefined` (or `0n`) without pulling one item from the input. Each `nth*` call buffers its
input, so pass an array when calling in a loop.

**Cost.** Binomials are updated incrementally, never recomputed, and big products use a
balanced product tree, so the work is near-linear in the input size plus BigInt arithmetic on
the index and counts, which grows with the size of the answer. With
`const range = (n) => Array.from({ length: n }, (_, i) => i)`, on a typical machine,
`nthCombination(range(4000), 0, 2000)` takes a few milliseconds,
`nthPermutation(range(80000), 0)` a few tens, and `permutationsCount(80000)` (a number with
about a million bits) a few tens of milliseconds too (measured: 6, 25 and 41 ms). `distinctPermutationsCount` is a multinomial for the
default `r` and O(`r` x input size) BigInt operations for a shorter `r`.

## Power sets and multisets

`powerSet(input)` yields every subset as a fresh array, ordered by size and then
lexicographically by position (Python's `powerset` recipe): `[]`, `[1]`, `[2]`, `[3]`,
`[1,2]`, `[1,3]`, `[2,3]`, `[1,2,3]`. `powerSet([])` is `[[]]`. Subsets are of positions.

`distinctPermutations(input, r?)` and `distinctCombinations(input, r)` treat the input as a
**multiset**: equal values collapse. `permutations([1, 1, 2])` still yields 6 (positional);
`distinctPermutations([1, 1, 2])` yields 3. Order is lexicographic by the rank of each
value's first appearance. **"Equal" means SameValueZero** (a `Map` key): `NaN` equals `NaN`,
`+0` equals `-0`, objects are equal only by identity. It is not deep equality and not `===`.
`distinctCombinations` is output-sensitive: it prunes branches that cannot be completed, so
its work is proportional to the number of results (`distinctCombinations(range(60), 59)` is
instant).

## Migrating from `Combinatorics.*` in `@johnhenry/math`

Before 0.4.0, `@johnhenry/math` also had `product`, `permutations`, `combinations` and
`combinationsWithReplacement` as `Combinatorics.*` statics. They were deprecated and then removed in
`@johnhenry/math` 0.4.0.
The numeric counting functions of math's `Combinatorics` (`binomial`, `permutationsCount`) have
exact `bigint` counterparts here. Everything else on `Combinatorics` (`bell`, `partitionCount`,
`derangements`, Stirling numbers, ...) stays in `@johnhenry/math`.

Before:

```ts
import { Combinatorics } from "@johnhenry/math";

[...Combinatorics.product([1, 2], [3, 4])];            // [[1,3],[1,4],[2,3],[2,4]]
[...Combinatorics.permutations([1, 2, 3], 2)];         // [[1,2],[1,3],[2,1],[2,3],[3,1],[3,2]]
[...Combinatorics.combinations("ABC", 2)];             // [["A","B"],["A","C"],["B","C"]]
[...Combinatorics.combinationsWithReplacement([1, 2], 2)]; // [[1,1],[1,2],[2,2]]
Combinatorics.permutationsCount(5, 2);                 // 20n
Combinatorics.binomial(5, 2);                          // 10n
```

After (the same results):

```ts
import {
  product, permutations, combinations, combinationsWithReplacement,
  permutationsCount, combinationsCount,
} from "@johnhenry/combinatorics";

[...product([1, 2], [3, 4])];                          // [[1,3],[1,4],[2,3],[2,4]]
[...permutations([1, 2, 3], 2)];                       // [[1,2],[1,3],[2,1],[2,3],[3,1],[3,2]]
[...combinations("ABC", 2)];                           // [["A","B"],["A","C"],["B","C"]]
[...combinationsWithReplacement([1, 2], 2)];           // [[1,1],[1,2],[2,2]]
permutationsCount(5, 2);                               // 20n
combinationsCount(5, 2);                               // 10n  (replaces binomial)
```

For valid input the enumerators agree item for item and in order. They differ in the cases
below. Each cell was produced by running the call against `@johnhenry/math` 0.3.0 and against
this package.

| Case | `Combinatorics.*` in `@johnhenry/math` 0.3.0 | `@johnhenry/combinatorics` |
|---|---|---|
| `product(g, g)`, one generator object in both positions | `[]` (the second copy is already exhausted) | the full square: `[[1,1],[1,2],[2,1],[2,2]]` for `g` yielding 1, 2 |
| Laziness of `product` | every input is drained before the first tuple: the first `next()` pulls all 1000 items of a 1000-item first input, and an infinite first input never yields | the first input is pulled one item at a time: the first `next()` pulls 1 item, and `product(naturals, [1, 2])` streams `[0,1], [0,2], [1,1]` |
| Tuple typing | `Generator<T[]>`: every input must have the same element type, so `product([1], ["a"])` is a compile error | `Generator<[number, string]>` (mapped tuple, one entry per input) |
| `permutations(x, r)` / `combinations(x, r)` with `r = 1.5` | `permutations` never finishes, `combinations` runs out of memory | `[]` |
| `r = NaN` | `permutations` and `combinations` yield `[[]]` | `[]` |
| `r = -1` | `permutations`, `combinations`: `[]`; `combinationsWithReplacement`: throws `RangeError: Invalid array length` | `[]` in all three |
| `r = 1.5` for `combinationsWithReplacement` | throws `RangeError: Invalid array length` | `[]` |
| `r = "2"` | `permutations` treats it as `2` | `[]` (`r` must be a `number`) |
| `combinations(x, undefined)` | `[[]]` | `[]` (`undefined` is full length only for `permutations`) |
| `r` above `2**32 - 1` | `permutations([1, 2, 3], 2 ** 32)` is `[]`; `combinationsWithReplacement([1, 2], 2 ** 32)` throws `RangeError: Invalid array length` | `[]` everywhere |
| Non-iterable input (`null`, `5`, `{ length: 2 }`) | `TypeError` from the first `next()` (the call itself does not throw) | the same, with a different message: do not match on the message |
| `permutationsCount(5, 1.5)` | throws `RangeError` (the argument cannot become a `BigInt`) | `0n` |
| `permutationsCount(2.5)` | throws `RangeError` | `0n` |
| `permutationsCount(5)` (no `r`) | throws `TypeError`: `r` is required | `120n`: `r` defaults to `n` |
| `binomial(3, 1.5)` vs `combinationsCount(3, 1.5)` | throws `RangeError` | `0n` (math counts throw, combinatorics counts return `0n`: the odd one out among the [argument conventions](#related-packages)) |
| `r` above `n` or negative in the counts | `0n` | `0n` (the same) |

Things to check when migrating: code that relied on `product(g, g)` being empty, code that
catches a `RangeError` from a count to detect a bad argument (here the answer is `0n`), and
type annotations that spelled out `T[]` for the tuples. The same in both: non-iterable inputs
are a `TypeError`, and `r` greater than the input length (without replacement) is empty.

`@johnhenry/math` 0.3.1 (the last release that has these generators; they are removed in 0.4.0) already
carries the "invalid `r` yields nothing" rule for the four generators, so the invalid-`r` rows above
describe 0.3.0 only: with 0.3.1 they yield nothing, as they do here.

## Related packages

[`@johnhenry/iteration`](https://github.com/johnhenry/math/tree/main/packages/iteration) (0.2.0 and later) is
the sibling package for one-shot iterator pipelines (slicing, windowing, zipping, tees, folds and async
variants). Its [Argument conventions](https://github.com/johnhenry/math/tree/main/packages/iteration#argument-validation)
are the same as the ones below.

**Argument conventions.** The same three rules hold in `@johnhenry/iteration` and `@johnhenry/combinatorics`.

1. **Sizes and counts** (`take`, `drop`, `group`, `windowedSync`'s `n`, `chunkedSync`'s `size`, `isliceSync`'s bounds, `repeatSync`'s `times`, `teeSync`'s `num`, `rangeSync`'s `step`, `countSync`'s `inc`): an invalid one makes iteration throw a `RangeError` at the call. In combinatorics, `r` is a size, and an invalid `r` yields nothing (or `0n` from a count).
2. **Indices** (`nthSync` / `nthAsync` in iteration, the `nth*` functions in combinatorics): never an error. An invalid, non-integer, negative (there is no negative indexing) or out-of-range index means "not found": iteration returns the default value (`undefined` unless you pass one), combinatorics returns `undefined`.
3. **Argument order**: the iterable comes first when the other argument is a size, count, index or key (`isliceSync`, `windowedSync`, `chunkedSync`, `groupBySync`, `nthSync`, `enumerateSync`, `uniqueSync`, every combinatorics function); the function, predicate, separator or seed comes first when it transforms the elements (`takeWhileSync`, `dropWhileSync`, `starmapSync`, `tapSync`, `rejectSync`, `scanSync`, `intersperseSync`, `mapAsync`, `filterAsync`). This is Python's own rule: `islice`, `batched` and `groupby` take the iterable first, `takewhile` and `starmap` the function.

For example `chunkedSync(it, 0)` and `windowedSync(it, 0)` in iteration throw a `RangeError`, while
`permutations([1, 2, 3], 1.5)` here yields nothing and `combinationsCount(3, 1.5)` is `0n`.

## License

MIT, see [LICENSE](./LICENSE).

## Non-goals

- **No async variants.** Sync iterables only.
- **`diagonalProduct` has no order within a shell and no "box shell" order.** Shells are
  index sums only. An order by maximum index, which would bound by `(m + 1)^n` and cache
  about `N^(1/n)`, is not offered; it could be added later as an option.
- **No `{ repeat }` options bag**: it would be ambiguous with the variadic inputs of
  `product`, hence `cartesianPower`.
- **No random access for `diagonalProduct`, `dependentProduct` or the multiset enumerators.**
- **No negative (from-the-end) indices.**
- **No random sampling** (drawing a random permutation or combination). Random access by
  index is the building block for it.
