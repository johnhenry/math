---
"@johnhenry/math": minor
---

Breaking: remove the deprecated enumerating generators `product`, `permutations`, `combinations` and `combinationsWithReplacement`, both the top-level exports and the `Combinatorics.product / permutations / combinations / combinationsWithReplacement` statics. They moved to `@johnhenry/combinatorics`.

Migration: `import { permutations } from "@johnhenry/combinatorics"` (and likewise for the other three); `Combinatorics.permutations(x, r)` becomes `permutations(x, r)`. A few behaviors differ (`product(g, g)` with the same generator object, `product` laziness, tuple typing, `r` handling in edge cases): see [Migrating from `Combinatorics.*`](https://github.com/johnhenry/math/blob/main/packages/combinatorics/README.md#migrating-from-combinatorics-in-johnhenrymath).

The counting functions stay: `Combinatorics.factorial`, `binomial`, `permutationsCount`, `multinomial`, `catalan`, `stirlingSecond`, `stirlingFirstUnsigned`, `bell`, `partitionCount`, `derangements`, and `GroupTheory.symmetricGroup`.
