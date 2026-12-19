---
"@johnhenry/iteration": minor
---

Breaking: the `take` transducer stops after its nth item, and sizes are validated.

- New `HALT_AFTER` symbol. A step that sets `buffer[HALT_AFTER] = true` on the buffer it returns means "emit these, then stop"; `reduceSync`, `reduceAsync` and `transducePush` drain the buffer, clear the mark and close the source. `HALT` keeps its meaning (stop, discard the halting step's emissions), and steps that push onto the buffer and return it work unchanged.
- `take(n)` marks its nth item, so it pulls exactly `n` items instead of `n + 1`. `take(0)` pulls nothing (the source is closed unread). `filter(...)` then `take(1)` now finishes on an infinite source right after the match. `interpose(",")` then `take(2)` over `"abc"` gives `["a", ","]` (before, the separator was discarded).
- `transducePush(...).halted` is `true` right after the push that emitted the nth item (before, one push later), and that push still returns its items. `transducePush(take(0)).halted` is `true` from the start. Migration: code that waited for a push that returned `[]` or for `halted` to flip on item `n + 1` should read `halted` after each push; `complete()` still works after halting.
- `take`, `drop` and `group` throw `RangeError` when created with an invalid size: negative, `NaN`, non-integer, or not a number (`take(Infinity)` and `drop(Infinity)` are allowed; `group(0)` and `group(Infinity)` throw). Before, such values silently produced empty or odd output.
