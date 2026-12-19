---
"@johnhenry/combinatorics": minor
---

`product` now consumes its FIRST input lazily, one element at a time (Rust's `cartesian_product`), so `product(infiniteFirst, [1, 2])` streams. Later inputs are still buffered completely, before the first input is opened (an empty or throwing later input never opens it). Breaking: the first input is no longer exhausted before the first yield, and early exit now closes it exactly once (never one whose own `next()` threw). If the first input's identity repeats in a later position it is still buffered fully. New `dependentProduct(first, ...makers)` (also at `@johnhenry/combinatorics/dependent`): depth-first, lazy tuples where each later dimension is generated from the earlier values, with pruning on empty, precise types for 1 to 6 dimensions, and every open iterator closed once on early exit or error. Refs #139.
