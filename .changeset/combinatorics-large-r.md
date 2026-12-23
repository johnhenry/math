---
"@johnhenry/combinatorics": patch
---

- `cartesianPower`, `combinationsWithReplacement` and `nthCombinationWithReplacement` now treat an `r` above `2**24` as out of reach (nothing, or `undefined`) instead of aborting the process with an uncatchable out-of-memory error.
- README: the `dependentProduct` example type-checks under `--strict`, the notes about `@johnhenry/math`'s removed statics are in the past tense, and examples 07 and 08 are linked. Fuller package description.
