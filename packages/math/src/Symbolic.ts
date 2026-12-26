/**
 * Symbolic — a small computer-algebra engine: an expression AST with parsing,
 * symbolic differentiation, algebraic simplification, basic symbolic
 * integration, Taylor expansion, polynomial equation solving/factoring,
 * limits, LaTeX rendering, and numeric evaluation.
 */
import { FUNC_DERIVATIVE_RULES } from "./differentiation-rules.ts";
import { enclosingDouble, Interval } from "./Interval.ts";
import { MatrixMath, rrefRank, SingularMatrixError, solveZeroingFree } from "./MatrixMath.ts";
import { Numerical } from "./Numerical.ts";
import { fromDecimalString, Rational } from "./Rational.ts";
import { compileShader, type ShaderOptions, type ShaderResult } from "./Shader.ts";
import { SpecialFunctions } from "./SpecialFunctions.ts";
import type { Structure } from "./Structure.ts";
import type { Vector } from "./Vector.ts";

export type FuncName =
  | "sin"
  | "cos"
  | "tan"
  | "exp"
  | "ln"
  | "sqrt"
  | "asin"
  | "acos"
  | "atan"
  | "sinh"
  | "cosh"
  | "tanh"
  | "cot"
  | "sec"
  | "csc"
  | "asinh"
  | "acosh"
  | "atanh"
  | "coth"
  | "sech"
  | "csch"
  | "acot"
  | "asec"
  | "acsc"
  | "acoth"
  | "asech"
  | "acsch"
  | "abs"
  | "log10"
  | "log2"
  | "cbrt"
  | "floor"
  | "ceil"
  | "round"
  | "sign"
  | "trunc"
  | "expm1"
  | "log1p"
  | "sigmoid"
  | "erf"
  | "relu";

/** Elementary functions that take exactly two `Expr` operands (see the `call2` `Expr` variant). */
export type BinaryFuncName = "atan2" | "hypot" | "min" | "max" | "gcd" | "lcm";

/** Comparison operators (see the `cmp` `Expr` variant). Evaluate to `1`/`0` (boolean-as-number). */
export type CmpOp = "lt" | "le" | "gt" | "ge" | "eq" | "ne";

export type Expr =
  | { type: "const"; value: number }
  | { type: "var"; name: string }
  | { type: "add"; left: Expr; right: Expr }
  | { type: "sub"; left: Expr; right: Expr }
  | { type: "mul"; left: Expr; right: Expr }
  | { type: "div"; left: Expr; right: Expr }
  | { type: "pow"; base: Expr; exp: Expr }
  | { type: "neg"; arg: Expr }
  | { type: "func"; name: FuncName; arg: Expr }
  | { type: "call2"; name: BinaryFuncName; left: Expr; right: Expr }
  | { type: "cmp"; op: CmpOp; left: Expr; right: Expr }
  | { type: "piecewise"; branches: { cond: Expr; expr: Expr }[]; otherwise: Expr }
  | { type: "sum"; variable: string; from: Expr; to: Expr; body: Expr }
  | { type: "product"; variable: string; from: Expr; to: Expr; body: Expr };

const FUNCS: FuncName[] = [
  "sin",
  "cos",
  "tan",
  "exp",
  "ln",
  "sqrt",
  "asin",
  "acos",
  "atan",
  "sinh",
  "cosh",
  "tanh",
  "cot",
  "sec",
  "csc",
  "asinh",
  "acosh",
  "atanh",
  "coth",
  "sech",
  "csch",
  "acot",
  "asec",
  "acsc",
  "acoth",
  "asech",
  "acsch",
  "abs",
  "log10",
  "log2",
  "cbrt",
  "floor",
  "ceil",
  "round",
  "sign",
  "trunc",
  "expm1",
  "log1p",
  "sigmoid",
  "erf",
  "relu",
];

/**
 * `BinaryFuncName`s recognized by {@link Symbolic.parse}. `hypot`/`min`/`max`/
 * `gcd`/`lcm` accept N ≥ 2 user-facing arguments, pairwise-folded into nested
 * `call2` nodes at parse time; `atan2` takes exactly 2. `log(base, x)` and
 * `clamp(x, lo, hi)` are also multi-arg but desugar entirely into existing
 * constructs at parse time rather than becoming `call2` nodes.
 */
const BINARY_FUNCS: BinaryFuncName[] = ["atan2", "hypot", "min", "max", "gcd", "lcm"];

/**
 * Alternate plain-text spellings accepted by {@link Symbolic.parse}, mapped to
 * their canonical `FuncName` — e.g. `arcsin(x)` parses identically to
 * `asin(x)`.
 */
const FUNC_ALIASES: Record<string, FuncName> = {
  arcsin: "asin",
  arccos: "acos",
  arctan: "atan",
  arcsinh: "asinh",
  arccosh: "acosh",
  arctanh: "atanh",
  arccot: "acot",
  arcsec: "asec",
  arccsc: "acsc",
  arccoth: "acoth",
  arcsech: "asech",
  arccsch: "acsch",
  sgn: "sign",
  logistic: "sigmoid",
};

/**
 * Every function name {@link Symbolic.parse} recognizes — canonical spellings
 * plus alternate ones like `arcsin` — for consumers (e.g. a UI's implicit-
 * multiplication preprocessor) that need to know what counts as a known
 * identifier without hand-duplicating this list.
 */
export const FUNCTION_NAMES: readonly string[] = [
  ...FUNCS,
  ...Object.keys(FUNC_ALIASES),
  ...BINARY_FUNCS,
  "log",
  "clamp",
  "piecewise",
  "sum",
  "product",
];

// -- constructors -----------------------------------------------------------
// -- step budget --------------------------------------------------------------
/** Whether the operation that is running has a budget. The engine is synchronous, so one counter is enough. */
let counting = false;
let stepsLeft = 0;
let stepLimit = 0;

/** Count `n` steps, and stop the running operation when its budget is spent. */
function tick(n = 1): void {
  if (!counting) return;
  stepsLeft -= n;
  if (stepsLeft < 0) throw new StepLimitError(stepLimit);
}

/** Run `operation` with the budget of `options`, or with none. */
function withStepLimit<T>(options: StepLimitOptions | undefined, operation: () => T): T {
  const maxSteps = options?.maxSteps;
  if (maxSteps === undefined) return operation();
  if (maxSteps !== Number.POSITIVE_INFINITY && !(Number.isSafeInteger(maxSteps) && maxSteps >= 1)) {
    throw new RangeError(`maxSteps must be a positive integer or Infinity, got ${maxSteps}`);
  }
  counting = maxSteps !== Number.POSITIVE_INFINITY;
  stepsLeft = maxSteps;
  stepLimit = maxSteps;
  try {
    return operation();
  } finally {
    counting = false;
  }
}

const num = (value: number): Expr => ({ type: "const", value });
const v = (name: string): Expr => ({ type: "var", name });
const add = (left: Expr, right: Expr): Expr => ({ type: "add", left, right });
const sub = (left: Expr, right: Expr): Expr => ({ type: "sub", left, right });
const mul = (left: Expr, right: Expr): Expr => ({ type: "mul", left, right });
const div = (left: Expr, right: Expr): Expr => ({ type: "div", left, right });
const pow = (base: Expr, exp: Expr): Expr => ({ type: "pow", base, exp });
const neg = (arg: Expr): Expr => ({ type: "neg", arg });
const fn = (name: FuncName, arg: Expr): Expr => ({ type: "func", name, arg });
const call2 = (name: BinaryFuncName, left: Expr, right: Expr): Expr => ({ type: "call2", name, left, right });
const cmp = (op: CmpOp, left: Expr, right: Expr): Expr => ({ type: "cmp", op, left, right });
const piecewise = (branches: { cond: Expr; expr: Expr }[], otherwise: Expr): Expr => ({
  type: "piecewise",
  branches,
  otherwise,
});
const sumExpr = (variable: string, from: Expr, to: Expr, body: Expr): Expr => ({
  type: "sum",
  variable,
  from,
  to,
  body,
});
const productExpr = (variable: string, from: Expr, to: Expr, body: Expr): Expr => ({
  type: "product",
  variable,
  from,
  to,
  body,
});

const isConst = (e: Expr, value?: number): boolean => e.type === "const" && (value === undefined || e.value === value);
const containsVar = (e: Expr, name: string): boolean => {
  tick();
  switch (e.type) {
    case "const":
      return false;
    case "var":
      return e.name === name;
    case "neg":
      return containsVar(e.arg, name);
    case "func":
      return containsVar(e.arg, name);
    case "pow":
      return containsVar(e.base, name) || containsVar(e.exp, name);
    case "piecewise":
      return (
        e.branches.some((br) => containsVar(br.cond, name) || containsVar(br.expr, name)) ||
        containsVar(e.otherwise, name)
      );
    case "sum":
    case "product":
      return containsVar(e.from, name) || containsVar(e.to, name) || (e.variable !== name && containsVar(e.body, name));
    default:
      return containsVar(e.left, name) || containsVar(e.right, name);
  }
};

/** Collects every distinct `var` node name referenced anywhere in `e`. */
const collectFreeVars = (e: Expr, found: Set<string> = new Set()): Set<string> => {
  tick();
  switch (e.type) {
    case "const":
      return found;
    case "var":
      found.add(e.name);
      return found;
    case "neg":
    case "func":
      collectFreeVars(e.arg, found);
      return found;
    case "pow":
      collectFreeVars(e.base, found);
      collectFreeVars(e.exp, found);
      return found;
    case "piecewise":
      for (const br of e.branches) {
        collectFreeVars(br.cond, found);
        collectFreeVars(br.expr, found);
      }
      collectFreeVars(e.otherwise, found);
      return found;
    case "sum":
    case "product": {
      collectFreeVars(e.from, found);
      collectFreeVars(e.to, found);
      // e.variable is bound within e.body -- collect its free vars into a
      // scratch set and merge everything except the bound name, so a
      // same-named free variable elsewhere in `e` isn't shadowed out.
      const bodyFound = collectFreeVars(e.body, new Set());
      for (const n of bodyFound) if (n !== e.variable) found.add(n);
      return found;
    }
    default:
      collectFreeVars(e.left, found);
      collectFreeVars(e.right, found);
      return found;
  }
};

export type Assumption = "positive" | "negative" | "nonnegative" | "nonpositive" | "nonzero";

/** See {@link Symbolic.simplifyAssuming} -- the tree-walk applying each assumption's specific rewrite patterns. */
function applyAssumptions(e: Expr, assumptions: Record<string, Assumption>): Expr {
  const isNonneg = (name: string) => assumptions[name] === "positive" || assumptions[name] === "nonnegative";
  const isNonpos = (name: string) => assumptions[name] === "negative" || assumptions[name] === "nonpositive";

  function walk(node: Expr): Expr {
    switch (node.type) {
      case "const":
      case "var":
        return node;
      case "neg":
        return { type: "neg", arg: walk(node.arg) };
      case "func": {
        const arg = walk(node.arg);
        if (node.name === "sqrt" && arg.type === "pow" && isConst(arg.exp, 2) && arg.base.type === "var") {
          if (isNonneg(arg.base.name)) return arg.base;
          if (isNonpos(arg.base.name)) return { type: "neg", arg: arg.base };
        }
        if (node.name === "abs" && arg.type === "var") {
          if (isNonneg(arg.name)) return arg;
          if (isNonpos(arg.name)) return { type: "neg", arg };
        }
        return { type: "func", name: node.name, arg };
      }
      case "pow":
        return { type: "pow", base: walk(node.base), exp: walk(node.exp) };
      case "piecewise":
        return {
          type: "piecewise",
          branches: node.branches.map((br) => ({ cond: walk(br.cond), expr: walk(br.expr) })),
          otherwise: walk(node.otherwise),
        };
      case "sum":
      case "product":
        return { ...node, from: walk(node.from), to: walk(node.to), body: walk(node.body) };
      default:
        return { ...node, left: walk(node.left), right: walk(node.right) };
    }
  }

  return walk(e);
}

/**
 * Thrown by {@link Symbolic.simplify}, {@link Symbolic.differentiate}, {@link Symbolic.integrate} and
 * {@link Symbolic.solve} when the `maxSteps` they were given are spent. It says nothing about whether a result exists.
 */
export class StepLimitError extends Error {
  readonly maxSteps: number;
  constructor(maxSteps: number) {
    super(`Stopped after ${maxSteps} steps (maxSteps).`);
    this.name = "StepLimitError";
    this.maxSteps = maxSteps;
  }
}

export class NotIntegrableError extends Error {
  constructor(message = "This expression cannot be integrated by the elementary rules implemented.") {
    super(message);
    this.name = "NotIntegrableError";
  }
}

export class NonLinearSystemError extends Error {
  constructor(message = "solveSystem only supports systems that are linear in the given variables.") {
    super(message);
    this.name = "NonLinearSystemError";
  }
}

export class SingularSystemError extends Error {
  constructor(
    message = "solveSystem: the system is singular (rank < number of variables) and has no unique solution.",
  ) {
    super(message);
    this.name = "SingularSystemError";
  }
}

export class SeriesDivergesError extends Error {
  constructor(
    message = "sumSeries: the series does not appear to converge (or converges too slowly to sum numerically).",
  ) {
    super(message);
    this.name = "SeriesDivergesError";
  }
}

export class UndeclaredVariableError extends Error {
  readonly names: string[];
  constructor(names: string[]) {
    super(
      `Expression references variable${names.length === 1 ? "" : "s"} not in the declared set: ${names.join(", ")}`,
    );
    this.name = "UndeclaredVariableError";
    this.names = names;
  }
}

/**
 * Thrown by {@link Symbolic.parse} with `{ calls: "strict" }` when a name is called that is neither a built-in function
 * nor in {@link ParseOptions.functions}.
 */
export class UnknownFunctionError extends Error {
  /** The name as written, e.g. `"foo"` for `foo(2)`. */
  readonly functionName: string;
  /**
   * Index of the name in the string given to {@link Symbolic.parse}. From {@link Symbolic.fromLatex} it is an
   * index into the infix text the LaTeX was converted to, not into the LaTeX.
   */
  readonly position: number;
  constructor(functionName: string, position: number) {
    super(`Unknown function ${functionName} at ${position}: ${functionName}(...)`);
    this.name = "UnknownFunctionError";
    this.functionName = functionName;
    this.position = position;
  }
}

export class SystemDidNotConvergeError extends Error {
  constructor(message = "solveSystemNumeric: Newton's method did not converge from the given initial guess.") {
    super(message);
    this.name = "SystemDidNotConvergeError";
  }
}

export class IntegrationSingularityError extends Error {
  constructor(
    message = "integrateDefinite: the integrand appears to have a singularity strictly inside the integration bounds.",
  ) {
    super(message);
    this.name = "IntegrationSingularityError";
  }
}

/**
 * No longer thrown internally -- `differentiate` now handles `product` via
 * the logarithmic-derivative identity (see `diff`/`diffTraced`'s `case
 * "product":`). Kept exported for backward compatibility with any code
 * that imports/catches it.
 */
export class ProductNotDifferentiableError extends Error {
  constructor(
    message = 'differentiate: a "product" (Π) node has no mechanical differentiation rule -- it needs the general Leibniz/logarithmic-derivative rule, which isn\'t implemented.',
  ) {
    super(message);
    this.name = "ProductNotDifferentiableError";
  }
}

export class NotSeparableError extends Error {
  constructor(
    message = "solveOdeClosedForm: dy/dx matches none of the five recognized closed-form methods (separable, linear first-order, homogeneous, Bernoulli, exact).",
  ) {
    super(message);
    this.name = "NotSeparableError";
  }
}

export class NoClosedFormError extends Error {
  constructor(
    message = "solveOdeClosedForm: the equation matches a recognized closed-form method, but the antiderivative(s) it requires aren't in this engine's elementary-rule coverage.",
  ) {
    super(message);
    this.name = "NoClosedFormError";
  }
}

export class DegenerateOdeError extends Error {
  constructor(
    message = "solveOde2ndOrderConstCoeff: a === 0 -- this isn't actually a second-order equation (it's first-order, or not an ODE at all in the caller's intended sense).",
  ) {
    super(message);
    this.name = "DegenerateOdeError";
  }
}

/**
 * Thrown by {@link Symbolic.solve} when `expr` is identically zero (e.g.
 * `solve("0")`) -- every real number is a solution. Distinct from `[]`,
 * which means "verified no real solution" (e.g. `x^2 + 1`).
 */
export class InfiniteSolutionsError extends Error {
  constructor(
    message = "solve: the expression is identically zero -- every real number is a solution (infinitely many), not none.",
  ) {
    super(message);
    this.name = "InfiniteSolutionsError";
  }
}

/**
 * Result of {@link Symbolic.solveOdeClosedForm}. When the implicit relation
 * produced by the chosen method (H(y) = G(x) + C, or the linear-ODE
 * analog) can be algebraically solved for `y`, `explicit` is `true` and
 * `y` holds that closed form. Otherwise `explicit` is `false` and
 * `implicitRelation` holds an "expr implicitly equals zero" expression in
 * both `x` and `y` (same zero-equals convention {@link Symbolic.solve}/
 * {@link Symbolic.solveSystem} already use elsewhere in this file) --
 * still a genuine closed-form solution, just not isolated for `y`.
 */
export interface OdeClosedFormResult {
  explicit: boolean;
  y?: Expr;
  implicitRelation?: Expr;
}

/** A function supplied by the host program; see {@link ParseOptions.functions}. */
export interface HostFunction {
  /** Parameter names, in the order of the arguments. May be empty (`f()`). */
  params: readonly string[];
  /** What a call stands for, with the parameters as variables. */
  body: Expr;
}

/** Options for {@link Symbolic.parse} and {@link Symbolic.fromLatex}. */
export interface ParseOptions {
  /**
   * Read juxtaposition as multiplication, the way people type maths: `2x`, `x y`, `xy`, `2(x+1)`,
   * `(x+1)(x-1)`, `x(x+1)`, `3sin(x)`. Default `false`, which keeps the strict grammar (`2x` is an
   * error and `xy` is one variable named `xy`).
   *
   * With this on, a run of letters that is not a function call (`name(`) or `pi` is split into
   * single-letter variables, so `xy` is `x*y` and multi-letter variable names such as `theta` are
   * unavailable (use a subscript: `x_1` or `x_a`, which stays one variable). A letter followed by
   * digits is a product too (`x3` is `x*3`). A function name must be followed by `(`. White space ends a word, so
   * `a sin(x)` is `a*sin(x)` and not `asin(x)`, and `p i` is `p*i`. Space
   * between two numbers multiplies (`2 3` is `6`). Juxtaposition has the same precedence as `*`
   * and `/` and binds left to right, so `1/2x` is `(1/2)*x`; `^` binds tighter (`2x^2` is `2*(x^2)`).
   * For `fromLatex` it also lets a function with no brackets take a whole product as its argument
   * (`\sin 2x` is `sin(2*x)`, `\sin x\cos x` is `sin(x)*cos(x)`), and `^` take one token (`x^23` is
   * `x^2*3`, as TeX reads it; `x^{23}` is `x^23`).
   */
  implicitMultiplication?: boolean;

  /**
   * `"strict"` makes a name followed by `(` a function call and nothing else: if the name is not in
   * {@link FUNCTION_NAMES} or {@link ParseOptions.functions}, parsing throws {@link UnknownFunctionError} with the
   * name and its position. By default `f(2)` is the product `f*2` under `implicitMultiplication`, and a plain `Unexpected token` error
   * without it.
   *
   * Under `implicitMultiplication` the name is the whole word before the `(`, so `x(x+1)`, `foo(2)`,
   * `xsin(x)` and `x (x+1)` all throw; write `x*(x+1)`, and `x sin(x)` or `x*sin(x)`. `2(x+1)`, `(x+1)(x-1)`
   * and the constants `pi(x+1)` and `e(x+1)` are still products.
   */
  calls?: "strict";

  /**
   * Functions of your own, by name. A call is replaced by the function's body with the arguments in place of the
   * parameters, so the result is an ordinary `Expr` with no trace of the call: with
   * `{ f: { params: ["t"], body: Symbolic.parse("t^2 + x") } }`, `f(2)` is `2^2 + x`.
   *
   * - A call needs exactly as many arguments as there are parameters; otherwise parsing throws.
   * - A name must be an identifier that is not in {@link FUNCTION_NAMES} and not `pi` or `e`: built-in functions
   *   cannot be redefined. A parameter cannot be called `pi` or `e`. Both are checked before parsing.
   * - A body is an `Expr`, so it has no calls left in it. For a function that uses another one, parse its body with
   *   the other in `functions`; it keeps that definition if the other one is replaced later. A function cannot
   *   call itself.
   * - A variable of the body that is not a parameter stays a free variable, the same one as in the surrounding
   *   text. If a `sum` or `product` around the call has an index of that name, parsing throws, because the index
   *   would take its place. An index inside the body is renamed when an argument contains a variable of that name.
   * - An argument is repeated for every use of its parameter, so the size of nested calls can grow exponentially.
   *
   * Under `implicitMultiplication` a name followed by `(` is a call wherever the name starts, as for the built-in
   * functions: `2f(x)` and `xf(x)` are products with a call of `f`. A name of several letters needs its `(`, also at
   * the start of a longer run: `foo` and `foox` throw when `foo` is a function.
   * With `calls: "strict"` these names are known. `fromLatex` reads `f(x)`, `f\left(x\right)` and
   * `\operatorname{f}(x)`; other brackets (`f{x}`, `f\frac12`) are not a call.
   */
  functions?: Readonly<Record<string, HostFunction>>;
}

/** Options for {@link Symbolic.simplify}, {@link Symbolic.expand} and {@link Symbolic.factor}. */
export interface SimplifyOptions {
  /**
   * Keep rational constants as fractions of integers instead of folding them to floats: `x/3 + 1/7` stays as it
   * is, and `1/2 + 1/3` is `5/6`. Default `false`. See {@link Symbolic.simplify} for what is and is not exact, and
   * {@link Symbolic.factor} for how it finds roots in this mode.
   */
  exact?: boolean;
}

/** Options of {@link Symbolic.simplify}, {@link Symbolic.expand}, {@link Symbolic.differentiate}, {@link Symbolic.integrate} and {@link Symbolic.solve}. */
export interface StepLimitOptions {
  /**
   * Stop with a {@link StepLimitError} after this many steps: a positive integer, or `Infinity`. Default: no limit.
   *
   * A step is about one visit to one node of an expression, or one term of a polynomial (more for a term with a long
   * coefficient), so the count depends on the input and the version of this package but not on the machine. It is not a
   * time: the same input always stops at the same point, while a step takes from a few nanoseconds to around a
   * microsecond. Counts can change between versions, so leave room. Reading the source text is not counted, nor is the
   * depth of an expression limited: one nested thousands deep still overflows the stack with a `RangeError`.
   */
  maxSteps?: number;
}

export class Symbolic {
  /**
   * Parse an expression string such as `"sin(x^2) + 3*x"` into an AST.
   * Pass `{ implicitMultiplication: true }` to also read `2x`, `x y` and `2(x+1)`, and `{ calls: "strict" }` to
   * throw {@link UnknownFunctionError} for `f(2)` when `f` is not a known function. `{ functions }` supplies functions
   * of your own. See {@link ParseOptions}.
   */
  static parse(input: string, options: ParseOptions = {}): Expr {
    return new Parser(input, options ?? {}).parse();
  }

  /** The simplified derivative of `expr`. `{ maxSteps }` bounds the work, see {@link StepLimitOptions}. */
  static differentiate(expr: Expr | string, variable = "x", options?: StepLimitOptions): Expr {
    const e = typeof expr === "string" ? Symbolic.parse(expr) : expr;
    return withStepLimit(options, () => simplifyCore(diff(e, variable)));
  }

  /**
   * Like {@link differentiate}, but also returns a bottom-up trace of every
   * differentiation rule applied — one step per subexpression, innermost
   * first — for a "show your work" UI. Each step's `input`/`output` are
   * unsimplified, matching the mechanical rule application; `result` is the
   * final simplified derivative (same as `differentiate` would return).
   */
  static differentiateSteps(expr: Expr | string, variable = "x"): { steps: DifferentiationStep[]; result: Expr } {
    const e = typeof expr === "string" ? Symbolic.parse(expr) : expr;
    const steps: DifferentiationStep[] = [];
    const raw = diffTraced(e, variable, steps);
    return { steps, result: simplifyCore(raw) };
  }

  /**
   * Algebraic simplification: constant folding, like-term collection, and, as a last
   * step, expanding the expression as a rational function and cancelling common
   * factors -- `(x+1)^2 - x^2 - 2*x` gives `1` and `(x^2-1)/(x-1)` gives `x+1`.
   * The expanded/cancelled form is used only when it is strictly smaller than the
   * collected form, so a product such as `(x+1)*2` keeps its shape. Non-polynomial
   * subexpressions (`sin(x)`, `x^y`) are treated as opaque symbols. Like any CAS
   * cancellation, `(x^2-1)/(x-1)` is `x+1` as an expression, ignoring that the
   * original is undefined at `x = 1`.
   *
   * Constants are folded as floating-point numbers: `x/3 + 1/7` gives
   * `x/3 + 0.14285714285714285`, not `x/3 + 1/7`. ({@link expand} and {@link factor}
   * fold the same way, and take the same option.) Use {@link evaluateExact} for exact rational arithmetic.
   *
   * With `{ exact: true }`, arithmetic on integers and fractions of integers is done over the
   * rationals and written as fractions: `x/3 + 1/7` keeps its `1/7`, `1/2 + 1/3` is `5/6`,
   * `(x+1/2)^2 - x^2 - x` is `1/4`. A fraction is a `div` of two integer constants; there is no
   * separate node type. In this mode:
   * - a rational power of a rational is folded only for an integer exponent (`2^-3` is `1/8`,
   *   `4^(1/2)` stays), and `atan2`/`hypot` of constants are not folded;
   * - a decimal literal, `pi` and `e` are floats, and an operation on two constants of which one is a
   *   float gives a float, as by default (`0.5/3`, `pi/2`);
   * - an operation whose result needs an integer beyond `Number.MAX_SAFE_INTEGER` is left unfolded.
   *
   * `{ maxSteps }` bounds the work, see {@link StepLimitOptions}.
   */
  static simplify(expr: Expr | string, options?: SimplifyOptions & StepLimitOptions): Expr {
    const exact = options?.exact === true;
    const e = typeof expr === "string" ? Symbolic.parse(expr) : expr;
    return withStepLimit(options, () => normalizeRational(simplifyCore(e, exact), exact));
  }

  /**
   * Simplifies `expr` with additional domain knowledge about specific
   * variables (e.g. "x is positive"), unlocking simplifications that aren't
   * sound in general -- `sqrt(x^2) -> x` requires x >= 0 (otherwise the
   * correct simplification is |x|), and `abs(x) -> x`/`-x` requires knowing
   * x's sign. Runs ordinary `simplify` first, then a second tree-walk pass
   * applying the specific patterns each assumption unlocks, then
   * `simplify`s once more in case a rewrite exposes a further reduction
   * (e.g. `sqrt(x^2)*2` -> `x*2` -> could combine with a like term
   * elsewhere).
   *
   * NON-GOALS: a small, explicit pattern set (`sqrt(x^2)`, `abs(x)`), not a
   * general constraint-propagation/theorem-proving simplifier; assumptions
   * are a flat per-variable fact (`Assumption`), not compound/derived
   * assumptions (e.g. "x+y is positive" isn't expressible).
   */
  static simplifyAssuming(expr: Expr | string, assumptions: Record<string, Assumption>): Expr {
    const simplified = simplifyCore(expr);
    const rewritten = applyAssumptions(simplified, assumptions);
    return simplifyCore(rewritten);
  }

  /**
   * Symbolic anti-derivative (elementary rules; throws {@link NotIntegrableError} otherwise).
   * `{ maxSteps }` bounds the work, see {@link StepLimitOptions}.
   */
  static integrate(expr: Expr | string, variable = "x", options?: StepLimitOptions): Expr {
    const e = typeof expr === "string" ? Symbolic.parse(expr) : expr;
    return withStepLimit(options, () => simplifyCore(integ(e, variable)));
  }

  /**
   * Definite integral of `expr` over `[lower, upper]` with respect to
   * `variable`. Tries the elementary symbolic antiderivative first
   * (evaluating `F(upper) - F(lower)`); falls back to adaptive-Simpson
   * numeric quadrature when {@link integrate} would throw
   * {@link NotIntegrableError}. `env` binds any other free variables/
   * constants appearing in `expr` (same convention as {@link evaluate}/
   * {@link compile}); if `env` also happens to bind `variable`, the
   * integration bound always wins.
   *
   * `lower > upper` needs no special-casing -- both the closed-form
   * `F(upper) - F(lower)` and {@link Numerical.adaptiveSimpson} are
   * antisymmetric in their two bounds (verified directly against
   * `adaptiveSimpson`'s implementation), so reversed bounds just negate
   * the result, matching the standard ∫[a,b] = -∫[b,a] convention.
   *
   * Detects (best-effort) a singularity strictly inside `(lower, upper)` --
   * e.g. `1/x` from -1 to 1 -- via {@link hasInteriorSingularity} and throws
   * {@link IntegrationSingularityError} rather than silently returning a
   * finite-looking but meaningless value, for both the closed-form path (a
   * naive `F(upper) - F(lower)` is wrong across a pole even when `F` itself
   * evaluates to finite numbers at both ends) and the numeric fallback.
   *
   * NON-GOAL: the detector is a bounded-effort numeric heuristic (see its
   * own doc comment), not an analytic proof -- a sufficiently narrow
   * singularity can in principle still slip through uniform sampling.
   *
   * @throws {IntegrationSingularityError} if an interior singularity is detected.
   */
  static integrateDefinite(
    expr: Expr | string,
    lower: number,
    upper: number,
    variable = "x",
    env: Record<string, number> = {},
  ): number {
    const e = simplifyCore(typeof expr === "string" ? Symbolic.parse(expr) : expr);
    const probe = compileExpr(e);
    if (hasInteriorSingularity((val: number) => probe({ ...env, [variable]: val }), lower, upper)) {
      throw new IntegrationSingularityError();
    }
    try {
      const F = simplifyCore(integ(e, variable));
      const at = (val: number) => evalExpr(F, { ...env, [variable]: val });
      return at(upper) - at(lower);
    } catch (err) {
      if (!(err instanceof NotIntegrableError)) throw err;
      // `e` hasn't changed since `probe` was compiled above for the
      // singularity check, so reuse it instead of recompiling.
      return Numerical.adaptiveSimpson((val: number) => probe({ ...env, [variable]: val }), lower, upper);
    }
  }

  /**
   * Attempts a closed-form (symbolic) solution to the first-order initial
   * value problem `dy/dx = dyDxExpr(x, y)`, `y(x0) = y0`, trying five
   * elementary methods in order -- all built entirely on {@link integrate}'s
   * existing elementary-rule coverage, not new integration machinery:
   *
   * 1. **Separable**: if `dyDxExpr` factors as `g(x)*h(y)` (including the
   *    degenerate cases `h(y)=1` or `g(x)=1`), integrates
   *    `∫(1/h(y))dy = ∫g(x)dx + C`, solves for `C` numerically from
   *    `(x0,y0)`, and tries to isolate `y`.
   * 2. **Linear first-order**: if `dyDxExpr` is affine in `y` (i.e.
   *    `dy/dx + p(x)*y = q(x)` for some `p`,`q` depending only on `x`),
   *    solves via the integrating factor `μ(x)=exp(∫p(x)dx)`.
   * 3. **Homogeneous**: if `dyDxExpr` depends only on the ratio `y/x`
   *    (tested by substituting `y=v·x` and checking whether `x` cancels
   *    out), the substitution reduces it to a separable equation in `v`
   *    and `x`, reusing method 1.
   * 4. **Bernoulli**: if `dyDxExpr` has the shape `q(x)·y^n - p(x)·y`
   *    (`n != 0, 1`), the substitution `w=y^(1-n)` reduces it to a linear
   *    equation in `w` and `x`, reusing method 2.
   * 5. **Exact**: if `dyDxExpr` is a quotient `P/Q`, cross-multiplying
   *    gives `M dx + N dy = 0` with `M=P`, `N=-Q`; when `∂M/∂y ≡ ∂N/∂x`
   *    (verified numerically at probe points), a potential function
   *    `F(x,y)` with `∂F/∂x=M`, `∂F/∂y=N` is constructed by integration,
   *    giving the (usually implicit) solution `F(x,y) = F(x0,y0)`.
   *    Deliberately tried LAST: the four methods above produce cleaner,
   *    usually-explicit results where they apply, and many equations match
   *    both (any separable quotient is also exact, for example) -- exact
   *    only picks up quotients none of the others could handle.
   *
   * All five paths legitimately fail on realistic inputs whose required
   * antiderivative isn't in {@link integrate}'s elementary coverage -- that
   * surfaces as {@link NoClosedFormError}. An equation matching none of the
   * five structural patterns (e.g. a genuinely nonlinear/non-homogeneous
   * case like a Riccati equation) surfaces as {@link NotSeparableError}.
   * Second-order ODEs remain out of scope here (but see
   * {@link solveOde2ndOrderConstCoeff} for the constant-coefficient
   * homogeneous case).
   *
   * @throws {NotSeparableError} if no method's structural pattern matches.
   * @throws {NoClosedFormError} if a method matches but its required integral(s) aren't elementary.
   */
  static solveOdeClosedForm(
    dyDxExpr: Expr | string,
    x0: number,
    y0: number,
    xVar = "x",
    yVar = "y",
  ): OdeClosedFormResult {
    const e = simplifyCore(typeof dyDxExpr === "string" ? Symbolic.parse(dyDxExpr) : dyDxExpr);
    const sep = matchSeparable(e, xVar, yVar);
    if (sep) return solveSeparableOde(sep, xVar, yVar, x0, y0);
    const lin = matchLinearOde(e, xVar, yVar);
    if (lin) return solveLinearOde(lin, xVar, yVar, x0, y0);
    const hom = matchHomogeneous(e, xVar, yVar);
    if (hom) return solveHomogeneousOde(hom, xVar, yVar, x0, y0);
    const bern = matchBernoulli(e, xVar, yVar);
    if (bern) return solveBernoulliOde(bern, xVar, yVar, x0, y0);
    const exact = matchExact(e, xVar, yVar);
    if (exact) return solveExactOde(exact, xVar, yVar, x0, y0);
    throw new NotSeparableError();
  }

  /**
   * Closed-form solution to the second-order, constant-coefficient,
   * *homogeneous* linear ODE `a*y'' + b*y' + c*y = 0`, given
   * `y(x0)=y0`, `y'(x0)=yPrime0` -- a separate method from
   * {@link solveOdeClosedForm} (not an extension of it): that method
   * represents a first-order equation as a single `dy/dx=f(x,y)` `Expr`,
   * but this file has no AST node for a second derivative, so a
   * second-order equation is instead specified directly by its three
   * numeric coefficients. Built directly from the characteristic
   * equation's roots (`a*r^2+b*r+c=0`) via basic algebra -- no calls to
   * {@link integrate}, unlike every first-order method above.
   *
   * Three cases by discriminant `disc = b^2 - 4ac`:
   * 1. `disc > 0`: two distinct real roots `r1,r2`; general solution
   *    `y = C1*e^(r1*x) + C2*e^(r2*x)`, `C1`/`C2` from the 2x2 linear
   *    system the two initial conditions impose.
   * 2. `disc ≈ 0` (tolerance `1e-9`): repeated root `r=-b/(2a)`; general
   *    solution `y = (C1+C2*x)*e^(r*x)`.
   * 3. `disc < 0`: complex conjugate roots `α±iβ`; general solution
   *    `y = e^(α*x)*(C1*cos(β*x)+C2*sin(β*x))`.
   *
   * NON-GOALS: homogeneous only -- no forcing term `f(x)` on the
   * right-hand side (a nonhomogeneous `a*y''+b*y'+c*y=f(x)` would need
   * undetermined coefficients or variation of parameters, out of scope
   * for this pass); no third-order-or-higher or non-constant-coefficient
   * support.
   *
   * @throws {DegenerateOdeError} if `a === 0` (not actually second-order).
   * @throws {SingularMatrixError} if the initial conditions cannot fix the
   *   constants, because `e^(r*x0)` underflows to 0 at `x0`.
   */
  static solveOde2ndOrderConstCoeff(a: number, b: number, c: number, x0: number, y0: number, yPrime0: number): Expr {
    if (a === 0) throw new DegenerateOdeError();
    const disc = b * b - 4 * a * c;
    const x = v("x");
    if (Math.abs(disc) < 1e-9) {
      // Repeated root r = -b/(2a): y = (C1+C2*x)*e^(rx).
      // C2 = (yPrime0 - r*y0)*e^(-r*x0), C1 = y0*e^(-r*x0) - C2*x0
      // (verified: differentiating y and matching y(x0)=y0, y'(x0)=yPrime0
      // with these C1/C2 holds numerically at several probe points).
      const r = -b / (2 * a);
      const eNegRX0 = Math.exp(-r * x0);
      const C2 = (yPrime0 - r * y0) * eNegRX0;
      const C1 = y0 * eNegRX0 - C2 * x0;
      return mul(add(num(C1), mul(num(C2), x)), fn("exp", mul(num(r), x)));
    }
    if (disc > 0) {
      // Two distinct real roots r1,r2: y = C1*e^(r1x) + C2*e^(r2x).
      // C1,C2 solved from the 2x2 linear system the initial conditions
      // impose (y(x0)=y0, y'(x0)=yPrime0), via the same MatrixMath.solve
      // this file's own solveSystem already uses for small linear solves.
      const sqrtDisc = Math.sqrt(disc);
      const r1 = (-b + sqrtDisc) / (2 * a);
      const r2 = (-b - sqrtDisc) / (2 * a);
      const e1 = Math.exp(r1 * x0);
      const e2 = Math.exp(r2 * x0);
      const [C1, C2] = MatrixMath.solve(
        [
          [e1, e2],
          [r1 * e1, r2 * e2],
        ],
        [y0, yPrime0],
      );
      return add(
        mul(num(C1 as number), fn("exp", mul(num(r1), x))),
        mul(num(C2 as number), fn("exp", mul(num(r2), x))),
      );
    }
    // Complex conjugate roots α±iβ: y = e^(αx)*(C1*cos(βx)+C2*sin(βx)).
    // C1,C2 solved the same way from y(x0)=y0, y'(x0)=yPrime0 (the second
    // equation's own α*y0 term comes from differentiating the e^(αx)
    // factor via the product rule).
    const alpha = -b / (2 * a);
    const beta = Math.sqrt(4 * a * c - b * b) / (2 * a);
    const eAlphaX0 = Math.exp(alpha * x0);
    const cosB = Math.cos(beta * x0);
    const sinB = Math.sin(beta * x0);
    const [C1, C2] = MatrixMath.solve(
      [
        [eAlphaX0 * cosB, eAlphaX0 * sinB],
        [-eAlphaX0 * beta * sinB, eAlphaX0 * beta * cosB],
      ],
      [y0, yPrime0 - alpha * y0],
    );
    return mul(
      fn("exp", mul(num(alpha), x)),
      add(mul(num(C1 as number), fn("cos", mul(num(beta), x))), mul(num(C2 as number), fn("sin", mul(num(beta), x)))),
    );
  }

  /** Taylor expansion of `expr` about `center` up to `order`, as an expression. */
  static taylor(expr: Expr | string, variable = "x", center = 0, order = 4): Expr {
    let term: Expr = typeof expr === "string" ? Symbolic.parse(expr) : expr;
    let result: Expr = num(0);
    let factorial = 1;
    for (let n = 0; n <= order; n++) {
      if (n > 0) factorial *= n;
      const coeff = Symbolic.evaluate(term, { [variable]: center });
      if (coeff !== 0) {
        const power = pow(sub(v(variable), num(center)), num(n));
        result = add(result, mul(num(coeff / factorial), power));
      }
      term = diff(term, variable);
    }
    return simplifyCore(result);
  }

  /** Replace every occurrence of a variable with a sub-expression (e.g. for changing variables or plugging in a solved value). */
  static substitute(expr: Expr | string, variable: string, replacement: Expr | string): Expr {
    const e = typeof expr === "string" ? Symbolic.parse(expr) : expr;
    const r = typeof replacement === "string" ? Symbolic.parse(replacement) : replacement;
    return simplifyCore(subst(e, variable, r));
  }

  /**
   * Distribute multiplication over addition/subtraction and expand small integer powers of sums, e.g.
   * `(x+1)^2 -> x^2+2*x+1`. With `{ exact: true }`, constants are kept as fractions under the rules of
   * {@link simplify}: `(x+1/2)^2` is `x^2 + x + 1/4`, by default `x^2 + x + 0.25`. A division by a constant is
   * then distributed too: `(x+1)/2` is `x/2 + 1/2`, by default left as it is.
   *
   * The result can be far longer than the input: `(((x+y+z+1)^8)^8)^8` has 22 million terms. `{ maxSteps }` bounds the
   * work, and with it the memory, see {@link StepLimitOptions}.
   */
  static expand(expr: Expr | string, options?: SimplifyOptions & StepLimitOptions): Expr {
    const exact = options?.exact === true;
    const e = typeof expr === "string" ? Symbolic.parse(expr) : expr;
    return withStepLimit(options, () => {
      let cur = e;
      for (let i = 0; i < 30; i++) {
        const next = simplifyCore(expandOnce(cur, exact), exact);
        if (equal(next, cur)) return next;
        cur = next;
      }
      return cur;
    });
  }

  /**
   * Every distinct variable name referenced anywhere in `expr`, sorted. This
   * is auto-detection, not validation -- see {@link assertVariables} for a
   * strict-mode check against a declared list.
   */
  static freeVariables(expr: Expr | string): string[] {
    const e = typeof expr === "string" ? Symbolic.parse(expr) : expr;
    return [...collectFreeVars(e)].sort();
  }

  /**
   * Strict-mode companion to {@link freeVariables}: throws
   * {@link UndeclaredVariableError} if `expr` references any variable
   * outside `declared`. Useful to catch typos or ambiguous-parse fallout
   * before they silently become spurious sliders/parameters or silently
   * evaluate to `NaN`.
   */
  static assertVariables(expr: Expr | string, declared: string[]): void {
    const e = typeof expr === "string" ? Symbolic.parse(expr) : expr;
    const declaredSet = new Set(declared);
    const undeclared = Symbolic.freeVariables(e).filter((name) => !declaredSet.has(name));
    if (undeclared.length > 0) throw new UndeclaredVariableError(undeclared);
  }

  /**
   * Evaluate `expr` to a number. A variable with no entry in `env` is `NaN`, with no error, and so
   * usually is the result: `evaluate("a+1", {})` is `NaN`. To get an error instead, pass
   * `declaredVariables` (e.g. `Object.keys(env)`) or call {@link assertVariables} first.
   *
   * @param options.declaredVariables When provided, throws
   * {@link UndeclaredVariableError} if `expr` references any variable
   * outside this list, instead of the default behavior of silently
   * resolving an undeclared variable to `NaN` via a missing `env` entry.
   */
  static evaluate(
    expr: Expr | string,
    env: Record<string, number> = {},
    options?: { declaredVariables?: string[] },
  ): number {
    const e = typeof expr === "string" ? Symbolic.parse(expr) : expr;
    if (options?.declaredVariables) Symbolic.assertVariables(e, options.declaredVariables);
    return evalExpr(e, env);
  }

  /**
   * Compile `expr` into a closure tree, walking the AST once instead of on
   * every call. Prefer this over {@link evaluate} when the same expression is
   * evaluated many times (e.g. sampling a curve across hundreds of x values).
   *
   * @param options.declaredVariables Same strict-mode check as
   * {@link evaluate}, checked once up front rather than per call.
   */
  static compile(
    expr: Expr | string,
    options?: { declaredVariables?: string[] },
  ): (env: Record<string, number>) => number {
    const e = typeof expr === "string" ? Symbolic.parse(expr) : expr;
    if (options?.declaredVariables) Symbolic.assertVariables(e, options.declaredVariables);
    return compileExpr(e);
  }

  /**
   * Evaluates `expr` exactly over {@link Rational} arithmetic instead of
   * floats (e.g. `1/3` stays an exact fraction, not `0.333...`). Throws
   * whenever the expression isn't exactly representable -- any `func`/
   * `call2` node (sin/cos/sqrt/atan2/etc. are generally irrational) or a
   * `pow` whose exponent isn't an integer -- so callers should fall back to
   * a plain float evaluation on catch. `cmp` evaluates to exactly `1`/`0`
   * via `Rational.compare`; `piecewise` selects the branch exactly (first
   * `cond` whose Rational is nonzero).
   *
   * A numeric constant is read as the fraction with a denominator of at most
   * 1,000,000 that converts back to the same double ({@link Rational.fromNumber}:
   * `0.1` is `1/10`, and a `1/7` that `simplify` folded to a float is `1/7`
   * again), or, when there is none, as its shortest decimal (`1.234e-4` is
   * `617/5000000`). `pi` and `e` throw. The parser turns them into plain
   * constants, so any constant equal to `Math.PI` or `Math.E` throws; a value
   * computed from them beforehand (`simplify("2*pi")` is `6.283185307179586`)
   * cannot be told from a decimal and is read as one.
   */
  static evaluateExact(expr: Expr | string, env: Record<string, Rational> = {}): Rational {
    const e = typeof expr === "string" ? Symbolic.parse(expr) : expr;
    return evalExprExact(e, env);
  }

  /**
   * Evaluates `expr` by folding it through an arbitrary {@link Structure}'s
   * own algebra instead of native JS math, so e.g. plotting can work over
   * Z/7Z instead of the reals. Throws on any `func`/`call2` node (no
   * general meaning over an abstract structure), a `pow` whose exponent
   * isn't a literal integer constant, or an ordering comparison (`lt`/`le`/
   * `gt`/`ge` -- several structures, e.g. quaternions, have no order
   * compatible with their ring operations). `eq`/`ne` and `piecewise` work
   * over any structure via its own `.equality()`.
   */
  static evaluateOverStructure<T>(expr: Expr | string, structure: Structure<T>, env: Record<string, T> = {}): T {
    const e = typeof expr === "string" ? Symbolic.parse(expr) : expr;
    return evalExprOverStructure(e, structure, env);
  }

  /**
   * Evaluates `expr` over {@link Interval} arithmetic: every variable is bound
   * to an interval, and the result encloses the value of `expr` at every point
   * of that box. Outward rounding is `Interval`'s own.
   *
   * - `+`, `-`, `*`, `/` and unary minus use the `Interval` methods. Dividing by
   *   an interval that contains zero throws (there is no unbounded result).
   * - `base^n` with a literal integer `n` uses `Interval.pow`, so `x^2` over
   *   `[-1, 1]` is `[0, 1]`; `x*x` is the wider `[-1, 1]`, because the two
   *   factors are treated as independent. A negative `n` is the reciprocal of
   *   the positive power. Any other exponent is `exp(exponent * ln(base))` and
   *   needs a base that is positive on the whole interval (use `sqrt(x)`, not
   *   `x^(1/2)`, for a base that reaches 0).
   * - `sin`, `cos`, `exp`, `ln`, `sqrt` and `abs` use the `Interval` methods;
   *   `sqrt` and `ln` throw outside their domain.
   * - An integer constant is a point. Any other constant (`0.1`, `pi`, `e`) is
   *   widened by one ULP each side, so the interval contains the number that
   *   was written and not only the double nearest to it.
   *
   * Throws for anything with no interval form here: every other function
   * (`tan`, `atan2`, ...), comparisons, `piecewise`, `sum`, `product`, a
   * constant that is not finite, and a variable with no interval in `env`.
   */
  static evaluateInterval(expr: Expr | string, env: Record<string, Interval> = {}): Interval {
    const e = typeof expr === "string" ? Symbolic.parse(expr) : expr;
    return evalExprInterval(e, env);
  }

  static toString(expr: Expr | string): string {
    return render(typeof expr === "string" ? Symbolic.parse(expr) : expr, 0);
  }

  /**
   * Compile `expr` to a GLSL ES 3.0 expression over `float` (default) or, with
   * `{ complex: true }`, over `vec2` complex numbers (the helpers it needs, such as
   * `mx_cmul`, are returned in `helpers` and emitted once). Output is deterministic.
   * Refuses nodes with no shader form (`sum`, `product`, `erf`, `gcd`, `lcm`, and anything
   * not closed under the complex numbers in complex mode) with a `ShaderUnsupportedError`.
   * Shader `pow` of a negative base with a non-integer exponent is undefined, unlike JS `NaN`.
   * `round(x)` is emitted as `floor(x + 0.5)` so `.5` ties go toward +Infinity as in
   * `Math.round`. Complex `exp`/`sinh`/`cosh` overflow 32-bit floats once the real part
   * passes about 88.7 in magnitude, and complex `sin`/`cos` once the imaginary part does
   * (about 709.8 in JavaScript); nothing is range-reduced.
   */
  static toGLSL(expr: Expr | string, options: ShaderOptions = {}): ShaderResult {
    return compileShader(typeof expr === "string" ? Symbolic.parse(expr) : expr, "glsl", options);
  }

  /** As {@link toGLSL}, for WGSL (`f32` / `vec2<f32>`; `select` replaces the ternary). */
  static toWGSL(expr: Expr | string, options: ShaderOptions = {}): ShaderResult {
    return compileShader(typeof expr === "string" ? Symbolic.parse(expr) : expr, "wgsl", options);
  }

  /** Render `expr` as a LaTeX string, e.g. `"x/2"` -> `"\\frac{x}{2}"`. */
  static toLatex(expr: Expr | string): string {
    return toLatexRec(typeof expr === "string" ? Symbolic.parse(expr) : expr, 0);
  }

  /**
   * Parse a LaTeX math string into an `Expr` — the reverse of {@link toLatex}.
   * Round-trips everything `toLatex` produces: `\frac{a}{b}`, `\sqrt{a}` /
   * `\sqrt[3]{a}` (as `cbrt`) / `\sqrt[n]{a}`, `\left(...\right)`,
   * `\left|...\right|` (absolute value), `\left\lfloor...\right\rfloor` /
   * `\left\lceil...\right\rceil`, `\log_{10}`/`\log_{2}`, `\cdot`/`\times`,
   * `\pi`, `^{...}` exponents, `_{...}` subscripts, the named unary function
   * commands (`\sin`, `\arcsin`, `\sinh`, `\operatorname{sech}`, ...), and the
   * two-argument `BinaryFuncName` commands (`\min`, `\max`, `\gcd`,
   * `\operatorname{atan2}`, `\operatorname{hypot}`, `\operatorname{lcm}`).
   * `\pi` directly beside a name or number (`a\pi`) throws without `implicitMultiplication`: write `a\cdot\pi`.
   * Spacing commands (`\,`, `\;`, `\!`, `\quad`) are ignored. Single-token arguments as TeX
   * reads them (`\frac12`, `\frac1x`, `\sqrt2`) and a power on a function command
   * (`\sin^{2}(x)` is `sin(x)^2`) are accepted. An exponent of `-1` on a function command (`\sin^{-1}`) is
   * refused as ambiguous (inverse function or reciprocal): write `\arcsin(x)` or `(\sin x)^{-1}`. For what people type into a math field
   * (`2x`, `\sin 2x`, `(x+1)(x-1)`, `x^23`) pass `{ implicitMultiplication: true }`; see {@link ParseOptions}.
   *
   * @throws on LaTeX constructs with no `Expr` equivalent, e.g. `\int` or `\sum`.
   */
  static fromLatex(latex: string, options: ParseOptions = {}): Expr {
    return Symbolic.parse(latexToInfix(latex, options), options);
  }

  /**
   * Solve `expr = 0` for `variable`, returning every *real* root @johnhenry/math
   * can find as an exact `Expr` (rationals and `sqrt`-radicals where
   * possible) — complex roots are not returned (e.g. `x^2 + 1` yields `[]`).
   * Supports polynomials up to degree 6: linear and quadratic are solved in
   * closed form; degree ≥ 3 is solved by repeatedly finding a rational root
   * (rational root theorem) and deflating via synthetic division, so a cubic
   * or quartic with only irrational/complex roots left over after rational
   * deflation cannot be fully solved this way.
   *
   * @throws if `expr` isn't a polynomial in `variable` of degree ≤ 6, or if a
   *   degree ≥ 3 factor has no rational root to deflate on.
   * @throws {InfiniteSolutionsError} if `expr` is identically zero (e.g.
   *   `solve("0")`) -- every real number is a solution, a different result
   *   shape from `[]` (which means "verified no real solution").
   * @throws {StepLimitError} if `options.maxSteps` is given and spent, see {@link StepLimitOptions}. The search for
   *   rational roots tries every divisor of the first and last coefficients, so large ones take many steps.
   */
  static solve(expr: Expr | string, variable = "x", options?: StepLimitOptions): Expr[] {
    const e = typeof expr === "string" ? Symbolic.parse(expr) : expr;
    return withStepLimit(options, () => {
      const coeffs = polynomialCoeffs(simplifyCore(e), variable, 6);
      if (!coeffs) {
        throw new Error(`solve: expression is not a polynomial in "${variable}" of degree ≤ 6.`);
      }
      return solvePolynomial(coeffs).map((r) => simplifyCore(r));
    });
  }

  /**
   * Solve a system of linear equations, each written in the same "expr
   * implicitly equals zero" convention as {@link solve} (no `=` operator
   * needed -- e.g. `"2*x + y - 5"` means `2x+y=5`). Requires exactly one
   * equation per variable (a square system) with a unique solution.
   *
   * NON-GOAL (v1): nonlinear systems are not supported -- throws
   * {@link NonLinearSystemError}. A future multivariable-Newton extension
   * (seeded from an initial guess, iterating via the Jacobian) would slot in
   * here as a fallback when linearity detection fails, but is out of scope now.
   *
   * @throws {NonLinearSystemError} if any equation isn't linear in `variables`.
   * @throws {SingularSystemError} if the coefficient matrix is singular/rank-deficient.
   */
  static solveSystem(equations: (Expr | string)[], variables: string[]): Record<string, number> {
    const exprs = equations.map((eq) => simplifyCore(typeof eq === "string" ? Symbolic.parse(eq) : eq));
    if (exprs.length !== variables.length) {
      throw new Error(
        `solveSystem: expected ${variables.length} equations for ${variables.length} variables, got ${exprs.length}.`,
      );
    }
    const A: number[][] = [];
    const b: number[] = [];
    exprs.forEach((eq, i) => {
      const row = linearCoeffsForSystem(eq, variables);
      if (!row) {
        throw new NonLinearSystemError(
          `solveSystem: equation ${i} ("${Symbolic.toString(eq)}") is not linear in [${variables.join(", ")}].`,
        );
      }
      A.push(row.slice(0, variables.length));
      b.push(-(row[variables.length] as number)); // eq = A·v + c = 0  =>  A·v = -c
    });
    const rank = rrefRank(A);
    if (rank < variables.length) {
      throw new SingularSystemError(
        `solveSystem: the system is singular (rank ${rank} < ${variables.length} variables) and has no unique solution.`,
      );
    }
    let x: Vector<number>;
    try {
      x = MatrixMath.solve(A, b);
    } catch (error) {
      if (!(error instanceof SingularMatrixError)) throw error;
      throw new SingularSystemError("solveSystem: the system is singular and has no unique solution.");
    }
    const result: Record<string, number> = {};
    variables.forEach((name, i) => {
      result[name] = x[i] as number;
    });
    return result;
  }

  /**
   * Numerically solves a square system of (possibly nonlinear) equations
   * via multivariable Newton's method with a finite-difference Jacobian,
   * starting from `initialGuess` (default: all 1s). Unlike `solveSystem`,
   * this never throws `NonLinearSystemError` -- a genuinely linear system
   * just converges in one Newton step, since Newton's method reduces to a
   * single linear solve whenever the Jacobian is already constant. Added as
   * a separate opt-in method (not `solveSystem`'s new default behavior) so
   * `solveSystem`'s existing "throw on nonlinear" contract, and the tests
   * that rely on it, stay unchanged -- callers who want a nonlinear-capable
   * solve opt in explicitly.
   *
   * Each Newton step is damped by a backtracking line search: the full step
   * is tried first, halved up to 20 times until it actually reduces the
   * residual norm (or leaves the function's domain), rather than being
   * taken unconditionally -- this is what keeps a merely-nearby (not
   * exact) initial guess from overshooting past a real root, the concrete
   * failure mode plain undamped Newton has no defense against.
   *
   * At a point where the Jacobian is singular (a system symmetric in its
   * variables, at the all-1s default guess) the step sets the undetermined
   * components to 0; the line search accepts it only if it reduces the
   * residual, which usually leaves the singular point.
   *
   * NON-GOALS: still no trust-region step (backtracking damps the step
   * length but never changes its *direction* the way a trust region
   * would), so a genuinely bad initial guess -- one on the wrong side of a
   * local max/min of the residual, not just far from the root -- can still
   * fail to converge; only ever finds one root near the initial guess, not
   * every root of a system with multiple solutions.
   *
   * @throws {SystemDidNotConvergeError} if the residual doesn't shrink
   *   below tolerance within the iteration budget, if evaluation produces a
   *   non-finite value (e.g. leaving the function's domain) at some step,
   *   or if no damped step size improves the residual at some iterate.
   */
  static solveSystemNumeric(
    equations: (Expr | string)[],
    variables: string[],
    initialGuess?: number[],
  ): Record<string, number> {
    const exprs = equations.map((eq) => (typeof eq === "string" ? Symbolic.parse(eq) : eq));
    if (exprs.length !== variables.length) {
      throw new Error(
        `solveSystemNumeric: expected ${variables.length} equations for ${variables.length} variables, got ${exprs.length}.`,
      );
    }
    const n = variables.length;
    const compiled = exprs.map((e) => Symbolic.compile(e));
    const evalF = (point: number[]): number[] => {
      const env: Record<string, number> = {};
      variables.forEach((v, i) => {
        env[v] = point[i] as number;
      });
      return compiled.map((f) => f(env));
    };

    let x = initialGuess ? [...initialGuess] : new Array(n).fill(1);
    const h = 1e-6;
    const maxIterations = 100;
    const tolerance = 1e-10;

    for (let iter = 0; iter < maxIterations; iter++) {
      const fx = evalF(x);
      if (!fx.every(Number.isFinite)) {
        throw new SystemDidNotConvergeError("solveSystemNumeric: evaluation produced a non-finite value.");
      }
      const residualNorm = Math.sqrt(fx.reduce((sum, v) => sum + v * v, 0));
      if (residualNorm < tolerance) {
        const result: Record<string, number> = {};
        variables.forEach((name, i) => {
          result[name] = x[i] as number;
        });
        return result;
      }

      const jacobian: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
      for (let col = 0; col < n; col++) {
        const perturbed = [...x];
        perturbed[col] = (perturbed[col] as number) + h;
        const fPerturbed = evalF(perturbed);
        for (let row = 0; row < n; row++) {
          (jacobian[row] as number[])[col] = ((fPerturbed[row] as number) - (fx[row] as number)) / h;
        }
      }

      const rhs = fx.map((v) => -v);
      let delta: Vector<number>;
      let singular = false;
      try {
        delta = MatrixMath.solve(jacobian, rhs);
      } catch (error) {
        if (!(error instanceof SingularMatrixError)) throw error;
        singular = true;
        delta = solveZeroingFree(jacobian, rhs);
      }

      let stepScale = 1;
      let accepted = false;
      for (let backtrack = 0; backtrack < 20 && !accepted; backtrack++) {
        const candidate = x.map((xi, i) => xi + stepScale * (delta[i] as number));
        const fCandidate = evalF(candidate);
        if (fCandidate.every(Number.isFinite)) {
          const candidateNorm = Math.sqrt(fCandidate.reduce((sum, v) => sum + v * v, 0));
          if (candidateNorm < residualNorm) {
            x = candidate;
            accepted = true;
            break;
          }
        }
        stepScale /= 2;
      }
      if (!accepted) {
        throw new SystemDidNotConvergeError(
          `solveSystemNumeric: no damped step improved the residual from the current iterate${singular ? ", where the Jacobian is singular" : ""}.`,
        );
      }
    }
    throw new SystemDidNotConvergeError(
      `solveSystemNumeric: did not converge within ${maxIterations} iterations from the given initial guess.`,
    );
  }

  /**
   * Numerically spot-checks that `candidate` is (approximately) a root of
   * `equation` (the same "implicitly equals zero" convention `solve` uses):
   * substitutes `candidate` for `variable` and checks the result is near
   * zero. A lightweight reviewer/verification pass over a CAS result, not a
   * proof of exactness -- catches an outright wrong candidate (e.g. from a
   * heuristic search or a downstream bug) before it's presented, using the
   * same probe-and-compare technique this codebase's own test suite already
   * relies on for anything heuristic.
   */
  static verifySolution(
    equation: Expr | string,
    variable: string,
    candidate: number,
    env: Record<string, number> = {},
    tolerance = 1e-6,
  ): boolean {
    const value = Symbolic.evaluate(equation, { ...env, [variable]: candidate });
    return Number.isFinite(value) && Math.abs(value) < tolerance;
  }

  /**
   * The `solveSystem`/`solveSystemNumeric` analog of {@link verifySolution}:
   * substitutes `solution` into every equation and requires all of them to
   * land near zero.
   */
  static verifySystemSolution(
    equations: (Expr | string)[],
    solution: Record<string, number>,
    tolerance = 1e-6,
  ): boolean {
    return equations.every((eq) => {
      const value = Symbolic.evaluate(eq, solution);
      return Number.isFinite(value) && Math.abs(value) < tolerance;
    });
  }

  /**
   * Sum `expr` over integer values of `variable` from `from` to `to`
   * (inclusive); `to` may be `Infinity` for an infinite series. A finite
   * range is a plain partial sum. An infinite range first tries to recognize
   * `expr` as a geometric series (`c·r^(a·variable+b)`, closed form
   * `c·r^(a·from+b)/(1-r^a)`), falling back to numeric partial summation with
   * a convergence/divergence check otherwise.
   *
   * `variable` defaults to `"n"` (not `"x"`), matching conventional
   * summation-index notation.
   *
   * NON-GOALS: no general convergence-radius/ratio-test analysis beyond a
   * simple term-growth divergence heuristic; no summation acceleration
   * (Euler transform etc.) for slowly-converging or conditionally-convergent
   * alternating series; closed-form recognition covers geometric series
   * only, not arbitrary known series (no telescoping, no p-series/zeta
   * recognition).
   *
   * If the term-magnitude stopping rule alone can't confirm convergence
   * within the term budget (e.g. `Σ 1/n^2`, a slowly-decaying polynomial
   * tail the per-term check isn't a valid proxy for), a second pass tries
   * an integral-test tail bound instead of immediately declaring divergence:
   * see {@link estimateConvergentTail}'s own doc comment for how. This
   * recovers the correct value for a genuinely convergent slow-decay
   * series without weakening the divergence check for a genuinely
   * divergent one (e.g. `Σ 1/n`) -- the tail estimator itself confirms
   * whether the integral is actually shrinking before trusting it.
   *
   * @throws {SeriesDivergesError} if the numeric fallback (including the
   *   integral-test tail estimate) still can't confirm convergence within
   *   its budget, or detects the terms growing.
   */
  static sumSeries(
    expr: Expr | string,
    from: number,
    to: number,
    variable = "n",
    env: Record<string, number> = {},
  ): number {
    const e = typeof expr === "string" ? Symbolic.parse(expr) : expr;
    if (Number.isFinite(to)) {
      if (from > to) return 0; // empty sum
      const f = compileCounted(e);
      let total = 0;
      for (let k = from; k <= to; k++) total += f({ ...env, [variable]: k });
      return total;
    }
    const closedForm = tryGeometricSeriesClosedForm(e, variable, from, env);
    if (closedForm !== null) return closedForm;
    return sumSeriesNumeric(e, variable, from, env);
  }

  /**
   * Factor a polynomial in `variable`: extracts a common numeric GCD and
   * common power of `variable`, then repeatedly pulls out rational linear
   * factors `(variable - r)` via the rational root theorem, falling back to
   * the quadratic formula for a final degree-2 remainder. Any remaining
   * factor @johnhenry/math can't reduce further (e.g. an irreducible cubic) is
   * left as-is. Returns `expr` unchanged (simplified) if it isn't a
   * polynomial in `variable`.
   *
   * With `{ exact: true }` the work is done over the rationals, with no float
   * and no tolerance: `x^2 - 1/4` is `(x - 1/2)*(x + 1/2)`, by default
   * `(x - 0.5)*(x + 0.5)`. Every rational root is found, however large its
   * numerator and denominator; a factor with none (`x^2 - 2`) is left with
   * coprime integer coefficients. The degree limit is the same, 6. A decimal is read as
   * the fraction it is written as when its denominator is at most 10,000
   * (`0.25` is `1/4`). An expression with any other constant (`pi`,
   * `sqrt(2)`), with another variable, or whose factors need an integer
   * beyond `Number.MAX_SAFE_INTEGER`, is returned simplified, not factored.
   */
  static factor(expr: Expr | string, variable = "x", options?: SimplifyOptions): Expr {
    const e = typeof expr === "string" ? Symbolic.parse(expr) : expr;
    if (options?.exact === true) return factorExact(e, variable);
    const simplified = simplifyCore(e);
    const coeffs = polynomialCoeffs(simplified, variable, 6);
    if (!coeffs) return simplified;
    return factorPolynomial(coeffs, variable);
  }

  /**
   * Numeric limit of `expr` as `variable` approaches `point`. Falls back to
   * L'Hopital's rule (repeated symbolic differentiation of numerator and
   * denominator) whenever direct evaluation of a `div` node hits a `0/0` or
   * `∞/∞` indeterminate form.
   */
  static limit(expr: Expr | string, variable = "x", point = 0, direction: "left" | "right" | "both" = "both"): number {
    const e = typeof expr === "string" ? Symbolic.parse(expr) : expr;
    return limitAt(e, variable, point, direction, 0);
  }
}

// -- differentiation --------------------------------------------------------

/** One rule application recorded by {@link Symbolic.differentiateSteps}. */
export interface DifferentiationStep {
  /** Human-readable name of the differentiation rule applied, e.g. "Product Rule". */
  rule: string;
  /** The subexpression this rule was applied to. */
  input: Expr;
  /** The (unsimplified) derivative of `input` produced by this rule. */
  output: Expr;
}

function diffTraced(e: Expr, x: string, steps: DifferentiationStep[]): Expr {
  let rule: string;
  let result: Expr;
  switch (e.type) {
    case "const":
      rule = "Constant Rule";
      result = num(0);
      break;
    case "var":
      rule = e.name === x ? "Variable Rule" : "Constant Rule";
      result = num(e.name === x ? 1 : 0);
      break;
    case "add":
      rule = "Sum Rule";
      result = add(diffTraced(e.left, x, steps), diffTraced(e.right, x, steps));
      break;
    case "sub":
      rule = "Difference Rule";
      result = sub(diffTraced(e.left, x, steps), diffTraced(e.right, x, steps));
      break;
    case "mul":
      rule = "Product Rule";
      result = add(mul(diffTraced(e.left, x, steps), e.right), mul(e.left, diffTraced(e.right, x, steps)));
      break;
    case "div":
      rule = "Quotient Rule";
      result = div(
        sub(mul(diffTraced(e.left, x, steps), e.right), mul(e.left, diffTraced(e.right, x, steps))),
        pow(e.right, num(2)),
      );
      break;
    case "neg":
      rule = "Negation Rule";
      result = neg(diffTraced(e.arg, x, steps));
      break;
    case "pow":
      if (e.exp.type === "const") {
        rule = "Power Rule";
        result = mul(mul(e.exp, pow(e.base, num(e.exp.value - 1))), diffTraced(e.base, x, steps));
      } else {
        rule = "Generalized Power Rule";
        result = mul(
          e,
          add(
            mul(diffTraced(e.exp, x, steps), fn("ln", e.base)),
            mul(e.exp, div(diffTraced(e.base, x, steps), e.base)),
          ),
        );
      }
      break;
    case "func": {
      rule = `Chain Rule (${e.name})`;
      const u = e.arg;
      const du = diffTraced(u, x, steps);
      result = FUNC_DERIVATIVE_RULES[e.name](u, du);
      break;
    }
    case "call2": {
      rule = `Multivariable Chain Rule (${e.name})`;
      const l = e.left;
      const r = e.right;
      const dl = diffTraced(l, x, steps);
      const dr = diffTraced(r, x, steps);
      switch (e.name) {
        case "atan2":
          result = div(sub(mul(r, dl), mul(l, dr)), add(pow(l, num(2)), pow(r, num(2))));
          break;
        case "hypot":
          result = div(add(mul(l, dl), mul(r, dr)), call2("hypot", l, r));
          break;
        case "min":
          result = sub(div(add(dl, dr), num(2)), mul(fn("sign", sub(l, r)), div(sub(dl, dr), num(2))));
          break;
        case "max":
          result = add(div(add(dl, dr), num(2)), mul(fn("sign", sub(l, r)), div(sub(dl, dr), num(2))));
          break;
        case "gcd":
        case "lcm":
          result = num(0);
          break;
      }
      break;
    }
    case "cmp":
      rule = "Comparison Rule (locally constant)";
      result = num(0);
      break;
    case "piecewise":
      rule = "Piecewise Rule (branch-wise)";
      result = piecewise(
        e.branches.map((br) => ({ cond: br.cond, expr: diffTraced(br.expr, x, steps) })),
        diffTraced(e.otherwise, x, steps),
      );
      break;
    case "sum":
      // Mechanical by linearity: differentiate the body, keep the bound
      // variable/bounds unchanged. NON-GOAL: a differentiation variable
      // that happens to share a name with e.variable (a bound-variable
      // shadowing collision) isn't specially detected -- same class of
      // edge case as any other variable shadowing in this file.
      rule = "Sum Rule (Σ, term-wise by linearity)";
      result = sumExpr(e.variable, e.from, e.to, diffTraced(e.body, x, steps));
      break;
    case "product":
      // Logarithmic-derivative identity: ln(P) = sum(i,from,to, ln(body)),
      // so d(ln P)/dx = sum(i,from,to, dbody/dx / body), and
      // dP/dx = P * d(ln P)/dx. Well-defined whenever no body value is
      // zero over the range -- a legitimate restriction of the technique
      // itself (division by zero otherwise), not special-cased here, same
      // as every other division in this file.
      rule = "Product Rule (Π, via the logarithmic-derivative identity: d(ln P)/dx = Σ (dbody/dx)/body)";
      result = mul(
        productExpr(e.variable, e.from, e.to, e.body),
        sumExpr(e.variable, e.from, e.to, div(diffTraced(e.body, x, steps), e.body)),
      );
      break;
  }
  steps.push({ rule, input: e, output: result });
  return result;
}

function diff(e: Expr, x: string): Expr {
  tick();
  switch (e.type) {
    case "const":
      return num(0);
    case "var":
      return num(e.name === x ? 1 : 0);
    case "add":
      return add(diff(e.left, x), diff(e.right, x));
    case "sub":
      return sub(diff(e.left, x), diff(e.right, x));
    case "mul":
      return add(mul(diff(e.left, x), e.right), mul(e.left, diff(e.right, x)));
    case "div":
      return div(sub(mul(diff(e.left, x), e.right), mul(e.left, diff(e.right, x))), pow(e.right, num(2)));
    case "neg":
      return neg(diff(e.arg, x));
    case "pow": {
      // constant exponent: c·u^(c-1)·u'
      if (e.exp.type === "const") {
        return mul(mul(e.exp, pow(e.base, num(e.exp.value - 1))), diff(e.base, x));
      }
      // general: u^v·(v'·ln u + v·u'/u)
      return mul(e, add(mul(diff(e.exp, x), fn("ln", e.base)), mul(e.exp, div(diff(e.base, x), e.base))));
    }
    case "func": {
      const u = e.arg;
      const du = diff(u, x);
      return FUNC_DERIVATIVE_RULES[e.name](u, du);
    }
    case "call2": {
      const l = e.left;
      const r = e.right;
      const dl = diff(l, x);
      const dr = diff(r, x);
      const binaryName = e.name;
      switch (binaryName) {
        case "atan2":
          return div(sub(mul(r, dl), mul(l, dr)), add(pow(l, num(2)), pow(r, num(2))));
        case "hypot":
          return div(add(mul(l, dl), mul(r, dr)), call2("hypot", l, r));
        case "min":
          return sub(div(add(dl, dr), num(2)), mul(fn("sign", sub(l, r)), div(sub(dl, dr), num(2))));
        case "max":
          return add(div(add(dl, dr), num(2)), mul(fn("sign", sub(l, r)), div(sub(dl, dr), num(2))));
        case "gcd":
        case "lcm":
          return num(0);
      }
      throw new Error(`Unhandled binary function: ${binaryName}`);
    }
    case "cmp":
      return num(0);
    case "piecewise":
      return piecewise(
        e.branches.map((br) => ({ cond: br.cond, expr: diff(br.expr, x) })),
        diff(e.otherwise, x),
      );
    case "sum":
      return sumExpr(e.variable, e.from, e.to, diff(e.body, x));
    case "product":
      return mul(
        productExpr(e.variable, e.from, e.to, e.body),
        sumExpr(e.variable, e.from, e.to, div(diff(e.body, x), e.body)),
      );
  }
}

// -- constant coefficients ----------------------------------------------------
/**
 * A constant during simplification. By default always a `number`, and `coeff*` below are plain float
 * arithmetic. In exact mode integers and `integer/integer` are `Rational`s and only decimals, `pi` and `e`
 * are `number`s; an operation mixing the two gives a `number`.
 */
type Coeff = number | Rational;

/** Thrown when an exact result has no `Expr` form because an integer in it is not a safe integer. */
class UnrepresentableError extends Error {}

const coeffNumber = (c: Coeff): number => (typeof c === "number" ? c : c.toNumber());
const coeffIsZero = (c: Coeff): boolean => (typeof c === "number" ? c === 0 : c.isZero());
const coeffNeg = (c: Coeff): Coeff => (typeof c === "number" ? -c : c.negate());

function coeffAdd(a: Coeff, b: Coeff): Coeff {
  return typeof a === "number" || typeof b === "number" ? coeffNumber(a) + coeffNumber(b) : a.add(b);
}

function coeffMul(a: Coeff, b: Coeff): Coeff {
  return typeof a === "number" || typeof b === "number" ? coeffNumber(a) * coeffNumber(b) : a.multiply(b);
}

/** `b` must be nonzero. */
function coeffDiv(a: Coeff, b: Coeff): Coeff {
  return typeof a === "number" || typeof b === "number" ? coeffNumber(a) / coeffNumber(b) : a.divide(b);
}

/** The constant `e` stands for, or null: a `const` node, or in exact mode also `integer/integer`. */
function coeffOf(e: Expr, exact: boolean): Coeff | null {
  if (e.type === "const") return exact && Number.isSafeInteger(e.value) ? new Rational(e.value) : e.value;
  if (
    exact &&
    e.type === "div" &&
    e.left.type === "const" &&
    e.right.type === "const" &&
    e.right.value !== 0 &&
    Number.isSafeInteger(e.left.value) &&
    Number.isSafeInteger(e.right.value)
  ) {
    return new Rational(e.left.value, e.right.value);
  }
  return null;
}

function safeInteger(n: bigint): number {
  const value = Number(n);
  if (!Number.isSafeInteger(value)) throw new UnrepresentableError();
  return value;
}

function coeffExpr(c: Coeff): Expr {
  if (typeof c === "number") return num(c);
  const numerator = num(safeInteger(c.numerator));
  return c.denominator === 1n ? numerator : div(numerator, num(safeInteger(c.denominator)));
}

/** The largest exponent tried on a rational base; any larger power of anything but 0 and +-1 is unrepresentable. */
const MAX_EXACT_EXPONENT = 1024;

/** Exact folding of `l op r` for constant operands; null to leave the operation as it is. */
function foldExact(e: Expr, l: Coeff, r: Coeff): Coeff | null {
  switch (e.type) {
    case "add":
      return coeffAdd(l, r);
    case "sub":
      return coeffAdd(l, coeffNeg(r));
    case "mul":
      return coeffMul(l, r);
    case "div":
      return coeffIsZero(r) ? null : coeffDiv(l, r);
    case "pow": {
      if (typeof l === "number" || typeof r === "number") return coeffNumber(l) ** coeffNumber(r);
      if (r.denominator !== 1n) return null;
      if (l.abs().equals(Rational.One)) return l.sign > 0 || r.numerator % 2n === 0n ? Rational.One : l;
      if (r.abs().compare(new Rational(MAX_EXACT_EXPONENT)) > 0) return null;
      return l.isZero() && r.sign < 0 ? null : l.pow(Number(r.numerator));
    }
    case "call2": {
      if (typeof l === "number" || typeof r === "number") {
        return BINARY_FUNC_IMPLS[e.name](coeffNumber(l), coeffNumber(r));
      }
      if (e.name === "min") return l.compare(r) <= 0 ? l : r;
      if (e.name === "max") return l.compare(r) >= 0 ? l : r;
      if ((e.name === "gcd" || e.name === "lcm") && l.denominator === 1n && r.denominator === 1n) {
        const value = BINARY_FUNC_IMPLS[e.name](Number(l.numerator), Number(r.numerator));
        return Number.isSafeInteger(value) ? new Rational(value) : null;
      }
      return null;
    }
    case "cmp": {
      const order =
        typeof l === "number" || typeof r === "number"
          ? [coeffNumber(l), coeffNumber(r)]
          : [l.compare(r), 0]; /* compare, not subtract: two close fractions can have equal doubles */
      return new Rational(CMP_IMPLS[e.op](order[0], order[1]) ? 1 : 0);
    }
  }
  return null;
}

/** `e` with its operands `l` and `r` folded to one constant in exact mode, or null when they do not fold. */
function foldExactExpr(e: Expr, l: Expr, r: Expr): Expr | null {
  const a = coeffOf(l, true);
  const b = coeffOf(r, true);
  if (a === null || b === null) return null;
  const folded = foldExact(e, a, b);
  return folded === null ? null : orUnfolded(() => coeffExpr(folded), null);
}

/** `build()`, or `fallback` when its result is unrepresentable. */
function orUnfolded<T>(build: () => T, fallback: T): T {
  try {
    return build();
  } catch (err) {
    if (err instanceof UnrepresentableError) return fallback;
    throw err;
  }
}

// -- simplification ---------------------------------------------------------
/** Constant folding and like-term collection to a fixed point -- no expansion or cancellation. */
function simplifyCore(expr: Expr | string, exact = false): Expr {
  let e = typeof expr === "string" ? Symbolic.parse(expr) : expr;
  for (let i = 0; i < 30; i++) {
    const once = simplifyOnce(e, exact);
    const next = collectOnce(once, exact);
    if (equal(next, e)) return next;
    e = next;
  }
  return e;
}

function simplifyOnce(e: Expr, exact: boolean): Expr {
  tick();
  if (e.type === "const" || e.type === "var") return e;
  if (e.type === "neg") {
    const a = simplifyOnce(e.arg, exact);
    if (a.type === "const") return num(-a.value);
    if (a.type === "neg") return a.arg;
    const c = coeffOf(a, exact);
    if (c !== null) return coeffExpr(coeffNeg(c));
    return neg(a);
  }
  if (e.type === "func") return fn(e.name, simplifyOnce(e.arg, exact));
  if (e.type === "call2") {
    const l = simplifyOnce(e.left, exact);
    const r = simplifyOnce(e.right, exact);
    if (exact) return foldExactExpr(e, l, r) ?? call2(e.name, l, r);
    if (l.type === "const" && r.type === "const") return num(BINARY_FUNC_IMPLS[e.name](l.value, r.value));
    return call2(e.name, l, r);
  }
  if (e.type === "pow") {
    const b = simplifyOnce(e.base, exact);
    const p = simplifyOnce(e.exp, exact);
    if (isConst(p, 0)) return num(1);
    if (isConst(p, 1)) return b;
    if (exact && isConst(b, 0) && coeffNumber(coeffOf(p, exact) ?? 0) < 0) return pow(b, p); // 1/0, not 0
    if (isConst(b, 0)) return num(0);
    if (isConst(b, 1)) return num(1);
    if (exact) return foldExactExpr(e, b, p) ?? pow(b, p);
    if (b.type === "const" && p.type === "const") return num(b.value ** p.value);
    return pow(b, p);
  }
  // Early returns (not switch cases below) for "cmp"/"piecewise" -- the
  // generic `(e as {left:Expr}).left` extraction a few lines down silently
  // no-ops for "cmp" (falls through to `return e`, discarding the simplified
  // children) and would crash at runtime for "piecewise" (no `.left` at
  // all), since neither is caught by the trailing `switch (e.type)` either.
  if (e.type === "cmp") {
    const l = simplifyOnce(e.left, exact);
    const r = simplifyOnce(e.right, exact);
    if (exact) return foldExactExpr(e, l, r) ?? cmp(e.op, l, r);
    if (l.type === "const" && r.type === "const") return num(CMP_IMPLS[e.op](l.value, r.value) ? 1 : 0);
    return cmp(e.op, l, r);
  }
  if (e.type === "piecewise") {
    return piecewise(
      e.branches.map((br) => ({ cond: simplifyOnce(br.cond, exact), expr: simplifyOnce(br.expr, exact) })),
      simplifyOnce(e.otherwise, exact),
    );
  }
  if (e.type === "sum")
    return sumExpr(e.variable, simplifyOnce(e.from, exact), simplifyOnce(e.to, exact), simplifyOnce(e.body, exact));
  if (e.type === "product") {
    return productExpr(e.variable, simplifyOnce(e.from, exact), simplifyOnce(e.to, exact), simplifyOnce(e.body, exact));
  }
  const l = simplifyOnce((e as { left: Expr }).left, exact);
  const r = simplifyOnce((e as { right: Expr }).right, exact);
  if (exact) {
    const folded = foldExactExpr(e, l, r);
    if (folded) return folded;
  } else if (l.type === "const" && r.type === "const") {
    if (e.type === "add") return num(l.value + r.value);
    if (e.type === "sub") return num(l.value - r.value);
    if (e.type === "mul") return num(l.value * r.value);
    if (e.type === "div" && r.value !== 0) return num(l.value / r.value);
  }
  switch (e.type) {
    case "add":
      if (isConst(l, 0)) return r;
      if (isConst(r, 0)) return l;
      return add(l, r);
    case "sub":
      if (isConst(r, 0)) return l;
      if (isConst(l, 0)) return neg(r);
      if (equal(l, r)) return num(0);
      return sub(l, r);
    case "mul":
      if (isConst(l, 0) || isConst(r, 0)) return num(0);
      if (isConst(l, 1)) return r;
      if (isConst(r, 1)) return l;
      return mul(l, r);
    case "div":
      // Check the denominator for zero BEFORE the numerator-zero shortcut
      // below -- 0/0 is indeterminate and must NOT collapse to 0 just
      // because the numerator happens to be zero too (issue #73).
      if (isConst(r, 0)) return div(l, r);
      if (isConst(l, 0)) return num(0);
      if (isConst(r, 1)) return l;
      return div(l, r);
  }
  return e;
}

function equal(a: Expr, b: Expr): boolean {
  tick();
  if (a.type !== b.type) return false;
  switch (a.type) {
    case "const":
      return a.value === (b as typeof a).value;
    case "var":
      return a.name === (b as typeof a).name;
    case "neg":
      return equal(a.arg, (b as typeof a).arg);
    case "func":
      return a.name === (b as typeof a).name && equal(a.arg, (b as typeof a).arg);
    case "call2":
      return (
        a.name === (b as typeof a).name && equal(a.left, (b as typeof a).left) && equal(a.right, (b as typeof a).right)
      );
    case "pow":
      return equal(a.base, (b as typeof a).base) && equal(a.exp, (b as typeof a).exp);
    case "cmp": {
      const bb = b as typeof a;
      return a.op === bb.op && equal(a.left, bb.left) && equal(a.right, bb.right);
    }
    case "piecewise": {
      const bb = b as typeof a;
      return (
        a.branches.length === bb.branches.length &&
        a.branches.every((br, i) => equal(br.cond, bb.branches[i].cond) && equal(br.expr, bb.branches[i].expr)) &&
        equal(a.otherwise, bb.otherwise)
      );
    }
    case "sum":
    case "product": {
      const bb = b as typeof a;
      return a.variable === bb.variable && equal(a.from, bb.from) && equal(a.to, bb.to) && equal(a.body, bb.body);
    }
    default:
      return equal(a.left, (b as typeof a).left) && equal(a.right, (b as typeof a).right);
  }
}

// -- substitution -------------------------------------------------------------
function subst(e: Expr, name: string, r: Expr): Expr {
  switch (e.type) {
    case "const":
      return e;
    case "var":
      return e.name === name ? r : e;
    case "neg":
      return neg(subst(e.arg, name, r));
    case "func":
      return fn(e.name, subst(e.arg, name, r));
    case "call2":
      return call2(e.name, subst(e.left, name, r), subst(e.right, name, r));
    case "pow":
      return pow(subst(e.base, name, r), subst(e.exp, name, r));
    case "add":
      return add(subst(e.left, name, r), subst(e.right, name, r));
    case "sub":
      return sub(subst(e.left, name, r), subst(e.right, name, r));
    case "mul":
      return mul(subst(e.left, name, r), subst(e.right, name, r));
    case "div":
      return div(subst(e.left, name, r), subst(e.right, name, r));
    case "cmp":
      return cmp(e.op, subst(e.left, name, r), subst(e.right, name, r));
    case "piecewise":
      return piecewise(
        e.branches.map((br) => ({ cond: subst(br.cond, name, r), expr: subst(br.expr, name, r) })),
        subst(e.otherwise, name, r),
      );
    case "sum":
    case "product": {
      // Capture-avoidance: e.variable is bound within e.body, so a
      // substitution targeting that same name must not reach inside it --
      // only from/to (and body, when name differs from the bound variable)
      // are substituted.
      const from = subst(e.from, name, r);
      const to = subst(e.to, name, r);
      const body = e.variable === name ? e.body : subst(e.body, name, r);
      return e.type === "sum" ? sumExpr(e.variable, from, to, body) : productExpr(e.variable, from, to, body);
    }
  }
}

/**
 * `body` with every parameter in `args` replaced at once (so `f(b, a)` can swap two names). An index of a `sum` or
 * `product` in `body` hides a parameter of the same name, and is renamed when an argument put under it has a free
 * variable of its name.
 */
function substituteArguments(body: Expr, args: ReadonlyMap<string, Expr>): Expr {
  const go = (e: Expr): Expr => substituteArguments(e, args);
  switch (body.type) {
    case "const":
      return body;
    case "var":
      return args.get(body.name) ?? body;
    case "neg":
    case "func":
      return { ...body, arg: go(body.arg) };
    case "pow":
      return pow(go(body.base), go(body.exp));
    case "piecewise":
      return piecewise(
        body.branches.map((br) => ({ cond: go(br.cond), expr: go(br.expr) })),
        go(body.otherwise),
      );
    case "sum":
    case "product": {
      const bodyVariables = collectFreeVars(body.body);
      const inner = new Map([...args].filter(([name]) => name !== body.variable && bodyVariables.has(name)));
      const inserted = new Set<string>();
      for (const arg of inner.values()) collectFreeVars(arg, inserted);
      let variable = body.variable;
      if (inserted.has(variable)) {
        const stem = variable.replace(/_.*$/, "") || "i"; // `i_1`, a name implicit multiplication can read too
        for (let n = 1; inserted.has(variable) || bodyVariables.has(variable); n++) variable = `${stem}_${n}`;
        inner.set(body.variable, v(variable));
      }
      return { ...body, variable, from: go(body.from), to: go(body.to), body: substituteArguments(body.body, inner) };
    }
    default:
      return { ...body, left: go(body.left), right: go(body.right) };
  }
}

// -- expansion ----------------------------------------------------------------
const MAX_EXPAND_POWER = 8;
/** From this number of products on, the like terms of both factors are collected before they are multiplied. */
const COLLECT_FIRST = 10_000;

function expandOnce(e: Expr, exact: boolean): Expr {
  switch (e.type) {
    case "const":
    case "var":
      return e;
    case "neg":
      return neg(expandOnce(e.arg, exact));
    case "func":
      return fn(e.name, expandOnce(e.arg, exact));
    case "call2":
      return call2(e.name, expandOnce(e.left, exact), expandOnce(e.right, exact));
    case "add":
      return add(expandOnce(e.left, exact), expandOnce(e.right, exact));
    case "sub":
      return sub(expandOnce(e.left, exact), expandOnce(e.right, exact));
    case "div": {
      const l = expandOnce(e.left, exact);
      const r = expandOnce(e.right, exact);
      return exact && r.type === "const" && r.value !== 0 ? distributeDivision(l, r) : div(l, r);
    }
    case "pow": {
      const base = expandOnce(e.base, exact);
      if (
        e.exp.type === "const" &&
        Number.isInteger(e.exp.value) &&
        e.exp.value >= 2 &&
        e.exp.value <= MAX_EXPAND_POWER &&
        (base.type === "add" || base.type === "sub")
      ) {
        let result: Expr = base;
        for (let i = 1; i < e.exp.value; i++) result = multiplyOut(result, base, exact);
        return result;
      }
      return pow(base, expandOnce(e.exp, exact));
    }
    case "mul":
      return multiplyOut(expandOnce(e.left, exact), expandOnce(e.right, exact), exact);
    case "cmp":
      return cmp(e.op, expandOnce(e.left, exact), expandOnce(e.right, exact));
    case "piecewise":
      return piecewise(
        e.branches.map((br) => ({ cond: expandOnce(br.cond, exact), expr: expandOnce(br.expr, exact) })),
        expandOnce(e.otherwise, exact),
      );
    case "sum":
      return sumExpr(e.variable, expandOnce(e.from, exact), expandOnce(e.to, exact), expandOnce(e.body, exact));
    case "product":
      return productExpr(e.variable, expandOnce(e.from, exact), expandOnce(e.to, exact), expandOnce(e.body, exact));
  }
}

/** `sum / divisor` term by term. Exact mode writes the coefficient 3/2 as `3*(x + 1)/2`, so it has to reach inside a `div`. */
function distributeDivision(sum: Expr, divisor: Expr): Expr {
  if (sum.type !== "add" && sum.type !== "sub") return div(sum, divisor);
  return { ...sum, left: distributeDivision(sum.left, divisor), right: distributeDivision(sum.right, divisor) };
}

/** The number of terms that {@link distribute} finds in `e`. */
function sumLength(e: Expr): number {
  tick();
  return e.type === "add" || e.type === "sub" ? sumLength(e.left) + sumLength(e.right) : 1;
}

/**
 * {@link distribute}, for factors that may be long. Without collecting in between, `(((3+x+y^2)^3)^2)^3` would be a sum
 * of 3^18 products, although only 190 of them differ (issue #228).
 */
function multiplyOut(l: Expr, r: Expr, exact: boolean): Expr {
  if (sumLength(l) * sumLength(r) < COLLECT_FIRST) return distribute(l, r);
  return distribute(simplifyCore(l, exact), simplifyCore(r, exact)); // it also folds constants such as the 2^2 in x/2^2
}

/** Distribute a product over any top-level +/- structure on either side. */
function distribute(l: Expr, r: Expr): Expr {
  tick();
  if (l.type === "add") return add(distribute(l.left, r), distribute(l.right, r));
  if (l.type === "sub") return sub(distribute(l.left, r), distribute(l.right, r));
  if (r.type === "add") return add(distribute(l, r.left), distribute(l, r.right));
  if (r.type === "sub") return sub(distribute(l, r.left), distribute(l, r.right));
  return mul(l, r);
}

// -- like-term collection -----------------------------------------------------
// Recognizes commutative/associative equivalence that raw tree-structural
// `equal()` misses — e.g. `x + x` -> `2*x`, `a*b + b*a` -> `2*a*b`,
// `x*x*x` -> `x^3` — by flattening a subtree into a canonical sum-of-monomials
// form, grouping monomials with matching (sorted) factor signatures, and
// rebuilding. Recurses into every sub-position, so nested sums (inside a
// `func` arg, a `mul` factor, etc.) get collected too.

interface Factor {
  base: Expr;
  exp: Coeff;
}
interface Term {
  coeff: Coeff;
  factors: Factor[];
}

/**
 * What {@link collectLikeTerms} gave for each node of the expression that is collected, and those results themselves,
 * which stay as they are. A node can be reached twice: `div` collects its numerator and then takes the result apart, and
 * in exact mode the operands of a sum or product are collected on their own when its constants have no exact form
 * together. Without this, each level of nesting would double the work (issues #218 and #222).
 */
let collected: Map<Expr, Expr> | null = null;

function collectOnce(e: Expr, exact: boolean): Expr {
  collected = new Map();
  try {
    return collectLikeTerms(e, exact);
  } finally {
    collected = null;
  }
}

function collectLikeTerms(e: Expr, exact: boolean): Expr {
  tick();
  const known = collected?.get(e);
  if (known) return known;
  const result = collectNode(e, exact);
  collected?.set(e, result);
  if (!collected?.has(result)) collected?.set(result, result);
  return result;
}

function collectNode(e: Expr, exact: boolean): Expr {
  switch (e.type) {
    case "const":
    case "var":
      return e;
    case "func":
      return fn(e.name, collectLikeTerms(e.arg, exact));
    case "call2":
      return call2(e.name, collectLikeTerms(e.left, exact), collectLikeTerms(e.right, exact));
    case "div": {
      const l = collectLikeTerms(e.left, exact);
      const r = collectLikeTerms(e.right, exact);
      // A monomial numerator over a nonzero-constant denominator goes
      // through the same coefficient-extraction path as a mul chain (see
      // flattenMonomial's div rule), so `(2*x^2)/2` folds to `x^2`. A
      // sum-shaped numerator stays a plain div -- distributing a constant
      // across a sum is expand's job, not simplify's. `rebuildAdditive`'s
      // reciprocal rendering keeps the no-op cases (e.g. `x^2/2`)
      // rendering back as the identical division they started as.
      const divisor = coeffOf(r, exact);
      if (divisor !== null && !coeffIsZero(divisor) && l.type !== "add" && l.type !== "sub") {
        return orUnfolded(() => rebuildAdditive(groupTerms([flattenMonomial(div(l, r), exact)])), div(l, r));
      }
      return div(l, r);
    }
    case "pow":
      return pow(collectLikeTerms(e.base, exact), collectLikeTerms(e.exp, exact));
    case "neg":
    case "add":
    case "sub":
    case "mul": {
      const build = (): Expr => {
        const terms: Term[] = [];
        flattenAdditive(e, 1, terms, exact);
        return rebuildAdditive(groupTerms(terms));
      };
      const folded = exact ? orUnfolded(build, null) : build();
      if (folded !== null) return folded;
      if (e.type === "neg") return neg(collectLikeTerms(e.arg, exact));
      return { ...e, left: collectLikeTerms(e.left, exact), right: collectLikeTerms(e.right, exact) };
    }
    case "cmp":
      return cmp(e.op, collectLikeTerms(e.left, exact), collectLikeTerms(e.right, exact));
    case "piecewise":
      return piecewise(
        e.branches.map((br) => ({ cond: collectLikeTerms(br.cond, exact), expr: collectLikeTerms(br.expr, exact) })),
        collectLikeTerms(e.otherwise, exact),
      );
    case "sum":
      return sumExpr(
        e.variable,
        collectLikeTerms(e.from, exact),
        collectLikeTerms(e.to, exact),
        collectLikeTerms(e.body, exact),
      );
    case "product":
      return productExpr(
        e.variable,
        collectLikeTerms(e.from, exact),
        collectLikeTerms(e.to, exact),
        collectLikeTerms(e.body, exact),
      );
  }
}

function flattenAdditive(e: Expr, sign: 1 | -1, out: Term[], exact: boolean): void {
  tick();
  if (e.type === "add") {
    flattenAdditive(e.left, sign, out, exact);
    flattenAdditive(e.right, sign, out, exact);
    return;
  }
  if (e.type === "sub") {
    flattenAdditive(e.left, sign, out, exact);
    flattenAdditive(e.right, sign === 1 ? -1 : 1, out, exact);
    return;
  }
  if (e.type === "neg") {
    flattenAdditive(e.arg, sign === 1 ? -1 : 1, out, exact);
    return;
  }
  const term = flattenMonomial(e, exact);
  out.push({ coeff: sign === 1 ? term.coeff : coeffNeg(term.coeff), factors: term.factors });
}

function flattenMonomial(e: Expr, exact: boolean): Term {
  tick();
  const constant = coeffOf(e, exact);
  if (constant !== null) return { coeff: constant, factors: [] };
  if (e.type === "neg") {
    const inner = flattenMonomial(e.arg, exact);
    return { coeff: coeffNeg(inner.coeff), factors: inner.factors };
  }
  if (e.type === "mul") {
    const l = flattenMonomial(e.left, exact);
    const r = flattenMonomial(e.right, exact);
    const coeff = coeffMul(l.coeff, r.coeff);
    if (coeffLost("*", coeff, l.coeff, r.coeff))
      return atomTerm(mul(rebuildAdditive([l]), rebuildAdditive([r])), exact);
    return mergeFactors(coeff, [...l.factors, ...r.factors]);
  }
  // A division by a nonzero constant is just a fractional coefficient --
  // extracting it here (rather than treating the whole div as an opaque
  // atom, the old behavior) is what lets the surrounding term's constants
  // cancel against it: `2*(x^2/2)` -> `x^2`, `(2*x^2)/2` -> `x^2`,
  // `x/2 + x/2` -> `x`. A div by a non-constant stays opaque below.
  const divisor = e.type === "div" ? coeffOf(e.right, exact) : null;
  if (e.type === "div" && divisor !== null && !coeffIsZero(divisor)) {
    const inner = flattenMonomial(e.left, exact);
    const coeff = coeffDiv(inner.coeff, divisor);
    if (coeffLost("/", coeff, inner.coeff, divisor)) return atomTerm(div(rebuildAdditive([inner]), e.right), exact);
    return { coeff, factors: inner.factors };
  }
  const one: Coeff = exact ? Rational.One : 1;
  // a power with a constant exponent contributes a single (base, exp) factor;
  // the base itself is collected so nested sums inside it are also handled.
  const exponent = e.type === "pow" ? coeffOf(e.exp, exact) : null;
  if (e.type === "pow" && exponent !== null) {
    return mergeFactors(one, [{ base: collectLikeTerms(e.base, exact), exp: exponent }]);
  }
  // opaque atom (var, func, div with a non-constant denominator, or pow with a non-constant exponent)
  return atomTerm(collectLikeTerms(e, exact), exact);
}

function atomTerm(base: Expr, exact: boolean): Term {
  const one: Coeff = exact ? Rational.One : 1;
  return { coeff: one, factors: [{ base, exp: one }] };
}

/** The smallest double with all 53 bits. Smaller ones have fewer the nearer they are to 0. */
const MIN_NORMAL = 2 ** -1022;

/**
 * Whether `a op b` (`*` or `/`) was too large or too small for a double. `1e200*(1e200*x)` is `1e100` at `x = 1e-300`,
 * so the two constants cannot become `Infinity`; such operands are not combined. Nor are those whose result keeps only
 * some of its digits: `(2/3)*(5e-324*x)` is not `5e-324*x`.
 */
function coeffLost(op: "*" | "/", result: Coeff, a: Coeff, b: Coeff): boolean {
  if (typeof result !== "number") return false;
  const x = coeffNumber(a);
  const y = coeffNumber(b);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (!Number.isFinite(result)) return true;
  if (Math.abs(result) >= MIN_NORMAL || x === 0 || y === 0) return false;
  if (result === 0) return true;
  // the same with one operand made larger has all its digits
  const scale = 2 ** 600;
  const full = op === "/" ? (x * scale) / y : Math.abs(x) < Math.abs(y) ? x * scale * y : y * scale * x;
  return full !== result * scale;
}

/** The same for `a + b`. Only a sum that is too large is wrong: those near 0 are exact. */
function sumLost(sum: Coeff, a: Coeff, b: Coeff): boolean {
  if (typeof sum !== "number" || Number.isFinite(sum)) return false;
  return Number.isFinite(coeffNumber(a)) && Number.isFinite(coeffNumber(b));
}

function mergeFactors(coeff: Coeff, factors: Factor[]): Term {
  const merged: Factor[] = [];
  for (const f of factors) {
    const existing = merged.find((m) => equal(m.base, f.base));
    const exp = existing && coeffAdd(existing.exp, f.exp);
    if (existing && exp !== undefined && !sumLost(exp, existing.exp, f.exp)) existing.exp = exp;
    else merged.push({ ...f });
  }
  return { coeff, factors: merged.filter((f) => !coeffIsZero(f.exp)) };
}

function groupTerms(terms: Term[]): Term[] {
  const groups = new Map<string, Term>();
  const order: Term[] = [];
  for (const t of terms) {
    const sorted = [...t.factors].sort((a, b) => render(a.base, 0).localeCompare(render(b.base, 0)));
    const key = sorted.map((f) => `${render(f.base, 0)}^${f.exp}`).join("*");
    const existing = groups.get(key);
    const coeff = existing && coeffAdd(existing.coeff, t.coeff);
    if (existing && coeff !== undefined && !sumLost(coeff, existing.coeff, t.coeff)) existing.coeff = coeff;
    else {
      const term = { coeff: t.coeff, factors: sorted };
      groups.set(key, term);
      order.push(term);
    }
  }
  return order.filter((t) => !coeffIsZero(t.coeff));
}

function buildMonomial(factors: Factor[]): Expr | null {
  let result: Expr | null = null;
  for (const f of factors) {
    const factorExpr = coeffNumber(f.exp) === 1 ? f.base : pow(f.base, coeffExpr(f.exp));
    result = result === null ? factorExpr : mul(result, factorExpr);
  }
  return result;
}

/** `c * monomial` for `c > 0`, with a fractional coefficient written as `p*m/q`; just `c` when `monomial` is null. */
function rationalMultiple(c: Rational, monomial: Expr | null): Expr {
  if (monomial === null) return coeffExpr(c);
  const scaled = c.numerator === 1n ? monomial : mul(num(safeInteger(c.numerator)), monomial);
  return c.denominator === 1n ? scaled : div(scaled, num(safeInteger(c.denominator)));
}

function rebuildAdditive(terms: Term[]): Expr {
  let result: Expr | null = null;
  for (const t of terms) {
    const monomial = buildMonomial(t.factors);
    const negative = coeffNumber(t.coeff) < 0;
    if (typeof t.coeff !== "number") {
      // A constant on its own keeps its sign (`-1/3` is `div(-1, 3)`, the form simplifyOnce folds to).
      const positivePart = rationalMultiple(t.coeff.abs(), monomial);
      if (result === null)
        result = monomial === null ? coeffExpr(t.coeff) : negative ? neg(positivePart) : positivePart;
      else result = negative ? sub(result, positivePart) : add(result, positivePart);
      continue;
    }
    const magnitude = Math.abs(t.coeff);
    // A fractional coefficient whose reciprocal is an integer renders as a
    // division (`x/2`, not `0.5*x`) -- this is what keeps expressions that
    // entered the flattener already division-shaped (`-(x/2)`, `x^2/2`)
    // rendering back out in their original, conventional form now that
    // flattenMonomial extracts constant denominators into the coefficient.
    const reciprocal = magnitude !== 0 ? 1 / magnitude : 0;
    const asDivision = magnitude < 1 && Math.abs(Math.round(reciprocal) - reciprocal) < 1e-12;
    const positivePart: Expr =
      monomial === null
        ? num(magnitude)
        : magnitude === 1
          ? monomial
          : asDivision
            ? div(monomial, num(Math.round(reciprocal)))
            : mul(num(magnitude), monomial);
    if (result === null) {
      result = t.coeff < 0 ? neg(positivePart) : positivePart;
    } else {
      result = t.coeff < 0 ? sub(result, positivePart) : add(result, positivePart);
    }
  }
  return result ?? num(0);
}

// -- integration (elementary) ----------------------------------------------
function integRules(e: Expr, x: string): Expr {
  tick();
  if (!containsVar(e, x)) return mul(e, v(x)); // ∫c dx = c·x
  switch (e.type) {
    case "var":
      return div(pow(v(x), num(2)), num(2));
    case "add":
      return add(integ(e.left, x), integ(e.right, x));
    case "sub":
      return sub(integ(e.left, x), integ(e.right, x));
    case "neg":
      return neg(integ(e.arg, x));
    case "mul": {
      // pull out a constant factor
      if (!containsVar(e.left, x)) return mul(e.left, integ(e.right, x));
      if (!containsVar(e.right, x)) return mul(e.right, integ(e.left, x));
      // integration by parts: ∫ x^n · f(a·x + b) dx, f ∈ {sin, cos, exp}
      for (const [poly, other] of [
        [e.left, e.right],
        [e.right, e.left],
      ] as const) {
        const n = xPowerDegree(poly, x);
        if (n !== null && other.type === "func" && isByPartsFunc(other.name) && linearCoeffs(other.arg, x)) {
          return ibpPolyTimesFunc(n, other, x);
        }
      }
      throw new NotIntegrableError();
    }
    case "div": {
      if (!containsVar(e.right, x)) return div(integ(e.left, x), e.right); // ∫ u/c
      // c/x -> c*ln|x|, any constant c (not just literally 1). abs() because
      // the integrand 1/x is perfectly real for x < 0 where a naked ln(x)
      // would evaluate to NaN -- the textbook antiderivative is ln|x| + C.
      // The same reasoning drives every abs() below: wrap exactly where the
      // integrand is real but the ln argument can go negative; leave rules
      // whose ln argument is nonnegative whenever the integrand itself is
      // defined (∫ln(u)du, tanh's ln(cosh), atan's ln(1+u^2)) unwrapped.
      if (!containsVar(e.left, x) && e.right.type === "var" && e.right.name === x) {
        return mul(e.left, fn("ln", fn("abs", v(x))));
      }
      // numerator constant wrt x — check rational/radical forms with an x^2 denominator
      if (!containsVar(e.left, x)) {
        const c = evalExpr(e.left, {});
        // ∫ c / (x^2 + k) dx = (c/√k)·atan(x/√k)   (k > 0, no linear term)
        const quad = quadraticCoeffs(e.right, x);
        if (quad && Math.abs(quad.a - 1) < 1e-9 && Math.abs(quad.b) < 1e-9 && quad.c > 0) {
          const s = Math.sqrt(quad.c);
          return mul(num(c / s), fn("atan", div(v(x), num(s))));
        }
        // ∫ c / √(k - x^2) dx = c·asin(x/√k)   (k > 0)
        if (e.right.type === "func" && e.right.name === "sqrt") {
          const under = quadraticCoeffs(e.right.arg, x);
          if (under && Math.abs(under.a + 1) < 1e-9 && Math.abs(under.b) < 1e-9 && under.c > 0) {
            const s = Math.sqrt(under.c);
            return mul(num(c), fn("asin", div(v(x), num(s))));
          }
        }
        // ∫ c / (a·x^2 + b·x + c0) dx, two distinct real roots (disc > 0):
        // partial fractions c/(a(x-r1)(x-r2)) = A/(x-r1) + B/(x-r2), giving
        // A·ln|x-r1| + B·ln|x-r2|. A = c/(a(r1-r2)), B = -A (re-derived and
        // numerically verified against d/dx of the result before trusting it).
        // abs() matters here even more than for c/x: evaluating anywhere
        // *between* the two roots makes exactly one factor negative, so a
        // naked ln silently returned NaN over that whole interval.
        const quad2 = quadraticCoeffs(e.right, x);
        // ∫ c / (b·x + c0) dx = (c/b)·ln|b·x + c0|. A linear denominator must not reach the
        // two-root formula below, which divides by the (zero) x^2 coefficient.
        if (quad2 && Math.abs(quad2.a) < 1e-9 && Math.abs(quad2.b) > 1e-9) {
          return mul(num(c / quad2.b), fn("ln", fn("abs", e.right)));
        }
        if (quad2 && Math.abs(quad2.a) >= 1e-9) {
          const disc = quad2.b * quad2.b - 4 * quad2.a * quad2.c;
          if (disc > 1e-9) {
            const sqrtDisc = Math.sqrt(disc);
            const r1 = (-quad2.b + sqrtDisc) / (2 * quad2.a);
            const r2 = (-quad2.b - sqrtDisc) / (2 * quad2.a);
            const A = c / (quad2.a * (r1 - r2));
            const B = -A;
            return add(
              mul(num(A), fn("ln", fn("abs", sub(v(x), num(r1))))),
              mul(num(B), fn("ln", fn("abs", sub(v(x), num(r2))))),
            );
          }
        }
      }
      throw new NotIntegrableError();
    }
    case "pow": {
      // x^n (constant n)
      if (e.base.type === "var" && e.base.name === x && e.exp.type === "const") {
        if (e.exp.value === -1) return fn("ln", fn("abs", v(x))); // ∫x^-1 = ln|x|, same reasoning as the c/x rule
        return div(pow(v(x), num(e.exp.value + 1)), num(e.exp.value + 1));
      }
      throw new NotIntegrableError();
    }
    case "func": {
      // only elementary functions of a linear argument a·x + b
      const lin = linearCoeffs(e.arg, x);
      if (!lin) throw new NotIntegrableError();
      const inner = e.arg;
      const scale = (F: Expr) => div(F, num(lin.a));
      switch (e.name) {
        case "sin":
          return scale(neg(fn("cos", inner)));
        case "cos":
          return scale(fn("sin", inner));
        case "exp":
          return scale(fn("exp", inner));
        case "ln":
          // NO abs() here, unlike tan/cot/sec/csc below: the integrand ln(u)
          // is itself undefined for u <= 0, so the antiderivative's ln shares
          // the integrand's own domain -- wrapping it would silently turn
          // this into an antiderivative of ln|u|, a different integrand.
          return scale(sub(mul(inner, fn("ln", inner)), inner));
        case "sqrt":
          return scale(mul(num(2 / 3), pow(inner, num(1.5))));
        // tan/cot/sec/csc: the integrand is real wherever the ln argument
        // below is merely *negative* (e.g. tan(2) is real but cos(2) < 0),
        // so these need the textbook ln|...| form -- a naked ln returned NaN
        // over every such interval.
        case "tan":
          return scale(neg(fn("ln", fn("abs", fn("cos", inner)))));
        case "cot":
          return scale(fn("ln", fn("abs", fn("sin", inner))));
        case "sec":
          return scale(fn("ln", fn("abs", add(fn("sec", inner), fn("tan", inner)))));
        case "csc":
          return scale(neg(fn("ln", fn("abs", add(fn("csc", inner), fn("cot", inner))))));
        case "sinh":
          return scale(fn("cosh", inner));
        case "cosh":
          return scale(fn("sinh", inner));
        case "tanh":
          // No abs(): cosh(u) >= 1 always, the argument can never go negative.
          return scale(fn("ln", fn("cosh", inner)));
        case "asin":
          return scale(add(mul(inner, fn("asin", inner)), fn("sqrt", sub(num(1), pow(inner, num(2))))));
        case "acos":
          return scale(sub(mul(inner, fn("acos", inner)), fn("sqrt", sub(num(1), pow(inner, num(2))))));
        case "atan":
          return scale(sub(mul(inner, fn("atan", inner)), mul(num(0.5), fn("ln", add(num(1), pow(inner, num(2)))))));
        default:
          throw new NotIntegrableError();
      }
    }
    default:
      throw new NotIntegrableError();
  }
}

// -- u-substitution (fallback when integRules can't find a direct rule) ----

/** Structural "does e contain target as an exact subtree" check, via {@link equal}. */
function containsExpr(e: Expr, target: Expr): boolean {
  tick();
  if (equal(e, target)) return true;
  switch (e.type) {
    case "const":
    case "var":
      return false;
    case "neg":
      return containsExpr(e.arg, target);
    case "func":
      return containsExpr(e.arg, target);
    case "pow":
      return containsExpr(e.base, target) || containsExpr(e.exp, target);
    case "piecewise":
      return (
        e.branches.some((br) => containsExpr(br.cond, target) || containsExpr(br.expr, target)) ||
        containsExpr(e.otherwise, target)
      );
    // sum/product aren't u-substitution candidates or targets (integration
    // over them isn't supported -- see integRules's default case), so no
    // structural descent is needed beyond the equal() check above.
    case "sum":
    case "product":
      return false;
    default:
      return containsExpr(e.left, target) || containsExpr(e.right, target);
  }
}

/**
 * Structural subexpression replacement -- distinct from {@link subst}, which
 * only replaces a *named variable*, not an arbitrary subtree.
 */
function substExpr(e: Expr, target: Expr, replacement: Expr): Expr {
  tick();
  if (equal(e, target)) return replacement;
  switch (e.type) {
    case "const":
    case "var":
      return e;
    case "neg":
      return neg(substExpr(e.arg, target, replacement));
    case "func":
      return fn(e.name, substExpr(e.arg, target, replacement));
    case "pow":
      return pow(substExpr(e.base, target, replacement), substExpr(e.exp, target, replacement));
    case "piecewise":
      return piecewise(
        e.branches.map((br) => ({
          cond: substExpr(br.cond, target, replacement),
          expr: substExpr(br.expr, target, replacement),
        })),
        substExpr(e.otherwise, target, replacement),
      );
    // Not a substitution target (see containsExpr above) -- returned as-is.
    case "sum":
    case "product":
      return e;
    default:
      return { ...e, left: substExpr(e.left, target, replacement), right: substExpr(e.right, target, replacement) };
  }
}

/** Flatten a chain of `mul` nodes into its (unordered) list of factors. */
function flattenFactors(e: Expr): Expr[] {
  tick();
  if (e.type === "mul") return [...flattenFactors(e.left), ...flattenFactors(e.right)];
  return [e];
}

/**
 * Attempts `e / divisor` by canceling matching multiplicative factors
 * directly (structural match via {@link equal}, plus numeric-coefficient
 * division) -- {@link simplifyOnce}'s `div` case has no general polynomial-
 * factor cancellation for products, so `simplify(div(e, divisor))` alone
 * would never collapse e.g. `(2·x·sin(x²))/(2·x)` down to `sin(x²)`. Returns
 * `null` if `divisor`'s symbolic factors aren't all found in `e`'s.
 *
 * When `e` is itself a `div` node (e.g. `x/(x²+1)`), cancellation is
 * attempted only against `e`'s own *numerator* factors -- `e`'s denominator
 * is deliberately left untouched (not flattened/merged into the same
 * cancellation pool) and just carried through unchanged into the result's
 * denominator. This matters for u-substitution: `e`'s denominator is
 * typically the substitution candidate `g` itself, which needs to survive
 * intact in the quotient so the caller's later `substExpr(quotient, g, u)`
 * can still find and replace it -- if it got tangled up in cancellation
 * here, it might come out simplified into a form that no longer matches
 * `g` structurally.
 */
function divideOutFactors(e: Expr, divisor: Expr): Expr | null {
  const eDen = e.type === "div" ? e.right : null;
  const eNumeratorSource = e.type === "div" ? e.left : e;
  let eNumeric = 1;
  const eSymbolic: Expr[] = [];
  for (const f of flattenFactors(eNumeratorSource)) {
    if (f.type === "const") eNumeric *= f.value;
    else eSymbolic.push(f);
  }
  let dNumeric = 1;
  const dSymbolic: Expr[] = [];
  for (const f of flattenFactors(divisor)) {
    if (f.type === "const") dNumeric *= f.value;
    else dSymbolic.push(f);
  }
  if (dNumeric === 0) return null;
  for (const df of dSymbolic) {
    const idx = eSymbolic.findIndex((ef) => equal(ef, df));
    if (idx === -1) return null;
    eSymbolic.splice(idx, 1);
  }
  const coeff = eNumeric / dNumeric;
  const factors = coeff === 1 ? eSymbolic : [num(coeff), ...eSymbolic];
  const numerator = factors.length === 0 ? num(coeff) : (factors.reduce((acc, f) => (acc ? mul(acc, f) : f)) as Expr);
  return eDen ? div(numerator, eDen) : numerator;
}

/**
 * Heuristic search for candidate "inner functions" g(x) for u-substitution:
 * function-call arguments, call2 operands, and pow base/exponent -- the
 * classic "spot the inner function" spots -- rather than every subexpression,
 * to keep this fast and avoid pathological false-positive matches. Dedupes
 * structurally-equal candidates and drops the trivial "g(x) = x" candidate.
 */
function collectSubstitutionCandidates(e: Expr, x: string): Expr[] {
  const found: Expr[] = [];
  const visit = (node: Expr) => {
    tick();
    switch (node.type) {
      case "const":
      case "var":
        return;
      case "neg":
        visit(node.arg);
        return;
      case "func":
        if (containsVar(node.arg, x)) found.push(node.arg);
        visit(node.arg);
        return;
      case "pow":
        if (containsVar(node.base, x)) found.push(node.base);
        if (containsVar(node.exp, x)) found.push(node.exp);
        visit(node.base);
        visit(node.exp);
        return;
      case "call2":
        if (containsVar(node.left, x)) found.push(node.left);
        if (containsVar(node.right, x)) found.push(node.right);
        visit(node.left);
        visit(node.right);
        return;
      case "piecewise":
        for (const br of node.branches) {
          visit(br.cond);
          visit(br.expr);
        }
        visit(node.otherwise);
        return;
      // Not a u-substitution candidate site (see containsExpr above).
      case "sum":
      case "product":
        return;
      case "div":
        // The entire denominator is itself a classic u-substitution
        // candidate (e.g. u = x^2+1 for x/(x^2+1)) -- not just whatever's
        // nested inside it, which is all the generic default: branch below
        // would ever find via node.left/node.right.
        if (containsVar(node.right, x)) found.push(node.right);
        visit(node.left);
        visit(node.right);
        return;
      default:
        visit(node.left);
        visit(node.right);
        return;
    }
  };
  visit(e);
  const unique: Expr[] = [];
  for (const c of found) {
    if (c.type === "var" && c.name === x) continue;
    if (!unique.some((u) => equal(u, c))) unique.push(c);
  }
  return unique;
}

/** A variable name that appears nowhere in `e` and isn't `x` itself, for a temporary substitution variable. */
function freshVariableName(e: Expr, x: string): string {
  let name = "u";
  let i = 2;
  while (name === x || containsVar(e, name)) name = `u${i++}`;
  return name;
}

/**
 * Defensive safety net for the heuristic u-substitution search below: confirm
 * that `d/dx candidate` actually matches the original integrand `e` at a
 * handful of probe points (same probe-point convention as
 * {@link polynomialCoeffs}), rather than ever trusting the substitution
 * blindly. Requires agreement at at least 2 of the 3 probe points (some may
 * legitimately hit a domain error/NaN on either side).
 */
function verifyByDifferentiation(candidate: Expr, e: Expr, x: string): boolean {
  const check = simplifyCore(diff(candidate, x));
  let agreements = 0;
  for (const p of [0.7, 1.3, -0.9]) {
    const expected = evalExpr(e, { [x]: p });
    const actual = evalExpr(check, { [x]: p });
    if (!Number.isFinite(expected) || !Number.isFinite(actual)) continue;
    if (Math.abs(actual - expected) > 1e-6 * Math.max(1, Math.abs(expected))) return false;
    agreements++;
  }
  return agreements >= 2;
}

/**
 * Attempts to integrate `e` w.r.t. `x` via u-substitution: searches for a
 * candidate inner function g(x) such that `e = h(g(x))·g'(x)` for some `h`,
 * and if found, integrates `h(u)` and substitutes `g(x)` back in. Only a
 * single level of substitution is attempted for the transformed `h(u)`
 * problem (calls {@link integRules} directly, not {@link integ}, so this
 * doesn't recurse into another substitution attempt on the same
 * sub-problem); if multiple candidates verify successfully, the first one
 * found wins. Returns `null` (never throws) if no candidate works out, so
 * the caller can fall back to the original `NotIntegrableError`.
 */
function tryUSubstitution(e: Expr, x: string): Expr | null {
  for (const g of collectSubstitutionCandidates(e, x)) {
    const gPrime = simplifyCore(diff(g, x));
    if (isConst(gPrime, 0)) continue;
    const quotient = simplifyCore(divideOutFactors(e, gPrime) ?? div(e, gPrime));
    if (!containsExpr(quotient, g)) continue;
    const uName = freshVariableName(quotient, x);
    const substituted = substExpr(quotient, g, v(uName));
    if (containsVar(substituted, x)) continue;
    try {
      const antiderivativeInU = integRules(substituted, uName);
      const candidate = simplifyCore(substExpr(antiderivativeInU, v(uName), g));
      if (verifyByDifferentiation(candidate, e, x)) return candidate;
    } catch (err) {
      if (!(err instanceof NotIntegrableError)) throw err;
    }
  }
  return null;
}

/**
 * Best-effort numeric detector for a pole strictly inside `(lower, upper)`
 * (used by {@link Symbolic.integrateDefinite}). Distinguishes a genuine
 * pole from a legitimate-but-steep bounded peak (e.g. a narrow Gaussian) by
 * repeatedly zooming a sampling window in on the current sample-max and
 * checking whether the observed maximum keeps growing as the window
 * narrows: near a true `1/(x-c)`-style singularity the maximum keeps
 * roughly multiplying each zoom-in pass (it grows as 1/distance-to-pole,
 * and each pass shrinks that distance by a consistent factor), whereas a
 * bounded peak's maximum converges and stops growing once the window is
 * smaller than the peak's own width. A single fixed-resolution sampling
 * pass can't tell these apart on its own -- a steep peak and a nearby-but-
 * finite sample near a pole can look identical at one resolution.
 *
 * Deliberately excludes a small margin (1% of the interval width) at each
 * end from every pass's sampling and zoom range -- an *endpoint* singularity
 * (e.g. `1/sqrt(x)` from 0 to 1) is the classic convergent improper
 * integral of the first kind, a legitimate and common case the
 * "`lower`/`upper` themselves" NON-GOAL wording deliberately excludes, and
 * without this margin the zoom would immediately walk right up to the
 * endpoint and flag it as if it were interior.
 *
 * NON-GOAL: this is a bounded-effort heuristic (6 zoom passes, 64 samples
 * each), not an analytic proof -- a sufficiently narrow singularity that
 * the first pass's coarse grid steps entirely over (landing nowhere near
 * it) can still be missed, since each pass zooms toward the *current*
 * sample-max rather than searching the whole interval again.
 */
function hasInteriorSingularity(f: (x: number) => number, lower: number, upper: number): boolean {
  const lo = Math.min(lower, upper);
  const hi = Math.max(lower, upper);
  const margin = (hi - lo) * 0.01;
  let a = lo + margin;
  let b = hi - margin;
  const SAMPLES = 64;
  let prevMax = -Infinity;
  for (let pass = 0; pass < 6; pass++) {
    let maxAbs = -Infinity;
    let argmax = (a + b) / 2;
    for (let i = 1; i < SAMPLES; i++) {
      const x = a + (i / SAMPLES) * (b - a);
      const y = f(x);
      if (!Number.isFinite(y)) return true;
      const m = Math.abs(y);
      if (m > maxAbs) {
        maxAbs = m;
        argmax = x;
      }
    }
    if (pass > 0 && maxAbs > prevMax * 4) return true;
    prevMax = maxAbs;
    const width = (b - a) / SAMPLES;
    a = Math.max(lo + margin, argmax - width * 2);
    b = Math.min(hi - margin, argmax + width * 2);
    if (b - a < 1e-9) return true;
  }
  return false;
}

/**
 * Symbolic anti-derivative dispatcher: tries the elementary rules in
 * {@link integRules} first, falling back to one attempt at
 * {@link tryUSubstitution} when those rules throw {@link NotIntegrableError}.
 */
function integ(e: Expr, x: string): Expr {
  try {
    return integRules(e, x);
  } catch (err) {
    if (!(err instanceof NotIntegrableError)) throw err;
    const bySubstitution = tryUSubstitution(e, x);
    if (bySubstitution) return bySubstitution;
    throw err;
  }
}

// -- closed-form ODE solving (Symbolic.solveOdeClosedForm) -----------------

const isPureFunctionOf = (e: Expr, allowed: Set<string>): boolean =>
  [...collectFreeVars(e)].every((n) => allowed.has(n));

/**
 * `dyDxExpr = g(x)*h(y)`? Includes the degenerate `h(y)=1` (dy/dx purely a
 * function of x) and `g(x)=1` (dy/dx purely a function of y) cases as the
 * same path, rather than special-casing them. Conservative: any free
 * variable other than `xVar`/`yVar` (an extra symbolic parameter) fails the
 * match rather than attempting to carry it through -- out of v1 scope.
 */
function matchSeparable(e: Expr, xVar: string, yVar: string): { g: Expr; h: Expr } | null {
  const vars = collectFreeVars(e);
  if (![...vars].every((n) => n === xVar || n === yVar)) return null;
  const hasX = vars.has(xVar);
  const hasY = vars.has(yVar);
  if (!hasY) return { g: e, h: num(1) };
  if (!hasX) return { g: num(1), h: e };
  if (e.type !== "mul") return null;
  const xOnly = new Set([xVar]);
  const yOnly = new Set([yVar]);
  if (isPureFunctionOf(e.left, xOnly) && isPureFunctionOf(e.right, yOnly)) return { g: e.left, h: e.right };
  if (isPureFunctionOf(e.left, yOnly) && isPureFunctionOf(e.right, xOnly)) return { g: e.right, h: e.left };
  return null;
}

/**
 * `dyDxExpr = q(x) - p(x)*y` (affine in y)? Detected via differentiation
 * rather than structural pattern-matching: if `e` is truly affine in `y`,
 * `∂e/∂y` is exactly `-p(x)` (a constant w.r.t. `y`) regardless of how `e`
 * is literally shaped (add/sub/mul combinations all collapse the same
 * way), which is more robust than trying to enumerate every equivalent
 * surface form of "affine in y".
 */
function matchLinearOde(e: Expr, xVar: string, yVar: string): { p: Expr; q: Expr } | null {
  if (!containsVar(e, yVar)) return null; // handled by matchSeparable's h(y)=1 case instead
  const negP = simplifyCore(diff(e, yVar));
  if (containsVar(negP, yVar)) return null; // not affine in y
  const q = simplifyCore(sub(e, mul(negP, v(yVar))));
  if (containsVar(q, yVar)) return null; // sanity check
  const p = simplifyCore(neg(negP));
  // Conservative, matching matchSeparable's philosophy: p/q must depend on
  // no free variable other than xVar (an extra symbolic parameter, or a
  // stray reference to yVar that survived simplification, both bail out).
  const xOnly = new Set([xVar]);
  if (!isPureFunctionOf(p, xOnly) || !isPureFunctionOf(q, xOnly)) return null;
  return { p, q };
}

/**
 * Tries to isolate `y` from `H(y) = rhs`, for the bounded set of shapes
 * {@link integ} can actually produce when integrating a pure function of a
 * single variable: `y` itself (h(y)=1 case), `ln|y|` or `ln|b·y + c|` (the
 * reciprocal rules), a constant multiple of one of these, or `y^p/p` (the
 * power rule). NOT a general symbolic equation
 * solver -- returns `null` (surfacing as an implicit result) for anything
 * else, which is an explicitly allowed outcome per solveOdeClosedFrom's
 * contract.
 *
 * The `ln(abs(y))` case needs `y0`: |y| = e^rhs has two branches, y = ±e^rhs.
 * A separable solution can't cross y = 0 (that's where 1/h(y) blew up), so
 * the branch is pinned by the initial condition's own sign for the entire
 * solution: y = sign(y0)·e^rhs.
 */
function tryInvertForY(H: Expr, yVar: string, rhs: Expr, y0: number): Expr | null {
  if (H.type === "var" && H.name === yVar) return rhs;
  if (H.type === "func" && H.name === "ln" && H.arg.type === "var" && H.arg.name === yVar) {
    return fn("exp", rhs);
  }
  // k·H1(y) = rhs, with a constant k on either side of the product or as a divisor of ln|...|.
  if (H.type === "mul" && H.left.type === "const" && H.left.value !== 0) {
    return tryInvertForY(H.right, yVar, div(rhs, H.left), y0);
  }
  if (H.type === "mul" && H.right.type === "const" && H.right.value !== 0) {
    return tryInvertForY(H.left, yVar, div(rhs, H.right), y0);
  }
  if (H.type === "div" && H.right.type === "const" && H.right.value !== 0 && H.left.type === "func") {
    return tryInvertForY(H.left, yVar, mul(rhs, H.right), y0);
  }
  if (H.type === "neg") return tryInvertForY(H.arg, yVar, neg(rhs), y0);
  if (H.type === "func" && H.name === "ln" && H.arg.type === "func" && H.arg.name === "abs") {
    const u = H.arg.arg; // ln|u| = rhs, where u = b·y + c
    const line = quadraticCoeffs(u, yVar);
    if (!line || Math.abs(line.a) >= 1e-9 || Math.abs(line.b) <= 1e-9) return null;
    const branch = Math.sign(evalExpr(u, { [yVar]: y0 }));
    if (branch !== 1 && branch !== -1) return null; // u(y0) = 0: the degenerate (constant) solution
    const uValue = branch === 1 ? fn("exp", rhs) : neg(fn("exp", rhs));
    return div(sub(uValue, num(line.c)), num(line.b));
  }
  if (
    H.type === "div" &&
    H.right.type === "const" &&
    H.left.type === "pow" &&
    H.left.base.type === "var" &&
    H.left.base.name === yVar &&
    H.left.exp.type === "const" &&
    H.left.exp.value === H.right.value
  ) {
    const p = H.right.value;
    if (p === 0) return null;
    return pow(mul(num(p), rhs), num(1 / p));
  }
  return null;
}

function solveSeparableOde(
  sep: { g: Expr; h: Expr },
  xVar: string,
  yVar: string,
  x0: number,
  y0: number,
): OdeClosedFormResult {
  const invH = simplifyCore(div(num(1), sep.h));
  let H: Expr;
  let G: Expr;
  try {
    H = simplifyCore(integ(invH, yVar));
    G = simplifyCore(integ(sep.g, xVar));
  } catch (err) {
    if (err instanceof NotIntegrableError) throw new NoClosedFormError();
    throw err;
  }
  const C = evalExpr(H, { [yVar]: y0 }) - evalExpr(G, { [xVar]: x0 });
  const rhs = simplifyCore(add(G, num(C)));
  const explicitY = tryInvertForY(H, yVar, rhs, y0);
  if (explicitY) return { explicit: true, y: simplifyCore(explicitY) };
  return { explicit: false, implicitRelation: simplifyCore(sub(H, rhs)) };
}

function solveLinearOde(
  lin: { p: Expr; q: Expr },
  xVar: string,
  _yVar: string,
  x0: number,
  y0: number,
): OdeClosedFormResult {
  let integralP: Expr;
  let mu: Expr;
  let muQIntegral: Expr;
  try {
    integralP = simplifyCore(integ(lin.p, xVar));
    mu = simplifyCore(fn("exp", integralP));
    muQIntegral = simplifyCore(integ(simplifyCore(mul(mu, lin.q)), xVar));
  } catch (err) {
    if (err instanceof NotIntegrableError) throw new NoClosedFormError();
    throw err;
  }
  // y = (∫μ(x)q(x)dx + C) / μ(x); solve for C from (x0, y0): C = y0*μ(x0) - ∫μq dx |_{x0}
  const muAtX0 = evalExpr(mu, { [xVar]: x0 });
  const muQIntegralAtX0 = evalExpr(muQIntegral, { [xVar]: x0 });
  const C = y0 * muAtX0 - muQIntegralAtX0;
  const y = simplifyCore(div(add(muQIntegral, num(C)), mu));
  return { explicit: true, y };
}

/** A variable name distinct from every name in `avoid` and not free in `e`, for a temporary substitution variable (like {@link freshVariableName}, but avoiding a whole list of names rather than just one). */
function freshVarAvoiding(e: Expr, avoid: string[]): string {
  let name = "v";
  let i = 2;
  while (avoid.includes(name) || containsVar(e, name)) name = `v${i++}`;
  return name;
}

/**
 * `dyDxExpr = F(y/x)` (depends only on the ratio y/x)? Substitute `y -> v·x`
 * for a fresh `v`, then check whether the result is actually independent of
 * `x` -- NOT via `Symbolic.simplify` (which doesn't perform the
 * cross-term factor/cancellation this needs: e.g. `(x+v·x)/x` doesn't
 * auto-simplify to `1+v`), but numerically, the same probe-point
 * convention {@link verifyByDifferentiation}/`polynomialCoeffs` already use
 * elsewhere in this file: for each of a few `v` probe values, evaluate at
 * several different `x` probe values and require they all agree (within
 * tolerance; a probe pair that hits a domain error/NaN is skipped, not
 * treated as disagreement). If confirmed independent of `x`, `F(v)` is
 * obtained by literally substituting the concrete value `x=1` into the
 * expression tree -- a plain substitution, not something that depends on
 * `simplify` proving anything algebraically. By the time this runs, `e`
 * already failed both `matchSeparable` and `matchLinearOde`, and
 * `matchSeparable`'s own `hasX`/`hasY` degenerate branches mean `e` is
 * guaranteed to depend on both `xVar` and `yVar` already -- no separate
 * guard needed here.
 */
function matchHomogeneous(e: Expr, xVar: string, yVar: string): { vName: string; F: Expr } | null {
  const vName = freshVarAvoiding(e, [xVar, yVar]);
  const substituted = subst(e, yVar, mul(v(vName), v(xVar)));
  let agreements = 0;
  let attempts = 0;
  for (const vp of [0.6, 1.4, -0.8]) {
    let baseline: number | null = null;
    for (const xp of [1, 2.3, -1.7]) {
      attempts++;
      const val = evalExpr(substituted, { [xVar]: xp, [vName]: vp });
      if (!Number.isFinite(val)) continue;
      if (baseline === null) {
        baseline = val;
        agreements++;
      } else if (Math.abs(val - baseline) > 1e-6 * Math.max(1, Math.abs(baseline))) {
        return null; // depends on x -- not homogeneous
      } else {
        agreements++;
      }
    }
  }
  if (attempts === 0 || agreements < 4) return null; // not enough usable probes to trust the match
  const F = simplifyCore(subst(substituted, xVar, num(1)));
  return { vName, F };
}

/**
 * `y = v·x` transforms `dy/dx = F(v)` into `v + x·dv/dx = F(v)`, i.e.
 * `dv/dx = (1/x)·(F(v) - v)` -- separable in `x`/`v` with `g(x) = 1/x` and
 * `h(v) = F(v) - v` (NOT its reciprocal: {@link solveSeparableOde} itself
 * inverts `h` before integrating, since the separable ODE `dv/dx=g·h`
 * rearranges to `dv/h(v) = g(x)dx`). Reuses `solveSeparableOde` directly by
 * passing `vName` in place of the dependent-variable name it expects.
 *
 * `F(v) - v` simplifying to the exact constant 0 is a degenerate special
 * case (`dv/dx = 0` identically, i.e. `y = v0·x` for the constant
 * `v0 = y0/x0`) handled directly, since `solveSeparableOde` would otherwise
 * divide by zero when it inverts `h`.
 *
 * Back-substitution is NOT "replace `v` with `y/x` inside the result" --
 * `solveSeparableOde`'s explicit result is `v` already solved as a function
 * of `x` alone (no `vName` symbol remains in it), so the original `y` is
 * `v(x)·x` directly. Only the *implicit*-relation branch still literally
 * contains `vName` and needs that substitution.
 */
function solveHomogeneousOde(
  hom: { vName: string; F: Expr },
  xVar: string,
  yVar: string,
  x0: number,
  y0: number,
): OdeClosedFormResult {
  const { vName, F } = hom;
  const v0 = y0 / x0;
  const FMinusV = simplifyCore(sub(F, v(vName)));
  if (FMinusV.type === "const" && FMinusV.value === 0) {
    return { explicit: true, y: simplifyCore(mul(num(v0), v(xVar))) };
  }
  const sepResult = solveSeparableOde({ g: div(num(1), v(xVar)), h: FMinusV }, xVar, vName, x0, v0);
  if (sepResult.explicit && sepResult.y) {
    return { explicit: true, y: simplifyCore(mul(sepResult.y, v(xVar))) };
  }
  const implicitRelation = simplifyCore(subst(sepResult.implicitRelation as Expr, vName, div(v(yVar), v(xVar))));
  return { explicit: false, implicitRelation };
}

/**
 * Recognizes a single additive term as `coef(x)·y^n` (or `coef(x)·y` when
 * `n` is omitted, i.e. `n=1`, or bare `y`/`y^n` when `coef` is omitted,
 * i.e. `coef=1`) -- the building block {@link matchBernoulli} needs for
 * both the `y^n` term (n != 0, 1) and the plain `y^1` term of
 * `dy/dx = q(x)·y^n - p(x)·y`. `coef` must be a pure function of `xVar`
 * only (no `yVar`, no other free variables) -- same conservatism
 * `matchSeparable`/`matchLinearOde` already use.
 */
function matchPureXTimesYPow(term: Expr, xVar: string, yVar: string): { coef: Expr; n: number } | null {
  const isYVar = (t: Expr): boolean => t.type === "var" && t.name === yVar;
  const asYPow = (t: Expr): number | null => {
    if (isYVar(t)) return 1;
    if (t.type === "pow" && isYVar(t.base) && t.exp.type === "const") return t.exp.value;
    return null;
  };
  const xOnly = new Set([xVar]);
  if (term.type !== "mul") {
    const n = asYPow(term);
    return n === null ? null : { coef: num(1), n };
  }
  for (const [coef, yPart] of [
    [term.left, term.right],
    [term.right, term.left],
  ] as const) {
    if (!isPureFunctionOf(coef, xOnly)) continue;
    const n = asYPow(yPart);
    if (n !== null) return { coef, n };
  }
  return null;
}

/**
 * `dyDxExpr = q(x)·y^n - p(x)·y` (n != 0, 1 -- those degenerate to
 * separable/linear, already handled earlier)? `e` must be `add`/`sub` of
 * exactly two terms, one matching the `y^n` shape and the other the plain
 * `y^1` shape (either order). Converts both to a canonical signed-term
 * form first (`e = termA + signA·termB`... really `e = signA·termA +
 * signB·termB` with `signA=+1` always and `signB` = -1 for `sub`, +1 for
 * `add`) so the sign bookkeeping for `q`/`p` is one formula rather than
 * four separate cases: whichever term matches `y^n` (n != 1) contributes
 * `q(x) = sign·coef`; whichever matches plain `y` contributes
 * `p(x) = -sign·coef`. Verified against all four sub/add x left/right
 * orderings by hand before relying on it.
 */
function matchBernoulli(e: Expr, xVar: string, yVar: string): { p: Expr; q: Expr; n: number } | null {
  let termA: Expr;
  let termB: Expr;
  let signB: number;
  if (e.type === "sub") {
    termA = e.left;
    termB = e.right;
    signB = -1;
  } else if (e.type === "add") {
    termA = e.left;
    termB = e.right;
    signB = 1;
  } else {
    return null;
  }
  const matchA = matchPureXTimesYPow(termA, xVar, yVar);
  const matchB = matchPureXTimesYPow(termB, xVar, yVar);
  if (!matchA || !matchB) return null;
  let powMatch: { coef: Expr; n: number };
  let powSign: number;
  let linMatch: { coef: Expr; n: number };
  let linSign: number;
  if (matchA.n !== 1 && matchB.n === 1) {
    powMatch = matchA;
    powSign = 1;
    linMatch = matchB;
    linSign = signB;
  } else if (matchB.n !== 1 && matchA.n === 1) {
    powMatch = matchB;
    powSign = signB;
    linMatch = matchA;
    linSign = 1;
  } else {
    return null;
  }
  if (powMatch.n === 0) return null; // y^0=1: really just linear, matchLinearOde's job
  const q = powSign === 1 ? powMatch.coef : simplifyCore(neg(powMatch.coef));
  const p = linSign === 1 ? simplifyCore(neg(linMatch.coef)) : linMatch.coef;
  return { p, q, n: powMatch.n };
}

/**
 * Bernoulli's substitution `w = y^(1-n)` transforms
 * `dy/dx + p(x)·y = q(x)·y^n` into the LINEAR first-order equation
 * `dw/dx + (1-n)·p(x)·w = (1-n)·q(x)` -- reuses {@link solveLinearOde}
 * directly for that transformed equation (its third parameter, the
 * dependent-variable name, is never actually read inside
 * `solveLinearOde`'s own body, so no fresh-name bookkeeping is needed
 * here). `solveLinearOde` never returns an implicit result (only throws or
 * returns explicit), so `y = w^(1/(1-n))` is always immediately explicit
 * too -- no further inversion step is possible or needed. A negative `y0`
 * with a non-integer `1/(1-n)` produces a non-finite `w0`/result, a
 * genuine restriction of raising a negative number to a fractional power,
 * not a bug to special-case around.
 */
function solveBernoulliOde(
  bern: { p: Expr; q: Expr; n: number },
  xVar: string,
  yVar: string,
  x0: number,
  y0: number,
): OdeClosedFormResult {
  const oneMinusN = 1 - bern.n;
  const w0 = y0 ** oneMinusN;
  const transformedP = simplifyCore(mul(num(oneMinusN), bern.p));
  const transformedQ = simplifyCore(mul(num(oneMinusN), bern.q));
  const wResult = solveLinearOde({ p: transformedP, q: transformedQ }, xVar, yVar, x0, w0);
  const y = simplifyCore(pow(wResult.y as Expr, num(1 / oneMinusN)));
  return { explicit: true, y };
}

/**
 * `dyDxExpr = P/Q` where `M dx + N dy = 0` (with `M=P`, `N=-Q`) is an
 * exact differential -- i.e. `∂M/∂y ≡ ∂N/∂x`? Only attempted for a
 * top-level `div` node, since that's the one shape where the M/N
 * decomposition is unambiguous. The exactness identity is verified
 * numerically over a small (x, y) probe grid rather than symbolically
 * (the same conservative probe-point convention `matchHomogeneous`/
 * `verifyByDifferentiation` use elsewhere in this file: `simplify` can't
 * always prove two derivative expressions equal even when they are), with
 * non-finite probe pairs skipped and a minimum number of successful
 * agreements required before the match is trusted. Any free variable
 * besides `xVar`/`yVar` bails, matching every other matcher's philosophy.
 */
function matchExact(e: Expr, xVar: string, yVar: string): { M: Expr; N: Expr } | null {
  if (e.type !== "div") return null;
  const vars = collectFreeVars(e);
  if (![...vars].every((n) => n === xVar || n === yVar)) return null;
  const M = e.left;
  const N = simplifyCore(neg(e.right));
  const dMdy = diff(M, yVar);
  const dNdx = diff(N, xVar);
  let agreements = 0;
  for (const xp of [0.7, 1.3, -0.9]) {
    for (const yp of [0.8, -1.2, 1.7]) {
      const a = evalExpr(dMdy, { [xVar]: xp, [yVar]: yp });
      const b = evalExpr(dNdx, { [xVar]: xp, [yVar]: yp });
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      if (Math.abs(a - b) > 1e-6 * Math.max(1, Math.abs(a), Math.abs(b))) {
        return null; // ∂M/∂y != ∂N/∂x -- not exact
      }
      agreements++;
    }
  }
  if (agreements < 4) return null; // not enough usable probes to trust the match
  return { M, N };
}

/**
 * Constructs the potential function `F(x,y)` with `∂F/∂x = M`,
 * `∂F/∂y = N`: `F₀ = ∫M dx` (y held as a symbolic constant -- `integ`'s
 * `containsVar` machinery already treats any non-integration variable
 * that way), then `g'(y) = N - ∂F₀/∂y`, `g = ∫g' dy`, `F = F₀ + g`.
 * The solution is the level set through the initial condition:
 * `F(x,y) = F(x0,y0)`.
 *
 * `g'` is mathematically a pure function of `y` whenever the equation is
 * genuinely exact (which {@link matchExact} just verified numerically), but
 * `simplify` may fail to cancel the `x` terms *symbolically* -- in that
 * case `x`-independence is re-verified numerically and a concrete probe
 * value is substituted for `x`, mirroring how `matchHomogeneous` extracts
 * `F(v)` by substituting `x=1` rather than trusting algebraic
 * cancellation. If no finite probe substitution exists, the closed form
 * can't be constructed reliably -- {@link NoClosedFormError}, same as an
 * integral outside {@link integ}'s coverage.
 *
 * The result is usually implicit (`F` genuinely mixes `x` and `y`; a
 * cleanly-splitting `F` would almost always have been caught by the
 * separable path first). The one cheap explicit attempt made: when `F`
 * splits as `add`/`sub` of a pure-`y` part and a pure-`x` part,
 * {@link tryInvertForY} is tried on the pure-`y` side.
 */
function solveExactOde(
  exact: { M: Expr; N: Expr },
  xVar: string,
  yVar: string,
  x0: number,
  y0: number,
): OdeClosedFormResult {
  const { M, N } = exact;
  let F0: Expr;
  let g: Expr;
  let gPrime: Expr;
  try {
    F0 = simplifyCore(integ(M, xVar));
    gPrime = simplifyCore(sub(N, diff(F0, yVar)));
    if (containsVar(gPrime, xVar)) {
      // Symbolic cancellation fell short -- verify x-independence
      // numerically, then pin x to a probe value that evaluates finitely.
      let pinned: Expr | null = null;
      for (const xp of [1, 2.3, -1.7]) {
        const atProbe = evalExpr(gPrime, { [xVar]: xp, [yVar]: 0.8 });
        const atOther = evalExpr(gPrime, { [xVar]: xp === 1 ? 2.3 : 1, [yVar]: 0.8 });
        if (!Number.isFinite(atProbe) || !Number.isFinite(atOther)) continue;
        if (Math.abs(atProbe - atOther) > 1e-6 * Math.max(1, Math.abs(atProbe))) {
          throw new NoClosedFormError();
        }
        pinned = simplifyCore(subst(gPrime, xVar, num(xp)));
        break;
      }
      if (!pinned) throw new NoClosedFormError();
      gPrime = pinned;
    }
    g = simplifyCore(integ(gPrime, yVar));
  } catch (err) {
    if (err instanceof NotIntegrableError) throw new NoClosedFormError();
    throw err;
  }
  const F = simplifyCore(add(F0, g));
  const C = evalExpr(F, { [xVar]: x0, [yVar]: y0 });
  if (!Number.isFinite(C)) throw new NoClosedFormError();
  // Cheap explicit attempt: F = H(y) + G(x) (either order) inverts via the
  // same bounded shapes the separable path uses.
  if (F.type === "add" || F.type === "sub") {
    const xOnly = new Set([xVar]);
    const yOnly = new Set([yVar]);
    const [a, b] = [F.left, F.right];
    for (const [yPart, xPartSigned] of [
      [a, F.type === "sub" ? neg(b) : b],
      [b, F.type === "sub" ? neg(a) : a],
    ] as const) {
      if (!isPureFunctionOf(yPart, yOnly) || !isPureFunctionOf(xPartSigned, xOnly)) continue;
      if (F.type === "sub" && yPart === b) continue; // F = G(x) - H(y): inverting -H is out of tryInvertForY's shapes
      const rhs = simplifyCore(sub(num(C), xPartSigned));
      const explicitY = tryInvertForY(yPart, yVar, rhs, y0);
      if (explicitY) return { explicit: true, y: simplifyCore(explicitY) };
    }
  }
  return { explicit: false, implicitRelation: simplifyCore(sub(F, num(C))) };
}

/** If `e` is `a·x + b` (a, b constant), return `{ a, b }`, else `null`. */
function linearCoeffs(e: Expr, x: string): { a: number; b: number } | null {
  try {
    const at0 = evalExpr(e, { [x]: 0 });
    const at1 = evalExpr(e, { [x]: 1 });
    const a = at1 - at0;
    const b = at0;
    // verify linearity at a third point
    const at2 = evalExpr(e, { [x]: 2 });
    if (Math.abs(at2 - (2 * a + b)) > 1e-9) return null;
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    return { a, b };
  } catch (err) {
    if (err instanceof StepLimitError) throw err;
    return null;
  }
}

// -- series/summation --------------------------------------------------------

/**
 * Recognizes `e` as a geometric series term `coeff · base^(a·variable + b)`
 * (`coeff` and `base` constant w.r.t. `variable`; `coeff` defaults to 1 if
 * `e` is a bare `pow` node). Reuses {@link linearCoeffs} on the exponent, so
 * shifted/scaled exponents are handled too (e.g. `r^(2n+1)` is still
 * geometric, with ratio `r^2`). Returns the closed-form sum
 * `Σ_{k=from}^∞ coeff·base^(a·k+b)` if it converges (`|base^a| < 1`), else
 * `null` (not recognized as geometric, or doesn't converge).
 */
function tryGeometricSeriesClosedForm(
  e: Expr,
  variable: string,
  from: number,
  env: Record<string, number>,
): number | null {
  let coeff = 1;
  let powNode = e;
  if (e.type === "mul") {
    if (!containsVar(e.left, variable) && e.right.type === "pow") {
      coeff = evalExpr(e.left, env);
      powNode = e.right;
    } else if (!containsVar(e.right, variable) && e.left.type === "pow") {
      coeff = evalExpr(e.right, env);
      powNode = e.left;
    } else {
      return null;
    }
  } else if (e.type !== "pow") {
    return null;
  }
  if (powNode.type !== "pow" || containsVar(powNode.base, variable)) return null;
  const lin = linearCoeffs(powNode.exp, variable);
  if (!lin) return null;
  const base = evalExpr(powNode.base, env);
  const ratio = base ** lin.a;
  if (!Number.isFinite(ratio) || Math.abs(ratio) >= 1) return null;
  const firstExponent = lin.a * from + lin.b;
  const firstTerm = coeff * base ** firstExponent;
  return firstTerm / (1 - ratio);
}

/**
 * Numeric partial-sum fallback for {@link Symbolic.sumSeries} when no closed
 * form is recognized: sums terms until several consecutive terms fall below
 * a tolerance relative to the running total. If that per-term check alone
 * doesn't confirm convergence within the term budget, tries
 * {@link estimateConvergentTail} on the remainder before throwing
 * {@link SeriesDivergesError} -- which still throws if the terms are
 * visibly growing instead of shrinking, or if neither check confirms
 * convergence.
 */
function sumSeriesNumeric(e: Expr, variable: string, from: number, env: Record<string, number>): number {
  const f = compileCounted(e);
  const tolerance = 1e-12;
  const maxTerms = 200_000;
  let total = 0;
  let consecutiveSmall = 0;
  let firstTermMag = 0;
  for (let i = 0; i < maxTerms; i++) {
    const k = from + i;
    const term = f({ ...env, [variable]: k });
    if (!Number.isFinite(term)) throw new SeriesDivergesError(`sumSeries: term at index ${k} is not finite.`);
    if (i === 0) firstTermMag = Math.abs(term) || 1;
    total += term;
    if (Math.abs(term) < tolerance * Math.max(1, Math.abs(total))) {
      consecutiveSmall++;
      if (consecutiveSmall >= 5) return total;
    } else {
      consecutiveSmall = 0;
    }
    if (i > 100 && Math.abs(term) > firstTermMag * 10) {
      throw new SeriesDivergesError(
        "sumSeries: terms are growing (not shrinking toward 0) -- the series appears to diverge.",
      );
    }
  }
  const tail = estimateConvergentTail((x: number) => f({ ...env, [variable]: x }), from + maxTerms);
  if (tail !== null) return total + tail;
  throw new SeriesDivergesError(
    `sumSeries: did not converge to within tolerance after ${maxTerms} terms -- the series may converge too slowly to sum numerically, or may not converge at all.`,
  );
}

/**
 * Integral-test tail estimate for `Σ_{k=start}^∞ f(k)`, used by
 * {@link sumSeriesNumeric} once the per-term stopping rule alone can't
 * confirm convergence within its term budget (the case a per-term check
 * structurally can't handle: a polynomially-decaying tail like `1/n^2`,
 * where individual terms shrink far slower than any fixed tolerance
 * requires, even though the tail itself is provably small).
 *
 * Estimates the tail by numerically integrating `f` over successively
 * doubling intervals `[start, 2·start], [2·start, 4·start], ...` (each via
 * {@link Numerical.adaptiveSimpson}) and accumulating them, rather than
 * attempting one improper integral to infinity. This doubling scheme is
 * itself the confirmation of convergence, not just a computation of the
 * answer: for `f(x) ~ C/x^p` with `p > 1`, each doubling's integral
 * contribution shrinks geometrically (by a factor of `2^(p-1)`) as the
 * interval moves outward, so the increments visibly shrinking toward zero
 * *is* the integral test passing; for a genuinely divergent tail (e.g.
 * `f(x) = 1/x`, harmonic), each doubling contributes very close to the same
 * amount (`∫ 1/x dx` over `[N, 2N]` is `ln 2` regardless of `N`) and never
 * shrinks, so the loop exhausts its budget and returns `null` -- the
 * existing divergence behavior for that case is unchanged.
 *
 * Returns `null` (never a wrong number) whenever the tail can't be
 * confirmed convergent, so the caller falls through to its own
 * `SeriesDivergesError`.
 */
function estimateConvergentTail(f: (x: number) => number, start: number): number | null {
  let lo = start;
  let width = Math.max(1, start);
  let tail = 0;
  let prevIncrement = Number.POSITIVE_INFINITY;
  const MAX_DOUBLINGS = 40;
  for (let d = 0; d < MAX_DOUBLINGS; d++) {
    const hi = lo + width;
    const increment = Numerical.adaptiveSimpson(f, lo, hi);
    if (!Number.isFinite(increment)) return null;
    tail += increment;
    if (d > 5 && Math.abs(increment) > Math.abs(prevIncrement) * 1.5) return null; // growing, not shrinking -- doesn't confirm convergence
    if (Math.abs(increment) < 1e-13 * Math.max(1, Math.abs(tail)) && d > 2) return tail;
    prevIncrement = increment;
    lo = hi;
    width *= 2;
  }
  return null;
}

/** If `e` is `a·x^2 + b·x + c` (a, b, c constant), return `{ a, b, c }`, else `null`. */
function quadraticCoeffs(e: Expr, x: string): { a: number; b: number; c: number } | null {
  try {
    const at0 = evalExpr(e, { [x]: 0 });
    const at1 = evalExpr(e, { [x]: 1 });
    const atm1 = evalExpr(e, { [x]: -1 });
    const c = at0;
    const a = (at1 + atm1) / 2 - c;
    const b = (at1 - atm1) / 2;
    // verify quadratic-ness at a fourth point
    const at2 = evalExpr(e, { [x]: 2 });
    if (Math.abs(at2 - (4 * a + 2 * b + c)) > 1e-9) return null;
    if (![a, b, c].every(Number.isFinite)) return null;
    return { a, b, c };
  } catch (err) {
    if (err instanceof StepLimitError) throw err;
    return null;
  }
}

/** If `e` is `x` or `x^n` (positive integer n), return `n`, else `null`. */
function xPowerDegree(e: Expr, x: string): number | null {
  if (e.type === "var" && e.name === x) return 1;
  if (
    e.type === "pow" &&
    e.base.type === "var" &&
    e.base.name === x &&
    e.exp.type === "const" &&
    Number.isInteger(e.exp.value) &&
    e.exp.value >= 1
  ) {
    return e.exp.value;
  }
  return null;
}

const BY_PARTS_FUNCS = new Set<FuncName>(["sin", "cos", "exp"]);
function isByPartsFunc(name: FuncName): boolean {
  return BY_PARTS_FUNCS.has(name);
}

/** ∫ x^n · f dx via repeated integration by parts, reducing the polynomial degree by 1 each step. */
function ibpPolyTimesFunc(n: number, f: Expr, x: string): Expr {
  if (n === 0) return integ(f, x);
  const antideriv = integ(f, x);
  const xn = n === 1 ? v(x) : pow(v(x), num(n));
  const term = mul(xn, antideriv);
  const rest = ibpPolyTimesFunc(n - 1, antideriv, x);
  return sub(term, mul(num(n), rest));
}

// -- evaluation -------------------------------------------------------------
function evalExpr(e: Expr, env: Record<string, number>): number {
  tick();
  switch (e.type) {
    case "const":
      return e.value;
    case "var":
      return env[e.name] ?? Number.NaN;
    case "add":
      return evalExpr(e.left, env) + evalExpr(e.right, env);
    case "sub":
      return evalExpr(e.left, env) - evalExpr(e.right, env);
    case "mul":
      return evalExpr(e.left, env) * evalExpr(e.right, env);
    case "div":
      return evalExpr(e.left, env) / evalExpr(e.right, env);
    case "pow":
      return evalExpr(e.base, env) ** evalExpr(e.exp, env);
    case "neg":
      return -evalExpr(e.arg, env);
    case "func": {
      const a = evalExpr(e.arg, env);
      const name = e.name;
      switch (name) {
        case "sin":
          return Math.sin(a);
        case "cos":
          return Math.cos(a);
        case "tan":
          return Math.tan(a);
        case "exp":
          return Math.exp(a);
        case "ln":
          return Math.log(a);
        case "sqrt":
          return Math.sqrt(a);
        case "asin":
          return Math.asin(a);
        case "acos":
          return Math.acos(a);
        case "atan":
          return Math.atan(a);
        case "sinh":
          return Math.sinh(a);
        case "cosh":
          return Math.cosh(a);
        case "tanh":
          return Math.tanh(a);
        case "cot":
          return cotImpl(a);
        case "sec":
          return secImpl(a);
        case "csc":
          return cscImpl(a);
        case "asinh":
          return Math.asinh(a);
        case "acosh":
          return Math.acosh(a);
        case "atanh":
          return Math.atanh(a);
        case "coth":
          return cothImpl(a);
        case "sech":
          return sechImpl(a);
        case "csch":
          return cschImpl(a);
        case "acot":
          return acotImpl(a);
        case "asec":
          return asecImpl(a);
        case "acsc":
          return acscImpl(a);
        case "acoth":
          return acothImpl(a);
        case "asech":
          return asechImpl(a);
        case "acsch":
          return acschImpl(a);
        case "abs":
          return Math.abs(a);
        case "log10":
          return Math.log10(a);
        case "log2":
          return Math.log2(a);
        case "cbrt":
          return Math.cbrt(a);
        case "floor":
          return Math.floor(a);
        case "ceil":
          return Math.ceil(a);
        case "round":
          return Math.round(a);
        case "sign":
          return Math.sign(a);
        case "trunc":
          return Math.trunc(a);
        case "expm1":
          return Math.expm1(a);
        case "log1p":
          return Math.log1p(a);
        case "sigmoid":
          return sigmoidImpl(a);
        case "erf":
          return SpecialFunctions.erf(a);
        case "relu":
          return Math.max(a, 0);
      }
      throw new Error(`Unhandled function: ${name}`);
    }
    case "call2":
      return BINARY_FUNC_IMPLS[e.name](evalExpr(e.left, env), evalExpr(e.right, env));
    case "cmp":
      return CMP_IMPLS[e.op](evalExpr(e.left, env), evalExpr(e.right, env)) ? 1 : 0;
    case "piecewise": {
      for (const br of e.branches) {
        if (evalExpr(br.cond, env) !== 0) return evalExpr(br.expr, env);
      }
      return evalExpr(e.otherwise, env);
    }
    case "sum":
      return evalSum(e, env);
    case "product":
      return evalProduct(e, env);
  }
}

/**
 * Delegates entirely to {@link Symbolic.sumSeries}'s existing finite-loop /
 * geometric-closed-form / numeric-tail-convergence logic (`to` may be
 * `Infinity`, same convention `sumSeries` itself uses for an infinite
 * series) -- shared by {@link evalExpr} and {@link compileExpr} so neither
 * reimplements it.
 */
function evalSum(e: Extract<Expr, { type: "sum" }>, env: Record<string, number>): number {
  const from = Math.round(evalExpr(e.from, env));
  const to = evalExpr(e.to, env);
  return Symbolic.sumSeries(e.body, from, Number.isFinite(to) ? Math.round(to) : to, e.variable, env);
}

/**
 * Unlike {@link evalSum}, an infinite product's convergence isn't handled --
 * v1 only supports finite bounds (mirrors {@link ProductNotDifferentiableError}'s
 * scope note on `differentiate`). Shared by {@link evalExpr} and {@link compileExpr}.
 */
function evalProduct(e: Extract<Expr, { type: "product" }>, env: Record<string, number>): number {
  const from = Math.round(evalExpr(e.from, env));
  const to = evalExpr(e.to, env);
  if (!Number.isFinite(to)) throw new Error("product (Π): only finite upper bounds are supported.");
  const roundedTo = Math.round(to);
  if (from > roundedTo) return 1; // empty product
  const f = compileCounted(e.body);
  let total = 1;
  for (let k = from; k <= roundedTo; k++) total *= f({ ...env, [e.variable]: k });
  return total;
}

// -- compilation --------------------------------------------------------------
/** {@link compileExpr} for a loop inside a budgeted operation (a `sum` in an integrand): each call counts the nodes of `e`. */
function compileCounted(e: Expr): (env: Record<string, number>) => number {
  const f = compileExpr(e);
  if (!counting) return f;
  const cost = nodeCount(e);
  return (env) => {
    tick(cost);
    return f(env);
  };
}

const cotImpl = (x: number): number => 1 / Math.tan(x);
const secImpl = (x: number): number => 1 / Math.cos(x);
const cscImpl = (x: number): number => 1 / Math.sin(x);
const cothImpl = (x: number): number => 1 / Math.tanh(x);
const sechImpl = (x: number): number => 1 / Math.cosh(x);
const cschImpl = (x: number): number => 1 / Math.sinh(x);
// Inverse reciprocal-trig/hyperbolic functions expressed via their reciprocal-argument
// counterparts (e.g. arcsec(x) = arccos(1/x)) — JS's Math object has no direct equivalents.
const acotImpl = (x: number): number => Math.PI / 2 - Math.atan(x);
const asecImpl = (x: number): number => Math.acos(1 / x);
const acscImpl = (x: number): number => Math.asin(1 / x);
const acothImpl = (x: number): number => Math.atanh(1 / x);
const asechImpl = (x: number): number => Math.acosh(1 / x);
const acschImpl = (x: number): number => Math.asinh(1 / x);
const sigmoidImpl = (x: number): number => 1 / (1 + Math.exp(-x));

const FUNC_IMPLS: Record<FuncName, (x: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  exp: Math.exp,
  ln: Math.log,
  sqrt: Math.sqrt,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  cot: cotImpl,
  sec: secImpl,
  csc: cscImpl,
  asinh: Math.asinh,
  acosh: Math.acosh,
  atanh: Math.atanh,
  coth: cothImpl,
  sech: sechImpl,
  csch: cschImpl,
  acot: acotImpl,
  asec: asecImpl,
  acsc: acscImpl,
  acoth: acothImpl,
  asech: asechImpl,
  acsch: acschImpl,
  abs: Math.abs,
  log10: Math.log10,
  log2: Math.log2,
  cbrt: Math.cbrt,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  sign: Math.sign,
  trunc: Math.trunc,
  expm1: Math.expm1,
  log1p: Math.log1p,
  sigmoid: sigmoidImpl,
  erf: SpecialFunctions.erf,
  relu: (x: number) => Math.max(x, 0),
};

const BINARY_FUNC_IMPLS: Record<BinaryFuncName, (a: number, b: number) => number> = {
  atan2: Math.atan2,
  hypot: Math.hypot,
  min: Math.min,
  max: Math.max,
  gcd: intGcd,
  lcm: (a, b) => Math.abs(a * b) / intGcd(a, b),
};

const CMP_IMPLS: Record<CmpOp, (a: number, b: number) => boolean> = {
  lt: (a, b) => a < b,
  le: (a, b) => a <= b,
  gt: (a, b) => a > b,
  ge: (a, b) => a >= b,
  eq: (a, b) => a === b,
  ne: (a, b) => a !== b,
};

function compileExpr(e: Expr): (env: Record<string, number>) => number {
  switch (e.type) {
    case "const": {
      const value = e.value;
      return () => value;
    }
    case "var": {
      const name = e.name;
      return (env) => env[name] ?? Number.NaN;
    }
    case "add": {
      const l = compileExpr(e.left);
      const r = compileExpr(e.right);
      return (env) => l(env) + r(env);
    }
    case "sub": {
      const l = compileExpr(e.left);
      const r = compileExpr(e.right);
      return (env) => l(env) - r(env);
    }
    case "mul": {
      const l = compileExpr(e.left);
      const r = compileExpr(e.right);
      return (env) => l(env) * r(env);
    }
    case "div": {
      const l = compileExpr(e.left);
      const r = compileExpr(e.right);
      return (env) => l(env) / r(env);
    }
    case "pow": {
      const b = compileExpr(e.base);
      const p = compileExpr(e.exp);
      return (env) => b(env) ** p(env);
    }
    case "neg": {
      const a = compileExpr(e.arg);
      return (env) => -a(env);
    }
    case "func": {
      const a = compileExpr(e.arg);
      const impl = FUNC_IMPLS[e.name];
      return (env) => impl(a(env));
    }
    case "call2": {
      const l = compileExpr(e.left);
      const r = compileExpr(e.right);
      const impl = BINARY_FUNC_IMPLS[e.name];
      return (env) => impl(l(env), r(env));
    }
    case "cmp": {
      const l = compileExpr(e.left);
      const r = compileExpr(e.right);
      const impl = CMP_IMPLS[e.op];
      return (env) => (impl(l(env), r(env)) ? 1 : 0);
    }
    case "piecewise": {
      const branches = e.branches.map((br) => ({ cond: compileExpr(br.cond), expr: compileExpr(br.expr) }));
      const otherwise = compileExpr(e.otherwise);
      return (env) => {
        for (const br of branches) {
          if (br.cond(env) !== 0) return br.expr(env);
        }
        return otherwise(env);
      };
    }
    // Not pre-compiled further -- evalSum/evalProduct each recompile the body
    // per call via Symbolic.sumSeries/compileExpr(e.body), matching evalExpr's
    // own approach (this is a rare node type, not the hot per-sample path
    // compile() is meant to speed up).
    case "sum":
      return (env) => evalSum(e, env);
    case "product":
      return (env) => evalProduct(e, env);
  }
}

// -- exact (Rational) and structure-aware evaluation -------------------------
// Moved here from graphculator's app-level rational-eval.ts/structure-eval.ts:
// these are generic "evaluate an Expr over an alternate algebra" utilities
// with no graphing-calculator-specific logic, so they belong alongside
// evalExpr/compileExpr where this file's own exhaustiveness checking keeps
// them in sync with new Expr variants automatically.

/** Maps a {@link Rational.compare} result (-1/0/1) to a truth value per {@link CmpOp}. */
const CMP_FROM_COMPARE: Record<CmpOp, (c: number) => boolean> = {
  lt: (c) => c < 0,
  le: (c) => c <= 0,
  gt: (c) => c > 0,
  ge: (c) => c >= 0,
  eq: (c) => c === 0,
  ne: (c) => c !== 0,
};

/** The exact value `evaluateExact` gives a constant; see its documentation for the rule. */
function exactConstant(value: number): Rational {
  if (value === Math.PI || value === Math.E)
    throw new Error(`"${value === Math.PI ? "pi" : "e"}" is not exactly representable as a Rational`);
  const r = Rational.fromNumber(value);
  return r.toNumber() === value ? r : fromDecimalString(value);
}

function evalExprExact(e: Expr, env: Record<string, Rational>): Rational {
  switch (e.type) {
    case "const":
      return exactConstant(e.value);
    case "var": {
      const value = env[e.name];
      if (!value) throw new Error(`No exact value bound for "${e.name}"`);
      return value;
    }
    case "add":
      return evalExprExact(e.left, env).add(evalExprExact(e.right, env));
    case "sub":
      return evalExprExact(e.left, env).subtract(evalExprExact(e.right, env));
    case "mul":
      return evalExprExact(e.left, env).multiply(evalExprExact(e.right, env));
    case "div":
      return evalExprExact(e.left, env).divide(evalExprExact(e.right, env));
    case "pow": {
      const exponent = evalExprExact(e.exp, env);
      if (exponent.denominator !== 1n) throw new Error("Exact pow requires an integer exponent");
      return evalExprExact(e.base, env).pow(Number(exponent.numerator));
    }
    case "neg":
      return evalExprExact(e.arg, env).negate();
    case "func":
      throw new Error(`"${e.name}" is not exactly representable as a Rational`);
    case "call2":
      throw new Error(`"${e.name}" is not exactly representable as a Rational`);
    case "cmp": {
      const l = evalExprExact(e.left, env);
      const r = evalExprExact(e.right, env);
      const truth = CMP_FROM_COMPARE[e.op](l.compare(r));
      return truth ? Rational.One : Rational.Zero;
    }
    case "piecewise": {
      for (const branch of e.branches) {
        if (!evalExprExact(branch.cond, env).isZero()) return evalExprExact(branch.expr, env);
      }
      return evalExprExact(e.otherwise, env);
    }
    case "sum":
      throw new Error("sum (Σ) is not exactly representable as a Rational");
    case "product":
      throw new Error("product (Π) is not exactly representable as a Rational");
  }
}

const ORDERING_CMP_OPS = new Set<CmpOp>(["lt", "le", "gt", "ge"]);

function evalExprOverStructure<T>(e: Expr, structure: Structure<T>, env: Record<string, T>): T {
  switch (e.type) {
    case "const":
      return structure.wrap(e.value);
    case "var": {
      const value = env[e.name];
      if (value === undefined) throw new Error(`No value bound for "${e.name}"`);
      return structure.wrap(value);
    }
    case "add":
      return structure.add(
        evalExprOverStructure(e.left, structure, env),
        evalExprOverStructure(e.right, structure, env),
      );
    case "sub":
      return structure.subtract(
        evalExprOverStructure(e.left, structure, env),
        evalExprOverStructure(e.right, structure, env),
      );
    case "mul":
      return structure.multiply(
        evalExprOverStructure(e.left, structure, env),
        evalExprOverStructure(e.right, structure, env),
      );
    case "div":
      return structure.divide(
        evalExprOverStructure(e.left, structure, env),
        evalExprOverStructure(e.right, structure, env),
      );
    case "pow": {
      if (e.exp.type !== "const" || !Number.isInteger(e.exp.value)) {
        throw new Error("Structure-aware pow requires a literal integer exponent");
      }
      return structure.multiplyPower(evalExprOverStructure(e.base, structure, env), e.exp.value);
    }
    case "neg":
      return structure.negative(evalExprOverStructure(e.arg, structure, env));
    case "func":
      throw new Error(`"${e.name}" has no meaning over this structure`);
    case "call2":
      throw new Error(`"${e.name}" has no meaning over this structure`);
    case "cmp": {
      if (ORDERING_CMP_OPS.has(e.op)) {
        throw new Error(`Ordering comparisons ("${e.op}") have no general meaning over this structure`);
      }
      const l = evalExprOverStructure(e.left, structure, env);
      const r = evalExprOverStructure(e.right, structure, env);
      const equal = structure.equality(l, r);
      const truth = e.op === "eq" ? equal : !equal;
      return truth ? structure.one : structure.zero;
    }
    case "piecewise": {
      for (const branch of e.branches) {
        const condValue = evalExprOverStructure(branch.cond, structure, env);
        if (!structure.equality(condValue, structure.zero)) {
          return evalExprOverStructure(branch.expr, structure, env);
        }
      }
      return evalExprOverStructure(e.otherwise, structure, env);
    }
    case "sum":
      throw new Error("sum (Σ) has no general meaning over this structure");
    case "product":
      throw new Error("product (Π) has no general meaning over this structure");
  }
}

/** The value of a literal integer exponent (`3`, `-2`, `-(2)`), or `undefined` for anything else. */
function literalInteger(e: Expr): number | undefined {
  if (e.type === "const") return Number.isSafeInteger(e.value) ? e.value : undefined;
  if (e.type === "neg") {
    const inner = literalInteger(e.arg);
    return inner === undefined ? undefined : -inner;
  }
  return undefined;
}

/**
 * `base.pow(n)`, with the lower bound of an even power held at 0: a square is
 * never negative, but `Interval.pow` rounds every bound outward, which turns
 * an exact 0 into `-Number.MIN_VALUE`.
 */
function intervalIntegerPower(base: Interval, n: number): Interval {
  const power = base.pow(n);
  return n > 0 && n % 2 === 0 && power.lo < 0 ? new Interval(0, power.hi) : power;
}

const noIntervalForm = (what: string): Error => new Error(`${what} has no interval form`);

function evalExprInterval(e: Expr, env: Record<string, Interval>): Interval {
  switch (e.type) {
    case "const":
      if (!Number.isFinite(e.value)) throw noIntervalForm(`The constant ${e.value}`);
      return Number.isSafeInteger(e.value) ? Interval.point(e.value) : enclosingDouble(e.value);
    case "var": {
      const value = env[e.name];
      if (value === undefined) throw new Error(`No interval bound for "${e.name}"`);
      return value;
    }
    case "add":
      return evalExprInterval(e.left, env).add(evalExprInterval(e.right, env));
    case "sub":
      return evalExprInterval(e.left, env).subtract(evalExprInterval(e.right, env));
    case "mul":
      return evalExprInterval(e.left, env).multiply(evalExprInterval(e.right, env));
    case "div":
      return evalExprInterval(e.left, env).divide(evalExprInterval(e.right, env));
    case "pow": {
      const base = evalExprInterval(e.base, env);
      const n = literalInteger(e.exp);
      if (n !== undefined) {
        const power = intervalIntegerPower(base, Math.abs(n));
        return n >= 0 ? power : Interval.point(1).divide(power);
      }
      if (!(base.lo > 0)) {
        throw new Error("Interval pow with an exponent that is not a literal integer requires a positive base");
      }
      return evalExprInterval(e.exp, env).multiply(base.log()).exp();
    }
    case "neg":
      return evalExprInterval(e.arg, env).negate();
    case "func": {
      const arg = evalExprInterval(e.arg, env);
      switch (e.name) {
        case "sin":
          return arg.sin();
        case "cos":
          return arg.cos();
        case "exp":
          return arg.exp();
        case "ln":
          return arg.log();
        case "sqrt":
          return arg.sqrt();
        case "abs":
          return arg.abs();
        default:
          throw noIntervalForm(`"${e.name}"`);
      }
    }
    case "call2":
      throw noIntervalForm(`"${e.name}"`);
    case "cmp":
      throw noIntervalForm(`A comparison ("${e.op}")`);
    case "piecewise":
      throw noIntervalForm("piecewise");
    case "sum":
      throw noIntervalForm("sum (Σ)");
    case "product":
      throw noIntervalForm("product (Π)");
  }
}

// -- rendering --------------------------------------------------------------
const PREC: Record<string, number> = { add: 1, sub: 1, mul: 2, div: 2, neg: 3, pow: 4, cmp: 0 };
function render(e: Expr, parentPrec: number): string {
  tick();
  switch (e.type) {
    case "const":
      return wrapNegativeBase(`${e.value}`, e.value, parentPrec);
    case "var":
      return e.name;
    case "func":
      return `${e.name}(${render(e.arg, 0)})`;
    case "call2":
      return `${e.name}(${render(e.left, 0)}, ${render(e.right, 0)})`;
    case "neg":
      return wrap(`-${render(e.arg, PREC.neg)}`, PREC.neg, parentPrec);
    case "pow":
      return wrap(`${render(e.base, PREC.pow + 1)}^${render(e.exp, PREC.pow)}`, PREC.pow, parentPrec);
    case "add":
      return wrap(`${render(e.left, PREC.add)} + ${render(e.right, PREC.add)}`, PREC.add, parentPrec);
    case "sub":
      return wrap(`${render(e.left, PREC.sub)} - ${render(e.right, PREC.sub + 1)}`, PREC.sub, parentPrec);
    case "mul":
      return wrap(`${render(e.left, PREC.mul)}*${render(e.right, PREC.mul + 1)}`, PREC.mul, parentPrec);
    case "div":
      return wrap(`${render(e.left, PREC.div)}/${render(e.right, PREC.div + 1)}`, PREC.div, parentPrec);
    case "cmp": {
      const opStr = CMP_OP_TEXT[e.op];
      return wrap(`${render(e.left, PREC.cmp + 1)}${opStr}${render(e.right, PREC.cmp + 1)}`, PREC.cmp, parentPrec);
    }
    case "piecewise": {
      const parts = e.branches.map((br) => `${render(br.cond, 0)}, ${render(br.expr, 0)}`);
      return `piecewise(${parts.join(", ")}, ${render(e.otherwise, 0)})`;
    }
    case "sum":
      return `sum(${e.variable}, ${render(e.from, 0)}, ${render(e.to, 0)}, ${render(e.body, 0)})`;
    case "product":
      return `product(${e.variable}, ${render(e.from, 0)}, ${render(e.to, 0)}, ${render(e.body, 0)})`;
  }
}
const wrap = (s: string, prec: number, parentPrec: number): string => (prec < parentPrec ? `(${s})` : s);

/**
 * A constant's text, in parentheses when it is negative and the base of a power: `(-2)^x` is not `-2^x`, which reads
 * as `-(2^x)`. Everywhere else the sign needs none (`x^-2`, `3*-2` and `x - -2` parse as they are meant).
 */
const wrapNegativeBase = (s: string, value: number, parentPrec: number): string =>
  value < 0 && parentPrec > PREC.pow ? `(${s})` : s;

/** Plain-text infix spelling for each `CmpOp`, matching what the parser's `comparison()` tier accepts. */
const CMP_OP_TEXT: Record<CmpOp, string> = { lt: "<", le: "<=", gt: ">", ge: ">=", eq: "==", ne: "!=" };

// -- LaTeX rendering ----------------------------------------------------------
const LATEX_FUNCS: Partial<Record<FuncName, string>> = {
  sin: "\\sin",
  cos: "\\cos",
  tan: "\\tan",
  exp: "\\exp",
  ln: "\\ln",
  asin: "\\arcsin",
  acos: "\\arccos",
  atan: "\\arctan",
  sinh: "\\sinh",
  cosh: "\\cosh",
  tanh: "\\tanh",
  cot: "\\cot",
  sec: "\\sec",
  csc: "\\csc",
  coth: "\\coth",
  // \sech/\csch and arc-hyperbolic names aren't standard LaTeX commands —
  // render via \operatorname, same convention KaTeX/MathJax use for them.
  sech: "\\operatorname{sech}",
  csch: "\\operatorname{csch}",
  asinh: "\\operatorname{arcsinh}",
  acosh: "\\operatorname{arccosh}",
  atanh: "\\operatorname{arctanh}",
  acot: "\\operatorname{arccot}",
  asec: "\\operatorname{arcsec}",
  acsc: "\\operatorname{arccsc}",
  acoth: "\\operatorname{arccoth}",
  asech: "\\operatorname{arcsech}",
  acsch: "\\operatorname{arccsch}",
  round: "\\operatorname{round}",
  sign: "\\operatorname{sgn}",
  trunc: "\\operatorname{trunc}",
  expm1: "\\operatorname{expm1}",
  log1p: "\\operatorname{log1p}",
  sigmoid: "\\operatorname{sigmoid}",
  erf: "\\operatorname{erf}",
  relu: "\\operatorname{relu}",
};

/** LaTeX commands for `BinaryFuncName`s — `\min`/`\max`/`\gcd` are standard LaTeX; the rest use `\operatorname`. */
const LATEX_BINARY_FUNCS: Record<BinaryFuncName, string> = {
  atan2: "\\operatorname{atan2}",
  hypot: "\\operatorname{hypot}",
  min: "\\min",
  max: "\\max",
  gcd: "\\gcd",
  lcm: "\\operatorname{lcm}",
};

function toLatexRec(e: Expr, parentPrec: number): string {
  switch (e.type) {
    case "const":
      if (Math.abs(e.value - Math.PI) < 1e-12) return "\\pi";
      if (Math.abs(e.value - Math.E) < 1e-12) return "e";
      return wrapNegativeBase(`${e.value}`, e.value, parentPrec);
    case "var":
      return e.name;
    case "func":
      if (e.name === "sqrt") return `\\sqrt{${toLatexRec(e.arg, 0)}}`;
      if (e.name === "cbrt") return `\\sqrt[3]{${toLatexRec(e.arg, 0)}}`;
      if (e.name === "abs") return `\\left|${toLatexRec(e.arg, 0)}\\right|`;
      if (e.name === "floor") return `\\left\\lfloor ${toLatexRec(e.arg, 0)}\\right\\rfloor`;
      if (e.name === "ceil") return `\\left\\lceil ${toLatexRec(e.arg, 0)}\\right\\rceil`;
      if (e.name === "log10") return `\\log_{10}\\left(${toLatexRec(e.arg, 0)}\\right)`;
      if (e.name === "log2") return `\\log_{2}\\left(${toLatexRec(e.arg, 0)}\\right)`;
      return `${LATEX_FUNCS[e.name]}\\left(${toLatexRec(e.arg, 0)}\\right)`;
    case "call2":
      return `${LATEX_BINARY_FUNCS[e.name]}\\left(${toLatexRec(e.left, 0)}, ${toLatexRec(e.right, 0)}\\right)`;
    case "neg":
      return wrap(`-${toLatexRec(e.arg, PREC.neg)}`, PREC.neg, parentPrec);
    case "pow":
      return wrap(`${toLatexRec(e.base, PREC.pow + 1)}^{${toLatexRec(e.exp, 0)}}`, PREC.pow, parentPrec);
    case "add":
      return wrap(`${toLatexRec(e.left, PREC.add)} + ${toLatexRec(e.right, PREC.add)}`, PREC.add, parentPrec);
    case "sub":
      return wrap(`${toLatexRec(e.left, PREC.sub)} - ${toLatexRec(e.right, PREC.sub + 1)}`, PREC.sub, parentPrec);
    case "mul":
      return wrap(`${toLatexRec(e.left, PREC.mul)} \\cdot ${toLatexRec(e.right, PREC.mul + 1)}`, PREC.mul, parentPrec);
    case "div":
      // \frac is self-delimiting — never needs outer parens.
      return `\\frac{${toLatexRec(e.left, 0)}}{${toLatexRec(e.right, 0)}}`;
    case "cmp": {
      const latexOp = CMP_OP_LATEX[e.op];
      return wrap(
        `${toLatexRec(e.left, PREC.cmp + 1)} ${latexOp} ${toLatexRec(e.right, PREC.cmp + 1)}`,
        PREC.cmp,
        parentPrec,
      );
    }
    case "piecewise": {
      // \begin{cases} is self-delimiting -- never needs outer parens, same as \frac.
      // No space directly after the "\\" row separator: latexToInfix's
      // cleaning regex (which strips LaTeX spacing commands like `\ `) would
      // otherwise eat the second backslash, seeing "\<space>" and mangling
      // the separator down to a single backslash -- verified empirically.
      const rows = e.branches.map((br) => `${toLatexRec(br.expr, 0)} & ${toLatexRec(br.cond, 0)}`);
      rows.push(`${toLatexRec(e.otherwise, 0)} & \\text{otherwise}`);
      return `\\begin{cases}${rows.join("\\\\")}\\end{cases}`;
    }
    // \sum_{}^{}/\prod_{}^{} are self-delimiting via their sub/superscript,
    // same as \frac/\begin{cases} above -- never need outer parens.
    case "sum":
      return `\\sum_{${e.variable}=${toLatexRec(e.from, 0)}}^{${toLatexRec(e.to, 0)}} ${toLatexRec(e.body, 0)}`;
    case "product":
      return `\\prod_{${e.variable}=${toLatexRec(e.from, 0)}}^{${toLatexRec(e.to, 0)}} ${toLatexRec(e.body, 0)}`;
  }
}

/** LaTeX symbol for each `CmpOp`. */
const CMP_OP_LATEX: Record<CmpOp, string> = { lt: "<", le: "\\leq", gt: ">", ge: "\\geq", eq: "=", ne: "\\neq" };

// -- LaTeX parsing (fromLatex) ------------------------------------------------
const LATEX_FUNC_NAMES: Partial<Record<string, FuncName>> = Object.fromEntries(
  Object.entries(LATEX_FUNCS)
    .filter(([, latex]) => !latex.startsWith("\\operatorname"))
    .map(([name, latex]) => [latex, name as FuncName]),
);

/** Reverse lookup for the `\operatorname{name}` functions in {@link LATEX_FUNCS} (e.g. `sech` -> `"sech"`). */
const OPERATORNAME_FUNC_NAMES: Partial<Record<string, FuncName>> = Object.fromEntries(
  Object.entries(LATEX_FUNCS)
    .filter((entry): entry is [string, string] => entry[1].startsWith("\\operatorname"))
    .map(([name, latex]) => [/\\operatorname\{(\w+)\}/.exec(latex)?.[1], name as FuncName]),
);

/** Reverse lookup for the standard-LaTeX-command `BinaryFuncName`s (`\min`, `\max`, `\gcd`). */
const LATEX_BINARY_FUNC_NAMES: Partial<Record<string, BinaryFuncName>> = Object.fromEntries(
  Object.entries(LATEX_BINARY_FUNCS)
    .filter((entry): entry is [BinaryFuncName, string] => !entry[1].startsWith("\\operatorname"))
    .map(([name, latex]) => [latex, name as BinaryFuncName]),
);

/** Reverse lookup for the `\operatorname{name}` `BinaryFuncName`s (`atan2`, `hypot`, `lcm`). */
const OPERATORNAME_BINARY_FUNC_NAMES: Partial<Record<string, BinaryFuncName>> = Object.fromEntries(
  Object.entries(LATEX_BINARY_FUNCS)
    .filter((entry): entry is [BinaryFuncName, string] => entry[1].startsWith("\\operatorname"))
    .map(([name, latex]) => [/\\operatorname\{(\w+)\}/.exec(latex)?.[1], name as BinaryFuncName]),
);

/** Find the index of the delimiter matching `open` at `s[start]`, honoring nesting. */
function findGroupEnd(s: string, start: number, open: string, close: string): number {
  let depth = 0;
  for (let i = start; i < s.length; i++) {
    if (s[i] === open) depth++;
    else if (s[i] === close) {
      depth--;
      if (depth === 0) return i;
    }
  }
  throw new Error(`Unmatched '${open}' in LaTeX source`);
}

/** Extract the `{...}`/`(...)`/`[...]` group starting at `s[pos]` (the opening delimiter itself). */
function extractGroup(s: string, pos: number): { content: string; next: number } {
  const open = s[pos];
  const close = open === "{" ? "}" : open === "(" ? ")" : open === "[" ? "]" : undefined;
  if (!close) throw new Error(`Expected a group starting with '{', '(' or '[' at position ${pos}`);
  const end = findGroupEnd(s, pos, open, close);
  return { content: s.slice(pos + 1, end), next: end + 1 };
}

/** Split `s` on top-level commas, ignoring commas nested inside `{}`/`()`/`[]`. */
function splitTopLevelCommas(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "{" || ch === "(" || ch === "[") depth++;
    else if (ch === "}" || ch === ")" || ch === "]") depth--;
    else if (ch === "," && depth === 0) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(s.slice(start));
  return parts;
}

/** Split `s` on top-level occurrences of a (possibly multi-char) separator, ignoring ones nested inside `{}`/`()`/`[]`. */
function splitTopLevelOn(s: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "{" || ch === "(" || ch === "[") depth++;
    else if (ch === "}" || ch === ")" || ch === "]") depth--;
    else if (depth === 0 && s.startsWith(sep, i)) {
      parts.push(s.slice(start, i));
      start = i + sep.length;
      i += sep.length - 1;
    }
  }
  parts.push(s.slice(start));
  return parts;
}

/** LaTeX command spellings for comparison operators, mapped to the plain-infix text {@link Parser.matchCmpOp} understands. */
const CMP_LATEX_CMDS: Record<string, string> = {
  "\\leq": "<=",
  "\\le": "<=",
  "\\geq": ">=",
  "\\ge": ">=",
  "\\neq": "!=",
  "\\ne": "!=",
};

/** Convert a LaTeX math string into the plain-infix syntax `Symbolic.parse`'s `Parser` understands. */
function latexToInfix(latex: string, opts: ParseOptions = {}): string {
  const cleaned = latex.replace(/\\left|\\right/g, "").replace(/(?<!\\)\\(?:,|;|!|quad|qquad| )/g, "");
  return transformLatex(cleaned, opts);
}

/**
 * Where the unbracketed argument of a function command ends under implicit multiplication: the longest
 * product of numbers, letters, `\\pi`, powers, subscripts and bracket groups starting at `start`
 * (`\\sin 2x` takes `2x`; `\\sin x\\cos x` takes just `x`). Returns `start` when there is none.
 */
function bareArgumentEnd(s: string, start: number): number {
  let j = start;
  const group = (at: number): number => {
    const open = s[at];
    return findGroupEnd(s, at, open, open === "{" ? "}" : ")") + 1;
  };
  while (j < s.length) {
    const c = s[j];
    if (/[A-Za-z0-9.]/.test(c)) {
      j++;
    } else if (c === "(" || c === "{") {
      j = group(j);
    } else if (c === "_" && s[j + 1] === "{") {
      j = group(j + 1);
    } else if (c === "^") {
      if (s[j + 1] === "{") j = group(j + 1);
      else if (s[j + 1] === "\\") j += 1 + (/^\\[a-zA-Z]+/.exec(s.slice(j + 1))?.[0].length ?? 1);
      else j += 2;
    } else if (/^\\pi(?![a-zA-Z])/.test(s.slice(j))) {
      j += 3;
    } else if (c === " " && /^ +(?:[A-Za-z0-9.({]|\\pi(?![a-zA-Z]))/.test(s.slice(j))) {
      j += s.slice(j).length - s.slice(j).trimStart().length;
    } else {
      break;
    }
  }
  return j;
}

function transformLatex(s: string, opts: ParseOptions = {}): string {
  const implicit = opts.implicitMultiplication === true;
  const strictCalls = opts.calls === "strict";
  const hostFunctions = Object.keys(opts.functions ?? {});
  let out = "";
  let i = 0;

  /**
   * Under implicit multiplication, write the `*` of a product that LaTeX spells unambiguously. Without it
   * `a\\sin(x)` would come out as `asin(x)`. Where products have to be written out, a space keeps the two names
   * apart and the parser throws. `next` is what the infix text goes on with: a name has to be kept
   * apart always, but a `(` only with strict calls, where `x\\frac12` would read as a call of `x` (by default
   * `x(...)` is a product anyway, and `sin\\frac{x}{2}` or `sin{x}`, with the name typed as letters, is a call).
   * A function of the host's is called with `(...)` only, so `f\\frac12` is a product, or an error where products
   * have to be written out.
   */
  const separate = (next: "name" | "(" = "name"): void => {
    if (next === "(" && hostFunctions.length > 0) {
      const word = /[a-zA-Z_]\w*(?=\s*$)/.exec(out)?.[0] ?? "";
      const called = hostFunctions.find((name) => {
        if (!implicit) return word === name;
        // with a function `n`, `sin{x}` is still a call of `sin`
        return word.endsWith(name) && !FUNCTION_NAMES.some((f) => f.length > name.length && word.endsWith(f));
      });
      if (called !== undefined) {
        if (!implicit) throw new Error(`Function ${called} needs parentheses: ${called}(...)`);
        out += "*";
        return;
      }
    }
    if (!/\w\s*$/.test(out)) return;
    if (implicit && (strictCalls || next === "name")) out += "*";
    else if (!implicit && next === "name") out += " "; // the parser refuses a function name with a space in it
  };

  const readGroup = (): string => {
    if (s[i] !== "{") throw new Error(`Expected '{' at position ${i} in LaTeX source: ${s}`);
    const { content, next } = extractGroup(s, i);
    i = next;
    return content;
  };

  const readGroupOrParenOrToken = (): string => {
    while (s[i] === " ") i++;
    if (s[i] === "{" || s[i] === "(") {
      const { content, next } = extractGroup(s, i);
      i = next;
      return content;
    }
    if (implicit) {
      const end = bareArgumentEnd(s, i);
      if (end > i) {
        const run = s.slice(i, end).trim();
        i = end;
        return run;
      }
    }
    const m = /^[a-zA-Z_]\w*|^\d+\.?\d*(?:[eE][+-]?\d+)?/.exec(s.slice(i));
    if (m) {
      i += m[0].length;
      return m[0];
    }
    throw new Error(`Expected an argument at position ${i} in LaTeX source: ${s}`);
  };

  /** A `{...}` group, or the one token TeX takes without braces: a digit, a letter or a `\\command`. */
  const readGroupOrToken = (): string => {
    while (s[i] === " ") i++;
    if (s[i] === "{") return readGroup();
    const m = /^(?:\\[a-zA-Z]+|[a-zA-Z0-9])/.exec(s.slice(i));
    if (!m) throw new Error(`Expected an argument at position ${i} in LaTeX source: ${s}`);
    i += m[0].length;
    return m[0];
  };

  /** A power written on a function command (`\\sin^{2}`, `\\sin^2`), or null. */
  const readFunctionPower = (): string | null => {
    if (s[i] !== "^") return null;
    i++;
    const power = readGroupOrToken();
    // `\sin^{-1}` is arcsin in most textbooks and calculators but 1/sin in strict TeX/notation; guessing
    // wrong would silently change the maths, so it is refused rather than interpreted.
    if (/^\s*-\s*1\s*$/.test(power)) {
      throw new Error(
        "Ambiguous LaTeX: a function with exponent -1 (e.g. \\sin^{-1}) may mean the inverse function or the reciprocal; " +
          "write \\arcsin(x) for the inverse, or (\\sin x)^{-1} / 1/\\sin x for the reciprocal",
      );
    }
    return power;
  };

  /** Read a `(...)`/`{...}` group holding exactly 2 comma-separated arguments, for `call2` functions. */
  const readArgPair = (): [string, string] => {
    if (s[i] !== "(" && s[i] !== "{") throw new Error(`Expected '(' at position ${i} in LaTeX source: ${s}`);
    const { content, next } = extractGroup(s, i);
    i = next;
    const parts = splitTopLevelCommas(content);
    if (parts.length !== 2)
      throw new Error(`Expected 2 comma-separated arguments at position ${i} in LaTeX source: ${s}`);
    return [parts[0], parts[1]];
  };

  while (i < s.length) {
    const ch = s[i];
    if (ch === "\\") {
      const cmdMatch = /^\\[a-zA-Z]+/.exec(s.slice(i));
      if (!cmdMatch) throw new Error(`Unsupported LaTeX construct at position ${i}: ${s.slice(i, i + 10)}`);
      const cmd = cmdMatch[0];
      i += cmd.length;
      if (cmd === "\\cdot" || cmd === "\\times") {
        out += "*";
        continue;
      }
      if (cmd === "\\pi") {
        // As text, the constant would become part of the name beside it: `a\pi` would read as the variable `api`.
        if (!implicit && (/[a-zA-Z0-9]\s*$/.test(out) || /^\s*(?:[a-zA-Z0-9]|\\pi(?![a-zA-Z]))/.test(s.slice(i)))) {
          throw new Error(
            `\\pi needs an operator between it and what is next to it, such as \\cdot, in LaTeX source: ${s} ` +
              "(or pass { implicitMultiplication: true })",
          );
        }
        separate();
        out += "pi";
        continue;
      }
      const cmpText = CMP_LATEX_CMDS[cmd];
      if (cmpText) {
        out += cmpText;
        continue;
      }
      const isRoot = cmd === "\\sqrt" && s[i] === "[";
      separate(isRoot || cmd === "\\frac" || cmd === "\\dfrac" || cmd === "\\tfrac" ? "(" : "name");
      if (cmd === "\\begin") {
        const envName = readGroup();
        if (envName !== "cases") throw new Error(`Unsupported LaTeX environment: \\begin{${envName}}`);
        const endMarker = "\\end{cases}";
        const endIdx = s.indexOf(endMarker, i);
        if (endIdx === -1) throw new Error("Unmatched \\begin{cases} in LaTeX source");
        const body = s.slice(i, endIdx);
        i = endIdx + endMarker.length;
        const rows = splitTopLevelOn(body, "\\\\");
        const parts: string[] = [];
        let otherwise: string | null = null;
        for (const row of rows) {
          if (row.trim() === "") continue;
          const cols = splitTopLevelOn(row, "&");
          if (cols.length !== 2) throw new Error(`Expected 'expr & cond' in \\begin{cases} row: ${row}`);
          const [exprPart, condPart] = cols;
          if (condPart.trim() === "\\text{otherwise}") {
            if (otherwise !== null) throw new Error("\\begin{cases} may have only one \\text{otherwise} row");
            otherwise = transformLatex(exprPart, opts);
          } else {
            const condition = condPart.replace(/^\s*\\text\{\s*(?:if|when)\s*\}/, ""); // "x & \text{if } x<0" as MathLive writes it
            parts.push(`${transformLatex(condition, opts)}, ${transformLatex(exprPart, opts)}`);
          }
        }
        if (otherwise === null) {
          throw new Error("\\begin{cases} must have exactly one \\text{otherwise} row (as its last row)");
        }
        out += `piecewise(${parts.concat(otherwise).join(", ")})`;
        continue;
      }
      if (cmd === "\\frac" || cmd === "\\dfrac" || cmd === "\\tfrac") {
        const numerator = readGroupOrToken();
        const denominator = readGroupOrToken();
        out += `((${transformLatex(numerator, opts)})/(${transformLatex(denominator, opts)}))`;
        continue;
      }
      if (cmd === "\\sqrt") {
        if (s[i] === "[") {
          const { content: root, next } = extractGroup(s, i);
          i = next;
          const arg = readGroupOrToken();
          const transformedRoot = transformLatex(root, opts).trim();
          // \sqrt[3]{...} maps to cbrt(...) rather than a fractional power so
          // negative arguments evaluate correctly (Math.cbrt(-8) = -2, but
          // (-8)^(1/3) is NaN under JS's `**`).
          out +=
            transformedRoot === "3"
              ? `cbrt(${transformLatex(arg, opts)})`
              : `((${transformLatex(arg, opts)})^(1/(${transformedRoot})))`;
        } else {
          const arg = readGroupOrToken();
          out += `sqrt(${transformLatex(arg, opts)})`;
        }
        continue;
      }
      if (cmd === "\\log") {
        let base = "10";
        if (s[i] === "_" && s[i + 1] === "{") {
          const { content, next } = extractGroup(s, i + 1);
          i = next;
          base = content.trim();
        }
        if (base !== "10" && base !== "2") {
          throw new Error(`Unsupported LaTeX construct: \\log base ${base} (only base 10 and base 2 are supported)`);
        }
        const power = readFunctionPower();
        const arg = readGroupOrParenOrToken();
        const call = `${base === "2" ? "log2" : "log10"}(${transformLatex(arg, opts)})`;
        out += power === null ? call : `${call}^(${transformLatex(power, opts)})`;
        continue;
      }
      if (cmd === "\\lfloor" || cmd === "\\lceil") {
        const closeCmd = cmd === "\\lfloor" ? "\\rfloor" : "\\rceil";
        const closeIdx = s.indexOf(closeCmd, i);
        if (closeIdx === -1) throw new Error(`Unmatched '${cmd}' in LaTeX source`);
        const inner = s.slice(i, closeIdx);
        i = closeIdx + closeCmd.length;
        out += `${cmd === "\\lfloor" ? "floor" : "ceil"}(${transformLatex(inner, opts)})`;
        continue;
      }
      if (cmd === "\\operatorname") {
        const opName = readGroup();
        if (hostFunctions.includes(opName)) {
          while (s[i] === " ") i++;
          if (s[i] !== "(") throw new Error(`Function ${opName} needs parentheses: ${opName}(...)`);
          const { content, next } = extractGroup(s, i);
          i = next;
          out += `${opName}(${transformLatex(content, opts)})`;
          continue;
        }
        const binaryName = OPERATORNAME_BINARY_FUNC_NAMES[opName];
        if (binaryName) {
          const [left, right] = readArgPair();
          out += `${binaryName}(${transformLatex(left, opts)}, ${transformLatex(right, opts)})`;
          continue;
        }
        const funcName = OPERATORNAME_FUNC_NAMES[opName];
        if (!funcName) throw new Error(`Unsupported LaTeX construct: \\operatorname{${opName}}`);
        const power = readFunctionPower();
        const arg = readGroupOrParenOrToken();
        const call = `${funcName}(${transformLatex(arg, opts)})`;
        out += power === null ? call : `${call}^(${transformLatex(power, opts)})`;
        continue;
      }
      const binaryFuncName = LATEX_BINARY_FUNC_NAMES[cmd];
      if (binaryFuncName) {
        const [left, right] = readArgPair();
        out += `${binaryFuncName}(${transformLatex(left, opts)}, ${transformLatex(right, opts)})`;
        continue;
      }
      const funcName = LATEX_FUNC_NAMES[cmd];
      if (funcName) {
        const power = readFunctionPower();
        const arg = readGroupOrParenOrToken();
        const call = `${funcName}(${transformLatex(arg, opts)})`;
        out += power === null ? call : `${call}^(${transformLatex(power, opts)})`;
        continue;
      }
      throw new Error(`Unsupported LaTeX construct: ${cmd}`);
    }
    if (ch === "|") {
      const closeIdx = s.indexOf("|", i + 1);
      if (closeIdx === -1) throw new Error("Unmatched '|' in LaTeX source");
      const inner = s.slice(i + 1, closeIdx);
      i = closeIdx + 1;
      separate();
      out += `abs(${transformLatex(inner, opts)})`;
      continue;
    }
    if (implicit && ch === "^" && /^[a-zA-Z0-9]|^\\[a-zA-Z]/.test(s.slice(i + 1))) {
      // TeX reads `x^23` as `x^2` times `3`: the exponent is one token
      const m = /^(?:\\[a-zA-Z]+|[a-zA-Z0-9])/.exec(s.slice(i + 1)) as RegExpExecArray;
      i += 1 + m[0].length;
      out += `^(${transformLatex(m[0], opts)})`;
      continue;
    }
    if (ch === "^" && s[i + 1] === "{") {
      const { content, next } = extractGroup(s, i + 1);
      i = next;
      out += `^(${transformLatex(content, opts)})`;
      continue;
    }
    if (ch === "_" && s[i + 1] === "{") {
      const { content, next } = extractGroup(s, i + 1);
      i = next;
      out += `_${content.replace(/\W/g, "")}`;
      continue;
    }
    if (ch === "{") {
      const { content, next } = extractGroup(s, i);
      i = next;
      separate("(");
      out += `(${transformLatex(content, opts)})`;
      continue;
    }
    if (ch === "=") {
      // toLatexRec's "eq" case emits a bare "=" (standard LaTeX), but the
      // parser's comparison() requires 2 chars ("==") -- translate here so
      // toLatex/fromLatex round-trips for "eq".
      out += "==";
      i++;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

// -- rational-function normalization (expand + cancel) ----------------------------
// `simplify` finishes by trying to read the expression as a quotient of two
// polynomials (over the rationals, in "atoms": variables and any subexpression that
// is not itself polynomial, such as `sin(x)`), expanding both, cancelling their
// greatest common divisor, and printing the result back out. The result is used only
// when it is strictly smaller than what `simplify` had already reached, so products
// like `(x+1)*2` that are no smaller expanded keep their form.

/** A monomial's exponent per atom, and its coefficient. */
interface PolyTerm {
  exps: number[];
  c: Rational;
}
type Poly = PolyTerm[]; // sorted by lex order descending, no zero coefficients, no duplicate monomials

const MAX_POLY_TERMS = 400;
const MAX_RATIONAL_POWER = 8;
/** Hexadecimal digits of a coefficient. Nested powers multiply its length: ((2*x)^1000)^1000 has 250,000. */
const MAX_COEFFICIENT_DIGITS = 1_000_000;
/**
 * The same for the numerator or denominator of a coefficient in a quotient, which every step of a long division can make
 * longer. A result that fits in a double has at most 256 digits; the ones on the way to a common divisor of two
 * polynomials of degree 25 can have over 900.
 */
const MAX_QUOTIENT_DIGITS = 2_000;

/** Of all coefficients together, up to which a factor that they share is looked for. */
const MAX_CONTENT_DIGITS = 10_000;

const hexDigits = (n: bigint): number => n.toString(16).length;

/**
 * Count the steps of a greatest common divisor of integers with this many digits, which takes most of the time of an
 * operation on long fractions. For two of up to 31 digits it is part of the step of the term.
 */
const tickGcd = (digitsA: number, digitsB: number): void => tick(Math.floor((digitsA * digitsB) / 1_000));

// Arithmetic on coefficients, with the steps of reducing the result.

function fractionAdd(a: Rational, b: Rational): Rational {
  if (counting) {
    const [below, otherBelow] = [hexDigits(a.denominator), hexDigits(b.denominator)];
    const above = Math.max(hexDigits(a.numerator) + otherBelow, hexDigits(b.numerator) + below);
    tickGcd(above, below + otherBelow);
  }
  return a.add(b);
}

function fractionMul(a: Rational, b: Rational): Rational {
  if (counting) {
    tickGcd(hexDigits(a.numerator) + hexDigits(b.numerator), hexDigits(a.denominator) + hexDigits(b.denominator));
  }
  return a.multiply(b);
}

function fractionDiv(a: Rational, b: Rational): Rational {
  if (counting) {
    tickGcd(hexDigits(a.numerator) + hexDigits(b.denominator), hexDigits(a.denominator) + hexDigits(b.numerator));
  }
  return a.divide(b);
}

class RatBail extends Error {}

interface RatCtx {
  /** Print fractions as fractions, and read a float as a rational only when it is exactly that decimal. */
  exact: boolean;
  atoms: Expr[];
  keys: string[];
}

function atomIndex(ctx: RatCtx, e: Expr): number {
  const key = render(e, 0);
  let i = ctx.keys.indexOf(key);
  if (i < 0) {
    i = ctx.keys.length;
    ctx.keys.push(key);
    ctx.atoms.push(e);
  }
  return i;
}

function expsCmp(a: number[], b: number[]): number {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

function expsKey(a: number[]): string {
  let end = a.length;
  while (end > 0 && !a[end - 1]) end--;
  return a.slice(0, end).join(",");
}

function polyNormalize(terms: PolyTerm[]): Poly {
  tick(terms.length);
  const byKey = new Map<string, PolyTerm>();
  for (const t of terms) {
    const k = expsKey(t.exps);
    const prev = byKey.get(k);
    if (prev) byKey.set(k, { exps: prev.exps, c: fractionAdd(prev.c, t.c) });
    else byKey.set(k, { exps: t.exps, c: t.c });
  }
  const out = [...byKey.values()].filter((t) => !t.c.isZero());
  out.sort((a, b) => expsCmp(b.exps, a.exps));
  if (out.length > MAX_POLY_TERMS) throw new RatBail();
  return out;
}

const polyConst = (c: Rational): Poly => (c.isZero() ? [] : [{ exps: [], c }]);
const polyAdd = (a: Poly, b: Poly): Poly => polyNormalize([...a, ...b]);
const polyNeg = (a: Poly): Poly => a.map((t) => ({ exps: t.exps, c: t.c.negate() }));
const polySub = (a: Poly, b: Poly): Poly => polyAdd(a, polyNeg(b));

function polyMul(a: Poly, b: Poly): Poly {
  if (a.length * b.length > MAX_POLY_TERMS * 20) throw new RatBail();
  const out: PolyTerm[] = [];
  for (const x of a) {
    for (const y of b) {
      const n = Math.max(x.exps.length, y.exps.length);
      tick(1 + n);
      const exps: number[] = [];
      for (let i = 0; i < n; i++) exps.push((x.exps[i] ?? 0) + (y.exps[i] ?? 0));
      out.push({ exps, c: fractionMul(x.c, y.c) });
    }
  }
  return polyNormalize(out);
}

function polyEqual(a: Poly, b: Poly): boolean {
  return a.length === b.length && a.every((t, i) => expsKey(t.exps) === expsKey(b[i].exps) && t.c.equals(b[i].c));
}

const polyIsConst = (a: Poly): boolean => a.length === 0 || (a.length === 1 && expsKey(a[0].exps) === "");

/** Division in lex order: `a = q*b + r` (`b` must be nonzero). */
function polyDivMod(a: Poly, b: Poly): { q: Poly; r: Poly } {
  const lead = b[0];
  let rem = a;
  const q: PolyTerm[] = [];
  const r: PolyTerm[] = [];
  let guard = 0;
  while (rem.length > 0) {
    if (++guard > 20_000) throw new RatBail();
    const t = rem[0];
    const n = Math.max(t.exps.length, lead.exps.length);
    const exps: number[] = [];
    let divisible = true;
    for (let i = 0; i < n; i++) {
      const d = (t.exps[i] ?? 0) - (lead.exps[i] ?? 0);
      if (d < 0) divisible = false;
      exps.push(d);
    }
    if (!divisible) {
      r.push(t);
      rem = rem.slice(1);
      continue;
    }
    const qt: PolyTerm = { exps, c: fractionDiv(t.c, lead.c) };
    if (Math.max(hexDigits(qt.c.numerator), hexDigits(qt.c.denominator)) > MAX_QUOTIENT_DIGITS) throw new RatBail();
    q.push(qt);
    // polyNormalize() refuses such a quotient in the end, but x^40000/(x - 3) would fill the memory first.
    if (q.length > MAX_POLY_TERMS) throw new RatBail();
    rem = polySub(rem, polyMul([qt], b));
  }
  return { q: polyNormalize(q), r: polyNormalize(r) };
}

function polyAtoms(...ps: Poly[]): Set<number> {
  const s = new Set<number>();
  for (const p of ps) {
    for (const t of p) {
      for (let i = 0; i < t.exps.length; i++) if (t.exps[i] > 0) s.add(i);
    }
  }
  return s;
}

function polyMonic(p: Poly): Poly {
  const lead = p[0]?.c;
  return lead ? p.map((t) => ({ exps: t.exps, c: fractionDiv(t.c, lead) })) : p;
}

/** Monic GCD of two polynomials in one atom (Euclid); 1 when several atoms are involved. */
function polyGcd(a: Poly, b: Poly): Poly {
  if (polyAtoms(a, b).size > 1) return polyConst(Rational.One);
  let x = a;
  let y = b;
  while (y.length > 0) {
    const { r } = polyDivMod(x, y);
    x = y;
    y = polyMonic(r); // a factor left in a remainder would make the coefficients of every later one longer
  }
  return x.length === 0 ? polyConst(Rational.One) : polyMonic(x);
}

/** The largest monomial dividing every term (exponent-wise minimum). */
function monomialContent(p: Poly): number[] {
  if (p.length === 0) return [];
  const n = Math.max(...p.map((t) => t.exps.length));
  tick(n * p.length);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(Math.min(...p.map((t) => t.exps[i] ?? 0)));
  return out;
}

function polyDivMonomial(p: Poly, m: number[]): Poly {
  return p.map((t) => ({ exps: t.exps.map((e, i) => e - (m[i] ?? 0)), c: t.c }));
}

interface Ratio {
  n: Poly;
  d: Poly;
}

const ratioFromPoly = (n: Poly): Ratio => ({ n, d: polyConst(Rational.One) });

function ratioAdd(a: Ratio, b: Ratio, subtract: boolean): Ratio {
  const bn = subtract ? polyNeg(b.n) : b.n;
  if (polyEqual(a.d, b.d)) return { n: polyAdd(a.n, bn), d: a.d };
  return { n: polyAdd(polyMul(a.n, b.d), polyMul(bn, a.d)), d: polyMul(a.d, b.d) };
}

const ratioMul = (a: Ratio, b: Ratio): Ratio => ({ n: polyMul(a.n, b.n), d: polyMul(a.d, b.d) });

function ratioDiv(a: Ratio, b: Ratio): Ratio {
  if (b.n.length === 0) throw new RatBail(); // division by zero: leave it to evaluation
  return { n: polyMul(a.n, b.d), d: polyMul(a.d, b.n) };
}

function ratioPow(a: Ratio, n: number): Ratio {
  const k = Math.abs(n);
  if (k > 1000) throw new RatBail();
  const singleTerm = a.n.length === 1 && a.d.length === 1;
  if (!singleTerm && k > MAX_RATIONAL_POWER) throw new RatBail();
  let result: Ratio;
  if (singleTerm) {
    // The coefficient gets k times as long, which nesting multiplies up: ((2*x)^1000)^1000 needs a million bits.
    for (const { c } of [a.n[0], a.d[0]]) {
      const digits = k * (hexDigits(c.numerator) + hexDigits(c.denominator));
      if (digits > MAX_COEFFICIENT_DIGITS) throw new RatBail();
      tick(digits);
    }
    const mono = (t: PolyTerm): PolyTerm => ({ exps: t.exps.map((e) => e * k), c: t.c.pow(k) });
    result = { n: [mono(a.n[0])], d: [mono(a.d[0])] };
  } else {
    result = ratioFromPoly(polyConst(Rational.One));
    for (let i = 0; i < k; i++) result = ratioMul(result, a);
  }
  return n < 0 ? ratioDiv(ratioFromPoly(polyConst(Rational.One)), result) : result;
}

function exactRational(value: number, exact: boolean): Rational | null {
  if (!Number.isFinite(value)) return null;
  if (Number.isInteger(value)) return new Rational(BigInt(value));
  const r = Rational.fromNumber(value, 10_000);
  if (r.toNumber() !== value) return null;
  // 0.3333333333333333 converts back from 1/3, but as written it is not 1/3; 0.25 is 1/4.
  return exact && 10n ** 14n % r.denominator !== 0n ? null : r;
}

function toRatio(e: Expr, ctx: RatCtx): Ratio {
  tick();
  const atom = (x: Expr): Ratio => {
    const i = atomIndex(ctx, x);
    const exps: number[] = new Array(i + 1).fill(0);
    exps[i] = 1;
    return ratioFromPoly([{ exps, c: Rational.One }]);
  };
  switch (e.type) {
    case "const": {
      const r = exactRational(e.value, ctx.exact);
      return r ? ratioFromPoly(polyConst(r)) : atom(e);
    }
    case "var":
      return atom(e);
    case "neg": {
      const a = toRatio(e.arg, ctx);
      return { n: polyNeg(a.n), d: a.d };
    }
    case "add":
      return ratioAdd(toRatio(e.left, ctx), toRatio(e.right, ctx), false);
    case "sub":
      return ratioAdd(toRatio(e.left, ctx), toRatio(e.right, ctx), true);
    case "mul":
      return ratioMul(toRatio(e.left, ctx), toRatio(e.right, ctx));
    case "div":
      return ratioDiv(toRatio(e.left, ctx), toRatio(e.right, ctx));
    case "pow": {
      if (e.exp.type === "const" && Number.isInteger(e.exp.value)) {
        return ratioPow(toRatio(e.base, ctx), e.exp.value);
      }
      return atom(pow(normalizeRational(e.base, ctx.exact), normalizeRational(e.exp, ctx.exact)));
    }
    case "func":
      return atom(fn(e.name, normalizeRational(e.arg, ctx.exact)));
    case "call2":
      return atom(call2(e.name, normalizeRational(e.left, ctx.exact), normalizeRational(e.right, ctx.exact)));
    case "cmp":
      return atom(cmp(e.op, normalizeRational(e.left, ctx.exact), normalizeRational(e.right, ctx.exact)));
    case "piecewise":
      return atom(
        piecewise(
          e.branches.map((br) => ({
            cond: normalizeRational(br.cond, ctx.exact),
            expr: normalizeRational(br.expr, ctx.exact),
          })),
          normalizeRational(e.otherwise, ctx.exact),
        ),
      );
    case "sum":
      return atom(
        sumExpr(
          e.variable,
          normalizeRational(e.from, ctx.exact),
          normalizeRational(e.to, ctx.exact),
          normalizeRational(e.body, ctx.exact),
        ),
      );
    case "product":
      return atom(
        productExpr(
          e.variable,
          normalizeRational(e.from, ctx.exact),
          normalizeRational(e.to, ctx.exact),
          normalizeRational(e.body, ctx.exact),
        ),
      );
  }
}

function bigGcd(a: bigint, b: bigint): bigint {
  if (counting) tickGcd(hexDigits(a), hexDigits(b));
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y) [x, y] = [y, x % y];
  return x;
}

/** Cancel the greatest common divisor of two polynomials without a common monomial factor. */
function cancelCommon(n: Poly, d: Poly): Ratio {
  if (polyIsConst(d)) return { n, d };
  const g = polyGcd(n, d);
  if (!polyIsConst(g)) return { n: polyDivMod(n, g).q, d: polyDivMod(d, g).q };
  // Several atoms: still cancel when one side divides the other exactly.
  const dn = polyDivMod(n, d);
  if (dn.r.length === 0) return ratioFromPoly(dn.q);
  const nd = polyDivMod(d, n);
  if (nd.r.length === 0) return { n: polyConst(Rational.One), d: nd.q };
  return { n, d };
}

/** `p` divided by a factor that all its coefficients share, and that factor. No coefficient gets longer. */
function withoutContent(p: Poly): { rest: Poly; content: Rational } {
  let numerator = 0n;
  let denominator = 0n;
  for (const { c } of p) {
    numerator = bigGcd(numerator, c.numerator);
    denominator = bigGcd(denominator, c.denominator);
  }
  const rest = p.map(({ exps, c }) => ({
    exps,
    c: new Rational(c.numerator / numerator, c.denominator / denominator),
  }));
  return { rest, content: new Rational(numerator, denominator) };
}

const coefficientDigits = (p: Poly): number =>
  p.reduce((sum, { c }) => sum + hexDigits(c.numerator) + hexDigits(c.denominator), 0);

/**
 * {@link cancelCommon} for coefficients that reach MAX_QUOTIENT_DIGITS only because all of them share a long factor:
 * without it, `((2*x)^1000)^8*(x+1)/(((2*x)^1000)^8*(x+2))` is a short quotient. Undefined when that is not the case.
 */
function cancelWithoutContent(n: Poly, d: Poly): Ratio | undefined {
  const digits = coefficientDigits(n) + coefficientDigits(d);
  if (digits <= MAX_QUOTIENT_DIGITS || digits > MAX_CONTENT_DIGITS) return undefined;
  const top = withoutContent(n);
  const bottom = withoutContent(d);
  if (coefficientDigits(top.rest) + coefficientDigits(bottom.rest) > MAX_QUOTIENT_DIGITS) return undefined;
  const reduced = cancelCommon(top.rest, bottom.rest);
  const factor = top.content.divide(bottom.content);
  return { n: reduced.n.map((t) => ({ exps: t.exps, c: fractionMul(t.c, factor) })), d: reduced.d };
}

/** Cancel common factors, then scale to coprime integer coefficients with a positive denominator lead. */
function ratioReduce(r: Ratio): Ratio {
  if (r.n.length === 0) return ratioFromPoly([]);
  let { n, d } = r;
  const m = monomialContent([...n, ...d]);
  if (m.some((e) => e > 0)) {
    n = polyDivMonomial(n, m);
    d = polyDivMonomial(d, m);
  }
  try {
    ({ n, d } = cancelCommon(n, d));
  } catch (err) {
    const reduced = err instanceof RatBail ? cancelWithoutContent(n, d) : undefined;
    if (!reduced) throw err;
    ({ n, d } = reduced);
  }
  if (polyIsConst(d)) {
    const c = d[0].c;
    return { n: n.map((t) => ({ exps: t.exps, c: fractionDiv(t.c, c) })), d: polyConst(Rational.One) };
  }
  // integer coefficients: multiply through by the lcm of the denominators, divide by the content
  let lcm = 1n;
  for (const t of [...n, ...d]) {
    const den = t.c.denominator;
    lcm = (lcm / bigGcd(lcm, den)) * den;
  }
  const scale = new Rational(lcm);
  n = n.map((t) => ({ exps: t.exps, c: fractionMul(t.c, scale) }));
  d = d.map((t) => ({ exps: t.exps, c: fractionMul(t.c, scale) }));
  let content = 0n;
  for (const t of [...n, ...d]) content = bigGcd(content, t.c.numerator);
  if (content > 1n) {
    const inv = new Rational(1n, content);
    n = n.map((t) => ({ exps: t.exps, c: fractionMul(t.c, inv) }));
    d = d.map((t) => ({ exps: t.exps, c: fractionMul(t.c, inv) }));
  }
  if (d[0].c.sign < 0) {
    n = polyNeg(n);
    d = polyNeg(d);
  }
  return { n, d };
}

function monomialExpr(exps: number[], ctx: RatCtx): Expr | null {
  let out: Expr | null = null;
  for (let i = 0; i < exps.length; i++) {
    const e = exps[i] ?? 0;
    if (e === 0) continue;
    const factor = e === 1 ? ctx.atoms[i] : pow(ctx.atoms[i], num(e));
    out = out ? mul(out, factor) : factor;
  }
  return out;
}

/** A nonzero coefficient as a constant. One too large or too small for a double has none: keep the original form. */
function finiteNum(value: number): Expr {
  if (!Number.isFinite(value) || Math.abs(value) < MIN_NORMAL) throw new RatBail();
  return num(value);
}

/**
 * Give up on a term whose constants, multiplied, are too large or too small for a double. Such constants are atoms, as
 * `1e-310` and `1e-300` have no small fraction, and a term puts them side by side: `1e-310*1e-300` evaluates to 0.
 */
function checkConstants(t: PolyTerm, ctx: RatCtx): void {
  let product = 1;
  const multiply = (factor: number): void => {
    const next = product * factor;
    if (coeffLost("*", next, product, factor)) throw new RatBail();
    product = next;
  };
  for (const [i, exponent] of t.exps.entries()) {
    const atom = ctx.atoms[i];
    if (!exponent || atom.type !== "const" || !Number.isFinite(atom.value)) continue;
    const power = atom.value ** exponent;
    if (exponent > 1 && !(Math.abs(power) >= MIN_NORMAL && Number.isFinite(power))) throw new RatBail();
    multiply(power);
  }
  multiply(t.c.toNumber()); // it stands in front, so it is multiplied last
}

/** A polynomial as a descending-degree sum; fractional coefficients print as `p*m/q` (a constant as a float, unless exact). */
function polyToTree(p: Poly, ctx: RatCtx): Expr {
  if (p.length === 0) return num(0);
  const ordered = [...p].sort((a, b) => {
    const da = a.exps.reduce((s, x) => s + x, 0);
    const db = b.exps.reduce((s, x) => s + x, 0);
    return db - da || expsCmp(b.exps, a.exps);
  });
  let out: Expr | null = null;
  for (const t of ordered) {
    checkConstants(t, ctx);
    const negative = t.c.sign < 0;
    const abs = t.c.abs();
    const mono = monomialExpr(t.exps, ctx);
    const numer = abs.numerator;
    if (ctx.exact) {
      const term = rationalMultiple(abs, mono);
      if (!out) out = !mono ? coeffExpr(t.c) : negative ? neg(term) : term;
      else out = negative ? sub(out, term) : add(out, term);
      continue;
    }
    let body: Expr;
    if (!mono) body = finiteNum(abs.toNumber());
    else if (numer === 1n && abs.denominator === 1n) body = mono;
    else if (abs.denominator === 1n) body = mul(finiteNum(Number(numer)), mono);
    else body = div(numer === 1n ? mono : mul(finiteNum(Number(numer)), mono), finiteNum(Number(abs.denominator)));
    if (!out) out = negative ? neg(body) : body;
    else out = negative ? sub(out, body) : add(out, body);
  }
  return out as Expr;
}

function nodeCount(e: Expr): number {
  tick();
  switch (e.type) {
    case "const":
    case "var":
      return 1;
    case "neg":
    case "func":
      return 1 + nodeCount(e.arg);
    case "pow":
      return 1 + nodeCount(e.base) + nodeCount(e.exp);
    case "piecewise":
      return 1 + nodeCount(e.otherwise) + e.branches.reduce((s, br) => s + nodeCount(br.cond) + nodeCount(br.expr), 0);
    case "sum":
    case "product":
      return 1 + nodeCount(e.from) + nodeCount(e.to) + nodeCount(e.body);
    default:
      return 1 + nodeCount(e.left) + nodeCount(e.right);
  }
}

/**
 * Expand `e` as a rational function and cancel common factors, returning the result only
 * when it has strictly fewer nodes than `e`; otherwise returns `e` itself.
 */
function normalizeRational(e: Expr, exact = false): Expr {
  if (e.type === "const" || e.type === "var") return e;
  try {
    const ctx: RatCtx = { exact, atoms: [], keys: [] };
    const reduced = ratioReduce(toRatio(e, ctx));
    const numer = polyToTree(reduced.n, ctx);
    const candidate = polyIsConst(reduced.d) ? numer : div(numer, polyToTree(reduced.d, ctx));
    return nodeCount(candidate) < nodeCount(e) ? candidate : e;
  } catch (err) {
    if (err instanceof RatBail || err instanceof UnrepresentableError) return e;
    throw err;
  }
}

// -- equation solving & factoring ----------------------------------------------
/** Best-effort exact `Expr` for a numeric value: an integer, a reduced fraction, or (as a last resort) the raw float. */
function toExactExpr(value: number): Expr {
  if (Number.isInteger(value)) return num(value);
  const r = Rational.fromNumber(value, 10_000);
  if (r.denominator === 1n) return num(Number(r.numerator));
  return div(num(Number(r.numerator)), num(Number(r.denominator)));
}

function evalPoly(coeffsLowToHigh: number[], p: number): number {
  let result = 0;
  for (let i = coeffsLowToHigh.length - 1; i >= 0; i--) result = result * p + coeffsLowToHigh[i];
  return result;
}

// -- systems of linear equations --------------------------------------------

/**
 * If `eq` is linear in every name in `variables` (i.e. `eq = c1*v1 + ... +
 * cn*vn + constant`), returns `[c1, ..., cn, constant]`; otherwise `null`.
 * Linearity is checked by differentiating `eq` w.r.t. each variable and
 * confirming the derivative contains none of the system's variables (so it's
 * a true constant, not just constant-looking at the probe point).
 */
function linearCoeffsForSystem(eq: Expr, variables: string[]): number[] | null {
  const zeroEnv: Record<string, number> = {};
  for (const name of variables) zeroEnv[name] = 0;
  const constant = evalExpr(eq, zeroEnv);
  if (!Number.isFinite(constant)) return null;
  const coeffs: number[] = [];
  for (const name of variables) {
    const derivative = simplifyCore(diff(eq, name));
    if (variables.some((other) => containsVar(derivative, other))) return null;
    const coeff = evalExpr(derivative, zeroEnv);
    if (!Number.isFinite(coeff)) return null;
    coeffs.push(coeff);
  }
  return [...coeffs, constant];
}

/**
 * Extract `[c0, c1, ..., cn]` such that `expr = c0 + c1·x + ... + cn·x^n`, via
 * Taylor coefficients at 0 (`f^(n)(0)/n!`), verified against `expr` at a few
 * probe points so non-polynomial expressions (e.g. `sin(x)`) are rejected
 * rather than silently truncated. Returns `null` if `expr` isn't a polynomial
 * of degree ≤ `maxDegree` in `variable`.
 */
function polynomialCoeffs(expr: Expr, variable: string, maxDegree: number): number[] | null {
  const coeffs: number[] = [];
  let term = expr;
  let factorial = 1;
  for (let n = 0; n <= maxDegree; n++) {
    if (n > 0) factorial *= n;
    const c0 = evalExpr(term, { [variable]: 0 });
    if (!Number.isFinite(c0)) return null;
    coeffs.push(c0 / factorial);
    // Simplify between differentiation steps: an unsimplified term like the
    // derivative of x^0 (`0·x^-1`) evaluates to `0·Infinity = NaN` at x=0
    // even though it is symbolically zero — simplifying collapses `0·anything`
    // to `0` before that indeterminate form can arise.
    term = simplifyCore(diff(term, variable));
  }
  while (coeffs.length > 1 && Math.abs(coeffs[coeffs.length - 1]) < 1e-9) coeffs.pop();
  for (const p of [1.3, -2.1, 3.7]) {
    const actual = evalExpr(expr, { [variable]: p });
    if (!Number.isFinite(actual)) return null;
    if (Math.abs(evalPoly(coeffs, p) - actual) > 1e-6 * Math.max(1, Math.abs(actual))) return null;
  }
  return coeffs;
}

function intGcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) [x, y] = [y, x % y];
  return x || 1;
}

function divisorsOf(n: number): number[] {
  const a = Math.round(Math.abs(n));
  if (a === 0) return [1];
  const result: number[] = [];
  for (let i = 1; i <= a; i++) {
    tick();
    if (a % i === 0) result.push(i);
  }
  return result;
}

/** Rational-root-theorem search for one root of an integer-coefficient polynomial (low-to-high `coeffs`). */
function findRationalRoot(coeffs: number[]): number | null {
  const n = coeffs.length - 1;
  const rounded = coeffs.map((c) => Math.round(c));
  const isIntegerPoly = coeffs.every((c, i) => Math.abs(c - rounded[i]) < 1e-6);
  if (!isIntegerPoly) return null;
  const pCands = divisorsOf(rounded[0]);
  const qCands = divisorsOf(rounded[n]);
  const tried = new Set<number>();
  for (const p of pCands) {
    for (const q of qCands) {
      for (const sign of [1, -1]) {
        tick();
        const candidate = (sign * p) / q;
        if (tried.has(candidate)) continue;
        tried.add(candidate);
        if (Math.abs(evalPoly(rounded, candidate)) < 1e-6) return candidate;
      }
    }
  }
  return null;
}

/** Synthetic division of a polynomial (low-to-high `coeffs`) by `(x - root)`; assumes `root` is an exact root. */
function syntheticDivide(coeffsLowToHigh: number[], root: number): number[] {
  const desc = [...coeffsLowToHigh].reverse();
  const quotientDesc: number[] = [desc[0]];
  for (let i = 1; i < desc.length - 1; i++) {
    quotientDesc.push(desc[i] + root * quotientDesc[i - 1]);
  }
  return quotientDesc.reverse();
}

function solvePolynomial(coeffsIn: number[]): Expr[] {
  const coeffs = [...coeffsIn];
  while (coeffs.length > 1 && Math.abs(coeffs[coeffs.length - 1]) < 1e-9) coeffs.pop();
  const n = coeffs.length - 1;
  if (n <= 0) {
    // Degree collapsed to a constant (or the input was empty). If that
    // remaining constant is genuinely nonzero, "constant = 0" has no real
    // solution -- [] is correct. But if it's ~0 too, every coefficient of
    // the original polynomial was ~0 (e.g. solve("0")): the equation is
    // identically true, so every real number is a solution -- [] can't
    // represent that, so signal it distinctly.
    if (coeffs.length === 0 || Math.abs(coeffs[0]) < 1e-9) {
      throw new InfiniteSolutionsError();
    }
    return [];
  }
  if (n === 1) {
    const [c0, c1] = coeffs;
    return [toExactExpr(-c0 / c1)];
  }
  if (n === 2) {
    const [c0, c1, c2] = coeffs;
    const disc = c1 * c1 - 4 * c2 * c0;
    if (disc < -1e-9) return [];
    const negB = -c1;
    const twoA = 2 * c2;
    if (Math.abs(disc) < 1e-9) return [toExactExpr(negB / twoA)];
    const sqrtDisc = Math.sqrt(disc);
    if (Math.abs(sqrtDisc - Math.round(sqrtDisc)) < 1e-9) {
      return [toExactExpr((negB + sqrtDisc) / twoA), toExactExpr((negB - sqrtDisc) / twoA)];
    }
    const sqrtExpr = fn("sqrt", toExactExpr(disc));
    return [
      div(add(toExactExpr(negB), sqrtExpr), toExactExpr(twoA)),
      div(sub(toExactExpr(negB), sqrtExpr), toExactExpr(twoA)),
    ];
  }
  // The rational-root search below enumerates divisors of the constant
  // term as numerator candidates ("p" in the rational root theorem's p/q).
  // A zero constant term is the degenerate case for that search --
  // `divisorsOf(0)` special-cases to `[1]` (to avoid an infinite/undefined
  // "divisors of 0" enumeration), but `[1]` can never produce the candidate
  // `0` itself, so `x = 0` -- which trivially *is* a root whenever the
  // constant term is zero -- is silently never tried and the search fails
  // outright (issue #52). Handle it up front instead: pull out `(x - 0)` as
  // a factor (same as `Symbolic.factor` already documents doing for its own
  // "common power of `variable`" step), record the `0` root, and recurse on
  // the deflated polynomial, which now has one lower degree and either a
  // nonzero constant term (so the rational-root search below can proceed
  // normally) or a low-enough degree for the n<=2 closed-form branches
  // above to handle it directly.
  if (Math.abs(coeffs[0]) < 1e-9) {
    return [toExactExpr(0), ...solvePolynomial(coeffs.slice(1))];
  }
  const root = findRationalRoot(coeffs);
  if (root === null) {
    throw new Error(
      `solve: no closed-form root found for a degree-${n} polynomial (only rational roots are searched for degree ≥ 3).`,
    );
  }
  const deflated = syntheticDivide(coeffs, root);
  return [toExactExpr(root), ...solvePolynomial(deflated)];
}

/** Build `c0 + c1·x + c2·x^2 + ...` from low-to-high coefficients. */
function polyToExpr(coeffs: number[], variable: string): Expr {
  let result: Expr | null = null;
  for (let i = 0; i < coeffs.length; i++) {
    if (coeffs[i] === 0) continue;
    const monomial =
      i === 0 ? toExactExpr(coeffs[i]) : mul(toExactExpr(coeffs[i]), i === 1 ? v(variable) : pow(v(variable), num(i)));
    result = result === null ? monomial : add(result, monomial);
  }
  return result ?? num(0);
}

function factorPolynomial(coeffsIn: number[], variable: string): Expr {
  let coeffs = [...coeffsIn];
  while (coeffs.length > 1 && Math.abs(coeffs[coeffs.length - 1]) < 1e-9) coeffs.pop();
  if (coeffs.every((c) => Math.abs(c) < 1e-9)) return num(0);

  let xPower = 0;
  while (coeffs.length > 1 && Math.abs(coeffs[0]) < 1e-9) {
    coeffs.shift();
    xPower++;
  }

  const rounded = coeffs.map((c) => Math.round(c));
  const isIntegerPoly = coeffs.every((c, i) => Math.abs(c - rounded[i]) < 1e-6);
  let gcd = 1;
  if (isIntegerPoly) {
    gcd = rounded.reduce((g, c) => (c === 0 ? g : intGcd(g, Math.abs(c))), 0) || 1;
    coeffs = rounded.map((c) => c / gcd);
  }

  const linearRoots: number[] = [];
  let remaining = coeffs;
  while (remaining.length - 1 >= 3) {
    const root = findRationalRoot(remaining);
    if (root === null) break;
    linearRoots.push(root);
    remaining = syntheticDivide(remaining, root);
  }
  if (remaining.length - 1 === 2) {
    const [c0, c1, c2] = remaining;
    const disc = c1 * c1 - 4 * c2 * c0;
    if (disc >= 0) {
      const sqrtDisc = Math.sqrt(disc);
      if (Math.abs(sqrtDisc - Math.round(sqrtDisc)) < 1e-9) {
        linearRoots.push((-c1 + sqrtDisc) / (2 * c2), (-c1 - sqrtDisc) / (2 * c2));
        remaining = [c2];
      }
    }
  } else if (remaining.length - 1 === 1) {
    const [c0, c1] = remaining;
    linearRoots.push(-c0 / c1);
    remaining = [c1];
  }

  let result: Expr = toExactExpr(gcd);
  if (xPower === 1) result = mul(result, v(variable));
  else if (xPower > 1) result = mul(result, pow(v(variable), num(xPower)));
  for (const r of linearRoots) {
    result = mul(result, Math.abs(r) < 1e-9 ? v(variable) : sub(v(variable), toExactExpr(r)));
  }
  if (remaining.length > 1) {
    result = mul(result, polyToExpr(remaining, variable));
  } else if (Math.abs(remaining[0] - 1) > 1e-9) {
    result = mul(result, toExactExpr(remaining[0]));
  }
  return simplifyCore(result);
}

// -- exact factoring -----------------------------------------------------------
/** The highest degree {@link Symbolic.factor} works on, as for the float version. */
const MAX_FACTOR_DEGREE = 6;

/** The coefficients (low to high) of `e` as a polynomial over the rationals in `variable` alone, or null. */
function rationalPolynomialCoeffs(e: Expr, variable: string): Rational[] | null {
  const ctx: RatCtx = { exact: true, atoms: [], keys: [] };
  let ratio: Ratio;
  try {
    ratio = ratioReduce(toRatio(e, ctx));
  } catch (err) {
    if (err instanceof RatBail) return null;
    throw err;
  }
  if (!polyIsConst(ratio.d)) return null;
  const coeffs: Rational[] = [Rational.Zero];
  for (const term of ratio.n) {
    let degree = 0;
    for (let i = 0; i < term.exps.length; i++) {
      if (term.exps[i] === 0) continue;
      const atom = ctx.atoms[i];
      if (atom.type !== "var" || atom.name !== variable) return null;
      degree = term.exps[i];
    }
    if (degree > MAX_FACTOR_DEGREE) return null;
    while (coeffs.length <= degree) coeffs.push(Rational.Zero);
    coeffs[degree] = term.c;
  }
  return coeffs; // the last one is nonzero, unless `e` is 0
}

/** `coeffs` (low to high) at an integer. */
const evalBigPoly = (coeffs: bigint[], x: bigint): bigint => coeffs.reduceRight((sum, c) => sum * x + c, 0n);

/**
 * The floors of all real roots of `coeffs` (low to high, not constant), ascending, among them floors of roots of its
 * derivatives. Between two neighbouring floors of the derivative's roots the polynomial is monotonic, so it has at
 * most one root there and bisection over the integers finds its floor. `bound` exceeds every root in magnitude, and
 * so also every root of a derivative (Gauss-Lucas). The number of steps grows with the number of digits, where
 * trying the divisors of the constant term grows with its size.
 */
function rootFloors(coeffs: bigint[], bound: bigint): bigint[] {
  if (coeffs.length < 2) return [];
  const derivative = coeffs.slice(1).map((c, i) => c * BigInt(i + 1));
  const breaks = rootFloors(derivative, bound);
  const floors = new Set(breaks);
  const ends = [...breaks, bound];
  let lo = -bound;
  for (const hi of ends) {
    if (lo <= hi) {
      const atLo = evalBigPoly(coeffs, lo);
      const atHi = evalBigPoly(coeffs, hi);
      if (atLo === 0n) floors.add(lo);
      else if (atHi === 0n) floors.add(hi);
      else if (atLo < 0n !== atHi < 0n) {
        let below = lo; // same sign as at `lo`
        let above = hi; // zero, or the sign at `hi`
        while (above - below > 1n) {
          const middle = (above + below) >> 1n;
          const value = evalBigPoly(coeffs, middle);
          if (value !== 0n && value < 0n === atLo < 0n) below = middle;
          else above = middle;
        }
        floors.add(evalBigPoly(coeffs, above) === 0n ? above : below);
      }
    }
    lo = hi + 1n;
  }
  return [...floors].sort((a, b) => (a < b ? -1 : 1));
}

/** The distinct rational roots of a polynomial with integer coefficients (low to high, degree at least 1). */
function rationalRoots(coeffs: bigint[]): Rational[] {
  // With lead a and degree n, y = a*x is a root of the monic polynomial with coefficients c_i * a^(n-1-i), and a
  // rational root of a monic integer polynomial is an integer.
  const degree = coeffs.length - 1;
  const lead = coeffs[degree];
  const monic = coeffs.map((c, i) => (i === degree ? 1n : c * lead ** BigInt(degree - 1 - i)));
  const bound = monic.reduce((max, c) => (c > max ? c : -c > max ? -c : max), 0n) + 1n; // Cauchy
  return rootFloors(monic, bound)
    .filter((y) => evalBigPoly(monic, y) === 0n)
    .map((y) => new Rational(y, lead));
}

/** `coeffs / (q*x - p)` for the root `p/q` in lowest terms, or null when it is not a root. */
function divideByRoot(coeffs: bigint[], root: Rational): bigint[] | null {
  const p = root.numerator;
  const q = root.denominator;
  const quotient: bigint[] = [];
  let carry = 0n;
  for (let i = coeffs.length - 1; i > 0; i--) {
    const c = coeffs[i] + carry;
    if (c % q !== 0n) return null;
    quotient.unshift(c / q);
    carry = (c / q) * p;
  }
  return coeffs[0] + carry === 0n ? quotient : null;
}

/** See {@link Symbolic.factor} with `{ exact: true }`. */
function factorExact(e: Expr, variable: string): Expr {
  const simplified = simplifyCore(e, true);
  // `simplifyCore` adds decimals as floats (`0.1 + 0.2`), so read the coefficients from the input where possible
  const coeffs = rationalPolynomialCoeffs(e, variable) ?? rationalPolynomialCoeffs(simplified, variable);
  if (!coeffs) return simplified;
  const lead = coeffs[coeffs.length - 1];
  if (lead.isZero()) return num(0);

  // scale * rest, where `rest` has coprime integer coefficients and a positive lead
  let denominator = 1n;
  for (const c of coeffs) denominator = (denominator / bigGcd(denominator, c.denominator)) * c.denominator;
  let rest = coeffs.map((c) => (c.numerator * denominator) / c.denominator);
  let content = rest.reduce((g, c) => bigGcd(g, c), 0n);
  if (lead.sign < 0) content = -content;
  rest = rest.map((c) => c / content);
  let scale = new Rational(content, denominator);

  const factors: { base: Expr; count: number }[] = [];
  const buildFactors = (): Expr => {
    const x = v(variable);
    if (rest.length > 1) {
      for (const root of rationalRoots(rest)) {
        let count = 0;
        for (let next = divideByRoot(rest, root); next; next = divideByRoot(rest, root)) {
          rest = next;
          scale = scale.multiply(new Rational(root.denominator)); // q*x - p is q*(x - p/q)
          count++;
        }
        const shift = coeffExpr(root.abs());
        factors.push({ base: root.isZero() ? x : root.sign < 0 ? add(x, shift) : sub(x, shift), count });
      }
    }
    // `rest` has no rational root left, so it is 1 or a sum of degree 2 or more
    let result = coeffExpr(scale);
    for (const { base, count } of factors) result = mul(result, count === 1 ? base : pow(base, num(count)));
    if (rest.length > 1) {
      const terms: Term[] = [];
      for (let i = rest.length - 1; i >= 0; i--) {
        if (rest[i] === 0n) continue;
        const power: Factor[] = i === 0 ? [] : [{ base: x, exp: new Rational(i) }];
        terms.push({ coeff: new Rational(rest[i]), factors: power });
      }
      result = mul(result, rebuildAdditive(terms));
    }
    return simplifyCore(result, true);
  };
  return orUnfolded(buildFactors, simplified);
}

// -- limits ---------------------------------------------------------------------
function evalNear(e: Expr, x: string, point: number, direction: "left" | "right" | "both"): number {
  if (direction === "both") return evalExpr(e, { [x]: point });
  const eps = direction === "right" ? 1e-6 : -1e-6;
  return evalExpr(e, { [x]: point + eps });
}

function limitAt(e: Expr, x: string, point: number, direction: "left" | "right" | "both", depth: number): number {
  const direct = evalNear(e, x, point, direction);
  if (Number.isFinite(direct)) return direct;
  if (e.type === "div" && depth < 12) {
    const fAt = evalNear(e.left, x, point, direction);
    const gAt = evalNear(e.right, x, point, direction);
    const indeterminate =
      (Math.abs(fAt) < 1e-6 && Math.abs(gAt) < 1e-6) || (!Number.isFinite(fAt) && !Number.isFinite(gAt));
    if (indeterminate) {
      // Simplify between successive L'Hopital differentiations -- otherwise
      // the expression tree grows without bound across iterations (each
      // product/quotient-rule application duplicates an undifferentiated
      // operand verbatim into the result) and a limit needing more than a
      // couple of rounds (e.g. most limits at infinity) blows up memory
      // long before the depth<12 cap is reached.
      const df = simplifyCore(diff(e.left, x));
      const dg = simplifyCore(diff(e.right, x));
      return limitAt(div(df, dg), x, point, direction, depth + 1);
    }
  }
  return direct;
}

// -- recursive-descent parser ----------------------------------------------
/** Every name the parser treats as a function, longest first, so `asinh(` is not read as `a*sinh(`. */
const FUNCTION_NAMES_LONGEST_FIRST: string[] = [...FUNCTION_NAMES].sort((a, b) => b.length - a.length);

/** `functions` of {@link ParseOptions} as a map, checked. */
function hostFunctionMap(functions: ParseOptions["functions"]): Map<string, HostFunction> {
  const map = new Map(Object.entries(functions ?? {}));
  const isName = (name: unknown): boolean => typeof name === "string" && /^[a-zA-Z_]\w*$/.test(name);
  for (const [name, definition] of map) {
    if (!isName(name)) throw new Error(`functions: "${name}" is not a valid function name`);
    if (name === "pi" || name === "e" || FUNCTION_NAMES.includes(name)) {
      throw new Error(`functions: ${name} is built in and cannot be redefined`);
    }
    const { params, body } = definition ?? {};
    if (!Array.isArray(params) || typeof body !== "object" || body === null) {
      throw new Error(`functions: ${name} needs { params: string[], body: Expr }`);
    }
    for (const param of params) {
      if (!isName(param)) throw new Error(`functions: "${param}" is not a valid parameter name of ${name}`);
      if (param === "pi" || param === "e") throw new Error(`functions: ${name} cannot have a parameter named ${param}`);
    }
    if (new Set(params).size < params.length) throw new Error(`functions: ${name} has two parameters of the same name`);
  }
  return map;
}

class Parser {
  private readonly input: string;
  private readonly s: string;
  private readonly implicit: boolean;
  private readonly strictCalls: boolean;
  /** The index in the input of each character of `s`, to tell where white space was removed. */
  private readonly origin: number[] = [];
  private readonly functions: Map<string, HostFunction>;
  private readonly namesLongestFirst: string[];
  /** The indices of the `sum`s and `product`s whose body is being parsed. */
  private readonly indices: string[] = [];
  private pos = 0;

  constructor(input: string, options: ParseOptions = {}) {
    this.input = input;
    this.functions = hostFunctionMap(options.functions);
    this.namesLongestFirst =
      this.functions.size === 0
        ? FUNCTION_NAMES_LONGEST_FIRST
        : [...FUNCTION_NAMES, ...this.functions.keys()].sort((a, b) => b.length - a.length);
    this.implicit = options.implicitMultiplication === true;
    // With implicit multiplication, white space between two numbers is a product (`2 3`), not one number.
    // The `*` replaces the first space, so every other character keeps its index.
    const spaced = this.implicit ? input.replace(/(\d)\s(\s*)(?=[\d.])/g, "$1*$2") : input;
    this.s = spaced.replace(/\s+/g, "");
    this.strictCalls = options.calls === "strict";
    for (let i = 0; i < spaced.length; i++) if (!/\s/.test(spaced[i])) this.origin.push(i);
  }

  /** Whether the next `length` characters stand together in the input, with no white space between them. */
  private isOneWord(length: number): boolean {
    return this.origin[this.pos + length - 1] === this.origin[this.pos] + length - 1;
  }

  /**
   * Strict calls: throw if the word at `this.pos` is followed by `(` and is not the name of a function. The word is read
   * as the input spells it (`x sin(x)` is two words, `xsin(x)` is one), before implicit multiplication splits it.
   */
  private rejectUnknownCall(): void {
    if (!this.strictCalls) return;
    const word = /^[a-zA-Z_]\w*/.exec(this.s.slice(this.pos))?.[0] ?? "";
    const start = this.origin[this.pos];
    let length = 1;
    while (length < word.length && (!this.implicit || this.origin[this.pos + length] === start + length)) length++;
    const name = word.slice(0, length);
    if (this.s[this.pos + length] !== "(" || name === "pi" || name === "e") return;
    if (FUNCTION_NAMES.includes(name) || this.functions.has(name)) return;
    throw new UnknownFunctionError(name, start);
  }

  parse(): Expr {
    const e = this.comparison();
    if (this.pos < this.s.length) throw new Error(`Unexpected token at ${this.pos}: ${this.s.slice(this.pos)}`);
    return e;
  }

  private peek(): string {
    return this.s[this.pos] ?? "";
  }

  /** Parse a comma-separated list of expressions, for multi-arg function calls. */
  private argList(): Expr[] {
    const args = [this.expr()];
    while (this.peek() === ",") {
      this.pos++;
      args.push(this.expr());
    }
    return args;
  }

  /** The argument list of a function of the host's, and what the call stands for; `this.pos` is at the `(`. */
  private hostCall(name: string, { params, body }: HostFunction): Expr {
    this.pos++;
    const args = this.peek() === ")" ? [] : this.argList();
    if (this.peek() !== ")") throw new Error("Expected ')'");
    this.pos++;
    if (args.length !== params.length) {
      const expected = `${params.length} argument${params.length === 1 ? "" : "s"}`;
      const names = params.length > 0 ? ` (${params.join(", ")})` : "";
      throw new Error(`${name}() expects ${expected}${names}, got ${args.length}`);
    }
    if (this.indices.length > 0) {
      const free = collectFreeVars(body);
      const captured = this.indices.find((index) => free.has(index) && !params.includes(index));
      if (captured !== undefined) {
        throw new Error(
          `${name}() uses the variable ${captured}, which is the index of a sum or product around the call; rename the index`,
        );
      }
    }
    return substituteArguments(body, new Map(params.map((param, i) => [param, args[i]])));
  }

  /**
   * Comparisons bind loosest of all (below `+`/`-`), and are non-chaining --
   * `a < b < c` is not supported, only one comparison per level, matching
   * typical CAS grammars. 2-char operators (`<=`,`>=`,`==`,`!=`) need
   * lookahead before falling back to the 1-char `<`/`>` (no other multi-char
   * operator exists elsewhere in this grammar).
   */
  private comparison(): Expr {
    const left = this.expr();
    const op = this.matchCmpOp();
    if (!op) return left;
    return cmp(op, left, this.expr());
  }

  private matchCmpOp(): CmpOp | null {
    const CMP_TWO_CHAR: Record<string, CmpOp> = { "<=": "le", ">=": "ge", "==": "eq", "!=": "ne" };
    const two = this.s.slice(this.pos, this.pos + 2);
    const twoOp = CMP_TWO_CHAR[two];
    if (twoOp) {
      this.pos += 2;
      return twoOp;
    }
    if (this.peek() === "<") {
      this.pos++;
      return "lt";
    }
    if (this.peek() === ">") {
      this.pos++;
      return "gt";
    }
    return null;
  }

  /**
   * `piecewise(cond1, expr1, cond2, expr2, ..., otherwise)` -- alternating
   * (cond, expr) pairs plus a trailing `otherwise`, so an odd arg count >= 3
   * is required. Both cond and expr slots parse at `comparison()` level
   * (not the generic `argList()`/`expr()`) since cond slots need comparison
   * operators; `comparison()` gracefully degrades to plain `expr()` when no
   * `<`/`>`/etc. is found, so this is a strict superset with no downside for
   * the expr slots.
   */
  private piecewiseArgs(): Expr {
    const args: Expr[] = [this.comparison()];
    while (this.peek() === ",") {
      this.pos++;
      args.push(this.comparison());
    }
    if (this.peek() !== ")") throw new Error("Expected ')'");
    this.pos++;
    if (args.length < 3 || args.length % 2 === 0) {
      throw new Error(
        `piecewise() expects an odd number of arguments >= 3 (cond, expr, ..., otherwise), got ${args.length}`,
      );
    }
    const branches: { cond: Expr; expr: Expr }[] = [];
    for (let i = 0; i + 1 < args.length - 1; i += 2) branches.push({ cond: args[i], expr: args[i + 1] });
    return piecewise(branches, args[args.length - 1]);
  }

  /**
   * `sum(i, from, to, body)` / `product(i, from, to, body)` -- the bound
   * variable is a bare identifier (not a general expression, unlike the
   * other three slots), parsed directly off `this.s` rather than through
   * `comparison()`/`expr()`. `from`/`to`/`body` parse at `comparison()`
   * level, same rationale as `piecewiseArgs`.
   */
  private sumOrProductArgs(kind: "sum" | "product"): Expr {
    const idMatch = /^[a-zA-Z_]\w*/.exec(this.s.slice(this.pos));
    if (!idMatch) throw new Error(`${kind}() expects a bound variable name as its first argument`);
    const variable = idMatch[0];
    this.pos += variable.length;
    if (this.peek() !== ",") throw new Error("Expected ','");
    this.pos++;
    const from = this.comparison();
    if (this.peek() !== ",") throw new Error("Expected ','");
    this.pos++;
    const to = this.comparison();
    if (this.peek() !== ",") throw new Error("Expected ','");
    this.pos++;
    this.indices.push(variable);
    const body = this.comparison();
    this.indices.pop();
    if (this.peek() !== ")") throw new Error("Expected ')'");
    this.pos++;
    return kind === "sum" ? sumExpr(variable, from, to, body) : productExpr(variable, from, to, body);
  }

  private expr(): Expr {
    let left = this.term();
    while (this.peek() === "+" || this.peek() === "-") {
      const op = this.s[this.pos++];
      const right = this.term();
      left = op === "+" ? add(left, right) : sub(left, right);
    }
    return left;
  }

  private term(): Expr {
    let left = this.factor();
    for (;;) {
      const ch = this.peek();
      if (ch === "*" || ch === "/") {
        this.pos++;
        const right = this.factor();
        left = ch === "*" ? mul(left, right) : div(left, right);
      } else if (this.implicit && /[a-zA-Z0-9.(]/.test(ch)) {
        left = mul(left, this.factor()); // juxtaposition: `2x`, `x y`, `2(x+1)`
      } else {
        return left;
      }
    }
  }

  /**
   * The identifier at `this.pos` under implicit multiplication: a function name followed by `(`, `pi`, or a
   * single letter with an optional `_subscript`. A letter run like `xy` is therefore read one letter at a time.
   */
  private implicitIdentifier(): string {
    const rest = this.s.slice(this.pos);
    let run = /^[a-zA-Z]+/.exec(rest)?.[0] ?? "";
    while (run !== "" && !this.isOneWord(run.length)) run = run.slice(0, -1);
    const call = this.namesLongestFirst.find(
      (f) => rest.startsWith(f) && rest[f.length] === "(" && this.isOneWord(f.length),
    );
    if (call) return call;
    const bare = this.namesLongestFirst.find((f) => f.length > 1 && run.startsWith(f));
    if (bare) throw new Error(`Function ${bare} needs parentheses: ${bare}(...)`);
    if (run.startsWith("pi")) return "pi";
    const sub = /^[a-zA-Z]_(?:\d+|[a-zA-Z])/.exec(rest);
    return sub ? sub[0] : rest[0];
  }

  private factor(): Expr {
    if (this.peek() === "-") {
      this.pos++;
      return neg(this.factor());
    }
    const base = this.base();
    if (this.peek() === "^") {
      this.pos++;
      return pow(base, this.factor()); // right-associative
    }
    return base;
  }

  private base(): Expr {
    if (this.peek() === "(") {
      this.pos++;
      const e = this.comparison(); // comparison() (not expr()) so `(x<3)*5` parses
      if (this.peek() !== ")") throw new Error("Expected ')'");
      this.pos++;
      return e;
    }
    if (this.peek() === "|") {
      this.pos++;
      const e = this.expr();
      if (this.peek() !== "|") throw new Error("Expected '|'");
      this.pos++;
      return fn("abs", e);
    }
    // number
    const numMatch = /^\d+\.?\d*(?:[eE][+-]?\d+)?/.exec(this.s.slice(this.pos));
    if (numMatch) {
      this.pos += numMatch[0].length;
      return num(Number(numMatch[0]));
    }
    // identifier (function or variable or constant)
    const idMatch = this.implicit
      ? /^[a-zA-Z_]/.exec(this.s.slice(this.pos))
      : /^[a-zA-Z_]\w*/.exec(this.s.slice(this.pos));
    if (idMatch) {
      this.rejectUnknownCall();
      const name = this.implicit ? this.implicitIdentifier() : idMatch[0];
      if (
        this.s[this.pos + name.length] === "(" &&
        !this.isOneWord(name.length) &&
        (FUNCTION_NAMES.includes(name) || this.functions.has(name))
      ) {
        const typed = this.input.slice(this.origin[this.pos], this.origin[this.pos + name.length - 1] + 1);
        throw new Error(
          `Unexpected white space in "${typed}(": write * for a product, or ${name}(...) for the function`,
        );
      }
      this.pos += name.length;
      const hostFunction = this.peek() === "(" ? this.functions.get(name) : undefined;
      if (hostFunction) return this.hostCall(name, hostFunction);
      if ((name === "log" || name === "clamp") && this.peek() === "(") {
        this.pos++;
        const args = this.argList();
        if (this.peek() !== ")") throw new Error("Expected ')'");
        this.pos++;
        if (name === "log") {
          if (args.length !== 2) throw new Error(`log() expects 2 arguments (base, x), got ${args.length}`);
          return div(fn("ln", args[1]), fn("ln", args[0]));
        }
        if (args.length !== 3) throw new Error(`clamp() expects 3 arguments (x, lo, hi), got ${args.length}`);
        return call2("min", call2("max", args[0], args[1]), args[2]);
      }
      if (name === "piecewise" && this.peek() === "(") {
        this.pos++;
        return this.piecewiseArgs();
      }
      if ((name === "sum" || name === "product") && this.peek() === "(") {
        this.pos++;
        return this.sumOrProductArgs(name);
      }
      if ((BINARY_FUNCS as string[]).includes(name) && this.peek() === "(") {
        const binaryName = name as BinaryFuncName;
        this.pos++;
        const args = this.argList();
        if (this.peek() !== ")") throw new Error("Expected ')'");
        this.pos++;
        if (binaryName === "atan2") {
          if (args.length !== 2) throw new Error(`atan2() expects exactly 2 arguments, got ${args.length}`);
          return call2("atan2", args[0], args[1]);
        }
        if (args.length < 2) throw new Error(`${binaryName}() expects at least 2 arguments, got ${args.length}`);
        return args.reduce((l, r) => call2(binaryName, l, r));
      }
      const canonical: FuncName | undefined = (FUNCS as string[]).includes(name)
        ? (name as FuncName)
        : Object.hasOwn(FUNC_ALIASES, name)
          ? FUNC_ALIASES[name]
          : undefined;
      if (canonical && this.peek() === "(") {
        this.pos++;
        const arg = this.expr();
        if (this.peek() !== ")") throw new Error("Expected ')'");
        this.pos++;
        return fn(canonical, arg);
      }
      if (name === "pi") return num(Math.PI);
      if (name === "e") return num(Math.E);
      return v(name);
    }
    throw new Error(`Unexpected token at ${this.pos}: ${this.s.slice(this.pos)}`);
  }
}
