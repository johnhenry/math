---
"@johnhenry/combinatorics": patch
---

README: the first example no longer ends in a loop that never returns (it takes a bounded prefix of `diagonalProduct`), a new "Migrating from `Combinatorics.*`" section gives before/after snippets and a table of the behaviour differences from `@johnhenry/math` (checked by running both), the Cost paragraph defines the `range` helper it uses, the Node floor is stated as 26 (the `engines` value) instead of 22.12, and there are Related packages and License sections. A test now checks that every README import resolves to an `exports` key and a named export.
