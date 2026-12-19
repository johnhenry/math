---
"@johnhenry/iteration": minor
---

Uniform argument validation, and documentation for the 0.2.0 release.

- `isliceSync` / `isliceAsync` throw a `RangeError` at the call unless `start` and `stop` are integers `>= 0` (`stop` may be `Infinity`; `null` and `undefined` mean "none") and `step` is an integer `>= 1`. Before, `isliceSync(x, 1.5)` yielded two items, `NaN` yielded everything and a negative `stop` yielded nothing.
- `repeatSync` / `repeatAsync` throw a `RangeError` at the call unless `times` is an integer `>= 0` or `Infinity` (`undefined` is still `Infinity`). Before, `repeatSync("x", 1.5)` yielded two items.
- `teeSync` / `teeAsync` throw a `RangeError` at the call unless `num` is an integer `>= 1`, and `num` no longer has a default of `0`. Before, `teeSync(1.5)(x)` threw "Invalid array length" and `teeSync(0)(x)` returned `[]`.
- These functions are now plain functions that validate and return a generator, like `windowedSync`, `countSync` and `rangeSync`.
- Docs: a single migration note for 0.2.0 (`docs/migration/0.2.0.md`), a table of which native Iterator Helpers exist in Node 26.12 and what this package does about each, "Argument validation" and "Related packages" sections, a vocabulary page, a statement of the mixed argument order (`windowedSync(iterable, n)` against `chunkedSync(size, iterable)`), corrected `HALT` / `HALT_AFTER` passages, a corrected `exhaust` example and "Releasing" section. The generated reference no longer starts with a link back to the readme.
