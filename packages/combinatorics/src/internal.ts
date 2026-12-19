/** Shared helpers. Not exported from the package. */

/** True when `r` is a `number`, an integer and `>= 0` (`-0` included). Everything else is "invalid r". */
export function validR(r: unknown): r is number {
  return typeof r === "number" && Number.isInteger(r) && r >= 0;
}

/** Drain an iterable into a fresh array. Throws whatever the iterable throws. */
export function toPool<T>(input: Iterable<T>): T[] {
  return Array.from(input);
}

/**
 * Buffer every input once per distinct input OBJECT. Passing the same one-shot
 * iterator (or generator) in several positions therefore sees the same items
 * in each position, exactly as if the same array had been passed. Inputs are
 * drained left to right, in order of first appearance.
 */
export function bufferByIdentity<T>(inputs: ReadonlyArray<Iterable<T>>): T[][] {
  const seen = new Map<Iterable<T>, T[]>();
  const pools: T[][] = [];
  for (const input of inputs) {
    let pool = seen.get(input);
    if (pool === undefined) {
      pool = toPool(input);
      seen.set(input, pool);
    }
    pools.push(pool);
  }
  return pools;
}
