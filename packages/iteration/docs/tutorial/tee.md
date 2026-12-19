[↑](../../readme.md)

# Send output to multiple destinations with tee

`teeSync(n)(iterable)` and `teeAsync(n)(iterable)` return `n` independent iterators over one source.
`teeAsync` also accepts a plain (sync) iterable.

## Closing branches

Closing one branch (`return()`, or a `break` out of a loop) does **not** close the shared source: the other
branches keep reading it. The source is closed exactly once, when **every** branch has closed (a branch that ran
to the end counts as closed). A closed branch stops buffering items, so it never holds back the others.

```javascript
import { teeSync } from "@johnhenry/iteration";

const [a, b] = teeSync(2)(source());
a.next();
a.return(); // closes branch a only; the source stays open
[...b]; // b still sees every item; the source is closed when b finishes
```

A source that ends or throws by itself is never `return()`ed. A source error is rethrown to every branch that pulls
after it (a branch still drains the items buffered before the failure first).

A branch that is never started or closed counts as open: it keeps the source open, so close every branch you do not
read (`branch.return()`).

With `{ limit, overflow }`, closed branches are ignored: they cannot trigger `"error"` or `"drop-oldest"` overflow
and `"wait"` no longer waits for them.
