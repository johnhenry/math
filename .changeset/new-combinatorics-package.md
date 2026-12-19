---
"@johnhenry/combinatorics": minor
---

New package `@johnhenry/combinatorics`: enumerate, count and index Cartesian products, permutations and combinations.

- Generators in Python `itertools` order: `product` (tuple-typed, last input varies fastest, lazy first input, repeated inputs buffered once), `cartesianPower` (alias `permutationsWithReplacement`), `permutations`, `combinations`, `combinationsWithReplacement`, `powerSet`, and the multiset enumerators `distinctPermutations` and `distinctCombinations`.
- `diagonalProduct`: a fair product by increasing index sum that works with infinite inputs. `dependentProduct`: depth-first, pruned, lazy tuples whose later dimensions depend on earlier values.
- Exact `bigint` counts (`productCount`, `permutationsCount`, `combinationsCount`, `combinationsWithReplacementCount`, `powerSetCount`, `distinctPermutationsCount`, `distinctCombinationsCount`) and random access (`nthProduct`, `nthPermutation`, `nthCombination`, `nthCombinationWithReplacement`, `nthPowerSet`).
- An invalid `r` (or one above `2**32 - 1`) yields nothing; non-iterable inputs throw a `TypeError`; every open source is closed exactly once on early exit or error. Zero runtime dependencies.

Refs #136.
