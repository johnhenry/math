---
"@johnhenry/math": minor
---

`Symbolic.parse` and `Symbolic.fromLatex` take a `functions` option with functions of your own: with `{ functions: { f: { params: ["t"], body: Symbolic.parse("t^2 + x") } } }`, `f(2)` is read as `2^2 + x`. The call is replaced at parse time, so there is no new `Expr` node. A wrong number of arguments, a built-in name (`sin`, `pi`) and a `sum` index that would capture a variable of the body throw. New exported type `HostFunction`. `Symbolic.parse("toString(1)")`, or another name from `Object.prototype`, now throws like any unknown name instead of returning a malformed node.
