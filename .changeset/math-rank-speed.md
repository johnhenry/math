---
"@johnhenry/math": patch
---

`MatrixMath.rank` is fast again for a large matrix of full rank. It first makes a quick check that settles most such matrices, and computes the singular values only when the check does not. Results are unchanged, except for a matrix with columns of only a few times `5e-324` next to much larger ones, where the rank could be too low. A large matrix that does not have full rank takes as long as before. `MatrixMath.spectralNorm` of a matrix with many more columns than rows no longer builds the full `V`.
