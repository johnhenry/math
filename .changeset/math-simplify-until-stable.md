---
"@johnhenry/math": minor
---

`Symbolic.simplify` repeats its steps until nothing changes, so the result of one call is normally final. (There are at most 30 rounds; deeply nested input can need more.) Until now a second call changed the text of about 2% to 4% of random expressions. The first call now gives those results: some texts become shorter, many only have their factors in another order, and a few become longer because a fraction becomes a decimal. All other results are unchanged, and the values are the same up to rounding. **If you compare the texts of results, for example in tests, some need an update:**

- `(x*z)/(x/y)` is `y*z` (was `z*y`), and `z/(5*(2/x))` is `x*z/10` (was `z*x/10`).
- `(z*y)/(z/1.5)` is `1.5*y` (was `3*y/2`), and `1e-300 - x/x` is `-1` (was `1e-300 - 1`).
- `5/(7/(x/3))` is `0.23809523809523808*x` (was `5*x/21`), because `simplify` folds constants to floats. With `{ exact: true }` it stays `5*x/21`.

With `{ maxSteps }`, an expression that is simplified in more than one round needs more steps than before, so a limit that was only just enough can be too low. Input that is made for it can take up to about 30 times as long as before, so use `maxSteps` when the expressions come from people you do not trust.
