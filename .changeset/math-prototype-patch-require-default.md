---
"@johnhenry/math-prototype-patch": patch
---

`require("@johnhenry/math-prototype-patch")` and its `./global` subpath work from CommonJS: the `exports` entries had only `types` and `import` conditions, so Node threw `ERR_PACKAGE_PATH_NOT_EXPORTED`; each now has a `default` condition pointing at the same file. A `require()` and an `import()` of `@johnhenry/math` return the same classes (no dual-package instance); a `test:build` smoke test asserts it, and a test fails if an `exports` entry lacks `import` or `default`.
