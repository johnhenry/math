// take(n) stops after its nth item (the HALT_AFTER mark), sizes are validated, and old-style
// user steps keep working. Pull counts are checked against closable sources.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import * as lib from "../src/index.ts";
import { HALT, HALT_AFTER, type ReducerStep } from "../src/index.ts";
import { closable, closableAsync, collect } from "./helpers.ts";

const { map, filter, take, drop, group, interpose, partitionBy, accumulate, dedupe, tap, reject } = lib.transducers;
const { transduceSync, transduceAsync, transducePush } = lib;

describe("take halts after its nth item", () => {
  test("take(3) pulls exactly 3 (sync, async, push)", async () => {
    const s = closable();
    assert.deepEqual([...transduceSync(take(3))(s)], [0, 1, 2]);
    assert.equal(s.pulled, 3);
    assert.equal(s.closed, 1, "source closed");
    const a = closableAsync();
    assert.deepEqual(await collect(transduceAsync(take(3))(a)), [0, 1, 2]);
    assert.equal(a.pulled, 3);
    assert.equal(a.closed, 1);
    const pipe = transducePush(take(3));
    assert.equal(pipe.halted, false);
    assert.deepEqual([pipe.step(0), pipe.step(1)], [[0], [1]]);
    assert.equal(pipe.halted, false);
    assert.deepEqual(pipe.step(2), [2], "the push that emits item 3 returns it");
    assert.equal(pipe.halted, true, "and halted is already true");
    assert.deepEqual(pipe.step(3), []);
  });

  test("filter(x === 5), take(1) terminates on an infinite source", async () => {
    const s = closable();
    assert.deepEqual(
      [
        ...transduceSync(
          filter((x: number) => x === 5),
          take(1),
        )(s),
      ],
      [5],
    );
    assert.equal(s.pulled, 6);
    const a = closableAsync();
    assert.deepEqual(
      await collect(
        transduceAsync(
          filter((x: number) => x === 5),
          take(1),
        )(a),
      ),
      [5],
    );
    assert.equal(a.pulled, 6);
  });

  test("take(0) pulls nothing and closes the source (alone and behind other steps)", async () => {
    for (const ts of [
      [take(0)],
      [map((x: number) => x), take(0)],
      [group(2), take(0)],
      [take(0), map((x: number) => x)],
    ]) {
      const s = closable();
      assert.deepEqual([...transduceSync(...(ts as any[]))(s)], []);
      assert.equal(s.pulled, 0);
      assert.equal(s.closed, 1);
      const a = closableAsync();
      assert.deepEqual(await collect(transduceAsync(...(ts as any[]))(a)), []);
      assert.equal(a.pulled, 0);
      assert.equal(a.closed, 1);
    }
    const pipe = transducePush(take(0));
    assert.equal(pipe.halted, true);
    assert.deepEqual(pipe.step(1), []);
  });

  test("take(0) still flushes nothing from a stateful step before it", () => {
    assert.deepEqual([...transduceSync(group(2), take(0))([1, 2, 3])], []);
  });

  test("interpose(','), take(2) over 'abc' gives ['a', ',']", async () => {
    assert.deepEqual([...transduceSync(interpose(","), take(2))("abc")], ["a", ","]);
    assert.deepEqual(await collect(transduceAsync(interpose(","), take(2))("abc")), ["a", ","]);
    const pipe = transducePush(interpose(","), take(2));
    assert.deepEqual(pipe.step("a"), ["a"]);
    assert.deepEqual(pipe.step("b"), [","]);
    assert.equal(pipe.halted, true);
  });

  test("take(n) behind and in front of the other transducers", () => {
    const run = (...t: any[]) => [...transduceSync(...t)([1, 1, 2, 2, 3, 4, 5, 6])];
    assert.deepEqual(run(dedupe(), take(3)), [1, 2, 3]);
    assert.deepEqual(run(take(4), dedupe()), [1, 2]);
    assert.deepEqual(run(take(5), group(2)), [[1, 1], [2, 2], [3]]);
    assert.deepEqual(run(group(2), take(2)), [
      [1, 1],
      [2, 2],
    ]);
    assert.deepEqual(run(partitionBy(), take(2)), [
      [1, 1],
      [2, 2],
    ]);
    assert.deepEqual(run(accumulate(), take(3)), [1, 2, 4]);
    assert.deepEqual(
      run(
        map((x: number) => x * 2),
        tap(() => {}),
        reject((x: number) => x === 2),
        take(2),
      ),
      [4, 4],
    );
    assert.deepEqual(run(drop(2), take(2)), [2, 2]);
    assert.deepEqual(run(take(2), take(5)), [1, 1]);
    assert.deepEqual(run(take(5), take(2)), [1, 1]);
  });

  test("a second take(n) on a shared transducer instance starts fresh", () => {
    const t = take<number>(2);
    assert.deepEqual([...transduceSync(t)([1, 2, 3])], [1, 2]);
    assert.deepEqual([...transduceSync(t)([4, 5, 6])], [4, 5]);
  });

  test("the mark does not leak into a following push or run", () => {
    const pipe = transducePush(take(1));
    const first = pipe.step(1);
    assert.equal(HALT_AFTER in first, false);
  });
});

describe("user-written steps keep working", () => {
  // The shape orrery and math-plus use: push onto the buffer, return it.
  const userStep: any =
    (next: ReducerStep<number>): ReducerStep<number> =>
    (init, item) => {
      init.push(item * 10);
      return next(init, item);
    };
  const userHalt: any =
    (next: ReducerStep<number>): ReducerStep<number> =>
    (init, item) =>
      item > 2 ? HALT : next(init, item);

  test("old-style push-and-return step", () => {
    assert.deepEqual([...transduceSync(userStep)([1, 2, 3])], [10, 1, 20, 2, 30, 3]);
    assert.deepEqual([...transduceSync(userStep, take(2))([1, 2, 3])], [10, 1, 20, 2]);
  });

  test("a user HALT still discards the halting step's emissions and stops", () => {
    const s = closable();
    assert.deepEqual([...transduceSync(userHalt)(s)], [0, 1, 2]);
    assert.equal(s.pulled, 4);
    assert.equal(s.closed, 1);
    const pipe = transducePush(userHalt);
    pipe.step(1);
    assert.deepEqual(pipe.step(3), []);
    assert.equal(pipe.halted, true);
  });

  test("take(n) behind a user step that emits and then HALTs on later items", () => {
    assert.deepEqual([...transduceSync(take(2), userHalt)([1, 2, 3, 4])], [1, 2]);
  });

  test("a user step that sets the mark itself stops after draining", () => {
    const markStep = (): ReducerStep<number> => (init, item) => {
      init.push(item, item);
      if (item === 2) (init as any)[HALT_AFTER] = true;
      return init;
    };
    const s = closable();
    assert.deepEqual([...transduceSync(() => markStep())(s)], [0, 0, 1, 1, 2, 2]);
    assert.equal(s.pulled, 3);
  });
});

describe("size validation (RangeError, thrown when the transducer is created)", () => {
  const bad: unknown[] = [-1, 1.5, Number.NaN, undefined, "2", 2n, null];
  for (const [name, make, extraBad, ok] of [
    ["take", take, [], [0, 1, 5, Infinity]],
    ["drop", drop, [], [0, 1, 5, Infinity]],
    ["group", group, [0, Infinity], [1, 2, 5]],
  ] as const) {
    test(name, () => {
      for (const v of [...bad, ...extraBad]) {
        assert.throws(() => (make as any)(v), RangeError, `${name}(${String(v)})`);
      }
      for (const v of ok) assert.doesNotThrow(() => (make as any)(v), `${name}(${v})`);
    });
  }
  test("-0 is accepted as 0 for take and drop", () => {
    assert.deepEqual([...transduceSync(take(-0))([1, 2])], []);
    assert.deepEqual([...transduceSync(drop(-0))([1, 2])], [1, 2]);
  });
  test("take(Infinity) takes everything, drop(Infinity) nothing", () => {
    assert.deepEqual([...transduceSync(take(Infinity))([1, 2])], [1, 2]);
    assert.deepEqual([...transduceSync(drop(Infinity))([1, 2])], []);
  });
});

describe("review fixes", () => {
  test("transducePush.complete() does not return the buffer still marked HALT_AFTER", () => {
    const pipe = transducePush(group(2), take(2));
    assert.deepEqual([pipe.step(1), pipe.step(2), pipe.step(3)], [[], [[1, 2]], []]);
    const flushed = pipe.complete();
    assert.deepStrictEqual(flushed, [[3]]);
    assert.equal(HALT_AFTER in flushed, false);
    assert.deepEqual(Object.getOwnPropertySymbols(flushed), []);
  });

  test("transduceAsync(take(0)) closes an already-open source once, with or without a signal", async () => {
    const without = closableAsync();
    assert.deepEqual(await collect(transduceAsync(take(0))(without)), []);
    assert.equal(without.pulled, 0);
    assert.equal(without.closed, 1);
    const withSignal = closableAsync();
    const ac = new AbortController();
    assert.deepEqual(await collect(transduceAsync(take(0))(withSignal, { signal: ac.signal })), []);
    assert.equal(withSignal.pulled, 0);
    assert.equal(withSignal.closed, 1);
    const sync = closable();
    assert.deepEqual(await collect(transduceAsync(take(0))(sync, { signal: ac.signal })), []);
    assert.equal(sync.closed, 1);
  });

  test("a user transducer wrapped around take(0) does not forward the mark: it degrades to one pull then HALT", () => {
    const user: lib.Transducer<number, number> = (next) => {
      const inner = take<number>(0)(next);
      return (buffer, item) => inner(buffer, item);
    };
    const s = closable();
    assert.deepEqual([...transduceSync(user)(s)], []);
    assert.equal(s.pulled, 1, "one item is pulled before the HALT arrives");
    assert.equal(s.closed, 1);
  });
});

test("the vendored (concatenated) module runs transducePush with take(n)", async () => {
  const src = new URL("../src/", import.meta.url);
  const parts: string[] = [];
  for (const name of ["abort", "iterator-tools", "transduce", "transducers"]) {
    parts.push(
      stripTypeScriptTypes(await readFile(new URL(`${name}.ts`, src), "utf8"))
        .replace(/^import\s[^;]*;\s*$/gm, "")
        .replace(/^export\s*\{[^}]*\}\s*;?\s*$/gm, "")
        .replace(/^\/\/# sourceMappingURL=.*$/gm, ""),
    );
  }
  const dir = await mkdtemp(join(tmpdir(), "iteration-halt-after-"));
  try {
    const file = join(dir, "push.mjs");
    await writeFile(file, parts.join("\n"));
    const mod = await import(pathToFileURL(file).href);
    const pipe = mod.transducePush(mod.interpose(","), mod.take(2));
    assert.deepEqual(pipe.step("a"), ["a"]);
    assert.deepEqual(pipe.step("b"), [","]);
    assert.equal(pipe.halted, true);
    assert.equal(mod.transducePush(mod.take(0)).halted, true);
    assert.throws(() => mod.take(-1), RangeError);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
