---
"@johnhenry/math": patch
---

Fix `permutations`, `combinations` and `combinationsWithReplacement` for an invalid `r`. A non-integer `r` (`1.5`, `NaN`, `Infinity`) used to loop forever or yield garbage, and `combinationsWithReplacement` threw "Invalid array length". Now every invalid `r` (anything but a non-negative integer number up to `2**32 - 1`, the longest array) yields nothing, so a huge `r` no longer throws; `permutations` still treats `undefined`/`null` as full length. Also marks the four generators and their `Combinatorics` statics `@deprecated`: they will move to `@johnhenry/combinatorics`. Refs #131.
