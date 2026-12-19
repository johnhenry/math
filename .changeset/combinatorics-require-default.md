---
"@johnhenry/combinatorics": patch
---

`require("@johnhenry/combinatorics")` and every subpath work from CommonJS: the `exports` entries had only `types` and `import` conditions, so Node threw `ERR_PACKAGE_PATH_NOT_EXPORTED`; each now has a `default` condition pointing at the same file. The dist smoke test also `require()`s the entry and every subpath by name, and a test fails if an `exports` entry lacks `import` or `default`.
