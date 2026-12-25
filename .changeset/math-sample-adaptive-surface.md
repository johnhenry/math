---
"@johnhenry/math-sample": minor
---

Add `sampleSurfaceAdaptive(f, xDomain, yDomain, options?)`: samples `z = f(x, y)` with small triangles where the surface bends and large ones where it is flat. It returns the new `IndexedMesh` type (positions, normals, indices, bounds, progress), stitched so that there are no cracks between large and small cells. It takes the same `zRange`, `gradient`, budget and cancellation options as `sampleSurface`. `Mesh` and `sampleSurface` are unchanged.
