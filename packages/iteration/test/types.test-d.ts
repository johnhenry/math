// Type-level tests, compiled by `npm run typecheck` (tsconfig.types.json) and never run.
import {
  chunkedAsync,
  chunkedSync,
  zipAsync,
  zipKeyedAsync,
  zipKeyedSync,
  zipLongestAsync,
  zipLongestSync,
  zipSync,
} from "../src/index.ts";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const expectType = <T>(_value: T): void => {};
const assertEqual = <A, B>(_ok: Equal<A, B>): void => {};

type ItemOf<G> = G extends Generator<infer T> ? T : never;
type AsyncItemOf<G> = G extends AsyncGenerator<infer T> ? T : never;

// Tuple preservation.
const pairs = zipSync([
  [1, 2],
  ["a", "b"],
]);
assertEqual<ItemOf<typeof pairs>, [number, string]>(true);

const triples = zipSync([[1], ["a"], [true]]);
assertEqual<ItemOf<typeof triples>, [number, string, boolean]>(true);

const apairs = zipAsync([
  (async function* () {
    yield 1;
  })(),
  ["a"],
]);
assertEqual<AsyncItemOf<typeof apairs>, [number, string]>(true);

// Explicit mode "shortest" and "strict" keep the tuple.
const strict = zipSync([[1], ["a"]], { mode: "strict" });
assertEqual<ItemOf<typeof strict>, [number, string]>(true);
const shortest = zipSync([[1], ["a"]], { mode: "shortest" });
assertEqual<ItemOf<typeof shortest>, [number, string]>(true);

// Longest adds the padding type (undefined when there is no padding).
const longest = zipSync([[1], ["a"]], { mode: "longest" });
assertEqual<ItemOf<typeof longest>, [number | undefined, string | undefined]>(true);
const padded = zipSync([[1], ["a"]], { mode: "longest", padding: [0] });
assertEqual<ItemOf<typeof padded>, [number | number, string | number]>(true);
const apadded = zipAsync([[1], ["a"]], { mode: "longest", padding: [null] });
assertEqual<AsyncItemOf<typeof apadded>, [number | null, string | null]>(true);

// A mode that is only known as the union gives unknown elements.
declare const anyMode: "shortest" | "longest" | "strict";
const dynamic = zipSync([[1], ["a"]], { mode: anyMode });
expectType<Generator<readonly unknown[]>>(dynamic);

// Keyed.
const keyed = zipKeyedSync({ a: [1, 2], b: ["x"] });
assertEqual<ItemOf<typeof keyed>, { a: number; b: string }>(true);
const keyedLongest = zipKeyedSync({ a: [1, 2], b: ["x"] }, { mode: "longest", padding: { b: "pad" } });
// A key without padding is `undefined` once its input ended: not typed as the padding type.
assertEqual<ItemOf<typeof keyedLongest>, { a: number | undefined; b: string }>(true);
const keyedUnpadded = zipKeyedSync({ a: [1], b: ["x"] }, { mode: "longest" });
assertEqual<ItemOf<typeof keyedUnpadded>, { a: number | undefined; b: string | undefined }>(true);
const keyedAllPadded = zipKeyedSync({ a: [1], b: ["x"] }, { mode: "longest", padding: { a: 0, b: null } });
assertEqual<ItemOf<typeof keyedAllPadded>, { a: number; b: string | null }>(true);
declare const partialPadding: { a?: number };
const keyedMaybePadded = zipKeyedSync({ a: [1] }, { mode: "longest", padding: partialPadding });
assertEqual<ItemOf<typeof keyedMaybePadded>, { a: number | undefined }>(true);
const akeyedLongest = zipKeyedAsync({ a: [1], b: ["x"] }, { mode: "longest", padding: { b: "pad" } });
assertEqual<AsyncItemOf<typeof akeyedLongest>, { a: number | undefined; b: string }>(true);
const akeyed = zipKeyedAsync({ a: [1, 2], b: ["x"] });
assertEqual<AsyncItemOf<typeof akeyed>, { a: number; b: string }>(true);

// Any iterable of iterables is accepted (the README says so), not only an array.
const fromSet = zipSync(
  new Set([
    [1, 2],
    [3, 4],
  ]),
);
assertEqual<ItemOf<typeof fromSet>, number[]>(true);
function* arraysOfStrings(): Generator<string[]> {
  yield ["a"];
}
const fromGenerator = zipSync(arraysOfStrings());
assertEqual<ItemOf<typeof fromGenerator>, string[]>(true);
const fromSetLongest = zipSync(new Set([[1], [2, 3]]), { mode: "longest", padding: ["x"] });
assertEqual<ItemOf<typeof fromSetLongest>, Array<number | string>>(true);
const fromSetStrict = zipSync(new Set([[1], [2]]), { mode: "strict" });
assertEqual<ItemOf<typeof fromSetStrict>, number[]>(true);
const asyncFromSet = zipAsync(new Set([[1], ["a"]]));
assertEqual<AsyncItemOf<typeof asyncFromSet>, Array<number | string>>(true);
function* asyncInputs(): Generator<AsyncGenerator<number>> {
  yield (async function* () {
    yield 1;
  })();
}
const asyncFromGenerator = zipAsync(asyncInputs());
assertEqual<AsyncItemOf<typeof asyncFromGenerator>, number[]>(true);
const asyncSetLongest = zipAsync(new Set([[1], [2, 3]]), { mode: "longest", padding: [null] });
assertEqual<AsyncItemOf<typeof asyncSetLongest>, Array<number | null>>(true);
// A plain array of arrays still works (and stays an array of the element type).
declare const matrix: number[][];
const fromMatrix = zipSync(matrix);
assertEqual<ItemOf<typeof fromMatrix>, number[]>(true);
// @ts-expect-error a Set of numbers is not an iterable of iterables
zipSync(new Set([1, 2]));

// The deprecated positional zipLongest keeps its types.
const legacy = zipLongestSync<number | string, null>(null, [1, 2], ["a"]);
assertEqual<ItemOf<typeof legacy>, Array<number | string | null>>(true);
const alegacy = zipLongestAsync<number, string>("x", [1]);
assertEqual<AsyncItemOf<typeof alegacy>, Array<number | string>>(true);

// The old positional form is a type error.
// @ts-expect-error iterables must be passed as one array
zipSync([1, 2], [3, 4]);
// @ts-expect-error iterables must be passed as one array
zipAsync([1], [2], [3]);
// @ts-expect-error an unknown mode
zipSync([[1]], { mode: "all" });

// chunked: the iterable comes first; the size-first order still type-checks (it is @deprecated).
const chunks = chunkedSync(["a", "b"], 2);
assertEqual<ItemOf<typeof chunks>, string[]>(true);
const legacyChunks = chunkedSync(2, [1, 2]);
assertEqual<ItemOf<typeof legacyChunks>, number[]>(true);
const asyncChunks = chunkedAsync([1, 2], 2);
assertEqual<AsyncItemOf<typeof asyncChunks>, number[]>(true);
// @ts-expect-error two sizes, or two iterables, are not an order
chunkedSync(2, 3);
// @ts-expect-error two sizes, or two iterables, are not an order
chunkedSync([1], [2]);
