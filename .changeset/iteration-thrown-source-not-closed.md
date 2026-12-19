---
"@johnhenry/iteration": patch
---

`mapConcurrentAsync`, `prefetchAsync` and `abortable` (with a signal) no longer call `return()` on a source whose own `next()` threw, matching the iterator protocol and the rest of the package. Every other exit still closes the source once.
