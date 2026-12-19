# @johnhenry/combinatorics

Enumerate Cartesian products, permutations and combinations (with and without
replacement) as plain generators, in Python `itertools` order. Pure ESM, zero
runtime dependencies, `product` is typed as a tuple.

```bash
npm install @johnhenry/combinatorics
```

```ts
import { product, diagonalProduct, permutations, combinations, combinationsWithReplacement, cartesianPower } from "@johnhenry/combinatorics";

[...product([1, 2], ["a", "b"])];          // [[1,"a"],[1,"b"],[2,"a"],[2,"b"]]   Generator<[number, string]>
[...permutations([1, 2, 3], 2)];           // [[1,2],[1,3],[2,1],[2,3],[3,1],[3,2]]
[...combinations("ABC", 2)];               // [["A","B"],["A","C"],["B","C"]]
[...combinationsWithReplacement([1, 2], 2)]; // [[1,1],[1,2],[2,2]]
[...cartesianPower([0, 1], 3)];            // all 8 bit triples

function* naturals() { for (let i = 0; ; i++) yield i; }
for (const [a, b] of diagonalProduct(naturals(), naturals())) { /* [0,0], [0,1], [1,0], [0,2], [1,1], [2,0], ... */ }
```

The counting counterparts (`Combinatorics.binomial`, `permutationsCount`, ...) live in
[`@johnhenry/math`](../math); this package is the enumerating half.

## API

| Function | Yields | Notes |
|---|---|---|
| `product(...inputs)` | `T[]` tuples, last input varies fastest | `Generator<[A, B, ...]>`: each input's element type is a tuple slot. Zero inputs: one empty tuple. Any empty input: nothing |
| `cartesianPower(input, n)` | all `n`-tuples from `input` with replacement | `n = 0`: one empty tuple. Replaces Python's `product(x, repeat=n)` |
| `permutationsWithReplacement` | | Documented alias of `cartesianPower` |
| `diagonalProduct(...inputs)` | the same tuples as `product`, by increasing index sum | Works with infinite inputs. `Generator<[A, B, ...]>`. See "Fair (diagonal) product" |
| `permutations(input, r?)` | `r`-length ordered selections, no replacement | `r` defaults to the input length (`undefined`/`null`) |
| `combinations(input, r)` | `r`-length selections in input order, no replacement | |
| `combinationsWithReplacement(input, r)` | `r`-length selections in input order, with replacement | `r` may exceed the input length |

Each is also importable from a subpath: `@johnhenry/combinatorics/product`,
`/diagonal`, `/permutations`, `/combinations`.

Positions are what is chosen, not values: `permutations([1, 1])` yields `[1, 1]` twice,
as Python does. Every yielded tuple is a fresh array you may mutate. All algorithms are
iterative (no recursion limit).

## Semantics worth knowing

**Buffering.** Every input is drained completely before the first result is produced
(CPython does the same). Nothing runs until the first `next()`. Consequences: an infinite
input never returns; a finite input iterator is exhausted, never left open; if an input's
iteration throws, that error propagates from the first `next()` and nothing is yielded.
Memory is bounded by the input sizes, not by the number of results.

**Identity sharing in `product`.** Each distinct input *object* is buffered once. So
`product(g, g)` with the same one-shot generator or iterator in both positions equals
`product(arr, arr)` for `arr = [...g]`, instead of silently producing nothing because the
second copy is already exhausted. To get independent copies of a one-shot source, pass
separate iterators. Arrays and other re-iterables are unaffected (they give the same
result either way).

**Invalid `r` (and `n`) yields nothing.** `r` is valid only if it is a `number`, an
integer and `>= 0` (`-0` counts as 0). Anything else (`-1`, `1.5`, `NaN`, `Infinity`,
`"2"`, `2n`, `undefined` where `r` is required) yields an empty sequence: it never throws
and never loops. `permutations` alone treats `undefined`/`null` as "full length". For
`permutations` and `combinations`, `r` greater than the input length is also empty.
This differs on purpose from Python (which raises for a negative `r`) and from
`Combinatorics.binomial(3, 1.5)` in `@johnhenry/math` (which throws a `RangeError`): there
are no objects of that size, so the enumerator answers "none", while a counting function
treats a bad argument as a programmer error. The integer cases agree
(`binomial(3, -1)` and `binomial(3, 5)` are both `0n`).

## Fair (diagonal) product

`product` drains every input first, so it never returns on an infinite one, and it
reaches the first tuple of the last input only after the whole of the others. `diagonalProduct`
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
- **Order within a shell is unspecified.** Only the shell order is part of the
  contract; do not depend on which tuple of a shell comes first.
- **Cache size.** Only values that can still be reached are kept (a sliding window per
  input). With `n` infinite inputs, after `N` tuples each input holds about
  `(n! * N)^(1/n)` values: `sqrt(2N)` for two (about 2,000 values after 2 million tuples),
  about 230 for three. A finite input next to an infinite one keeps the infinite one's
  cache tiny (`[0, 1]` beside the naturals pulls each natural once and keeps a handful).
  Finite inputs are bounded by their length.
- **Empty inputs.** No inputs: one empty tuple. Any empty input: nothing, and it
  terminates even beside infinite inputs. Emptiness is confirmed by pulling the first
  element of each distinct input, left to right, stopping at the first empty one.
- **Same iterator in several positions (tee).** Inputs are keyed by their iterator
  (`input[Symbol.iterator]()`). The same generator or iterator object in several
  positions shares one cache: `diagonalProduct(g, g)` is the product of `g`'s sequence
  with itself, never an interleaved garble. Arrays and other re-iterables give an
  independent iterator per position.
- **Cleanup.** On early exit (`return()`, `break`) or an error, every input still open is
  closed exactly once. An input whose own `next()` threw is not closed, and neither is
  one that ran to its end. If a later `[Symbol.iterator]()` call throws, the ones already
  opened are closed. A non-iterable input throws a `TypeError` from the first `next()`.
- **Iterative.** Recursion depth never depends on the data.

## Non-goals (for now)

- **No async variants.** Planned; sync iterables only today.
- **`diagonalProduct`: no order within a shell, and no "box shell" order.** Shells are
  index sums only (the tuple bound above is `C(s + n, n) - 1`). An order by maximum
  index (`max(i, j)`), which would bound by `(m + 1)^n` and cache about `N^(1/n)`, is not
  offered; it could be added later as an option.
- `product` itself stays Python's order and stays eager: it is not lazy over infinite inputs.
- No `{ repeat }` options bag: it would be ambiguous with the variadic inputs of `product`,
  hence `cartesianPower`.

## Migrating from `@johnhenry/math`

`product`, `permutations`, `combinations` and `combinationsWithReplacement` were
`Combinatorics.*` statics in `@johnhenry/math` and are deprecated there; they move here.
Differences: `product` is now typed as a tuple, and shares buffers for repeated one-shot
inputs.

## Counts and random access

Every enumerator has an exact counting companion and a way to jump straight to the
item at a given position. Motivation: scrub-safe access by index, e.g. an animation
that shows "permutation k of n" for any frame of a parameter sweep, in any order,
without enumerating from the start.

```ts
import { nthPermutation, nthProduct, permutationsCount, productCount } from "@johnhenry/combinatorics";

permutationsCount(25);                       // 15511210043330985984000000n  (exact, a bigint)
nthPermutation([..."ABCD"], 5);              // ["A","D","C","B"]
nthPermutation(items25, permutationsCount(25) - 1n); // the reverse of items25
nthProduct([[0, 1], ["a", "b", "c"]], 4);    // [1, "b"]   typed as [number, string] | undefined
productCount(2, 3);                          // 6n
```

| Counts (all return `bigint`) | Matches |
|---|---|
| `productCount(...lengths)` | `product` over inputs of those lengths (`productCount()` is `1n`) |
| `permutationsCount(n, r?)` | `permutations` of `n` items (`r` defaults to `n`) |
| `combinationsCount(n, r)` | `combinations` |
| `combinationsWithReplacementCount(n, r)` | `combinationsWithReplacement` |
| `powerSetCount(n)` | `powerSet`: `2n ** n` |
| `distinctPermutationsCount(input, r?)`, `distinctCombinationsCount(input, r)` | the multiset enumerators (take the items, not a length) |

| Random access | Item at `index` of |
|---|---|
| `nthProduct(inputs, index)` | `product(...inputs)` |
| `nthPermutation(input, index, r?)` | `permutations(input, r)` |
| `nthCombination(input, index, r)` | `combinations(input, r)` |
| `nthCombinationWithReplacement(input, index, r)` | `combinationsWithReplacement(input, r)` |
| `nthPowerSet(input, index)` | `powerSet(input)` |

Importable from the subpaths `/count`, `/nth`, `/powerset` and `/multiset` too.

**Ordering guarantee.** `nthX(input, i)` is exactly the `i`-th item (from 0) that the
matching enumerator yields, for every `i` below the count: lexicographic by position in the
input, last position varying fastest. This is property-tested against the enumerators.

**BigInt everywhere.** Indices and the `n`/length arguments are `bigint | number`; counts are
always `bigint`, exact beyond 2^53. `nthPermutation` of 25 items at index `25n! - 1n` is the
reverse; `nthProduct` over 40 dimensions of length 10 works at index `10n ** 40n - 1n`.
`r` stays a plain `number` with the package rule (`2n` is not a valid `r`).

**Out of range is `undefined`, not an error** (like `Array.prototype.at`). A negative,
non-integer, `NaN`, infinite, non-numeric or too-large index returns `undefined`; so does an
invalid `r` (the enumerator would yield nothing). Negative indices do **not** count from the
end. The count functions return `0n` for invalid arguments, again consistent with "yields
nothing".

Each `nth*` call buffers its input, so pass an array when calling in a loop.

## Power sets and multisets

`powerSet(input)` yields every subset as a fresh array, ordered by size and then
lexicographically by position (Python's `powerset` recipe): `[]`, `[1]`, `[2]`, `[3]`,
`[1,2]`, `[1,3]`, `[2,3]`, `[1,2,3]`. `powerSet([])` is `[[]]`. Subsets are of positions.

`distinctPermutations(input, r?)` and `distinctCombinations(input, r)` treat the input as a
**multiset**: equal values collapse. `permutations([1, 1, 2])` still yields 6 (positional);
`distinctPermutations([1, 1, 2])` yields 3. Order is lexicographic by the rank of each
value's first appearance. **"Equal" means SameValueZero** (a `Map` key): `NaN` equals `NaN`,
`+0` equals `-0`, objects are equal only by identity. It is not deep equality and not `===`.

## Non-goals

- No random sampling here (random permutation/combination by drawing an index); that comes in a
  later release. Random access by index is the building block for it.
- No `nth` for the multiset enumerators.
- No negative (from-the-end) indices.
