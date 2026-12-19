// @johnhenry/combinatorics: enumerate products, permutations and combinations,
// and check the counts against @johnhenry/math's counting functions.
//
// Run: npm install && npm run build && node examples/07-combinatorics.mjs
import { Combinatorics } from "@johnhenry/math";
import {
  cartesianPower,
  combinations,
  combinationsWithReplacement,
  permutations,
  product,
} from "@johnhenry/combinatorics";

console.log("product:", JSON.stringify([...product([1, 2], ["a", "b"])]));
console.log("zero inputs:", JSON.stringify([...product()]));

// One-shot sources are buffered once per object, so repeating one is safe.
function* digits() {
  yield 0;
  yield 1;
}
const d = digits();
console.log("same generator twice:", JSON.stringify([...product(d, d)]));
console.log("cartesianPower:", [...cartesianPower([0, 1], 3)].map((t) => t.join("")).join(" "));

const letters = "ABCD";
const counts = [
  ["permutations", [...permutations(letters, 2)].length, Combinatorics.permutationsCount(4, 2)],
  ["combinations", [...combinations(letters, 2)].length, Combinatorics.binomial(4, 2)],
  ["with replacement", [...combinationsWithReplacement(letters, 2)].length, Combinatorics.binomial(5, 2)],
];
for (const [name, got, expected] of counts) {
  console.log(`${name}: ${got} (counting function says ${expected})`);
  if (BigInt(got) !== expected) throw new Error(`${name}: count mismatch`);
}

// An invalid r yields nothing instead of throwing or looping.
console.log("invalid r:", [...permutations(letters, 1.5)].length, [...combinations(letters, -1)].length);
