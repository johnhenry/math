---
"@johnhenry/math": minor
---

**Breaking:** `Symbolic.toGLSL` / `toWGSL`, real mode: an integer power of a compound base is a call of a helper, `mx_powi`, instead of repeating the base text, so `(x + 1)^3` is `mx_powi((x + 1.0), 3)`. **If you paste `expression` into your own shader, paste `helpers` too**: it used to be always empty in real mode. Keep one copy of the definition when combining several results. Powers of a variable or a number are emitted as before.

Complex mode: a zero base in `mx_cpow` gives what `ComplexNumber.power` gives: 1 for `0^0`, 0 when `Re(b) > 0`, NaN otherwise. It used to give NaN in all three cases.
