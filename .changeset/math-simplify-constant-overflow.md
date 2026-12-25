---
"@johnhenry/math": patch
---

`Symbolic.simplify` and `Symbolic.expand` no longer combine finite constants of one product or sum to `Infinity`, or nonzero ones to 0: `1e200*(1e200*x)` stays as it is instead of becoming `Infinity*x`, and `1e-200*(1e-200*x)` no longer becomes `0`. Constants that stand directly beside each other, as in `1e200*1e200*x`, are still folded to what they evaluate to.
