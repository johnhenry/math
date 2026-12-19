/**
 * `@johnhenry/combinatorics`: enumerate Cartesian products, permutations and
 * combinations as plain generators. Zero runtime dependencies.
 *
 * See the package README for the buffering, identity-sharing and invalid-`r` rules.
 */

export { combinations, combinationsWithReplacement } from "./combinations.ts";
export {
  combinationsCount,
  combinationsWithReplacementCount,
  permutationsCount,
  powerSetCount,
  productCount,
} from "./count.ts";
export { dependentProduct } from "./dependent.ts";
export { diagonalProduct } from "./diagonal.ts";
export {
  distinctCombinations,
  distinctCombinationsCount,
  distinctPermutations,
  distinctPermutationsCount,
} from "./multiset.ts";
export {
  nthCombination,
  nthCombinationWithReplacement,
  nthPermutation,
  nthProduct,
} from "./nth.ts";
export { permutations } from "./permutations.ts";
export { nthPowerSet, powerSet } from "./powerset.ts";
export { cartesianPower, permutationsWithReplacement, product } from "./product.ts";
