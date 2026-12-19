---
"@johnhenry/iteration": patch
---

`reduceSync`/`reduceAsync` (and so `transduceSync`/`transduceAsync`) drain a step's pending emissions by index instead of `Array#shift()`, so a step that emits many items at once is linear rather than quadratic (100k items: about 1.6 s down to under 50 ms). Emission order, `.complete` flush, HALT behavior and the shared buffer are unchanged.
