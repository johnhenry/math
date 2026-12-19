---
"@johnhenry/math-sample": patch
---

`require("@johnhenry/math-sample")` and `require("@johnhenry/math-sample/expr")` work from CommonJS: the `exports` entries had only `types` and `import` conditions, so Node threw `ERR_PACKAGE_PATH_NOT_EXPORTED`; each now has a `default` condition pointing at the same file. Added a `test:build` script that requires the built package by name, and a test that fails if an `exports` entry lacks `import` or `default`.
