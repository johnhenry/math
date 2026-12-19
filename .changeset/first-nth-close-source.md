---
"@johnhenry/iteration": patch
---

`firstSync`/`firstAsync` and `nthSync`/`nthAsync` now close the source (`return()`) after taking the value, and no longer pull past it (`nth` reads exactly n + 1 items). `firstAsync` accepts sync iterables without a signal, and `firstAsync`/`nthAsync` with a `signal` remove their abort listener when they return and no longer close a source whose own `next()` threw. A negative or NaN `n` in `nth` now returns the default value instead of the first item. Refs #130.
