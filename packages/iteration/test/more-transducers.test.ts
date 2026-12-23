// takeWhile, dropWhile, flatMap, cat, window, distinct, enumerate, scan, and fromTransducer:
// each against an array reference on seeded random input (transduceSync, transduceAsync over sync and
// async sources, transducePush), plus halting, pull-count, large-output and argument rows.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as lib from "../src/index.ts";
import { CPU_BACKSTOP_MS, closable, closableAsync, collect, countLargeShifts, takeN } from "./helpers.ts";

const { takeWhile, dropWhile, flatMap, cat, window, distinct, enumerate, scan, accumulate, take, group, map } =
  lib.transducers;
const { transduceSync, transduceAsync, transducePush, fromTransducer } = lib;

/** mulberry32: a small seeded PRNG, so a failure reproduces. */
const prng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const randomInput = (seed: number, maxLength = 40, range = 10): number[] => {
  const random = prng(seed);
  return Array.from({ length: Math.floor(random() * maxLength) }, () => Math.floor(random() * range));
};
const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);

const push = <T>(pipe: ReturnType<typeof transducePush>, input: T[]): unknown[] => {
  const out: unknown[] = [];
  for (const x of input) out.push(...pipe.step(x));
  out.push(...pipe.complete());
  return out;
};

/** Run `ts` over `input` through every driver and require the same output as `expected`. */
const agree = async (ts: any[], input: number[], expected: unknown[], label: string) => {
  assert.deepEqual([...transduceSync(...ts)(input)], expected, `${label}: transduceSync`);
  assert.deepEqual(await collect(transduceAsync(...ts)(input)), expected, `${label}: transduceAsync (sync source)`);
  const asyncSource = (async function* () {
    yield* input;
  })();
  assert.deepEqual(
    await collect(transduceAsync(...ts)(asyncSource)),
    expected,
    `${label}: transduceAsync (async source)`,
  );
  assert.deepEqual(push(transducePush(...ts), input), expected, `${label}: transducePush`);
};

// ---------------------------------------------------------------------------
// References (plain array code)
// ---------------------------------------------------------------------------
const refTakeWhile = <T>(xs: T[], p: (x: T) => boolean) => {
  const i = xs.findIndex((x) => !p(x));
  return i === -1 ? xs : xs.slice(0, i);
};
const refDropWhile = <T>(xs: T[], p: (x: T) => boolean) => {
  const i = xs.findIndex((x) => !p(x));
  return i === -1 ? [] : xs.slice(i);
};
const refWindow = <T>(xs: T[], n: number, every: number) => {
  const out: T[][] = [];
  for (let end = n; end <= xs.length; end += every) out.push(xs.slice(end - n, end));
  return out;
};
const refScan = <T, A>(xs: T[], f: (a: A, x: T) => A, init: A) => {
  const out: A[] = [];
  let a = init;
  for (const x of xs) {
    a = f(a, x);
    out.push(a);
  }
  return out;
};
const chunks = <T>(xs: T[], n: number) => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
};

describe("each new transducer against an array reference (seeded random input)", () => {
  test("takeWhile", async () => {
    for (const seed of SEEDS) {
      const xs = randomInput(seed, 40, 10);
      const limit = 3 + (seed % 7);
      const p = (x: number) => x < limit;
      await agree([takeWhile(p)], xs, refTakeWhile(xs, p), `seed ${seed}`);
      await agree([takeWhile(p), group(3)], xs, chunks(refTakeWhile(xs, p), 3), `seed ${seed} then group`);
    }
  });

  test("dropWhile", async () => {
    for (const seed of SEEDS) {
      const xs = randomInput(seed, 40, 10);
      const p = (x: number) => x < 2 + (seed % 5);
      await agree([dropWhile(p)], xs, refDropWhile(xs, p), `seed ${seed}`);
      await agree([map((x: number) => x), dropWhile(p), group(4)], xs, chunks(refDropWhile(xs, p), 4), `seed ${seed}`);
    }
  });

  test("flatMap and cat", async () => {
    for (const seed of SEEDS) {
      const xs = randomInput(seed, 30, 4);
      const fn = (x: number) => Array.from({ length: x }, (_, i) => x * 10 + i);
      const expected = xs.flatMap(fn);
      await agree([flatMap(fn)], xs, expected, `flatMap seed ${seed}`);
      await agree([flatMap(fn), group(5)], xs, chunks(expected, 5), `flatMap then group seed ${seed}`);
      await agree([map(fn), cat], xs, expected, `cat seed ${seed}`);
      // any iterable, not just arrays
      await agree([flatMap((x: number) => new Set([x, x]))], xs, xs, `flatMap(Set) seed ${seed}`);
      await agree(
        [flatMap((x: number) => String(x))],
        xs,
        xs.flatMap((x) => [...String(x)]),
        `strings seed ${seed}`,
      );
    }
  });

  test("window(n, every)", async () => {
    for (const seed of SEEDS) {
      const xs = randomInput(seed, 40, 100);
      const n = 1 + (seed % 5);
      const every = 1 + (seed % 7);
      await agree([window(n, every)], xs, refWindow(xs, n, every), `seed ${seed} window(${n}, ${every})`);
      await agree([window(n)], xs, refWindow(xs, n, 1), `seed ${seed} window(${n})`);
    }
  });

  test("distinct", async () => {
    for (const seed of SEEDS) {
      const xs = randomInput(seed, 40, 8);
      await agree([distinct()], xs, [...new Set(xs)], `seed ${seed}`);
      const key = (x: number) => x % 3;
      const seen = new Set<number>();
      const byKey = xs.filter((x) => {
        if (seen.has(key(x))) return false;
        seen.add(key(x));
        return true;
      });
      await agree([distinct(key)], xs, byKey, `seed ${seed} keyed`);
    }
  });

  test("enumerate", async () => {
    for (const seed of SEEDS) {
      const xs = randomInput(seed, 30, 50);
      await agree(
        [enumerate()],
        xs,
        xs.map((x, i) => [i, x]),
        `seed ${seed}`,
      );
      await agree(
        [enumerate(5)],
        xs,
        xs.map((x, i) => [i + 5, x]),
        `seed ${seed} start 5`,
      );
      await agree(
        [enumerate(-2)],
        xs,
        xs.map((x, i) => [i - 2, x]),
        `seed ${seed} start -2`,
      );
    }
  });

  test("scan: every running accumulation, not the seed; same as accumulate", async () => {
    for (const seed of SEEDS) {
      const xs = randomInput(seed, 30, 50);
      const f = (a: number, x: number) => a * 2 + x;
      await agree([scan(f, 7)], xs, refScan(xs, f, 7), `seed ${seed}`);
      assert.deepEqual([...transduceSync(scan(f, 7))(xs)], [...transduceSync(accumulate(f, 7))(xs)]);
    }
    assert.deepEqual(
      [...transduceSync(scan((a: number, x: number) => a + x, 100))([])],
      [],
      "empty input emits nothing",
    );
    assert.deepEqual([...transduceSync(scan((a: number, x: number) => a + x, 0))([1, 2, 3])], [1, 3, 6]);
  });

  test("a transducer instance can be reused: state is per run", () => {
    const ts = [takeWhile((x: number) => x < 3), dropWhile((x: number) => x < 1), window(2), distinct(), enumerate()];
    for (const t of ts) {
      const first = [...transduceSync(t)([0, 1, 2, 5, 1])];
      assert.deepEqual([...transduceSync(t)([0, 1, 2, 5, 1])], first);
    }
    const s = scan((a: number, x: number) => a + x, 0);
    assert.deepEqual([...transduceSync(s)([1, 2])], [...transduceSync(s)([1, 2])]);
  });
});

describe("takeWhile halts without pulling past the failing item", () => {
  test("pull counts and closing (sync, async, push)", async () => {
    const s = closable();
    assert.deepEqual([...transduceSync(takeWhile((x: number) => x < 3))(s)], [0, 1, 2]);
    assert.equal(s.pulled, 4, "the failing item is read, nothing after it");
    assert.equal(s.closed, 1);
    const a = closableAsync();
    assert.deepEqual(await collect(transduceAsync(takeWhile((x: number) => x < 3))(a)), [0, 1, 2]);
    assert.equal(a.pulled, 4);
    assert.equal(a.closed, 1);
    const pipe = transducePush(takeWhile((x: number) => x < 2));
    assert.deepEqual([pipe.step(0), pipe.step(1)], [[0], [1]]);
    assert.equal(pipe.halted, false);
    assert.deepEqual(pipe.step(2), [], "the failing item is not emitted");
    assert.equal(pipe.halted, true);
    assert.deepEqual(pipe.step(0), []);
  });

  test("takeWhile(always) then take(3) pulls exactly 3; take(2) then takeWhile", () => {
    const s = closable();
    assert.deepEqual(
      [
        ...transduceSync(
          takeWhile(() => true),
          take(3),
        )(s),
      ],
      [0, 1, 2],
    );
    assert.equal(s.pulled, 3);
    const t = closable();
    assert.deepEqual(
      [
        ...transduceSync(
          take(2),
          takeWhile(() => true),
        )(t),
      ],
      [0, 1],
    );
    assert.equal(t.pulled, 2);
  });

  test("a first failing item gives an empty result and still closes the source", () => {
    const s = closable();
    assert.deepEqual([...transduceSync(takeWhile(() => false))(s)], []);
    assert.equal(s.pulled, 1);
    assert.equal(s.closed, 1);
  });

  test("items emitted earlier by the same step are kept (flatMap then takeWhile)", async () => {
    const ts = [flatMap(() => [1, 2, 99, 3]), takeWhile((x: number) => x < 50)];
    assert.deepEqual([...transduceSync(...ts)([0, 0])], [1, 2]);
    assert.deepEqual(await collect(transduceAsync(...ts)([0, 0])), [1, 2]);
    assert.deepEqual(push(transducePush(...ts), [0, 0]), [1, 2]);
  });

  test("the predicate is not called again after it fails", () => {
    let calls = 0;
    const out = [
      ...transduceSync(
        takeWhile((x: number) => {
          calls++;
          return x < 2;
        }),
      )(closable()),
    ];
    assert.deepEqual(out, [0, 1]);
    assert.equal(calls, 3);
  });
});

describe("dropWhile", () => {
  test("stops testing once an item passes", () => {
    let calls = 0;
    const out = [
      ...transduceSync(
        dropWhile((x: number) => {
          calls++;
          return x < 2;
        }),
      )([0, 1, 2, 0, 1, 5]),
    ];
    assert.deepEqual(out, [2, 0, 1, 5]);
    assert.equal(calls, 3);
  });
  test("pull count: read 3 outputs after dropping 2", async () => {
    const s = closable();
    assert.deepEqual(takeN(transduceSync(dropWhile((x: number) => x < 2))(s), 3), [2, 3, 4]);
    assert.equal(s.pulled, 5);
  });
});

describe("flatMap", () => {
  test("flatMap then take stops mid-output and closes the inner iterable and the source", async () => {
    const s = closable();
    assert.deepEqual(
      [
        ...transduceSync(
          flatMap((x: number) => [x, x]),
          take(3),
        )(s),
      ],
      [0, 0, 1],
    );
    assert.equal(s.pulled, 2);
    assert.equal(s.closed, 1);
    const a = closableAsync();
    assert.deepEqual(
      await collect(
        transduceAsync(
          flatMap((x: number) => [x, x]),
          take(3),
        )(a),
      ),
      [0, 0, 1],
    );
    assert.equal(a.pulled, 2);
    assert.equal(a.closed, 1);
    const pipe = transducePush(
      flatMap((x: number) => [x, x]),
      take(3),
    );
    assert.deepEqual(pipe.step(0), [0, 0]);
    assert.deepEqual(pipe.step(1), [1]);
    assert.equal(pipe.halted, true);
  });

  test("flatMap then take(1) over an infinite inner iterable terminates and pulls minimally", () => {
    let innerClosed = 0;
    let innerPulled = 0;
    function* endless() {
      try {
        for (let i = 0; ; i++) {
          innerPulled++;
          yield i;
        }
      } finally {
        innerClosed++;
      }
    }
    const s = closable();
    assert.deepEqual(
      [
        ...transduceSync(
          flatMap(() => endless()),
          take(1),
        )(s),
      ],
      [0],
    );
    assert.equal(s.pulled, 1);
    assert.equal(s.closed, 1);
    assert.equal(innerPulled, 1, "the inner iterable is read once");
    assert.equal(innerClosed, 1, "and closed");
    const pipe = transducePush(
      flatMap(() => endless()),
      take(1),
    );
    assert.deepEqual(pipe.step(7), [0]);
    assert.equal(pipe.halted, true);
  });

  test("a throwing inner iterable propagates and closes the source", () => {
    const s = closable();
    const boom = () =>
      (function* () {
        yield 1;
        throw new Error("inner");
      })();
    assert.throws(() => [...transduceSync(flatMap(boom))(s)], /inner/);
    assert.equal(s.closed, 1);
  });

  test("a non-iterable result throws a TypeError", () => {
    assert.throws(() => [...transduceSync(flatMap(() => 5 as any))([1])], TypeError);
  });

  test("200k items from one input are linear (sync, async, push)", async () => {
    const N = 200_000;
    let calls = 0;
    const big = () => {
      calls++;
      return {
        *[Symbol.iterator]() {
          for (let i = 0; i < N; i++) yield i;
        },
      };
    };
    // No wall-clock bound: it failed under machine load with nothing wrong (#180). See countLargeShifts.
    const { shifts, ms, cpuMs } = await countLargeShifts(async () => {
      let count = 0;
      let last = -1;
      for (const x of transduceSync(flatMap(big))([0])) {
        count++;
        last = x;
      }
      assert.equal(count, N);
      assert.equal(last, N - 1);
      assert.equal(calls, 1, "fn runs once per input item");
      assert.equal((await collect(transduceAsync(flatMap(big))([0]))).length, N);
      assert.equal(transducePush(flatMap(big)).step(0).length, N);
      assert.equal(
        [
          ...transduceSync(
            flatMap(big),
            map((x: number) => x + 1),
          )([0, 1]),
        ].length,
        2 * N,
      );
    });
    assert.equal(shifts, 0, "no shift() on a large buffer (quadratic)");
    assert.ok(cpuMs < CPU_BACKSTOP_MS, `used ${cpuMs.toFixed(0)} ms of CPU (${ms.toFixed(0)} ms elapsed)`);
  });

  test("cat is a transducer value (flatMap with identity)", () => {
    assert.deepEqual([...transduceSync(cat)([[1, 2], [], [3]])], [1, 2, 3]);
    assert.deepEqual([...transduceSync(cat)(["ab", "c"])], ["a", "b", "c"]);
  });
});

describe("window", () => {
  test("emits only full windows, fresh array each time", () => {
    const out = [...transduceSync(window(3))([1, 2, 3, 4, 5])] as number[][];
    assert.deepEqual(out, [
      [1, 2, 3],
      [2, 3, 4],
      [3, 4, 5],
    ]);
    out[0]!.push(99);
    out[1]![0] = -1;
    assert.deepEqual(out[2], [3, 4, 5]);
    assert.equal(new Set(out).size, 3);
    assert.deepEqual([...transduceSync(window(3))([1, 2])], [], "no partial window");
    assert.deepEqual([...transduceSync(window(3))([])], []);
  });
  test("every larger than n skips items; every = n is non-overlapping", () => {
    assert.deepEqual(
      [...transduceSync(window(2, 3))([1, 2, 3, 4, 5, 6, 7, 8])],
      [
        [1, 2],
        [4, 5],
        [7, 8],
      ],
    );
    assert.deepEqual(
      [...transduceSync(window(2, 2))([1, 2, 3, 4, 5])],
      [
        [1, 2],
        [3, 4],
      ],
    );
  });
  test("window(1) wraps each item; window then take(1) pulls n", () => {
    assert.deepEqual([...transduceSync(window(1))([1, 2])], [[1], [2]]);
    const s = closable();
    assert.deepEqual([...transduceSync(window(3), take(1))(s)], [[0, 1, 2]]);
    assert.equal(s.pulled, 3);
  });
  test("held() lists the window's items; drop() removes them and the window refills", () => {
    const pipe = transducePush(window(3));
    pipe.step("a");
    pipe.step("b");
    assert.deepEqual(pipe.held(), ["a", "b"]);
    assert.equal(
      pipe.drop((x) => x === "a"),
      1,
    );
    assert.deepEqual(pipe.held(), ["b"]);
    assert.deepEqual(pipe.step("c"), []);
    assert.deepEqual(pipe.step("d"), [["b", "c", "d"]]);
  });
  test("argument matrix: n and every must be integers >= 1", () => {
    const bad: unknown[] = [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, undefined, "2", 2n, null];
    for (const v of bad) {
      assert.throws(() => window(v as number), RangeError, `window(${String(v)})`);
    }
    for (const v of bad.filter((x) => x !== undefined)) {
      assert.throws(() => window(2, v as number), RangeError, `window(2, ${String(v)})`);
    }
    assert.doesNotThrow(() => window(1));
    assert.doesNotThrow(() => window(2, undefined));
  });
});

describe("distinct", () => {
  test("is global (unlike dedupe) and uses SameValueZero keys", () => {
    assert.deepEqual([...transduceSync(distinct())([1, 2, 1, 2, 3, 1])], [1, 2, 3]);
    assert.deepEqual([...transduceSync(distinct())([Number.NaN, Number.NaN, 0, -0])], [Number.NaN, 0]);
    assert.deepEqual([...transduceSync(lib.transducers.dedupe())([1, 1, 2, 1])], [1, 2, 1]);
  });
  test("keyFn picks the key; the first item with a key wins", () => {
    assert.deepEqual(
      [...transduceSync(distinct((s: string) => s.length))(["a", "bb", "c", "dd", "eee"])],
      ["a", "bb", "eee"],
    );
  });
  test("held() lists the remembered keys and drop() forgets them", () => {
    const pipe = transducePush(distinct());
    pipe.step(1);
    pipe.step(2);
    assert.deepEqual(pipe.held(), [1, 2]);
    assert.equal(
      pipe.drop((x) => x === 1),
      1,
    );
    assert.deepEqual(pipe.step(1), [1], "a forgotten key passes again");
    assert.deepEqual(pipe.step(2), []);
  });
  test("distinct then take(2) stops after the second distinct item", () => {
    const s = closable();
    assert.deepEqual(
      [
        ...transduceSync(
          map((x: number) => x % 2),
          distinct(),
          take(2),
        )(s),
      ],
      [0, 1],
    );
    assert.equal(s.pulled, 2);
  });
});

describe("enumerate and scan", () => {
  test("enumerate emits [index, item]", () => {
    assert.deepEqual(
      [...transduceSync(enumerate())(["a", "b"])],
      [
        [0, "a"],
        [1, "b"],
      ],
    );
  });
  test("enumerate: start must be an integer", () => {
    for (const v of [1.5, Number.NaN, Number.POSITIVE_INFINITY, "1", 1n, null]) {
      assert.throws(() => enumerate(v as number), RangeError, `enumerate(${String(v)})`);
    }
  });
  test("scan: the seed is not emitted; a non-function is a TypeError", () => {
    assert.deepEqual([...transduceSync(scan((a: string, x: string) => a + x, ">"))(["a", "b"])], [">a", ">ab"]);
    assert.throws(() => scan(undefined as any, 0), TypeError);
  });
  test("scan held()/drop() behave like accumulate's", () => {
    const pipe = transducePush(scan((a: number, x: number) => a + x, 10));
    pipe.step(1);
    assert.deepEqual(pipe.held(), [11]);
    assert.equal(
      pipe.drop((x) => x === 11),
      1,
    );
    assert.deepEqual(pipe.step(2), [12], "starts again from the seed");
  });
});

describe("pull counts for the new transducers (read 3 outputs)", () => {
  const cases: Array<[string, () => any[], number, number]> = [
    ["window(2)", () => [window(2)], 3, 4],
    ["distinct", () => [distinct()], 3, 3],
    ["enumerate", () => [enumerate()], 3, 3],
    ["scan", () => [scan((a: number, x: number) => a + x, 0)], 3, 3],
    ["flatMap(x => [x, x])", () => [flatMap((x: number) => [x, x])], 3, 2],
    ["takeWhile(always)", () => [takeWhile(() => true)], 3, 3],
  ];
  for (const [name, make, read, pulled] of cases) {
    test(name, async () => {
      const s = closable();
      assert.equal(takeN(transduceSync(...make())(s), read).length, read);
      assert.equal(s.pulled, pulled, "sync");
      const a = closableAsync();
      assert.equal((await takeN(transduceAsync(...make())(a), read)).length, read);
      assert.equal(a.pulled, pulled, "async");
    });
  }
});

describe("fromTransducer", () => {
  test("sync(iterable) equals transduceSync(t)(iterable); async accepts sync and async iterables", async () => {
    const t = window<number>(2);
    const { sync, async } = fromTransducer(t);
    const input = [1, 2, 3, 4];
    const expected = [...transduceSync(t)(input)];
    assert.deepEqual([...sync(input)], expected);
    assert.deepEqual(await collect(async(input)), expected, "sync iterable");
    assert.deepEqual(await collect(async(closableAsync(4) as AsyncIterable<number>)), [
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
    assert.deepEqual([...sync(input)], expected, "reusable: state is per call");
  });
  test("closes the source, and takes the signal option", async () => {
    const { sync, async } = fromTransducer(take<number>(2));
    const s = closable();
    assert.deepEqual([...sync(s)], [0, 1]);
    assert.equal(s.pulled, 2);
    assert.equal(s.closed, 1);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(collect(async(closableAsync(), { signal: controller.signal })));
  });
});

describe("a stage that stopped stays stopped when an upstream .complete flush runs (every driver, incl. push + complete)", () => {
  const { partitionBy } = lib.transducers;
  const first = (b: number[]) => b[0] as number;
  const input = [1, 1, 5, 5, 2, 2, 9];
  const runs = partitionBy<number>((x) => x);
  const buckets = [[1, 1], [5, 5], [2, 2], [9]];

  test("partitionBy then takeWhile: the open run is not re-tested after the stop", async () => {
    await agree([runs, takeWhile((b: number[]) => first(b) < 3)], input, [[1, 1]], "partitionBy,takeWhile");
    // the stop comes from the last flushed run
    await agree(
      [runs, takeWhile((b: number[]) => first(b) < 9)],
      input,
      refTakeWhile(buckets, (b) => first(b) < 9),
      "flush stop",
    );
  });

  test("group then takeWhile", async () => {
    await agree(
      [group<number>(2), takeWhile((b: number[]) => first(b) < 3)],
      [1, 1, 5, 5, 2],
      [[1, 1]],
      "group,takeWhile",
    );
  });

  test("the predicate is not called again once it failed, even by a flush", () => {
    let calls = 0;
    const pipe = transducePush(
      runs,
      takeWhile((b: number[]) => {
        calls++;
        return first(b) < 3;
      }),
    );
    const out: unknown[] = [];
    for (const x of input) {
      out.push(...pipe.step(x));
      if (pipe.halted) break;
    }
    const before = calls;
    out.push(...pipe.complete());
    assert.deepEqual(out, [[1, 1]]);
    assert.equal(calls, before, "complete() did not call the predicate");
  });

  test("a user step that does not pass the buffer through (mark lost): takeWhile still halts, on the next item", () => {
    const copying: lib.Transducer<number, number> = (next) => {
      const step = (buffer: unknown[], item: number) => {
        const result = next([], item);
        if (result === lib.HALT) return lib.HALT;
        return [...buffer, ...(result as unknown[])];
      };
      return step as lib.ReducerStep<number>;
    };
    const p = (x: number) => x < 3 || x > 10;
    const s = closable(20);
    assert.deepEqual([...transduceSync(copying, takeWhile(p))(s)], [0, 1, 2]);
    assert.equal(s.closed, 1);
    assert.ok(s.pulled <= 5, `pulled ${s.pulled}`); // 0, 1, 2 pass; 3 fails; 4 meets the HALT
    const infinite = closable();
    assert.deepEqual([...transduceSync(copying, takeWhile(p))(infinite)], [0, 1, 2]);
    assert.ok(infinite.pulled <= 5, "halts on an infinite source");
    const pipe = transducePush(copying, takeWhile(p));
    const out: number[] = [];
    for (let x = 1; x <= 20; x++) out.push(...(pipe.step(x) as number[]));
    out.push(...(pipe.complete() as number[]));
    assert.deepEqual(out, [1, 2]);
  });

  test("the other stateful transducers behave after an upstream flush (reference comparison)", async () => {
    const ups = [runs, group<number>(2)];
    for (const up of ups) {
      const flat = [...transduceSync(up)(input)] as number[][];
      await agree(
        [up, dropWhile((b: number[]) => first(b) < 3)],
        input,
        refDropWhile(flat, (b) => first(b) < 3),
        "dropWhile",
      );
      await agree([up, window<number[]>(2)], input, refWindow(flat, 2, 1), "window");
      await agree(
        [up, enumerate<number[]>()],
        input,
        flat.map((b, i) => [i, b]),
        "enumerate",
      );
      await agree([up, cat], input, flat.flat(), "cat");
      await agree(
        [up, flatMap((b: number[]) => [b.length, ...b])],
        input,
        flat.flatMap((b) => [b.length, ...b]),
        "flatMap",
      );
      await agree(
        [up, scan((n: number, b: number[]) => n + b.length, 0)],
        input,
        refScan(flat, (n: number, b: number[]) => n + b.length, 0),
        "scan",
      );
      await agree(
        [up, distinct((b: number[]) => first(b))],
        input,
        flat.filter((b, i) => flat.findIndex((c) => first(c) === first(b)) === i),
        "distinct",
      );
      await agree([up, take<number[]>(1)], input, flat.slice(0, 1), "take(1)");
      await agree(
        [up, takeWhile<number[]>(() => true), take<number[]>(2)],
        input,
        flat.slice(0, 2),
        "takeWhile(true),take(2)",
      );
    }
  });
});
