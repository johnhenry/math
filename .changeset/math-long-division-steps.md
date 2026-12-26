---
"@johnhenry/math": patch
---

`maxSteps` now limits long divisions with long coefficients. `Symbolic.simplify` counts an operation on long fractions by their length, where it used to count one step however long they were: `((31*y)^67)^4*(84-z^5-26*y)/((((5/3)*y)^294)^11*(18*y-88-x/2-y^5))` ran for seconds within 25,000 steps. An input with long fractions as coefficients (numerator and denominator of more than about 30 hexadecimal digits) can therefore need a larger `maxSteps` than before. Results, and calls without `maxSteps`, are unchanged.
