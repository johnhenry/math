---
"@johnhenry/iteration": minor
---

`teeSync` and `teeAsync`: closing one branch (`return()`, or a `break` out of a loop) no longer closes the shared source. The source is now closed exactly once, when every branch has closed, and never when it ended or threw by itself. A closed branch frees its buffer and no longer counts toward `limit` or `overflow`, so it cannot block `"wait"` backpressure or trigger `"drop-oldest"` / `"error"` for the others. `teeAsync` now also accepts a sync iterable instead of throwing a `TypeError`.

Breaking for 0.x: before, `[a, b] = teeSync(2)(source); a.return()` closed the source and silently truncated `b`. Code that relied on one branch's `return()` to close the source must now close every branch.

A source error is now rethrown to every branch that pulls after it (after draining what was buffered), instead of only the branch that pulled first; `branch.throw()` before the first `next()` counts as closing that branch; and in `"wait"` mode a `return()` on a branch blocked on overflow ends it at once without pulling another item.
