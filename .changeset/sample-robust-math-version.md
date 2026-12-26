---
"@johnhenry/math-sample": patch
---

`sampleImplicitRobust` with an older `@johnhenry/math` now names the version it needs, 0.5.0, in the error; the README says it too. The peer range stays `>=0.2.0 <1.0.0`, because `compileExpression`, `taylorCoefficients` and everything outside `/expr` work with those versions.
