// Lazy first dimension in `product`, and `dependentProduct` with pruning.
// Run from the repo root: npm run build && node packages/combinatorics/examples/lazy-and-dependent.mjs
import { dependentProduct, product } from "@johnhenry/combinatorics";

function* naturals() {
  for (let n = 0; ; n++) yield n;
}

// 1. The first input streams; later inputs are buffered once.
const lazy = product(naturals(), ["a", "b"]);
const firstFive = [];
for (const tuple of lazy) {
  firstFive.push(tuple);
  if (firstFive.length === 5) break; // closes the naturals() generator
}
console.log("product(naturals, ['a','b']), first 5:", JSON.stringify(firstFive));

// 2. Pairs a < b: each later dimension is built from the values chosen so far.
const pairs = [...dependentProduct([1, 2, 3, 4], (a) => [1, 2, 3, 4].filter((b) => b > a))];
console.log("pairs a < b:", JSON.stringify(pairs));

// 3. N-queens by pruning: every maker returns only the safe columns, so dead branches are never explored.
const n = 6;
const cols = [...Array(n).keys()];
const safeColumns = (...placed) =>
  cols.filter((c) => placed.every((p, row) => p !== c && Math.abs(p - c) !== placed.length - row));
const solutions = [...dependentProduct(cols, safeColumns, safeColumns, safeColumns, safeColumns, safeColumns)];
console.log(`${n}-queens solutions:`, solutions.length, JSON.stringify(solutions[0]));
if (solutions.length !== 4) throw new Error("6-queens has 4 solutions");

// 4. Infinite last level is fine with a bounded take (depth first, so the first value starves the rest).
const squares = dependentProduct([2, 3], (base) => (function* () { for (let e = 1; ; e++) yield base ** e; })());
const taken = [];
for (const t of squares) {
  taken.push(t);
  if (taken.length === 4) break;
}
console.log("powers of 2, bounded take:", JSON.stringify(taken));
