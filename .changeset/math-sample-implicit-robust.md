---
"@johnhenry/math-sample": minor
---

Add `sampleImplicitRobust(expr, xDomain, yDomain, options?)` to `@johnhenry/math-sample/expr`. It draws `expr = 0` by splitting the window and dropping the pieces that interval arithmetic proves have no zero, so features thinner than a grid cell are kept, and isolated points such as `x^2 + y^2 = 0` come back as `dots`. It needs a version of `@johnhenry/math` with `Symbolic.evaluateInterval` and throws a clear error without it; the peer range is unchanged, because the rest of the package does not need it. `sampleImplicit` is unchanged. `depth: 12` throws a `RangeError` when too much of the window cannot be excluded, for example with `tan`.
