---
"@johnhenry/iteration": minor
---

API consistency, with one deprecation and one behavior fix. Upgrade note: `packages/iteration/docs/migration/0.3.0.md`.

- `chunkedSync(iterable, size)` / `chunkedAsync(iterable, size)`: the iterable comes first, like `windowedSync` and Python's `batched`. The 0.2.x order `chunkedSync(size, iterable)` still works as a `@deprecated` overload (a numeric first argument selects it; two numbers throw a `TypeError`; the `RangeError` for an invalid size at the call is unchanged).
- `nthSync` / `nthAsync`: an index that is not a non-negative integer (`1.5`, `Infinity`, `"2"`, `2n`, `null`, `undefined`, `NaN`, negative) returns the default value without pulling from or closing the source. Before, `1.5` returned the item at index 2 (the next integer up), `"2"`/`2n` were coerced, `null` returned index 0, and `Infinity` read the whole source (forever on an infinite one) before returning the default.
- `teeSync()` / `teeAsync()` without `num` still throw a `RangeError`; the message now says `num is required: an integer >= 1`.
- The license file ships as `LICENSE` (the repository's MIT text), replacing `MIT-LICENSE.txt` with its older copyright line.
- Docs: one "Argument conventions" paragraph (sizes throw, indices are "not found", the iterable comes first for a size/count/index/key and the function first for a transform), shared word for word with `@johnhenry/combinatorics`.
