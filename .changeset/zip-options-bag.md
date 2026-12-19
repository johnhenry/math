---
"@johnhenry/iteration": minor
---

Breaking: `zipSync` and `zipAsync` take an iterable of iterables and an options bag, shaped like the native `Iterator.zip(iterables, { mode, padding })`.

```js
// before
zipSync([1, 2, 3], ["a", "b"]);
zipAsync(a, b, c);
zipLongestSync(0, [1, 2, 3], ["a"]);

// after
zipSync([[1, 2, 3], ["a", "b"]]);
zipAsync([a, b, c]);
zipSync([[1, 2, 3], ["a"]], { mode: "longest", padding: [0, 0] });
```

- `mode` is `"shortest"` (the default, as before), `"longest"` (`padding` is an iterable with one value per input by position; a missing one is `undefined`; an input that ended is not closed) or `"strict"` (a `TypeError`, after closing the open inputs, when the lengths differ).
- Types keep the tuple: `zipSync([[1, 2], ["a", "b"]])` yields `[number, string]`; `mode: "longest"` adds the padding type.
- With no inputs the zip is empty. `zipSync()` used to be an endless stream of `[]`; `zipLongestSync(fill)` already was empty.
- New `zipKeyedSync` / `zipKeyedAsync`: an object of iterables in, objects with the same keys out (null-prototype objects, like `Iterator.zipKeyed`); `padding` is an object.
- The old positional call throws a `TypeError` that names the new form (`zipSync([a, b])`): at the call when the arguments show it, on the first `next()` at the latest. Nothing breaks silently.
- `zipLongestSync(fill, ...iterables)` and `zipLongestAsync` keep their signature and are `@deprecated` thin wrappers over `{ mode: "longest", padding }`.
- Closing and pull behavior are unchanged: an input that threw is never closed again, the rest are closed once on error or early exit, and `zipAsync` pulls every open input in parallel. `compressSync`/`compressAsync` use the new form internally.
- Run on this library's own implementation in every engine; the conformance test compares with the native `Iterator.zip` when an engine has it.

Migration for consumers: wrap the inputs in an array (`zipAsync(a, b)` becomes `zipAsync([a, b])`), and replace `zipLongest*` at your leisure. Code pinned to an older version is not affected.
