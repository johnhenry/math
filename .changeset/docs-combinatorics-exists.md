---
"@johnhenry/iteration": patch
"@johnhenry/combinatorics": patch
---

Docs: the iteration README and the Python `itertools` discussion no longer say `@johnhenry/combinatorics` is planned or that enumeration lives in `@johnhenry/math`; they link the published package. The "Related packages" sections of both READMEs now state the argument rules concretely (iteration 0.2.0 throws `RangeError` for invalid sizes at the call; combinatorics yields an empty sequence, `undefined` or `0n` for an invalid `r` or index), and the combinatorics migration section notes that `@johnhenry/math` 0.3.1 already has the invalid-`r` fix.
