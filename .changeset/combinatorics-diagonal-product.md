---
"@johnhenry/combinatorics": minor
---

Add `diagonalProduct(...inputs)` (also at `@johnhenry/combinatorics/diagonal`): a fair Cartesian product that enumerates by increasing index sum, so it works with infinite and mixed finite/infinite inputs. A tuple with index sum `s` appears no later than position `C(s + n, n) - 1`; order within a shell is unspecified. Lazy, with a sliding-window cache (about `(n! * N)^(1/n)` values per infinite input after `N` tuples), identity-keyed sharing of a one-shot iterator passed in several positions, and every open source closed exactly once on early exit or error. Refs #139.
