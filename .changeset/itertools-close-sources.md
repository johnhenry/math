---
"@johnhenry/iteration": patch
---

`islice`, `dropWhile` and `groupBy` (sync and async) now close their source when the consumer stops early or a callback throws, and leave it alone when the source's own `next()` threw. `islice` tests its bound before pulling, so `islice(src, 3)` reads exactly three items and `islice(src, 0)` reads none. `isliceAsync`, `dropWhileAsync` and `groupByAsync` now accept synchronous iterables as well as async ones.
