---
"@johnhenry/iteration": minor
---

Add `isIterable` and `isAsyncIterable`, the correctly named versions of `isIterator` and `isAsyncIterator`. The old functions always tested for an iterable (`isIterator([])` is `true`, `isIterator({ next() {} })` is `false`), so they are now `@deprecated` aliases of the new names with identical behavior. Nothing is removed or changed for existing callers.
