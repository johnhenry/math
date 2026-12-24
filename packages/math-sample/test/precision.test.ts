// Pins the "Typed array precision" section of the README (issue #121).
import assert from "node:assert/strict";
import { test } from "node:test";
import { taylorCoefficients } from "../src/expr.ts";
import {
  conformalGrid,
  fourierCoefficients,
  integrateAdaptive,
  integrateRk4,
  joinSegments,
  partialSums,
  sampleAdaptive,
  sampleComplexRaster,
  sampleContours,
  sampleGradient,
  sampleImplicit,
  sampleParametricSurface,
  samplePhasePortrait,
  sampleSlopeField,
  sampleSolutionCurve,
  sampleSpaceCurve,
  sampleSurface,
  sampleTaylorPartialSums,
  sampleUniform,
  sampleVectorField3,
} from "../src/index.ts";

const D = { min: -1, max: 1 };

/** The typed-array types found anywhere in `value`. */
function arrayTypes(value: unknown, found = new Set<string>()): Set<string> {
  if (ArrayBuffer.isView(value)) found.add(value.constructor.name);
  else if (value && typeof value === "object") for (const v of Object.values(value)) arrayTypes(v, found);
  return found;
}

test("GPU data is Float32Array", () => {
  const mesh = ["Float32Array", "Uint32Array", "Uint8Array"];
  assert.deepEqual([...arrayTypes(sampleSurface((x, y) => x * y, D, D, { columns: 3, rows: 3 }))].sort(), mesh);
  assert.deepEqual(
    [...arrayTypes(sampleParametricSurface((u, v) => [u, v, 0], D, D, { columns: 3, rows: 3 }))].sort(),
    mesh,
  );
  assert.deepEqual([...arrayTypes(sampleVectorField3((x, y, z) => [x, y, z], D, D, D, { grid: 2 }))], ["Float32Array"]);
  assert.deepEqual(
    [...arrayTypes(sampleComplexRaster((a, b) => [a, b], D, D, { width: 2, height: 2 }))],
    ["Float32Array"],
  );
});

test("everything else is Float64Array", () => {
  const circle = (x: number, y: number) => x * x + y * y - 0.5;
  const segments = sampleImplicit(circle, D, D, { grid: 8 });
  const outputs: Record<string, unknown> = {
    sampleUniform: sampleUniform(Math.sin, D, 5),
    sampleAdaptive: sampleAdaptive(Math.sin, D, 5),
    sampleImplicit: segments,
    joinSegments: joinSegments(segments.segments),
    sampleContours: sampleContours(circle, D, D, { grid: 8, count: 2 }),
    sampleGradient: sampleGradient(
      (x) => 2 * x,
      (_x, y) => 2 * y,
      D,
      D,
      { grid: 3 },
    ),
    sampleSpaceCurve: sampleSpaceCurve((t) => [t, t, t], D, { samples: 3 }),
    conformalGrid: conformalGrid((a, b) => [a, b], D, D, { reLines: 2, imLines: 2 }),
    sampleSlopeField: sampleSlopeField((x) => x, D, D, { columns: 2, rows: 2 }),
    integrateRk4: integrateRk4((_t, y) => [...y], 0, [1], 1, { steps: 4 }),
    integrateAdaptive: integrateAdaptive((_t, y) => [...y], 0, [1], 1),
    sampleSolutionCurve: sampleSolutionCurve((x) => x, 0, 0, D),
    samplePhasePortrait: samplePhasePortrait((x, y) => [y, -x], D, D, { grid: 3, seeds: [[0.5, 0]], tMax: 1 }),
    partialSums: partialSums((k) => 1 / k ** 2, 1, 5),
    fourierCoefficients: fourierCoefficients(Math.sin, D, 3),
    sampleTaylorPartialSums: sampleTaylorPartialSums([1, 1], 0, D, [1], 5),
    taylorCoefficients: taylorCoefficients("exp(x)", 0, 3),
  };
  for (const [name, output] of Object.entries(outputs)) {
    assert.deepEqual([...arrayTypes(output)], ["Float64Array"], name);
  }
});
