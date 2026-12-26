# @johnhenry/math-sample

## 0.2.1

### Patch Changes

- 9460a65: `sampleImplicitRobust` with an older `@johnhenry/math` now names the version it needs, 0.5.0, in the error; the README says it too. The peer range stays `>=0.2.0 <1.0.0`, because `compileExpression`, `taylorCoefficients` and everything outside `/expr` work with those versions.

## 0.2.0

### Minor Changes

- c3e13bc: `sampleSpaceCurve` takes `adaptive: true` (with `maxAngle` and `maxDepth`) to add samples where the curve bends. Off by default.
- fca3d2d: Add `sampleSurfaceAdaptive(f, xDomain, yDomain, options?)`: samples `z = f(x, y)` with small triangles where the surface bends and large ones where it is flat. It returns the new `IndexedMesh` type (positions, normals, indices, bounds, progress), stitched so that there are no cracks between large and small cells. It takes the same `zRange`, `gradient`, budget and cancellation options as `sampleSurface`. `Mesh` and `sampleSurface` are unchanged.
- c3e13bc: `sampleSurface` takes `gradient` and `sampleParametricSurface` takes `normal` for exact normals; finite differences stay the default and the fallback. New exported types `SurfaceOptions` and `ParametricSurfaceOptions`.
- 58eef71: Add `sampleImplicitRobust(expr, xDomain, yDomain, options?)` to `@johnhenry/math-sample/expr`. It draws `expr = 0` by splitting the window and dropping the pieces that interval arithmetic proves have no zero, so features thinner than a grid cell are kept, and isolated points such as `x^2 + y^2 = 0` come back as `dots`. It needs a version of `@johnhenry/math` with `Symbolic.evaluateInterval` and throws a clear error without it; the peer range is unchanged, because the rest of the package does not need it. `sampleImplicit` is unchanged. `depth: 12` throws a `RangeError` when too much of the window cannot be excluded, for example with `tan`.
- 25674d1: Add `joinSegments(segments, tolerance?)`: chains the unjoined marching-squares segments of `sampleImplicit` and `sampleContours` into long polylines by matching endpoints, and reports which polylines closed into loops. `sampleImplicit` and `sampleContours` are unchanged.
- c3e13bc: `classifyFixedPoint` and the fixed points of `samplePhasePortrait` have an optional `repeated: "star" | "degenerate"` field that tells the two apart when `type` is `"... star or degenerate node"`. `type` is unchanged.

### Patch Changes

- c3e13bc: Docs: which outputs are `Float32Array` (meshes, 3D vector fields, complex rasters) and which are `Float64Array` (everything else), in the README and on each return type.

## 0.1.1

### Patch Changes

- 111bdd7: Ship the MIT `LICENSE` file in the npm tarball. `package.json` already declared `license: MIT`, but the package directory had no license file, so `npm pack` published none.
- 344e6e4: `require("@johnhenry/math-sample")` and `require("@johnhenry/math-sample/expr")` work from CommonJS: the `exports` entries had only `types` and `import` conditions, so Node threw `ERR_PACKAGE_PATH_NOT_EXPORTED`; each now has a `default` condition pointing at the same file. Added a `test:build` script that requires the built package by name, and a test that fails if an `exports` entry lacks `import` or `default`.

## 0.1.0

### Minor Changes

- cc5f837: Parts 2 and 3: 3D samplers (`sampleSurface`, `sampleParametricSurface`, `sampleSpaceCurve`, `sampleVectorField3`) returning typed-array meshes with holes for non-finite values; `sampleComplexRaster`, `conformalGrid`, `findZerosAndPoles`; ODE `sampleSlopeField`, `integrateRk4`, `integrateAdaptive`, `sampleSolutionCurve`, `samplePhasePortrait` with fixed-point classification; Taylor, series and Fourier partial sums; `sampleImplicit`, `sampleContours`, `sampleGradient`. The grid and field samplers (surfaces, space curve, vector field, complex raster, zeros and poles, slope field, phase portrait field pass, implicit, contours, gradient) accept a cell/time budget and report where they stopped; `conformalGrid`, the ODE integrators and the series samplers do not. `taylorCoefficients` added to `/expr`.

### Patch Changes

- Updated dependencies [cc5f837]
  - @johnhenry/math@0.2.0

## 0.0.1

### Patch Changes

- 2654ac1: First release of `@johnhenry/math-sample`: pure-ESM, DOM-free, Web-Worker-safe 1D function sampling for plotting. Adaptive and uniform samplers (`sampleAdaptive`, `sampleUniform`) return `Float64Array`s with NaN gap rows for poles, domain edges and jump discontinuities, and are cancellable (`signal` / `isCancelled`). Also a viewport model (pan, zoom, pinch, fit, DPR-aware `backingStoreSize`), "nice" tick generation, SVG path and axes output, and root / intersection / crossing finders. `@johnhenry/math-sample/expr` compiles `@johnhenry/math` expressions (optional peer dependency) into the plain `(x) => number` the samplers take; pass `implicitMultiplication: true` to accept `2x` (needs `@johnhenry/math` ^0.1.0, now the optional peer range).
