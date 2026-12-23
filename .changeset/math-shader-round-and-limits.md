---
"@johnhenry/math": patch
---

`Symbolic.toGLSL` / `Symbolic.toWGSL` emit `round(x)` as `floor(x + 0.5)`, so a `.5` tie goes toward +Infinity as in `Math.round` and `Symbolic.evaluate` (the builtin is implementation-defined on ties in GLSL and rounds ties to even in WGSL). Documented that complex `exp`, `sin`, `cos`, `sinh` and `cosh` overflow 32-bit floats once the relevant component passes about 88.7 in magnitude.
