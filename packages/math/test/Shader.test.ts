import assert from "node:assert/strict";
import { test } from "node:test";
import { ShaderUnsupportedError } from "../src/Shader.ts";
import { Symbolic } from "../src/Symbolic.ts";

const glsl = (s: string, o = {}) => Symbolic.toGLSL(s, o);

test("toGLSL real: golden expressions", () => {
  assert.equal(glsl("sin(x) * 2 + 1").expression, "((sin(x) * 2.0) + 1.0)");
  assert.equal(glsl("x^2").expression, "(x * x)");
  assert.equal(glsl("x^-1").expression, "(1.0 / (x))");
  assert.equal(glsl("x^3").expression, "(x * x * x)");
  assert.equal(glsl("x^7").expression, "(sign(x) * pow(abs(x), 7.0))");
  assert.equal(glsl("x^0.5").expression, "pow(x, 0.5)");
  assert.equal(glsl("x^-7").expression, "(sign(x) * pow(abs(x), (-7.0)))");
  assert.equal(glsl("x^6").expression, "pow(abs(x), 6.0)");
  assert.equal(glsl("ln(x) + log10(x)").expression, "(log(x) + (log(x) / 2.302585092994046))");
  assert.equal(glsl("atan2(x, 2)").expression, "atan(x, 2.0)");
  assert.equal(glsl("1e-7 * x").expression, "(1.0e-7 * x)");
  assert.equal(glsl("x > 1").expression, "(x > 1.0 ? 1.0 : 0.0)");
  assert.equal(glsl("piecewise(x < 0, -x, x)").expression, "(x < 0.0 ? (-x) : x)");
  assert.equal(glsl("hypot(x, 3)").expression, "length(vec2(x, 3.0))");
});

test("toGLSL: deterministic and reports used variables", () => {
  const a = glsl("x*y + sin(y)", { variables: ["x", "y"] });
  const b = glsl("x*y + sin(y)", { variables: ["x", "y"] });
  assert.deepEqual(a, b);
  assert.deepEqual(a.variables, ["x", "y"]);
  assert.equal(a.helpers, "");
});

test("toGLSL: functionName wraps the expression", () => {
  const r = glsl("x^2", { functionName: "f" });
  assert.equal(r.source, "float f(float x) {\n  return (x * x);\n}");
});

test("toGLSL complex: helpers emitted once, in dependency order", () => {
  const r = glsl("z^2 + 1/z + z^2", { complex: true });
  assert.equal(r.expression, "((mx_cpowi(z, 2) + mx_cdiv(vec2(1.0, 0.0), z)) + mx_cpowi(z, 2))");
  const names = [...r.helpers.matchAll(/vec2 (mx_\w+)\(/g)].map((m) => m[1]);
  assert.deepEqual(names, ["mx_cmul", "mx_cdiv", "mx_cpowi"]);
  assert.equal(r.helpers.match(/mx_cmul\(vec2 a/g)?.length, 1);
});

test("toGLSL complex: i is the imaginary unit unless declared", () => {
  assert.equal(glsl("i*z", { complex: true }).expression, "mx_cmul(vec2(0.0, 1.0), z)");
  assert.equal(glsl("i*z", { complex: true, variables: ["i", "z"] }).expression, "mx_cmul(i, z)");
});

test("toGLSL complex: transcendental helpers pull in their dependencies", () => {
  const r = glsl("tan(z) + z^(1/2) + z^w", { complex: true, variables: ["z", "w"] });
  for (const n of ["mx_cmul", "mx_cdiv", "mx_csin", "mx_ccos", "mx_ctan", "mx_cexp", "mx_cln", "mx_cpow"])
    assert.ok(r.helpers.includes(`vec2 ${n}(`), n);
  assert.ok(r.helpers.indexOf("mx_cdiv(") < r.helpers.indexOf("mx_ctan("));
});

test("toGLSL complex: golden helper text", () => {
  assert.equal(
    glsl("exp(z)", { complex: true }).helpers,
    "vec2 mx_cexp(vec2 z) {\n  return exp(z.x) * vec2(cos(z.y), sin(z.y));\n}",
  );
});

test("toGLSL refuses unsupported nodes clearly", () => {
  assert.throws(() => glsl("erf(x)"), ShaderUnsupportedError);
  assert.throws(() => glsl("gcd(x, 3)"), /gcd/);
  assert.throws(() => glsl("x + w"), /variable "w"/);
  assert.throws(() => glsl("sum(k, 1, 3, k)"), /sum/);
  assert.throws(() => glsl("floor(z)", { complex: true }), /over complex/);
  assert.throws(() => glsl("x > 1", { complex: true }), /comparison/);
  assert.throws(() => glsl("x", { variables: ["gl_x"] }), /identifier/);
  assert.throws(() => glsl("x", { variables: ["float"] }), /identifier/);
  assert.throws(() => Symbolic.toGLSL({ type: "const", value: Infinity }), /literal/);
});

test("toWGSL: golden expressions and function", () => {
  assert.equal(Symbolic.toWGSL("atan2(x, 2)").expression, "atan2(x, 2.0)");
  assert.equal(Symbolic.toWGSL("x > 1").expression, "select(0.0, 1.0, x > 1.0)");
  assert.equal(
    Symbolic.toWGSL("z^2", { complex: true, functionName: "g" }).source,
    [
      "fn mx_cmul(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {",
      "  return vec2<f32>(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);",
      "}",
      "",
      "fn mx_cdiv(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {",
      "  let m: f32 = b.x * b.x + b.y * b.y;",
      "  return vec2<f32>((a.x * b.x + a.y * b.y) / m, (a.y * b.x - a.x * b.y) / m);",
      "}",
      "",
      "fn mx_cpowi(z: vec2<f32>, n: i32) -> vec2<f32> {",
      "  var k: i32 = abs(n);",
      "  var r: vec2<f32> = vec2<f32>(1.0, 0.0);",
      "  var s: vec2<f32> = z;",
      "  for (var j: i32 = 0; j < 7; j = j + 1) {",
      "    if ((k & 1) == 1) { r = mx_cmul(r, s); }",
      "    s = mx_cmul(s, s);",
      "    k = k >> 1u;",
      "  }",
      "  if (n < 0) { return mx_cdiv(vec2<f32>(1.0, 0.0), r); }",
      "  return r;",
      "}",
      "",
      "fn g(z: vec2<f32>) -> vec2<f32> {",
      "  return mx_cpowi(z, 2);",
      "}",
    ].join("\n"),
  );
});

test("toGLSL: float literals are valid GLSL (always a point or exponent)", () => {
  for (const v of ["3", "0.5", "1e21", "1e-7", "123456789"]) {
    const e = glsl(v).expression;
    assert.match(e, /^-?\d+(\.\d+)?(\.0)?(e[+-]?\d+)?$|^\d+\.\d*e/i, e);
    assert.ok(/[.e]/i.test(e), e);
  }
});

test("toGLSL: negative literals are parenthesised (no '--')", () => {
  const e = Symbolic.toGLSL({ type: "neg", arg: { type: "const", value: -2 } }).expression;
  assert.ok(!e.includes("--"), e);
  assert.equal(e, "(-(-2.0))");
  assert.ok(!Symbolic.toGLSL("x - -2").expression.includes("--"));
  assert.ok(!Symbolic.toWGSL({ type: "neg", arg: { type: "const", value: -2 } }).expression.includes("--"));
});

test("toGLSL: cmp.op is validated by own property", () => {
  const bad = {
    type: "cmp",
    op: "toString",
    left: { type: "var", name: "x" },
    right: { type: "const", value: 1 },
  } as never;
  assert.throws(() => Symbolic.toGLSL(bad), ShaderUnsupportedError);
  assert.throws(() => Symbolic.toWGSL(bad), ShaderUnsupportedError);
  assert.throws(() => Symbolic.toGLSL({ ...(bad as object), op: "__proto__" } as never), ShaderUnsupportedError);
});

test("toGLSL: reserved words and builtins are refused as variable and function names", () => {
  for (const w of [
    "input",
    "output",
    "precision",
    "sampler2D",
    "texture",
    "half",
    "floor",
    "target",
    "type",
    "override",
    "main",
    "mx_cmul",
    "gl_Position",
    "highp",
    "buffer",
    "common",
    "fixed",
    "smooth",
    "flat",
    "noperspective",
    "mod",
    "dot",
    "fract",
    "let",
    "struct",
    "enum",
    "var",
    "const",
  ]) {
    assert.throws(() => glsl("x", { variables: [w] }), ShaderUnsupportedError, w);
    assert.throws(() => glsl("x", { functionName: w }), ShaderUnsupportedError, `fn ${w}`);
    assert.throws(() => Symbolic.toWGSL("x", { variables: [w] }), ShaderUnsupportedError, `wgsl ${w}`);
  }
  assert.doesNotThrow(() => glsl("t", { variables: ["t"], functionName: "domainColor" }));
});

test("#119 round is emitted as floor(x + 0.5), which is what Math.round computes", () => {
  // GLSL leaves round() of a .5 tie to the implementation and WGSL rounds ties to even;
  // Symbolic.evaluate uses Math.round (ties toward +Infinity).
  assert.equal(glsl("round(x)").expression, "floor(x + 0.5)");
  assert.equal(Symbolic.toWGSL("round(x)").expression, "floor(x + 0.5)");
  assert.equal(glsl("round(x / 2) * 2").expression, "(floor((x / 2.0) + 0.5) * 2.0)");
  assert.throws(() => glsl("round(z)", { complex: true }), /over complex/);
  // The emitted formula and Symbolic.evaluate agree, ties included.
  for (const x of [-2.5, -1.5, -0.5, -0.2, 0, 0.5, 1.5, 2.5, 2.4999, 1e6 + 0.5]) {
    assert.equal(Math.floor(x + 0.5), Symbolic.evaluate("round(x)", { x }) + 0, `x = ${x}`);
  }
});

test("#118 real: an integer power of a compound base goes through mx_powi, so the base is written once", () => {
  for (const f of [Symbolic.toGLSL, Symbolic.toWGSL]) {
    const compound = (k: string) => f(`(x + 1)^${k}`);
    for (const k of ["2", "3", "4", "5", "7", "-2", "-3", "-7"]) {
      const out = compound(k);
      assert.equal(out.expression, `mx_powi((x + 1.0), ${k})`);
      assert.match(out.helpers, /mx_powi\(/);
    }
    // forms that write the base once already are unchanged and need no helper
    assert.equal(compound("0").expression, "1.0");
    assert.equal(compound("1").expression, "(x + 1.0)");
    assert.equal(compound("-1").expression, "(1.0 / ((x + 1.0)))");
    assert.equal(compound("6").expression, "pow(abs((x + 1.0)), 6.0)");
    assert.equal(compound("0.5").expression, "pow((x + 1.0), 0.5)");
    assert.equal(compound("6").helpers, "");
    // simple bases: a variable or a number, with or without a sign
    assert.equal(f("x^3").expression, "(x * x * x)");
    assert.equal(f("x^3").helpers, "");
    assert.equal(f("2^3").helpers, "");
    assert.equal(f("(-2)^3").helpers, "");
    // nesting stays linear in the size of the input
    assert.equal(f("((x^2 + 1)^2 + 1)^2").expression, "mx_powi((mx_powi(((x * x) + 1.0), 2) + 1.0), 2)");
  }
  // an exponent that does not fit the helper's 32-bit integer keeps the pow form
  assert.equal(glsl("(x + 1)^2147483649").helpers, "");
});

test("#118 mx_powi: golden helper text, emitted once and before the function that uses it", () => {
  const g = glsl("(x + 1)^3 + (x + 2)^2", { functionName: "f" });
  assert.equal(
    g.helpers,
    "float mx_powi(float x, int n) {\n  int k = n < 0 ? -n : n;\n  float r = 1.0;\n  float s = x;\n  for (int j = 0; j < 31; j++) {\n    if (k == 0) break;\n    if ((k & 1) == 1) r = r * s;\n    s = s * s;\n    k = k >> 1;\n  }\n  return n < 0 ? 1.0 / r : r;\n}",
  );
  assert.equal(
    g.source,
    `${g.helpers}\n\nfloat f(float x) {\n  return (mx_powi((x + 1.0), 3) + mx_powi((x + 2.0), 2));\n}`,
  );
  assert.equal(
    Symbolic.toWGSL("(x + 1)^3").helpers,
    "fn mx_powi(x: f32, n: i32) -> f32 {\n  var k: i32 = abs(n);\n  var r: f32 = 1.0;\n  var s: f32 = x;\n  for (var j: i32 = 0; j < 31; j = j + 1) {\n    if (k == 0) { break; }\n    if ((k & 1) == 1) { r = r * s; }\n    s = s * s;\n    k = k >> 1u;\n  }\n  if (n < 0) { return 1.0 / r; }\n  return r;\n}",
  );
});

test("#117 mx_cpow: golden helper text", () => {
  const cpow = (r: { helpers: string }) => r.helpers.slice(r.helpers.search(/(vec2|fn) mx_cpow\(/));
  const options = { complex: true, variables: ["z", "w"] };
  assert.equal(
    cpow(Symbolic.toGLSL("z^w", options)),
    "vec2 mx_cpow(vec2 a, vec2 b) {\n  if (a.x == 0.0 && a.y == 0.0) {\n    if (b.x == 0.0 && b.y == 0.0) { return vec2(1.0, 0.0); }\n    if (b.x > 0.0) { return vec2(0.0, 0.0); }\n    return vec2(a.x / a.x, a.x / a.x);\n  }\n  return mx_cexp(mx_cmul(b, mx_cln(a)));\n}",
  );
  assert.equal(
    cpow(Symbolic.toWGSL("z^w", options)),
    "fn mx_cpow(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {\n  if (a.x == 0.0 && a.y == 0.0) {\n    if (b.x == 0.0 && b.y == 0.0) { return vec2<f32>(1.0, 0.0); }\n    if (b.x > 0.0) { return vec2<f32>(0.0, 0.0); }\n    return vec2<f32>(a.x / a.x, a.x / a.x);\n  }\n  return mx_cexp(mx_cmul(b, mx_cln(a)));\n}",
  );
});
