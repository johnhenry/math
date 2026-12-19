---
"@johnhenry/math-prototype-patch": patch
---

Ship the MIT `LICENSE` file in the npm tarball. `package.json` already declared `license: MIT`, but the package directory had no license file, so `npm pack` published none.
