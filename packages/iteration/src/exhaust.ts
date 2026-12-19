import { isAsyncIterable, isIterable } from "./is-iterator.ts";

/** Collect a synchronous iterable into an array. */
export const exhaustSync = <T>(iterator: Iterable<T>): T[] => {
  return [...iterator];
};
/** Collect an async iterable into an array (resolves once the source has ended). */
export const exhaustAsync = async <T>(asyncIterator: AsyncIterable<T>): Promise<T[]> => {
  const r: T[] = [];
  for await (const o of asyncIterator) {
    r.push(o);
  }
  return r;
};

/**
 * Collect everything an iterable yields into an array: synchronously for an iterable, as a promise for
 * an async iterable.
 * @throws {TypeError} when `obj` is neither an iterable nor an async iterable
 * @see exhaustSync
 * @see exhaustAsync
 */
export function exhaust<T>(obj: Iterable<T>): T[];
export function exhaust<T>(obj: AsyncIterable<T>): Promise<T[]>;
export function exhaust(obj: unknown): unknown[] | Promise<unknown[]>;
export function exhaust(obj: unknown): unknown[] | Promise<unknown[]> {
  if (isIterable(obj)) {
    return exhaustSync(obj);
  } else if (isAsyncIterable(obj)) {
    return exhaustAsync(obj);
  }
  throw new TypeError(`${obj} is not iterable`);
}

export default exhaust;
