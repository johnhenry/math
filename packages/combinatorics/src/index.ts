/**
 * `@johnhenry/combinatorics`: enumerate Cartesian products, permutations and
 * combinations as plain generators. Zero runtime dependencies.
 *
 * See the package README for the buffering, identity-sharing and invalid-`r` rules.
 */

export { combinations, combinationsWithReplacement } from "./combinations.ts";
export { diagonalProduct } from "./diagonal.ts";
export { permutations } from "./permutations.ts";
export { cartesianPower, permutationsWithReplacement, product } from "./product.ts";
