import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { zipAsync, zipKeyedAsync, zipKeyedSync, zipLongestAsync, zipLongestSync, zipSync } from "../src/index.ts";
import { asyncFromArray, controlled, eventualEqual, flush } from "./helpers.ts";

// Regression: zipAsync was the missing dual of zipSync -- there was no way
// to zip async iterables at all before this.
test("zipAsync mirrors zipSync (regression: zipAsync did not exist)", async () => {
  assert.deepStrictEqual(
    [
      ...zipSync([
        [1, 2, 3],
        ["a", "b", "c"],
      ]),
    ],
    [
      [1, "a"],
      [2, "b"],
      [3, "c"],
    ],
    "zipSync baseline behavior",
  );
  await eventualEqual(zipAsync([asyncFromArray([1, 2, 3]), ["a", "b", "c"]]), [
    [1, "a"],
    [2, "b"],
    [3, "c"],
  ]);
});

test("zipAsync stops at the shortest input", async () => {
  await eventualEqual(zipAsync([asyncFromArray([1, 2, 3]), ["a", "b"]]), [
    [1, "a"],
    [2, "b"],
  ]);
});

test("zipAsync accepts a mix of sync and async iterables", async () => {
  await eventualEqual(zipAsync([[1, 2], asyncFromArray(["a", "b"])]), [
    [1, "a"],
    [2, "b"],
  ]);
});

/** A sync iterable over `items` that counts return() calls. */
const trackedSync = <T>(items: T[], { throwAt }: { throwAt?: number } = {}) => {
  const state = { returned: 0 };
  let i = 0;
  const iterable: Iterable<T> = {
    [Symbol.iterator]: () => ({
      next: () => {
        if (i === throwAt) throw new Error("boom");
        return i < items.length ? { value: items[i++] as T, done: false } : { value: undefined, done: true };
      },
      return: (value?: unknown) => {
        state.returned++;
        return { value, done: true } as IteratorResult<T>;
      },
    }),
  };
  return { iterable, state };
};

// Regression (#83): zipSync stopped at the shortest input but left the
// longer inputs open -- their return() was never called, so whatever they
// held (a file handle, a socket, a generator's finally block) leaked.
test("zipSync closes the longer inputs when the shortest ends (regression #83)", () => {
  const short = trackedSync([1, 2]);
  const long = trackedSync(["a", "b", "c", "d"]);
  assert.deepStrictEqual(
    [...zipSync([short.iterable, long.iterable])],
    [
      [1, "a"],
      [2, "b"],
    ],
  );
  assert.strictEqual(long.state.returned, 1, "the longer input must be closed");
  assert.strictEqual(short.state.returned, 0, "the input that ended is not closed again");
});

test("zipSync closes every input when the consumer exits early (regression #83)", () => {
  const a = trackedSync([1, 2, 3]);
  const b = trackedSync([4, 5, 6]);
  for (const _ of zipSync([a.iterable, b.iterable])) break;
  assert.deepStrictEqual([a.state.returned, b.state.returned], [1, 1]);
});

test("zipSync closes the other inputs when one throws (regression #83)", () => {
  const a = trackedSync([1, 2, 3]);
  const b = trackedSync([4, 5, 6], { throwAt: 1 });
  const c = trackedSync([7, 8, 9]);
  assert.throws(() => [...zipSync([a.iterable, b.iterable, c.iterable])], /boom/);
  assert.strictEqual(a.state.returned, 1, "inputs before the thrower are closed");
  assert.strictEqual(c.state.returned, 1, "inputs after the thrower are closed");
  assert.strictEqual(b.state.returned, 0, "the input that threw is not closed");
});

test("zipSync runs a generator input's finally block on early exit (regression #83)", () => {
  let cleaned = false;
  const gen = (function* () {
    try {
      yield* [1, 2, 3];
    } finally {
      cleaned = true;
    }
  })();
  for (const _ of zipSync([gen, [4, 5, 6]])) break;
  assert.strictEqual(cleaned, true);
});

test("zipAsync closes the longer inputs when the shortest ends (regression #83)", async () => {
  const short = controlled<number>();
  const long = controlled<string>();
  const zipped = zipAsync([short.iterable, long.iterable]);
  short.push(1);
  long.push("a");
  assert.deepStrictEqual((await zipped.next()).value, [1, "a"]);
  short.end();
  long.push("b");
  assert.strictEqual((await zipped.next()).done, true);
  assert.strictEqual(long.returned, 1, "the longer input must be closed");
  assert.strictEqual(short.returned, 0, "the input that ended is not closed again");
});

test("zipAsync closes every input when the consumer exits early (regression #83)", async () => {
  let cleaned = false;
  const gen = (async function* () {
    try {
      yield* [1, 2, 3];
    } finally {
      cleaned = true;
    }
  })();
  const other = controlled<number>();
  other.push(4);
  for await (const _ of zipAsync([gen, other.iterable])) break;
  assert.strictEqual(cleaned, true, "an async generator input's finally must run");
  assert.strictEqual(other.returned, 1);
});

test("zipAsync closes the other inputs when one rejects (regression #83)", async () => {
  const a = controlled<number>();
  const b = controlled<number>();
  const zipped = zipAsync([a.iterable, b.iterable]);
  const pending = zipped.next();
  await flush();
  const boom = new Error("boom");
  a.error(boom);
  await assert.rejects(pending, boom);
  assert.strictEqual(b.returned, 1, "the other input must be closed");
  assert.strictEqual(a.returned, 0, "the input that rejected is not closed");
});

test("zipLongestSync closes every input on early exit and on error (regression #83)", () => {
  const a = trackedSync([1, 2, 3]);
  const b = trackedSync([4]);
  for (const _ of zipLongestSync(null, a.iterable, b.iterable)) break;
  assert.deepStrictEqual([a.state.returned, b.state.returned], [1, 1]);

  const c = trackedSync([1, 2, 3]);
  const d = trackedSync([4, 5, 6], { throwAt: 1 });
  assert.throws(() => [...zipLongestSync(null, c.iterable, d.iterable)], /boom/);
  assert.deepStrictEqual([c.state.returned, d.state.returned], [1, 0]);

  // A natural end leaves nothing open to close.
  const e = trackedSync([1]);
  const f = trackedSync([2, 3]);
  assert.deepStrictEqual(
    [...zipLongestSync(0, e.iterable, f.iterable)],
    [
      [1, 2],
      [0, 3],
    ],
  );
  assert.deepStrictEqual([e.state.returned, f.state.returned], [0, 0]);
});

test("zipLongestAsync closes every input on early exit and on error (regression #83)", async () => {
  const a = controlled<number>();
  const b = controlled<number>();
  a.push(1);
  b.push(2);
  for await (const _ of zipLongestAsync(null, a.iterable, b.iterable)) break;
  assert.deepStrictEqual([a.returned, b.returned], [1, 1]);

  const c = controlled<number>();
  const d = controlled<number>();
  const zipped = zipLongestAsync(null, c.iterable, d.iterable);
  const pending = zipped.next();
  await flush();
  const boom = new Error("boom");
  d.error(boom);
  await assert.rejects(pending, boom);
  assert.deepStrictEqual([c.returned, d.returned], [1, 0]);
});

// ---------------------------------------------------------------------------
// The options bag: zipSync(iterables, { mode, padding }), shaped like the
// native Iterator.zip (joint iteration, ES2027).
// ---------------------------------------------------------------------------

type Mode = "shortest" | "longest" | "strict";
interface Options {
  mode?: Mode;
  padding?: Iterable<unknown>;
}

/** Run zipSync or zipAsync (both through the async path) and return the items, or the thrown error. */
const runSync = (inputs: unknown[], options?: Options): unknown[] => [
  ...zipSync(inputs as Iterable<unknown>[], options),
];
const runAsync = async (inputs: unknown[], options?: Options): Promise<unknown[]> => {
  const out: unknown[] = [];
  for await (const item of zipAsync(inputs as Iterable<unknown>[], options)) out.push(item);
  return out;
};

/**
 * The behaviors the joint iteration proposal specifies, as a literal table. Each case builds fresh
 * inputs (one-shot generators must not be reused). Runs against zipSync, zipAsync and, when the
 * engine has it, the native Iterator.zip.
 */
const gen = function* <T>(items: T[]): Generator<T> {
  yield* items;
};
const conformance: Array<{
  name: string;
  inputs: () => unknown[];
  options?: Options;
  expected: unknown[] | "TypeError";
}> = [
  { name: "zero inputs, shortest", inputs: () => [], expected: [] },
  { name: "zero inputs, longest", inputs: () => [], options: { mode: "longest" }, expected: [] },
  { name: "zero inputs, strict", inputs: () => [], options: { mode: "strict" }, expected: [] },
  { name: "one input", inputs: () => [[1, 2]], expected: [[1], [2]] },
  {
    name: "shortest is the default and stops at the shortest",
    inputs: () => [
      [1, 2, 3],
      ["a", "b"],
    ],
    expected: [
      [1, "a"],
      [2, "b"],
    ],
  },
  {
    name: "shortest, shortest first",
    inputs: () => [["a"], [1, 2, 3]],
    expected: [["a", 1]],
  },
  { name: "shortest with an empty input", inputs: () => [[1, 2], []], expected: [] },
  {
    name: "longest without padding fills undefined",
    inputs: () => [[1, 2, 3], ["a"]],
    options: { mode: "longest" },
    expected: [
      [1, "a"],
      [2, undefined],
      [3, undefined],
    ],
  },
  {
    name: "longest pads by position",
    inputs: () => [[1], ["a", "b"], [true, false, true]],
    options: { mode: "longest", padding: [0, "z", null] },
    expected: [
      [1, "a", true],
      [0, "b", false],
      [0, "z", true],
    ],
  },
  {
    name: "longest with a short padding iterable: missing entries are undefined",
    inputs: () => [[1], ["a", "b"]],
    options: { mode: "longest", padding: [0] },
    expected: [
      [1, "a"],
      [0, "b"],
    ],
  },
  {
    name: "longest with a padding generator",
    inputs: () => [[1], ["a", "b"]],
    options: {
      mode: "longest",
      get padding() {
        return gen([0, "z"]);
      },
    },
    expected: [
      [1, "a"],
      [0, "b"],
    ],
  },
  {
    name: "longest with all inputs empty",
    inputs: () => [[], []],
    options: { mode: "longest", padding: [0, 0] },
    expected: [],
  },
  {
    name: "padding is ignored unless the mode is longest",
    inputs: () => [[1, 2], ["a"]],
    options: { padding: [0, 0] },
    expected: [[1, "a"]],
  },
  {
    name: "strict with equal lengths",
    inputs: () => [
      [1, 2],
      ["a", "b"],
    ],
    options: { mode: "strict" },
    expected: [
      [1, "a"],
      [2, "b"],
    ],
  },
  {
    name: "strict, first input shorter",
    inputs: () => [[1], ["a", "b"]],
    options: { mode: "strict" },
    expected: "TypeError",
  },
  {
    name: "strict, first input longer",
    inputs: () => [[1, 2], ["a"]],
    options: { mode: "strict" },
    expected: "TypeError",
  },
  {
    name: "strict, one empty input and one not",
    inputs: () => [[], [1]],
    options: { mode: "strict" },
    expected: "TypeError",
  },
  {
    name: "strict, all empty",
    inputs: () => [[], []],
    options: { mode: "strict" },
    expected: [],
  },
  {
    name: "one-shot generators",
    inputs: () => [gen([1, 2]), gen(["a", "b"])],
    expected: [
      [1, "a"],
      [2, "b"],
    ],
  },
  {
    name: "an iterator passed twice is advanced alternately (two positions pulling from one iterator)",
    inputs: () => {
      const shared = gen([1, 2, 3, 4]);
      return [shared, shared];
    },
    expected: [
      [1, 2],
      [3, 4],
    ],
  },
  {
    name: "a Set and a string are iterables",
    inputs: () => [new Set([1, 2]), "ab"],
    expected: [
      [1, "a"],
      [2, "b"],
    ],
  },
];

describe("zip conformance table (the proposal's behaviors)", () => {
  for (const c of conformance) {
    test(`zipSync: ${c.name}`, () => {
      if (c.expected === "TypeError") assert.throws(() => runSync(c.inputs(), c.options), TypeError);
      else assert.deepStrictEqual(runSync(c.inputs(), c.options), c.expected);
    });
    test(`zipAsync: ${c.name}`, async () => {
      if (c.expected === "TypeError") await assert.rejects(runAsync(c.inputs(), c.options), TypeError);
      else assert.deepStrictEqual(await runAsync(c.inputs(), c.options), c.expected);
    });
  }
});

// Decision: the library always runs its own implementation and never branches to the native one. This
// comparison switches itself on in an engine that ships Iterator.zip (Node 26 does not).
const nativeZip = (globalThis as { Iterator?: { zip?: (...args: any[]) => Iterable<unknown> } }).Iterator?.zip;
describe("zipSync against the native Iterator.zip", { skip: typeof nativeZip !== "function" }, () => {
  for (const c of conformance) {
    // The native method rejects a string element and consumes padding eagerly; skip the one string case.
    if (c.name.includes("string")) continue;
    test(c.name, () => {
      const run = (zip: (inputs: any, options?: Options) => Iterable<unknown>): unknown => {
        try {
          return [...zip(c.inputs(), c.options)];
        } catch (error) {
          return error instanceof TypeError ? "TypeError" : error;
        }
      };
      assert.deepStrictEqual(run(zipSync as never), run(nativeZip!.bind(Iterator)));
    });
  }
});

describe("zip modes", () => {
  test("padding values are not required to be primitives and are shared by reference", () => {
    const pad = { fill: true };
    const [, second] = [...zipSync([[1, 2], [3]], { mode: "longest", padding: [0, pad] })];
    assert.strictEqual(second![1], pad);
  });

  test("a padding iterator with entries left over is closed; an exhausted one is not", () => {
    const left = trackedSync([0, 9, 9, 9]);
    [...zipSync([[1], [2]], { mode: "longest", padding: left.iterable })];
    assert.strictEqual(left.state.returned, 1, "unused padding is closed once the padding is read");
    const exact = trackedSync([0, 0]);
    [...zipSync([[1], [2]], { mode: "longest", padding: exact.iterable })];
    assert.strictEqual(
      exact.state.returned,
      1,
      "as the native method does, padding that was not seen to end is closed",
    );
    const short = trackedSync([0]);
    [...zipSync([[1], [2]], { mode: "longest", padding: short.iterable })];
    assert.strictEqual(short.state.returned, 0, "padding that ran out is not closed");
  });

  test("an invalid mode is a TypeError at call time", () => {
    assert.throws(() => zipSync([[1]], { mode: "everything" as never }), TypeError);
    assert.throws(() => zipAsync([[1]], { mode: "everything" as never }), TypeError);
  });

  test("a padding that is not iterable is a TypeError in longest mode", () => {
    assert.throws(() => zipSync([[1]], { mode: "longest", padding: 5 as never }), TypeError);
  });

  test("zipSync and zipAsync results are fresh arrays each round", () => {
    const [a, b] = [
      ...zipSync([
        [1, 2],
        [3, 4],
      ]),
    ];
    assert.notStrictEqual(a, b);
  });

  test("zipAsync longest keeps pulling the inputs that have not ended, in parallel", async () => {
    const a = controlled<number>();
    const b = controlled<number>();
    const zipped = zipAsync([a.iterable, b.iterable], { mode: "longest", padding: [-1, -2] });
    a.push(1);
    b.push(2);
    assert.deepStrictEqual((await zipped.next()).value, [1, 2]);
    a.end();
    b.push(3);
    assert.deepStrictEqual((await zipped.next()).value, [-1, 3]);
    assert.strictEqual(a.pulls, 2, "an ended input is not pulled again");
    b.end();
    assert.strictEqual((await zipped.next()).done, true);
    assert.deepStrictEqual([a.returned, b.returned], [0, 0], "longest never closes an input that ended");
  });

  test("zipAsync strict: unequal lengths throw a TypeError and close the inputs still open", async () => {
    const a = controlled<number>();
    const b = controlled<number>();
    const zipped = zipAsync([a.iterable, b.iterable], { mode: "strict" });
    a.push(1);
    b.push(2);
    assert.deepStrictEqual((await zipped.next()).value, [1, 2]);
    a.push(3);
    b.end();
    await assert.rejects(zipped.next(), TypeError);
    assert.deepStrictEqual([a.returned, b.returned], [1, 0]);
  });
});

describe("zip closing with the options bag", () => {
  test("longest does not close an input that ended; exiting early closes the rest", () => {
    const a = trackedSync([1]);
    const b = trackedSync([2, 3, 4]);
    const it = zipSync([a.iterable, b.iterable], { mode: "longest" });
    it.next();
    it.next();
    assert.strictEqual(a.state.returned, 0, "an input that ended is not closed");
    it.return(undefined);
    assert.deepStrictEqual([a.state.returned, b.state.returned], [0, 1]);
  });

  test("longest: a source that throws is not closed, the rest are", () => {
    const a = trackedSync([1, 2, 3]);
    const b = trackedSync([4, 5, 6], { throwAt: 1 });
    assert.throws(() => [...zipSync([a.iterable, b.iterable], { mode: "longest" })], /boom/);
    assert.deepStrictEqual([a.state.returned, b.state.returned], [1, 0]);
  });

  test("strict: a length mismatch closes every input that has not ended, then throws a TypeError", () => {
    const a = trackedSync([1, 2]);
    const b = trackedSync([3]);
    const c = trackedSync([4, 5]);
    assert.throws(() => [...zipSync([a.iterable, b.iterable, c.iterable], { mode: "strict" })], TypeError);
    assert.deepStrictEqual([a.state.returned, b.state.returned, c.state.returned], [1, 0, 1]);
  });

  test("strict: the first input ending checks the others and closes any that still have items", () => {
    const a = trackedSync([1]);
    const b = trackedSync([2, 3]);
    assert.throws(() => [...zipSync([a.iterable, b.iterable], { mode: "strict" })], TypeError);
    assert.deepStrictEqual([a.state.returned, b.state.returned], [0, 1]);
  });

  test("strict with equal lengths closes nothing", () => {
    const a = trackedSync([1]);
    const b = trackedSync([2]);
    assert.deepStrictEqual([...zipSync([a.iterable, b.iterable], { mode: "strict" })], [[1, 2]]);
    assert.deepStrictEqual([a.state.returned, b.state.returned], [0, 0]);
  });

  test("closing on a callback (consumer) throw closes every input", () => {
    const a = trackedSync([1, 2, 3]);
    const b = trackedSync([4, 5, 6]);
    assert.throws(() => {
      for (const _ of zipSync([a.iterable, b.iterable], { mode: "longest" })) throw new Error("callback");
    }, /callback/);
    assert.deepStrictEqual([a.state.returned, b.state.returned], [1, 1]);
  });

  test("an input whose [Symbol.iterator]() throws closes the inputs opened before it", () => {
    const a = trackedSync([1, 2]);
    const bad = {
      [Symbol.iterator]() {
        throw new Error("no iterator");
      },
    };
    assert.throws(() => [...zipSync([a.iterable, bad])], /no iterator/);
    assert.strictEqual(a.state.returned, 1);
  });

  test("zipAsync longest: consumer exit closes the inputs that have not ended", async () => {
    const a = controlled<number>();
    const b = controlled<number>();
    a.push(1);
    b.push(2);
    for await (const _ of zipAsync([a.iterable, b.iterable], { mode: "longest" })) break;
    assert.deepStrictEqual([a.returned, b.returned], [1, 1]);
  });

  test("zipAsync longest: a rejecting source is not closed, the others are", async () => {
    const a = controlled<number>();
    const b = controlled<number>();
    const zipped = zipAsync([a.iterable, b.iterable], { mode: "longest" });
    const pending = zipped.next();
    await flush();
    const boom = new Error("boom");
    b.error(boom);
    await assert.rejects(pending, boom);
    assert.deepStrictEqual([a.returned, b.returned], [1, 0]);
  });

  test("zipAsync strict: a mismatch where the second input ends first closes the first", async () => {
    const a = controlled<number>();
    const b = controlled<number>();
    const zipped = zipAsync([a.iterable, b.iterable], { mode: "strict" });
    a.push(1);
    b.end();
    await assert.rejects(zipped.next(), TypeError);
    assert.deepStrictEqual([a.returned, b.returned], [1, 0]);
  });
});

describe("zip pull counts", () => {
  test("shortest: the inputs after the one that ended are not pulled in that round (sync)", () => {
    const a = trackedSync([1]);
    let pulled = 0;
    const b: Iterable<number> = {
      [Symbol.iterator]: () => ({
        next: () => {
          pulled++;
          return { value: 0, done: false };
        },
      }),
    };
    assert.deepStrictEqual([...zipSync([b, a.iterable, b])], [[0, 1, 0]]);
    assert.strictEqual(
      pulled,
      3,
      "b twice in round one, once in round two; the third slot is never pulled after a ended",
    );
  });

  test("longest: an ended input is pulled no more", () => {
    let pulls = 0;
    const short: Iterable<number> = {
      [Symbol.iterator]: () => ({
        next: () => {
          pulls++;
          return { value: undefined, done: true } as IteratorResult<number>;
        },
      }),
    };
    assert.deepStrictEqual(
      [...zipSync([short, [1, 2, 3]], { mode: "longest" })],
      [
        [undefined, 1],
        [undefined, 2],
        [undefined, 3],
      ],
    );
    assert.strictEqual(pulls, 1);
  });

  test("shortest: pulls exactly what the consumer read (read 3 of infinite inputs)", () => {
    let a = 0;
    let b = 0;
    const inf = (counter: () => void): Iterable<number> => ({
      [Symbol.iterator]: () => ({
        next: () => {
          counter();
          return { value: 0, done: false };
        },
      }),
    });
    const it = zipSync([inf(() => a++), inf(() => b++)]);
    it.next();
    it.next();
    it.next();
    assert.deepStrictEqual([a, b], [3, 3]);
  });

  test("strict: when the first input ends, the others are checked once each", () => {
    let pulls = 0;
    const counted: Iterable<number> = {
      [Symbol.iterator]: () => ({
        next: () => {
          pulls++;
          return { value: undefined, done: true } as IteratorResult<number>;
        },
      }),
    };
    assert.deepStrictEqual([...zipSync([[], counted, counted], { mode: "strict" })], []);
    assert.strictEqual(pulls, 2);
  });
});

describe("old positional calls throw a TypeError naming the new form", () => {
  const NEW_FORM = /zipSync\(\[a, b\]\)|zipAsync\(\[a, b\]\)/;
  const sync = zipSync as unknown as (...args: unknown[]) => Iterator<unknown>;
  const async_ = zipAsync as unknown as (...args: unknown[]) => AsyncIterator<unknown>;

  const shapes: Array<[string, unknown[]]> = [
    [
      "two arrays",
      [
        [1, 2],
        [3, 4],
      ],
    ],
    ["three arrays", [[1], [2], [3]]],
    ["a single flat array", [[1, 2, 3]]],
    ["no arguments", []],
    [
      "an iterable as the second argument",
      [
        [[1], [2]],
        [3, 4],
      ],
    ],
    ["a string as the second argument", [[[1], [2]], "ab"]],
    ["numbers as inputs", [[1, 2], {}]],
    ["a generator as the second argument", [[[1]], gen([1])]],
  ];

  for (const [name, args] of shapes) {
    test(`zipSync(${name})`, () => {
      assert.throws(() => sync(...args).next(), { name: "TypeError", message: NEW_FORM });
    });
    test(`zipAsync(${name})`, async () => {
      await assert.rejects(
        async () => {
          await async_(...args).next();
        },
        { name: "TypeError", message: NEW_FORM },
      );
    });
  }

  test("the guard throws at call time for the cheap cases", () => {
    assert.throws(() => sync([1, 2], [3, 4]), TypeError);
    assert.throws(() => async_([1, 2], [3, 4]), TypeError);
    assert.throws(() => sync([[1]], [2]), TypeError);
  });

  test("a valid call with a nested array is not mistaken for the old form", () => {
    assert.deepStrictEqual(
      [
        ...zipSync([
          [1, 2],
          [3, 4],
        ]),
      ],
      [
        [1, 3],
        [2, 4],
      ],
    );
    assert.deepStrictEqual(
      [
        ...zipSync(
          [
            [1, 2],
            [3, 4],
          ],
          undefined,
        ),
      ],
      [
        [1, 3],
        [2, 4],
      ],
    );
  });
});

describe("zipKeyedSync / zipKeyedAsync", () => {
  test("yields objects with the record's keys", () => {
    assert.deepStrictEqual(
      [...zipKeyedSync({ a: [0, 1, 2], b: [3, 4, 5, 6], c: [7, 8, 9] })].map((o) => ({ ...o })),
      [
        { a: 0, b: 3, c: 7 },
        { a: 1, b: 4, c: 8 },
        { a: 2, b: 5, c: 9 },
      ],
    );
  });

  test("the proposal's longest example, with padding as an object", () => {
    assert.deepStrictEqual(
      [...zipKeyedSync({ a: [0, 1, 2], b: [3, 4, 5, 6], c: [7, 8, 9] }, { mode: "longest", padding: { c: 10 } })].map(
        (o) => ({ ...o }),
      ),
      [
        { a: 0, b: 3, c: 7 },
        { a: 1, b: 4, c: 8 },
        { a: 2, b: 5, c: 9 },
        { a: undefined, b: 6, c: 10 },
      ],
    );
  });

  test("strict throws a TypeError on unequal lengths; an empty record is empty", () => {
    assert.throws(() => [...zipKeyedSync({ a: [1], b: [1, 2] }, { mode: "strict" })], TypeError);
    assert.deepStrictEqual([...zipKeyedSync({})], []);
    assert.deepStrictEqual([...zipKeyedSync({}, { mode: "longest" })], []);
  });

  test("keys with an undefined value are skipped; non-enumerable and inherited keys are ignored", () => {
    const record = Object.create({ inherited: [1] }) as Record<string, unknown>;
    record.a = [1, 2];
    record.skipped = undefined;
    Object.defineProperty(record, "hidden", { value: [9], enumerable: false });
    assert.deepStrictEqual(
      [...zipKeyedSync(record as Record<string, Iterable<number>>)].map((o) => ({ ...o })),
      [{ a: 1 }, { a: 2 }],
    );
  });

  test("results have a null prototype, as the native method's do", () => {
    const [first] = [...zipKeyedSync({ a: [1] })];
    assert.strictEqual(Object.getPrototypeOf(first), null);
  });

  test("a non-object argument or a non-iterable value is a TypeError", () => {
    assert.throws(() => zipKeyedSync(5 as never), TypeError);
    assert.throws(() => zipKeyedSync({ a: 5 } as never).next(), TypeError);
  });

  test("closes the inputs like zipSync", () => {
    const a = trackedSync([1, 2, 3]);
    const b = trackedSync([4]);
    assert.deepStrictEqual(
      [...zipKeyedSync({ a: a.iterable, b: b.iterable })].map((o) => ({ ...o })),
      [{ a: 1, b: 4 }],
    );
    assert.deepStrictEqual([a.state.returned, b.state.returned], [1, 0]);
  });

  test("async: mixed sync and async inputs, longest with padding", async () => {
    const out: unknown[] = [];
    for await (const o of zipKeyedAsync(
      { a: asyncFromArray([1, 2]), b: ["x"] },
      { mode: "longest", padding: { b: "pad" } },
    )) {
      out.push({ ...o });
    }
    assert.deepStrictEqual(out, [
      { a: 1, b: "x" },
      { a: 2, b: "pad" },
    ]);
  });

  test("async: consumer exit closes the inputs", async () => {
    const a = controlled<number>();
    const b = controlled<number>();
    a.push(1);
    b.push(2);
    for await (const _ of zipKeyedAsync({ a: a.iterable, b: b.iterable })) break;
    assert.deepStrictEqual([a.returned, b.returned], [1, 1]);
  });
});

describe("zipLongestSync / zipLongestAsync (deprecated wrappers)", () => {
  test("the positional call shape keeps working", async () => {
    assert.deepStrictEqual(
      [...zipLongestSync(0, [1, 2, 3], ["a"])],
      [
        [1, "a"],
        [2, 0],
        [3, 0],
      ],
    );
    assert.deepStrictEqual(await runAsync([[1, 2]], undefined), [[1], [2]]);
    const out: unknown[] = [];
    for await (const item of zipLongestAsync(0, asyncFromArray([1, 2]), [9])) out.push(item);
    assert.deepStrictEqual(out, [
      [1, 9],
      [2, 0],
    ]);
  });

  test("with no inputs it is empty, like zipSync([])", async () => {
    assert.deepStrictEqual([...zipLongestSync(0)], []);
    const out: unknown[] = [];
    for await (const item of zipLongestAsync(0)) out.push(item);
    assert.deepStrictEqual(out, []);
    assert.deepStrictEqual([...zipSync([])], []);
  });

  test("a fill value that is an array or undefined is passed through unchanged", () => {
    const fill = [0];
    const rows = [...zipLongestSync(fill, [1], [2, 3])];
    assert.strictEqual(rows[1]![0], fill);
    assert.deepStrictEqual([...zipLongestSync(undefined, [1], [])], [[1, undefined]]);
  });
});

describe("zipAsync", () => {
  test("zero inputs is empty", async () => {
    assert.deepStrictEqual(await runAsync([]), []);
  });
});
