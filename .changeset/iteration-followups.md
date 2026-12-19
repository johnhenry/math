---
"@johnhenry/iteration": patch
---

`require("@johnhenry/iteration")` (and every subpath) works from CommonJS: the `exports` map had no `"require"`/`"default"` condition, so Node threw `ERR_PACKAGE_PATH_NOT_EXPORTED` even though `require(esm)` is supported; each entry now has a `"default"` condition pointing at the same file, and the smoke test loads the package by name instead of by path. README fixes: the `emptySync`/`emptyAsync` example used them as functions, the async `teeAsync` example iterated with `for…of` and a `transduce` that does not exist, and the `filter` example used `map`. `docs/reference.md` is now generated from the JSDoc (`npm run docs`) and covers every export; a test fails if it goes stale. Added JSDoc for the exports that had none, and moved the `teeSync`/`teeAsync` docs onto the functions. Internal: the `zipKeyed*` signatures no longer use the `{}` type.
