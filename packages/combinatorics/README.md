# @johnhenry/combinatorics

Enumerate, count and index Cartesian products, permutations and combinations (with and
without replacement), power sets and multisets as plain generators, in Python `itertools`
order. Pure ESM, zero runtime dependencies, `product` is typed as a tuple.

```bash
npm install @johnhenry/combinatorics
```

**CommonJS:** `require("@johnhenry/combinatorics")` works on Node.js >= 22.12 (`require(esm)`) (the entry and every subpath): the package is ESM-only and ships no CJS build, so it can be `require()`d only because none of its modules uses top-level `await`. Any entry point that did would throw `ERR_REQUIRE_ASYNC_MODULE`.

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
for (const [a, b] of diagonalProduct(naturals(), naturals())) { /* [0,0], [0,1], [1,0], [0,2], [1,1], [2,0], ... */ }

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
also empty. The upper limit is practical: a tuple longer than an array can be cannot be
built, so a larger `r` is answered with nothing rather than a throw, and an empty input with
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
const sizes = { red: ["S", "M"], blue: ["L"], green: [] };
[...dependentProduct(Object.keys(sizes), (c) => sizes[c], (_c, s) => [s + "!"])];
// [["red","S","S!"],["red","M","M!"],["blue","L","L!"]]   (green is pruned)
```

- **Pruning.** A maker returning an empty iterable cuts that whole subtree, so backtracking
  searches (N-queens style: each maker returns only the safe columns) never visit dead
  branches. See `examples/08-lazy-and-dependent.mjs`.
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
the index and counts, which grows with the size of the answer. On a typical machine,
`nthCombination(range(4000), 0, 2000)` takes a few milliseconds,
`nthPermutation(range(80000), 0)` a few tens, and `permutationsCount(80000)` (a number with
about a million bits) a few hundred. `distinctPermutationsCount` is a multinomial for the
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

## Relationship to `@johnhenry/math`

`product`, `permutations`, `combinations` and `combinationsWithReplacement` also exist as
`Combinatorics.*` statics in `@johnhenry/math`, where they are deprecated and will be
removed. They follow the same invalid-`r` rule there. `@johnhenry/math`'s
`Combinatorics.binomial` and friends are numeric counting functions for math code
(`Combinatorics.binomial(3, 1.5)` throws a `RangeError`, where an enumerator answers
"none"); the exact `bigint` counts above live in this package.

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
