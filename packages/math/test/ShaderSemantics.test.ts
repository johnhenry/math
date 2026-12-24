/**
 * #122: what the emitted GLSL and WGSL compute, checked by running the emitted text through the test-only
 * interpreter in `shaderInterpreter.ts` and comparing with `Symbolic.evaluate` (real) and `ComplexNumber`
 * (complex). `Shader.test.ts` checks how the output is spelled; this file checks what it means.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ComplexNumber } from "../src/ComplexNumber.ts";
import type { ShaderDialect, ShaderOptions, ShaderResult } from "../src/Shader.ts";
import { Symbolic } from "../src/Symbolic.ts";
import { ShaderInterpreterError, ShaderProgram, type ShaderValue, type Vec2 } from "./shaderInterpreter.ts";

const DIALECTS: ShaderDialect[] = ["glsl", "wgsl"];
const PRECISIONS = [
  { precision: "f64", tolerance: 1e-9 }, // a wrong formula, not rounding
  { precision: "f32", tolerance: 2e-4 }, // the same formula carried in 32-bit floats
] as const;

const compile = (source: string, dialect: ShaderDialect, options: ShaderOptions = {}): ShaderResult =>
  dialect === "glsl" ? Symbolic.toGLSL(source, options) : Symbolic.toWGSL(source, options);

const close = (got: number, want: number, tolerance: number) =>
  Math.abs(got - want) <= tolerance * Math.max(1, Math.abs(want));

// Every real function the compiler accepts, plus each power and two-argument form it special-cases.
const REAL: string[] = [
  ...["sin", "cos", "tan", "exp", "sqrt", "asin", "acos", "atan", "sinh", "cosh", "tanh", "asinh", "acosh", "atanh"],
  ...["abs", "sign", "floor", "ceil", "round", "trunc", "log2", "ln", "log10"],
  ...["cot", "sec", "csc", "coth", "sech", "csch", "acot", "asec", "acsc", "acoth", "asech", "acsch"],
  ...["cbrt", "expm1", "log1p", "sigmoid", "relu"],
].map((f) => `${f}(x)`);
REAL.push(
  "x^0",
  "x^1",
  "x^2",
  "x^3",
  "x^4",
  "x^-1",
  "x^-2",
  "x^-4",
  "x^5",
  "x^7",
  "x^8",
  "x^-5",
  "x^-6",
  "x^0.5",
  "x^y",
  "2^x",
  "atan2(x, y)",
  "atan2(y, x)",
  "hypot(x, y)",
  "min(x, y)",
  "max(x, y)",
  "x > y",
  "x <= 0.3",
  "x == 0.3",
  "x != 0.3",
  "piecewise(x < 0, -x, x < 1, x^2, 3)",
  "sin(x) * 2 + 1 - x / y",
  "1e-7 * x - -2",
  "-(x - 3) * (y + x)",
  "exp(-x^2 / 2) / sqrt(2 * 3.141592653589793)",
);
const POINTS = [-2.5, -0.75, -0.2, 0.3, 0.9, 1.7, 6.25];
const Y = 1.5;

test("real: emitted GLSL and WGSL compute what Symbolic.evaluate computes", () => {
  for (const source of REAL) {
    for (const dialect of DIALECTS) {
      const out = compile(source, dialect, { variables: ["x", "y"] });
      assert.equal(out.helpers, "", "real output needs no helpers");
      for (const { precision, tolerance } of PRECISIONS) {
        const program = new ShaderProgram("", { precision });
        let checked = 0;
        for (const x of POINTS) {
          const want = Symbolic.evaluate(source, { x, y: Y });
          if (!Number.isFinite(want)) continue; // outside the function's real domain
          const got = program.evaluate(out.expression, { x, y: Y });
          assert.equal(typeof got, "number");
          assert.ok(
            close(got as number, want, tolerance),
            `${source} at x=${x} (${dialect}, ${precision}): shader ${got}, evaluate ${want}\n${out.expression}`,
          );
          checked++;
        }
        assert.ok(checked > 0, `${source} was checked at no point`);
      }
    }
  }
});

test("#182 acot is pi/2 - atan(x) on both sides of zero, and at zero", () => {
  assert.equal(Symbolic.toGLSL("acot(x)").expression, "(1.5707963267948966 - atan(x))");
  assert.equal(Symbolic.toWGSL("acot(x)").expression, "(1.5707963267948966 - atan(x))");
  for (const dialect of DIALECTS) {
    const out = compile("acot(x)", dialect);
    const program = new ShaderProgram("", { precision: "f64" });
    for (const x of [-1e6, -2.5, -0.75, -0.2, 0, 0.2, 2.5, 1e6]) {
      const got = program.evaluate(out.expression, { x }) as number;
      assert.ok(close(got, Symbolic.evaluate("acot(x)", { x }), 1e-12), `${dialect} x=${x}: ${got}`);
      assert.ok(got > 0 && got < Math.PI);
    }
  }
});

test("real: functionName source runs as a function and equals the bare expression", () => {
  for (const dialect of DIALECTS) {
    const out = compile("x^7 + ln(y)", dialect, { variables: ["x", "y"], functionName: "f" });
    const program = new ShaderProgram(out.source, { precision: "f64" });
    for (const x of POINTS) {
      const want = Symbolic.evaluate("x^7 + ln(y)", { x, y: Y });
      assert.ok(close(program.call("f", x, Y) as number, want, 1e-9), `${dialect} x=${x}`);
    }
  }
});

type C = (z: ComplexNumber, w: ComplexNumber) => ComplexNumber;
const one = new ComplexNumber(1, 0);
const COMPLEX: Array<[string, C]> = [
  ["z + w", (z, w) => z.add(w)],
  ["z - w", (z, w) => z.subtract(w)],
  ["-z", (z) => z.neg()],
  ["z * w", (z, w) => z.multiply(w)],
  ["z / w", (z, w) => z.divide(w)],
  ["i * z + 2", (z) => ComplexNumber.I.multiply(z).add(2)],
  ["exp(z)", (z) => ComplexNumber.E.power(z)],
  ["ln(z)", (z) => z.logarithm()],
  ["sqrt(z)", (z) => z.squareRoot()],
  ["sin(z)", (z) => z.sine()],
  ["cos(z)", (z) => z.cosine()],
  ["tan(z)", (z) => z.tangent()],
  ["sinh(z)", (z) => z.hyperbolicSine()],
  ["cosh(z)", (z) => z.hyperbolicCosine()],
  ["tanh(z)", (z) => z.hyperbolicTangent()],
  ["abs(z)", (z) => new ComplexNumber(z.magnitude(), 0)],
  ["z^0", () => one],
  ["z^1", (z) => z],
  ["z^2", (z) => z.multiply(z)],
  ["z^3", (z) => z.multiply(z).multiply(z)],
  ["z^5", (z) => z.multiply(z).multiply(z).multiply(z).multiply(z)],
  ["z^-1", (z) => z.reciprocal()],
  ["z^-3", (z) => z.multiply(z).multiply(z).reciprocal()],
  ["z^w", (z, w) => z.power(w)],
  ["z^0.5", (z) => z.power(0.5)],
  ["z^2 + 1/z + z^2", (z) => z.multiply(z).add(z.reciprocal()).add(z.multiply(z))],
];
const Z: Array<[number, number]> = [
  [0.5, 0.25],
  [-1.25, 0.75],
  [-0.4, -1.1],
  [1.3, -0.6],
  [2, 0],
  [0, 1.5],
];
const W: [number, number] = [0.7, -0.3];

test("complex: emitted helpers and expressions compute what ComplexNumber computes", () => {
  for (const [source, reference] of COMPLEX) {
    for (const dialect of DIALECTS) {
      const out = compile(source, dialect, { complex: true, variables: ["z", "w"] });
      for (const { precision, tolerance } of PRECISIONS) {
        const program = new ShaderProgram(out.helpers, { precision });
        for (const [re, im] of Z) {
          const want = reference(new ComplexNumber(re, im), new ComplexNumber(W[0], W[1]));
          const got = program.evaluate(out.expression, { z: { x: re, y: im }, w: { x: W[0], y: W[1] } }) as Vec2;
          // ComplexNumber rounds to 10 decimal places, hence no tighter than 1e-9
          assert.ok(
            close(got.x, want.value, tolerance) && close(got.y, want.iValue, tolerance),
            `${source} at z=${re}+${im}i (${dialect}, ${precision}): shader ${got.x}+${got.y}i, ComplexNumber ${want.value}+${want.iValue}i`,
          );
        }
      }
    }
  }
});

test("#118 mx_powi computes what Symbolic.evaluate computes", () => {
  const point = (x: number) => ({ x, y: Y });
  for (const source of [
    ...["2", "3", "4", "5", "7", "31", "101", "-2", "-3", "-4", "-5", "-7", "-31"].map((k) => `(x / 3 + 0.4)^${k}`),
    "sin(x)^3 + cos(x)^2",
    "((x^2 - y)^3 - 1)^2",
    "(-x)^3",
  ]) {
    for (const dialect of DIALECTS) {
      const out = compile(source, dialect, { variables: ["x", "y"] });
      assert.match(out.helpers, /mx_powi/, source);
      for (const { precision, tolerance } of PRECISIONS) {
        const program = new ShaderProgram(out.helpers, { precision });
        for (const x of POINTS) {
          const want = Symbolic.evaluate(source, point(x));
          if (precision === "f32" && !Number.isFinite(Math.fround(want))) continue; // past the largest f32
          const got = program.evaluate(out.expression, point(x)) as number;
          // f32 loses relative precision with the size of the exponent and in the subtractions
          const allowed = precision === "f32" ? tolerance * 10 : tolerance;
          assert.ok(
            close(got, want, allowed),
            `${source} at x=${x} (${dialect}, ${precision}): ${got}, evaluate ${want}`,
          );
        }
      }
    }
  }
});

test("#118 mx_powi at zero, at 0 and at the largest exponents", () => {
  for (const dialect of DIALECTS) {
    const program = new ShaderProgram(compile("(x + 1)^3", dialect).helpers, { precision: "f64" });
    const powi = (x: number, n: number) => program.call("mx_powi", x, n);
    assert.equal(powi(0, 3), 0);
    assert.equal(powi(0, 0), 1);
    assert.equal(powi(0, -2), Number.POSITIVE_INFINITY);
    assert.equal(powi(-1, 2147483647), -1);
    assert.equal(powi(-1, -2147483647), -1);
    assert.equal(powi(2, 10), 1024);
    assert.equal(powi(-2, 9), -512);
  }
});

test("#117 a zero base in mx_cpow gives what ComplexNumber.power gives", () => {
  const zero = new ComplexNumber(0, 0);
  for (const dialect of DIALECTS) {
    const out = compile("z^w", dialect, { complex: true, variables: ["z", "w"] });
    for (const { precision } of PRECISIONS) {
      const program = new ShaderProgram(out.helpers, { precision });
      for (const [re, im] of [
        ...[[0, 0]], // 1
        ...[
          [0.5, 0],
          [2, 0],
          [1, 3],
          [0.25, -2],
        ], // 0
        ...[
          [-1, 0],
          [-0.5, 0],
          [0, 1],
          [0, -2],
          [-1, 2],
        ], // NaN
      ]) {
        const want = zero.power(new ComplexNumber(re, im));
        for (const base of [
          { x: 0, y: 0 },
          { x: -0, y: 0 },
        ]) {
          const got = program.evaluate(out.expression, { z: base, w: { x: re, y: im } }) as Vec2;
          assert.deepEqual([got.x, got.y], [want.value, want.iValue], `0^(${re}+${im}i) (${dialect}, ${precision})`);
        }
      }
      // a base that is only partly zero still goes through the logarithm
      const i = program.evaluate(out.expression, { z: { x: 0, y: 1 }, w: { x: 2.5, y: 0 } }) as Vec2;
      const want = new ComplexNumber(0, 1).power(2.5);
      assert.ok(close(i.x, want.value, 2e-4) && close(i.y, want.iValue, 2e-4));
    }
  }
});

test("complex: mx_cpowi agrees with repeated multiplication for every exponent it is emitted for", () => {
  for (const dialect of DIALECTS) {
    const out = compile("z^3", dialect, { complex: true });
    const program = new ShaderProgram(out.helpers, { precision: "f64" });
    const z = new ComplexNumber(0.9, 0.5);
    let power = one;
    for (let n = 0; n <= 64; n++) {
      const up = program.call("mx_cpowi", { x: 0.9, y: 0.5 }, n) as Vec2;
      const scale = Math.max(1, power.magnitude());
      assert.ok(Math.hypot(up.x - power.value, up.y - power.iValue) <= 1e-8 * scale, `${dialect} n=${n}`);
      const inverse = power.reciprocal();
      const down = program.call("mx_cpowi", { x: 0.9, y: 0.5 }, -n) as Vec2;
      assert.ok(
        Math.hypot(down.x - inverse.value, down.y - inverse.iValue) <= 1e-8 * Math.max(1, inverse.magnitude()),
        `${dialect} n=${-n}`,
      );
      power = power.multiply(z);
    }
  }
});

test("GLSL and WGSL outputs agree with each other bit for bit in f32", () => {
  const program = (r: ShaderResult) => new ShaderProgram(r.helpers, { precision: "f32" });
  for (const source of REAL) {
    const g = compile(source, "glsl", { variables: ["x", "y"] });
    const w = compile(source, "wgsl", { variables: ["x", "y"] });
    for (const x of POINTS)
      assert.deepEqual(program(g).evaluate(g.expression, { x, y: Y }), program(w).evaluate(w.expression, { x, y: Y }));
  }
  for (const [source] of COMPLEX) {
    const g = compile(source, "glsl", { complex: true, variables: ["z", "w"] });
    const w = compile(source, "wgsl", { complex: true, variables: ["z", "w"] });
    for (const [re, im] of Z) {
      const vars: Record<string, ShaderValue> = { z: { x: re, y: im }, w: { x: W[0], y: W[1] } };
      assert.deepEqual(program(g).evaluate(g.expression, vars), program(w).evaluate(w.expression, vars), source);
    }
  }
});

test("the interpreter refuses what it does not model instead of guessing", () => {
  const p = new ShaderProgram("");
  assert.throws(() => p.evaluate("fract(x)", { x: 1 }), ShaderInterpreterError);
  assert.throws(() => p.evaluate("x + q", { x: 1 }), /"q" is not in scope/);
  assert.throws(() => p.evaluate("x % 2.0", { x: 1 }), ShaderInterpreterError);
  assert.throws(() => p.evaluate("sin(x, x)", { x: 1 }), /takes 1 arguments/);
  assert.throws(() => p.evaluate("x x", { x: 1 }), /trailing text/);
  assert.throws(() => new ShaderProgram("float f(float x) { while (x) { } }"), ShaderInterpreterError);
  assert.throws(() => new ShaderProgram("float f(float x) { x = 1.0; }").call("f", 2), /without returning/);
  // pow of a negative base is undefined in both shading languages: the interpreter gives NaN, so output that
  // leaned on it would fail the comparisons above
  assert.ok(Number.isNaN(p.evaluate("pow(x, 2.0)", { x: -3 }) as number));
  assert.equal(p.evaluate("pow(x, 2.0)", { x: 3 }), 9);
  // f32 really is 32-bit: 0.1 is stored as the nearest float, not the nearest double
  assert.equal(p.evaluate("x", { x: 0.1 }), Math.fround(0.1));
  assert.equal(new ShaderProgram("", { precision: "f64" }).evaluate("x", { x: 0.1 }), 0.1);
});
