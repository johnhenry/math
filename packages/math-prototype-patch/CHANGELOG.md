# @johnhenry/math-prototype-patch

## 0.0.3

### Patch Changes

- 111bdd7: Ship the MIT `LICENSE` file in the npm tarball. `package.json` already declared `license: MIT`, but the package directory had no license file, so `npm pack` published none.
- 344e6e4: `require("@johnhenry/math-prototype-patch")` and its `./global` subpath work from CommonJS: the `exports` entries had only `types` and `import` conditions, so Node threw `ERR_PACKAGE_PATH_NOT_EXPORTED`; each now has a `default` condition pointing at the same file. A `require()` and an `import()` of `@johnhenry/math` return the same classes (no dual-package instance); a `test:build` smoke test asserts it, and a test fails if an `exports` entry lacks `import` or `default`.
- Updated dependencies [d135aac]
- Updated dependencies [111bdd7]
- Updated dependencies [344e6e4]
  - @johnhenry/math@0.3.1

## 0.0.2

### Patch Changes

- Updated dependencies [a02c502]
- Updated dependencies [142b75b]
- Updated dependencies [aaa0a0d]
  - @johnhenry/math@0.1.0

## 0.0.1

### Patch Changes

- 1d8e222: Fix #79: `@johnhenry/math` was pinned `^0.0.1`, which (npm's well-known 0.0.x-caret quirk — a caret range on a pre-1.0 `0.0.x` version only ever matches that EXACT version) installs a second, separate copy of `@johnhenry/math` the next time `math` publishes any patch beyond `0.0.1` — `instanceof`/CAS-object-identity checks between the two copies then silently diverge, exactly the failure mode this package's `Number.prototype` methods depend on avoiding. Widened to the non-caret `">=0.0.0 <0.1.0"`, matching the fix already applied to `math-grapher`'s identical bug and elsewhere in the family (`browsermesh`, `hostable`, `servable`, …), so it survives every future `0.0.x` patch without needing a bump in lockstep with `math`. Verified with a real `npm pack` + fresh-consumer install against a future-patch fixture (`test/dep-range-dedupe.test.ts`), confirmed failing against both the previous `^0.0.1` and the originally-reported `^0.0.0` before this fix.
