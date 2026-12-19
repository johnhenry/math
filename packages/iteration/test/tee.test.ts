import assert from "node:assert/strict";
import { test } from "node:test";
import { asyncFrom, teeAsync, teeSync } from "../src/index.ts";
import { closable, closableAsync, closableAsyncGen, closableGen, collect, eventualEqual, flush } from "./helpers.ts";

test("teeSync should produce results that mirror original", () => {
  const original = [1, 2, 3, 4, 5];
  const teed = teeSync(2)(original);
  assert.strictEqual(teed.length, 2, "teeSync(2) should produce 2 results");
  const [it0, it1] = teed;
  assert.deepStrictEqual([...it0!], original, "1st result should mirror original");
  assert.deepStrictEqual([...it1!], original, "2nd result should mirror original");
});

test("teeAsync should produce results that mirror original", async () => {
  const original = [1, 2, 3, 4, 5];
  const it = asyncFrom(...original);
  const teed = teeAsync(2)(it);
  assert.strictEqual(teed.length, 2, "teeAsync(2) should produce 2 results");
  const [it0, it1] = teed;

  await eventualEqual(it0!, original, "1st result should mirror original");
  await eventualEqual(it1!, original, "2nd result should mirror original");
  await eventualEqual(it, [], "original iterator should be exhausted");
});

// Regression: both next() functions distributed each pulled value to
// buffers[1 - i] only. That's correct for exactly 2 outputs (0 and 1 swap),
// but for 3+ outputs any index besides 0/1 never got fed at all -- verified
// empirically, teeSync(3)(...)'s 3rd output silently produced [].
test("teeSync/teeAsync should support more than 2 outputs", async () => {
  const original = [1, 2, 3, 4, 5];

  const [sa, sb, sc] = teeSync(3)(original);
  assert.deepStrictEqual([...sa!], original, "teeSync 3-way: 1st output");
  assert.deepStrictEqual([...sb!], original, "teeSync 3-way: 2nd output");
  assert.deepStrictEqual([...sc!], original, "teeSync 3-way: 3rd output");

  const [aa, ab, ac] = teeAsync(3)(asyncFrom(...original));
  await eventualEqual(aa!, original, "teeAsync 3-way: 1st output");
  await eventualEqual(ab!, original, "teeAsync 3-way: 2nd output");
  await eventualEqual(ac!, original, "teeAsync 3-way: 3rd output");
});

// With a single branch, closing it is closing every branch, so the source closes (see the
// reference-counting tests below for several branches).
// Regression: neither generator called source.return() when a consumer
// stopped iterating early (e.g. `break`), leaking the underlying
// iterator/resource. A `for...of`/`for await...of` `break` calls the
// generator's own .return(), which must now propagate to the shared source.
test("teeSync calls source.return() when a consumer exits early", () => {
  let returnCalls = 0;
  let pulled = 0;
  const source: Iterator<number> = {
    next: () => (pulled < 5 ? { value: pulled++, done: false } : { value: undefined, done: true }),
    return(value?: unknown) {
      returnCalls++;
      return { value, done: true } as IteratorResult<number>;
    },
  };
  const iterable: Iterable<number> = { [Symbol.iterator]: () => source };

  const [stream] = teeSync(1)(iterable);
  for (const item of stream!) {
    if (item === 1) break; // exit before the source is exhausted
  }
  assert.strictEqual(returnCalls, 1, "breaking out of iteration early must call source.return()");
});

test("teeAsync calls source.return() when a consumer exits early", async () => {
  let returnCalls = 0;
  let pulled = 0;
  const source: AsyncIterator<number> = {
    next: async () => (pulled < 5 ? { value: pulled++, done: false } : { value: undefined, done: true }),
    return: async (value?: unknown) => {
      returnCalls++;
      return { value, done: true } as IteratorResult<number>;
    },
  };
  const iterable: AsyncIterable<number> = { [Symbol.asyncIterator]: () => source };

  const [stream] = teeAsync(1)(iterable);
  for await (const item of stream!) {
    if (item === 1) break; // exit before the source is exhausted
  }
  assert.strictEqual(returnCalls, 1, "breaking out of async iteration early must call source.return()");
});

// Regression (#54): both branches' *first* .next() call landed on a still-empty
// shared buffer at essentially the same instant. There was no atomicity between
// "check if my buffer has a pending item" and "decide to pull from source", so
// both branches independently pulled from `source`, each got a *different*
// underlying item, and the two output streams desynced instead of one branch
// pulling-and-forwarding while the other read from its buffer.
test("teeAsync: concurrent first next() calls on both branches must not desync", async () => {
  const original = ["a", "b", "c", "d"];
  let calls = 0;
  const source: AsyncIterator<string> = {
    next: async () => {
      if (calls >= original.length) {
        return { value: undefined, done: true };
      }
      const value = original[calls] as string;
      calls++;
      return { value, done: false };
    },
  };
  const iterable: AsyncIterable<string> = { [Symbol.asyncIterator]: () => source };

  const [it0, it1] = teeAsync(2)(iterable);

  // Fire both branches' first `.next()` in the same microtask tick, against a
  // still-empty shared buffer -- this is the race window.
  const [r0, r1] = await Promise.all([it0!.next(), it1!.next()]);

  assert.strictEqual(
    calls,
    1,
    "source.next() must be called exactly once for one logical pull turn, not once per branch",
  );
  assert.strictEqual(r0.value, r1.value, "both branches' first item must be the same underlying source item");
  assert.strictEqual(r0.value, "a", "the shared first item must be the source's first value");

  // Continue draining both branches normally and confirm they stay paired.
  const [r2, r3] = await Promise.all([it0!.next(), it1!.next()]);
  assert.strictEqual(r2.value, r3.value, "both branches' second item must also match");
  assert.strictEqual(r2.value, "b");

  await eventualEqual(it0!, ["c", "d"], "1st branch should mirror remaining items");
  await eventualEqual(it1!, ["c", "d"], "2nd branch should mirror remaining items");
});

test("teeSync with no options stays unbounded", () => {
  const [fast, slow] = teeSync(2)(Array.from({ length: 1000 }, (_, i) => i));
  assert.strictEqual([...fast!].length, 1000);
  assert.strictEqual([...slow!].length, 1000, "the slow branch buffered everything");
});

test('teeSync overflow "drop-oldest" keeps each branch\'s newest `limit` items', () => {
  const [fast, slow] = teeSync(2, { limit: 2, overflow: "drop-oldest" })([1, 2, 3, 4, 5]);
  assert.deepStrictEqual([...fast!], [1, 2, 3, 4, 5]);
  assert.deepStrictEqual([...slow!], [4, 5]);
});

test('teeSync overflow "error" throws instead of growing past `limit`', () => {
  const [fast, slow] = teeSync(2, { limit: 2, overflow: "error" })([1, 2, 3, 4, 5]);
  assert.strictEqual(fast!.next().value, 1);
  assert.strictEqual(fast!.next().value, 2);
  assert.throws(() => fast!.next(), RangeError);
  assert.deepStrictEqual([slow!.next().value, slow!.next().value], [1, 2], "the slow branch still has its items");
});

test('teeSync rejects overflow "wait" (it cannot block) and bad limits', () => {
  assert.throws(() => teeSync(2, { limit: 2, overflow: "wait" as never })([1]), TypeError);
  assert.throws(() => teeSync(2, { limit: 0 })([1]), RangeError);
  assert.throws(() => teeAsync(2, { limit: 1.5 })(asyncFrom(1)), RangeError);
});

test("bounded teeSync: a closed branch no longer counts toward the limit", () => {
  const [fast, unused] = teeSync(2, { limit: 1, overflow: "error" })([1, 2, 3]);
  unused!.return(undefined); // closed before it was ever read
  assert.deepStrictEqual([...fast!], [1, 2, 3]);
});

test('teeAsync overflow "wait" makes the fastest branch wait for the slowest', async () => {
  let pulled = 0;
  const source = (async function* () {
    for (let i = 1; i <= 5; i++) {
      pulled = i;
      yield i;
    }
  })();
  const [fast, slow] = teeAsync(2, { limit: 2, overflow: "wait" })(source);
  assert.strictEqual((await fast!.next()).value, 1);
  assert.strictEqual((await fast!.next()).value, 2);
  let third: IteratorResult<number> | undefined;
  const pending = fast!.next().then((r) => {
    third = r;
  });
  await flush();
  assert.strictEqual(third, undefined, "the fast branch waits: the slow branch already holds 2 unread items");
  assert.strictEqual(pulled, 2, "the source is not pulled past the limit");
  assert.strictEqual((await slow!.next()).value, 1);
  await pending;
  assert.strictEqual(third!.value, 3, "a read on the slow branch frees room");
  // Drain both together: draining one alone would (correctly) stall once
  // the other holds `limit` unread items.
  const [restSlow, restFast] = await Promise.all([collect(slow!), collect(fast!)]);
  assert.deepStrictEqual(restSlow, [2, 3, 4, 5]);
  assert.deepStrictEqual(restFast, [4, 5]);
});

test('teeAsync defaults to overflow "wait" when a limit is given', async () => {
  const [fast, slow] = teeAsync(2, { limit: 1 })(asyncFrom(1, 2, 3));
  assert.strictEqual((await fast!.next()).value, 1);
  let second: IteratorResult<number> | undefined;
  const pending = fast!.next().then((r) => {
    second = r;
  });
  await flush();
  assert.strictEqual(second, undefined);
  await slow!.next();
  await pending;
  assert.strictEqual(second!.value, 2);
});

test('teeAsync overflow "wait": closing the slow branch releases the fast one', async () => {
  const [fast, slow] = teeAsync(2, { limit: 1, overflow: "wait" })(asyncFrom(1, 2, 3));
  assert.strictEqual((await fast!.next()).value, 1);
  const pending = fast!.next();
  await flush();
  await slow!.return(undefined); // never read, closed
  assert.strictEqual((await pending).value, 2);
});

test('teeAsync overflow "drop-oldest" and "error"', async () => {
  const [fast, slow] = teeAsync(2, { limit: 2, overflow: "drop-oldest" })(asyncFrom(1, 2, 3, 4, 5));
  await eventualEqual(fast!, [1, 2, 3, 4, 5]);
  await eventualEqual(slow!, [4, 5]);

  const [a, b] = teeAsync(2, { limit: 2, overflow: "error" })(asyncFrom(1, 2, 3, 4, 5));
  await a!.next();
  await a!.next();
  await assert.rejects(a!.next(), RangeError);
  assert.strictEqual((await b!.next()).value, 1);
});

// --- Reference counting: the source closes once, when every branch has closed (#138) ---

const gen3 = () => closableGen(3);
const gen3Async = () => closableAsyncGen(3);

test("teeSync: closing one branch leaves the other whole; the source closes once after it finishes", () => {
  const src = gen3();
  const [a, b] = teeSync(2)(src);
  a!.next();
  a!.return(undefined);
  assert.strictEqual(src.closed, 0, "one closed branch must not close the source");
  assert.deepStrictEqual([...b!], [0, 1, 2]);
  assert.strictEqual(src.closed, 1);
});

test("teeSync: closing all branches closes the source once, in any order", () => {
  const src = closable();
  const [a, b, c] = teeSync(3)(src);
  a!.next();
  b!.next();
  b!.return(undefined);
  a!.return(undefined);
  assert.strictEqual(src.closed, 0);
  c!.return(undefined); // never started
  assert.strictEqual(src.closed, 1);
  c!.return(undefined);
  a!.return(undefined);
  assert.strictEqual(src.closed, 1, "closing again must not close the source again");
});

test("teeSync: closing one branch of an infinite source does not stop the other", () => {
  const src = closable();
  const [a, b] = teeSync(2)(src);
  for (const x of a!) if (x === 2) break;
  const seen: number[] = [];
  for (const x of b!) {
    seen.push(x);
    if (seen.length === 6) break;
  }
  assert.deepStrictEqual(seen, [0, 1, 2, 3, 4, 5]);
  assert.strictEqual(src.closed, 1, "closed by the last branch's break");
});

test("teeSync: a source that threw is never closed", () => {
  const src = closable(Number.POSITIVE_INFINITY, { throwAt: 1 });
  const [a, b] = teeSync(2)(src);
  assert.strictEqual(a!.next().value, 0);
  assert.throws(() => a!.next(), { message: /./ });
  // b drains its buffer, then sees the same error (a clean end would silently truncate its data)
  assert.strictEqual(b!.next().value, 0);
  assert.throws(() => b!.next(), { message: /./ });
  assert.strictEqual(src.closed, 0);
});

test("teeSync: a source that ends by itself is not closed", () => {
  const src = closable(2);
  const [a, b] = teeSync(2)(src);
  assert.deepStrictEqual([...a!], [0, 1]);
  assert.deepStrictEqual([...b!], [0, 1]);
  assert.strictEqual(src.closed, 0);
});

test("teeAsync: closing one branch leaves the other whole; the source closes once after it finishes", async () => {
  const src = gen3Async();
  const [a, b] = teeAsync(2)(src);
  await a!.next();
  await a!.return(undefined);
  assert.strictEqual(src.closed, 0);
  assert.deepStrictEqual(await collect(b!), [0, 1, 2]);
  assert.strictEqual(src.closed, 1);
});

test("teeAsync: closing all branches closes the source once", async () => {
  const src = closableAsync();
  const [a, b, c] = teeAsync(3)(src);
  await a!.next();
  await b!.next();
  await b!.return(undefined);
  await a!.return(undefined);
  assert.strictEqual(src.closed, 0);
  await c!.return(undefined); // never started
  assert.strictEqual(src.closed, 1);
  await c!.return(undefined);
  assert.strictEqual(src.closed, 1);
});

test("teeAsync: closing one branch of an infinite source does not stop the other", async () => {
  const src = closableAsync();
  const [a, b] = teeAsync(2)(src);
  for await (const x of a!) if (x === 2) break;
  const seen: number[] = [];
  for await (const x of b!) {
    seen.push(x);
    if (seen.length === 6) break;
  }
  assert.deepStrictEqual(seen, [0, 1, 2, 3, 4, 5]);
  assert.strictEqual(src.closed, 1);
});

test("teeAsync: a source that threw is never closed", async () => {
  const src = closableAsync(Number.POSITIVE_INFINITY, { throwAt: 1 });
  const [a, b] = teeAsync(2)(src);
  assert.strictEqual((await a!.next()).value, 0);
  await assert.rejects(a!.next(), { message: /./ });
  await collect(b!).catch(() => {});
  assert.strictEqual(src.closed, 0);
});

test("teeAsync accepts a sync iterable", async () => {
  const [a, b] = teeAsync(2)([1, 2, 3]);
  assert.deepStrictEqual(await collect(a!), [1, 2, 3]);
  assert.deepStrictEqual(await collect(b!), [1, 2, 3]);

  const src = closable();
  const [c, d] = teeAsync(2)(src);
  await c!.next();
  await c!.return(undefined);
  assert.strictEqual(src.closed, 0);
  assert.strictEqual((await d!.next()).value, 0);
  await d!.return(undefined);
  assert.strictEqual(src.closed, 1);
});

test("teeAsync awaits promised values of a sync iterable", async () => {
  const [a] = teeAsync(1)([Promise.resolve(1), 2]);
  assert.deepStrictEqual(await collect(a!), [1, 2]);
});

// A closed branch stops holding items, so it can neither block nor overflow the others.
test('bounded teeSync "error": a closed branch no longer triggers overflow', () => {
  const open = teeSync(2, { limit: 2, overflow: "error" })(closable());
  open[0]!.next();
  open[0]!.next();
  assert.throws(() => open[0]!.next(), RangeError); // control: b holds 2 unread

  const src = closable();
  const [a, b] = teeSync(2, { limit: 2, overflow: "error" })(src);
  a!.next();
  a!.next();
  b!.return(undefined); // frees b's buffer
  assert.deepStrictEqual([a!.next().value, a!.next().value], [2, 3]);
  assert.strictEqual(src.closed, 0, "a is still open");
  a!.return(undefined);
  assert.strictEqual(src.closed, 1);
});

test('bounded teeSync "drop-oldest": a closed branch stops receiving, the other keeps going', () => {
  const src = closable();
  const [a, b] = teeSync(2, { limit: 2, overflow: "drop-oldest" })(src);
  b!.next();
  b!.return(undefined);
  const seen: number[] = [];
  for (const x of a!) {
    seen.push(x);
    if (seen.length === 5) break;
  }
  assert.deepStrictEqual(seen, [0, 1, 2, 3, 4]);
  assert.strictEqual(src.closed, 1);
});

test('bounded teeAsync "wait": a closed branch is excluded from backpressure', async () => {
  const src = closableAsync();
  const [fast, slow] = teeAsync(2, { limit: 1, overflow: "wait" })(src);
  assert.strictEqual((await fast!.next()).value, 0);
  assert.strictEqual((await slow!.next()).value, 0);
  assert.strictEqual((await fast!.next()).value, 1); // slow now holds 1 (== limit)
  const pending = fast!.next();
  await flush();
  await slow!.return(undefined); // closed with an unread item: no longer blocks
  assert.strictEqual((await pending).value, 2);
  assert.strictEqual((await fast!.next()).value, 3);
  assert.strictEqual(src.closed, 0);
  await fast!.return(undefined);
  assert.strictEqual(src.closed, 1);
});

test('bounded teeAsync "error": a closed branch no longer triggers overflow', async () => {
  const [c] = teeAsync(2, { limit: 1, overflow: "error" })(closableAsync());
  await c!.next();
  await assert.rejects(c!.next(), RangeError); // control: the other branch holds 1 unread

  const src = closableAsync();
  const [a, b] = teeAsync(2, { limit: 1, overflow: "error" })(src);
  await a!.next();
  await b!.return(undefined);
  assert.deepStrictEqual([(await a!.next()).value, (await a!.next()).value], [1, 2]);
  assert.strictEqual(src.closed, 0);
  await a!.return(undefined);
  assert.strictEqual(src.closed, 1);
});

test('bounded teeAsync "drop-oldest": a closed branch stops receiving, the other keeps going', async () => {
  const src = closableAsync();
  const [a, b] = teeAsync(2, { limit: 2, overflow: "drop-oldest" })(src);
  await b!.next();
  await b!.return(undefined);
  const seen: number[] = [];
  for await (const x of a!) {
    seen.push(x);
    if (seen.length === 5) break;
  }
  assert.deepStrictEqual(seen, [0, 1, 2, 3, 4]);
  assert.strictEqual(src.closed, 1);
});

// --- Review fixes: wait-mode return, latched source error, throw() before the first next() ---

test('teeAsync overflow "wait": return() on a blocked branch settles at once and pulls nothing more for it', async () => {
  const src = closableAsync();
  const [a, b] = teeAsync(2, { limit: 1, overflow: "wait" })(src);
  await a!.next(); // b now holds 1 unread item, so a's next pull must wait
  const blocked = a!.next();
  await flush();
  const pulledBefore = src.pulled;
  const closing = a!.return(undefined);
  const outcome = await Promise.race([blocked, new Promise<string>((r) => setTimeout(() => r("PENDING"), 100))]);
  assert.deepStrictEqual(
    outcome,
    { done: true, value: undefined },
    "the blocked next() ends once its branch is closed",
  );
  await closing;
  await b!.next(); // another branch reads: nothing may be pulled for the closed branch
  await flush();
  assert.strictEqual(src.pulled, pulledBefore, "no item pulled on behalf of a closed branch");
  await b!.return(undefined);
  assert.strictEqual(src.closed, 1);
});

test("teeSync: a source error is rethrown to every branch that pulls afterwards", () => {
  const src = closableGen(Number.POSITIVE_INFINITY, { throwAt: 1 });
  const [a, b] = teeSync(2)(src);
  assert.strictEqual(a!.next().value, 0);
  assert.throws(() => a!.next(), { message: /boom/ });
  assert.strictEqual(b!.next().value, 0, "b still drains what was buffered before the failure");
  const pulled = src.pulled;
  assert.throws(() => b!.next(), { message: /boom/ }, "b must see the error, not a clean end");
  assert.strictEqual(src.pulled, pulled, "the failed source is not pulled again");
});

test("teeAsync: a source error is rethrown to every branch that pulls afterwards", async () => {
  const src = closableAsyncGen(Number.POSITIVE_INFINITY, { throwAt: 1 });
  const [a, b] = teeAsync(2)(src);
  assert.strictEqual((await a!.next()).value, 0);
  await assert.rejects(a!.next(), { message: /boom/ });
  assert.strictEqual((await b!.next()).value, 0, "b still drains what was buffered before the failure");
  const pulled = src.pulled;
  await assert.rejects(b!.next(), { message: /boom/ }, "b must see the error, not a clean end");
  assert.strictEqual(src.pulled, pulled, "the failed source is not pulled again");
});

test("teeSync: throw() before the first next() counts as closing that branch", () => {
  const src = closable();
  const [a, b] = teeSync(2)(src);
  assert.throws(() => b!.throw(new Error("x")), { message: "x" });
  a!.next();
  a!.return(undefined);
  assert.strictEqual(src.closed, 1, "every branch has closed");
});

test("teeAsync: throw() before the first next() counts as closing that branch", async () => {
  const src = closableAsync();
  const [a, b] = teeAsync(2)(src);
  await assert.rejects(b!.throw(new Error("x")), { message: "x" });
  await a!.next();
  await a!.return(undefined);
  assert.strictEqual(src.closed, 1, "every branch has closed");
});

test("tee: a branch that is never touched keeps the source open", async () => {
  const src = closable();
  const [a] = teeSync(2)(src);
  a!.next();
  a!.return(undefined);
  assert.strictEqual(src.closed, 0);
});
