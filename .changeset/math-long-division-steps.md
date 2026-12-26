---
"@johnhenry/math": patch
---

`maxSteps` now limits long divisions and powers with long coefficients. `Symbolic.simplify` counted one step for an operation on two fractions however long they were; now it also counts the work of reducing the result: `((31*y)^67)^4*(84-z^5-26*y)/((((5/3)*y)^294)^11*(18*y-88-x/2-y^5))` ran for seconds within 25,000 steps, and `((5*x/7)^1000)^60` within 100,000. An input whose coefficients become fractions with more than about 40 digits both above and below the line can therefore need a larger `maxSteps` than before. Fractions of powers of 2 and 10 are quick to reduce and count as before. Results, and calls without `maxSteps`, are unchanged.
