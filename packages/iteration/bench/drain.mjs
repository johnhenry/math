// Not run in CI. Usage: node --experimental-strip-types bench/drain.mjs [N]
// Measures reduceSync/reduceAsync when one step emits N items at once.
import os from "node:os";
import { reduceAsync, reduceSync } from "../src/index.ts";

const N = Number(process.argv[2] ?? 100_000);
const WARMUPS = 3;
const RUNS = 9;
const step = (init, item) => {
  for (let i = 0; i < N; i++) init.push(item + i);
  return init;
};
const once = {
  sync: async () => {
    let c = 0;
    for (const _ of reduceSync([1], step)) c++;
    return c;
  },
  async: async () => {
    let c = 0;
    for await (const _ of reduceAsync([1], step)) c++;
    return c;
  },
};
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
console.log(`node ${process.version}  N=${N}  loadavg(1/5/15)=${os.loadavg().map((x) => x.toFixed(2)).join("/")}`);
for (const [name, fn] of Object.entries(once)) {
  for (let i = 0; i < WARMUPS; i++) await fn();
  const times = [];
  for (let i = 0; i < RUNS; i++) {
    const t0 = performance.now();
    const c = await fn();
    times.push(performance.now() - t0);
    if (c !== N) throw new Error(`expected ${N} items, got ${c}`);
  }
  console.log(`${name.padEnd(6)} median ${median(times).toFixed(1)} ms  min ${Math.min(...times).toFixed(1)} ms`);
}
console.log(`loadavg after: ${os.loadavg().map((x) => x.toFixed(2)).join("/")}`);
