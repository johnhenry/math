---
"@johnhenry/math-sample": minor
---

Add `joinSegments(segments, tolerance?)`: chains the unjoined marching-squares segments of `sampleImplicit` and `sampleContours` into long polylines by matching endpoints, and reports which polylines closed into loops. `sampleImplicit` and `sampleContours` are unchanged.
