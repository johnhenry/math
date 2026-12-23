# Installation and Usage

- [Installation and Usage](#installation-and-usage)
  - [Installation](#installation)
  - [Usage](#usage)
    - [ESM (`import`)](#esm-import)
    - [CommonJS (`require`)](#commonjs-require)

## Installation

```bash
npm install @johnhenry/iteration
```

## Usage

`@johnhenry/iteration` ships **ESM only** — compiled `.js` + `.d.ts` under `dist/`, no bundle,
no UMD/IIFE build, no separate CJS build. Requires **Node 26+** (`engines.node` is `>=26.0.0`; or an equivalent
Iterator-Helpers-capable engine).

### ESM (`import`)

```javascript
import { countSync, transduceSync, transducers } from "@johnhenry/iteration";
```

Subpath exports are available for the individual namespaces:

```javascript
import { takeWhileSync } from "@johnhenry/iteration/itertools";
import { map, filter } from "@johnhenry/iteration/transducers";
import { someAsync } from "@johnhenry/iteration/consumers";
```

| Subpath | Contents |
| --- | --- |
| `@johnhenry/iteration/abort` | `abortable`, `throwIfAborted` |
| `@johnhenry/iteration/async-channel` | `AsyncChannel`, `CHANNEL_END` |
| `@johnhenry/iteration/channel-decorators` | `withEmitter`, `withWebSocket` |
| `@johnhenry/iteration/combine` | `mergeAsync`, `combineLatestAsync`, `withLatestFromAsync`, `latestAsync`, `sampleAsync` |
| `@johnhenry/iteration/concurrency` | `mapConcurrentAsync`, `prefetchAsync` |
| `@johnhenry/iteration/consumers` | terminal consumers (`someAsync`, `foldSync`, ...) |
| `@johnhenry/iteration/count` | counting generators (`countSync`, `countAsync`, ...) |
| `@johnhenry/iteration/empty-iterator` | `emptySync`, `emptyAsync` |
| `@johnhenry/iteration/exhaust` | `exhaust`, `exhaustSync`, `exhaustAsync` |
| `@johnhenry/iteration/is-iterator` | `isIterable`, `isAsyncIterable`, `exhaustable` |
| `@johnhenry/iteration/iterator-tools` | `pause`, `reduceSync`, `reduceAsync`, `zipSync`, `zipAsync`, `HALT` and related helpers |
| `@johnhenry/iteration/itertools` | the Python `itertools` style flat functions |
| `@johnhenry/iteration/tee` | `teeSync`, `teeAsync` |
| `@johnhenry/iteration/time` | `debounceAsync`, `throttleAsync` |
| `@johnhenry/iteration/transduce` | `transduceSync`, `transduceAsync`, `transducePush`, `fromTransducer` |
| `@johnhenry/iteration/transducers` | the transducers, as named exports |
| `@johnhenry/iteration/pop-quiz/asserteventualequal` | legacy assertion kept for existing users: returns the message, or a `TestError` (it does not throw) |

In a browser, import the same ESM files directly — there is no script-tag build:

```html
<script type="module">
  import { countSync } from "./node_modules/@johnhenry/iteration/dist/index.js";
</script>
```

### CommonJS (`require`)

No CJS build is provided or needed. Node's native `require(esm)` support (stable and unflagged
since Node 22.12, well below this package's Node 26 floor) loads the same ESM files synchronously:

```javascript
const { countSync, someAsync } = require("@johnhenry/iteration");
```

This is verified in CI by `scripts/require-esm-smoke-test.cjs`, not just documented.
