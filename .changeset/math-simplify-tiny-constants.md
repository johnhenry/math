---
"@johnhenry/math": patch
---

`Symbolic.simplify` no longer gives a wrong value for two kinds of very small constants. A product below about 2.2e-308, where a double keeps fewer digits, is left as two factors when digits would be lost: `(2/3)*(y*5e-324)` was `5e-324*y`, which is 50% too large. And two constants whose product is 0 are not put beside each other any more, which could turn a denominator into 0.
