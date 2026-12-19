// Not run in CI. Usage: npm run build && node bench/diagonal.mjs   (run alone on an idle machine)
import { loadavg } from "node:os";
import { diagonalProduct, product } from "../dist/index.js";

const WARMUP = 3;
const RUNS = 9;
const range = (n) => Array.from({ length: n }, (_, i) => i);
function* nat() {
  for (let i = 0; ; i++) yield i;
}
const drain = (g) => {
  let c = 0;
  for (const _ of g) c++;
  return c;
};
const first = (g, n) => {
  let c = 0;
  for (const _ of g) if (++c >= n) break;
  return c;
};

const scenarios = [
  ["diagonal 100 x 100 x 100", () => drain(diagonalProduct(range(100), range(100), range(100)))],
  ["eager product 100 x 100 x 100 (reference)", () => drain(product(range(100), range(100), range(100)))],
  ["diagonal 20,000 x 2", () => drain(diagonalProduct(range(20000), [0, 1]))],
  ["diagonal 2 x 20,000", () => drain(diagonalProduct([0, 1], range(20000)))],
  ["diagonal first 2e6 of N x N", () => first(diagonalProduct(nat(), nat()), 2e6)],
];

console.log(`node ${process.version}  load average ${loadavg().map((x) => x.toFixed(2)).join(" ")}`);
for (const [name, fn] of scenarios) {
  for (let i = 0; i < WARMUP; i++) fn();
  const times = [];
  let count = 0;
  for (let i = 0; i < RUNS; i++) {
    const t = performance.now();
    count = fn();
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  console.log(`${name}: ${count} tuples, median ${times[RUNS >> 1].toFixed(1)} ms, min ${times[0].toFixed(1)} ms`);
}
