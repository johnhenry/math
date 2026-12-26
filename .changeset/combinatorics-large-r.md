---
"@johnhenry/combinatorics": patch
---

- `cartesianPower`, `combinationsWithReplacement` and `nthCombinationWithReplacement` now treat an `r` above `2**24` (16,777,216) as out of reach and give nothing, or `undefined`. A much larger `r` used to abort the process with an out-of-memory error that cannot be caught; an `r` just above the limit used to work, slowly, and now gives nothing too.
- README: the `dependentProduct` example type-checks under `--strict`, the notes about `@johnhenry/math`'s removed statics are in the past tense, and examples 07 and 08 are linked. Fuller package description.
