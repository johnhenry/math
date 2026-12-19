# @johnhenry/combinatorics

## 0.1.0

### Minor Changes

- 47f0f0c: New package `@johnhenry/combinatorics`: enumerate, count and index Cartesian products, permutations and combinations.

  - Generators in Python `itertools` order: `product` (tuple-typed, last input varies fastest, lazy first input, repeated inputs buffered once), `cartesianPower` (alias `permutationsWithReplacement`), `permutations`, `combinations`, `combinationsWithReplacement`, `powerSet`, and the multiset enumerators `distinctPermutations` and `distinctCombinations`.
  - `diagonalProduct`: a fair product by increasing index sum that works with infinite inputs. `dependentProduct`: depth-first, pruned, lazy tuples whose later dimensions depend on earlier values.
  - Exact `bigint` counts (`productCount`, `permutationsCount`, `combinationsCount`, `combinationsWithReplacementCount`, `powerSetCount`, `distinctPermutationsCount`, `distinctCombinationsCount`) and random access (`nthProduct`, `nthPermutation`, `nthCombination`, `nthCombinationWithReplacement`, `nthPowerSet`).
  - An invalid `r` (or one above `2**32 - 1`) yields nothing; non-iterable inputs throw a `TypeError`; every open source is closed exactly once on early exit or error. Zero runtime dependencies.

  Refs #136.

### Patch Changes

- 7a879be: README: the first example no longer ends in a loop that never returns (it takes a bounded prefix of `diagonalProduct`), a new "Migrating from `Combinatorics.*`" section gives before/after snippets and a table of the behaviour differences from `@johnhenry/math` (checked by running both), the Cost paragraph defines the `range` helper it uses, the Node floor is stated as 26 (the `engines` value) instead of 22.12, and there are Related packages and License sections. A test now checks that every README import resolves to an `exports` key and a named export.
- d9485fe: `require("@johnhenry/combinatorics")` and every subpath work from CommonJS: the `exports` entries had only `types` and `import` conditions, so Node threw `ERR_PACKAGE_PATH_NOT_EXPORTED`; each now has a `default` condition pointing at the same file. The dist smoke test also `require()`s the entry and every subpath by name, and a test fails if an `exports` entry lacks `import` or `default`.
