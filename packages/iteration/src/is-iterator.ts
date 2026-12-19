/** True when `obj` has a callable `Symbol.iterator` (arrays, strings, Sets, generators, ...). */
export const isIterable = (obj: unknown): obj is Iterable<unknown> =>
  typeof (obj as Iterable<unknown>)?.[Symbol.iterator] === "function";

/** True when `obj` has a callable `Symbol.asyncIterator` (async generators, ...). */
export const isAsyncIterable = (obj: unknown): obj is AsyncIterable<unknown> =>
  typeof (obj as AsyncIterable<unknown>)?.[Symbol.asyncIterator] === "function";

/**
 * Tests for an iterable, not an iterator: `isIterator([])` is `true` and
 * `isIterator({ next() {} })` is `false`.
 * @deprecated Use isIterable
 */
export const isIterator = isIterable;

/**
 * Tests for an async iterable, not an async iterator.
 * @deprecated Use isAsyncIterable
 */
export const isAsyncIterator = isAsyncIterable;

/** `true` when `obj` is an iterable or an async iterable (so {@link exhaust} accepts it). */
export const exhaustable = (obj: unknown): boolean => isIterable(obj) || isAsyncIterable(obj);

export default exhaustable;
