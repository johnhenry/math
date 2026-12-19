# @johnhenry/combinatorics

Enumerate Cartesian products, permutations and combinations (with and without
replacement) as plain generators, in Python `itertools` order. Pure ESM, zero
runtime dependencies, `product` is typed as a tuple.

```bash
npm install @johnhenry/combinatorics
```

```ts
import { product, permutations, combinations, combinationsWithReplacement, cartesianPower } from "@johnhenry/combinatorics";

[...product([1, 2], ["a", "b"])];          // [[1,"a"],[1,"b"],[2,"a"],[2,"b"]]   Generator<[number, string]>
[...permutations([1, 2, 3], 2)];           // [[1,2],[1,3],[2,1],[2,3],[3,1],[3,2]]
[...combinations("ABC", 2)];               // [["A","B"],["A","C"],["B","C"]]
[...combinationsWithReplacement([1, 2], 2)]; // [[1,1],[1,2],[2,2]]
[...cartesianPower([0, 1], 3)];            // all 8 bit triples
```

The counting counterparts (`Combinatorics.binomial`, `permutationsCount`, ...) live in
[`@johnhenry/math`](../math); this package is the enumerating half.

## API

| Function | Yields | Notes |
|---|---|---|
| `product(...inputs)` | `T[]` tuples, last input varies fastest | `Generator<[A, B, ...]>`: each input's element type is a tuple slot. Zero inputs: one empty tuple. Any empty input: nothing |
| `cartesianPower(input, n)` | all `n`-tuples from `input` with replacement | `n = 0`: one empty tuple. Replaces Python's `product(x, repeat=n)` |
| `permutationsWithReplacement` | | Documented alias of `cartesianPower` |
| `permutations(input, r?)` | `r`-length ordered selections, no replacement | `r` defaults to the input length (`undefined`/`null`) |
| `combinations(input, r)` | `r`-length selections in input order, no replacement | |
| `combinationsWithReplacement(input, r)` | `r`-length selections in input order, with replacement | `r` may exceed the input length |

Each is also importable from a subpath: `@johnhenry/combinatorics/product`,
`/permutations`, `/combinations`.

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

## Non-goals (for now)

- **No laziness over infinite inputs.** Everything is buffered first. A lazy, fair
  (diagonal-order) product for infinite inputs is planned, not built.
- **No async variants.** Planned; sync iterables only today.
- **No diagonal / fair-interleaving order.** Planned. Order today is Python's.
- No `{ repeat }` options bag: it would be ambiguous with the variadic inputs of `product`,
  hence `cartesianPower`.

## Migrating from `@johnhenry/math`

`product`, `permutations`, `combinations` and `combinationsWithReplacement` were
`Combinatorics.*` statics in `@johnhenry/math` and are deprecated there; they move here.
Differences: `product` is now typed as a tuple, and shares buffers for repeated one-shot
inputs.
