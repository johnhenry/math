---
"@johnhenry/math": patch
---

`require("@johnhenry/math")` works from CommonJS: the `exports` entry had only `types` and `import` conditions, so Node threw `ERR_PACKAGE_PATH_NOT_EXPORTED` even though `require(esm)` is supported; it now has a `default` condition pointing at the same file, so `require()` and `import()` return the same module instance. The `test:build` smoke test loads the package by name through `require()`, and a test fails if an `exports` entry lacks `import` or `default`.
