---
"@johnhenry/iteration": patch
---

Docs: remove references to the `@johnhenry/iteration/combinatorics` subpath and the `productAsync`/`permutationsAsync`/`combinationsAsync` functions, which no longer exist (enumeration is `Combinatorics.*` in `@johnhenry/math`; a dedicated `@johnhenry/combinatorics` package is planned). The stated Node floor is now 26, matching `engines.node`. Adds a test that every `@johnhenry/iteration/<subpath>` named in the docs is a real export.
