/**
 * Test-only interpreter for the GLSL ES 3.0 / WGSL subset that `compileShader` emits: it runs the emitted
 * helper functions and expression text in JavaScript, so shader output can be checked for what it computes
 * (against `Symbolic.evaluate` and `ComplexNumber`), not only for how it is spelled. No GPU or validator needed.
 *
 * It is not a shader validator: it accepts only the constructs the compiler emits (float/int/vec2 values, the
 * builtins listed in BUILTINS, `let`/`var`/typed declarations, assignment, `if`, a counted `for`, `break`, `return`,
 * the ternary and `select`) and throws `ShaderInterpreterError` on anything else, so a new construct in the emitter
 * fails loudly here instead of being skipped. Types are not checked, and `int` and `float` share one number type.
 *
 * `precision: "f32"` rounds every arithmetic result and builtin result to a 32-bit float (`Math.fround`), which
 * is how a GPU with IEEE single precision would carry the value; builtins are still computed in 64-bit first, so
 * this models the storage width, not any one driver's `sin`. `"f64"` keeps doubles, for tight comparisons that
 * isolate a wrong formula from rounding.
 */

export class ShaderInterpreterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShaderInterpreterError";
  }
}

export interface Vec2 {
  x: number;
  y: number;
}
export type ShaderValue = number | boolean | Vec2;

export interface InterpreterOptions {
  precision?: "f32" | "f64";
}

type Ast =
  | { t: "num"; v: number }
  | { t: "id"; name: string }
  | { t: "un"; op: string; a: Ast }
  | { t: "bin"; op: string; a: Ast; b: Ast }
  | { t: "tern"; c: Ast; a: Ast; b: Ast }
  | { t: "call"; name: string; args: Ast[] }
  | { t: "member"; a: Ast; field: "x" | "y" };

type Stmt =
  | { t: "decl"; name: string; init: Ast }
  | { t: "assign"; name: string; value: Ast }
  | { t: "return"; value: Ast }
  | { t: "break" }
  | { t: "if"; cond: Ast; body: Stmt[] }
  | { t: "for"; init: Stmt; cond: Ast; update: Stmt; body: Stmt[] };

interface Fn {
  name: string;
  params: string[];
  body: Stmt[];
}

const TYPES = new Set(["float", "int", "vec2", "f32", "i32"]);
const PUNCT = ["&&", "->", "++", "<=", ">=", "==", "!=", ">>", ..."(){},;:?+-*/<>&=."];

function tokenize(source: string): string[] {
  // the only generic the emitter writes is vec2<f32>; fold it so `<` is always a comparison
  const text = source.replace(/vec2<f32>/g, "vec2");
  const out: string[] = [];
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    const space = /^\s+/.exec(rest);
    if (space) {
      i += space[0].length;
      continue;
    }
    const num = /^(\d+\.\d*(e[+-]?\d+)?|\d+e[+-]?\d+|\d+u?)/i.exec(rest);
    if (num) {
      out.push(num[0]);
      i += num[0].length;
      continue;
    }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (id) {
      out.push(id[0]);
      i += id[0].length;
      continue;
    }
    const p = PUNCT.find((q) => rest.startsWith(q));
    if (!p) throw new ShaderInterpreterError(`unexpected character "${text[i]}" at ${i}`);
    out.push(p);
    i += p.length;
  }
  return out;
}

class Parser {
  private pos = 0;
  private readonly tokens: string[];
  constructor(tokens: string[]) {
    this.tokens = tokens;
  }

  done(): boolean {
    return this.pos >= this.tokens.length;
  }
  private peek(offset = 0): string | undefined {
    return this.tokens[this.pos + offset];
  }
  private next(): string {
    const tok = this.tokens[this.pos++];
    if (tok === undefined) throw new ShaderInterpreterError("unexpected end of shader text");
    return tok;
  }
  private eat(tok: string): boolean {
    if (this.peek() !== tok) return false;
    this.pos++;
    return true;
  }
  private expect(tok: string): void {
    const got = this.next();
    if (got !== tok) throw new ShaderInterpreterError(`expected "${tok}" but found "${got}"`);
  }
  private name(): string {
    const tok = this.next();
    if (!/^[A-Za-z_]/.test(tok)) throw new ShaderInterpreterError(`expected a name but found "${tok}"`);
    return tok;
  }
  private type(): void {
    const tok = this.next();
    if (!TYPES.has(tok)) throw new ShaderInterpreterError(`expected a type but found "${tok}"`);
  }

  fn(): Fn {
    const params: string[] = [];
    let name: string;
    if (this.eat("fn")) {
      // WGSL: fn name(a: T, b: T) -> T { ... }
      name = this.name();
      this.expect("(");
      while (!this.eat(")")) {
        params.push(this.name());
        this.expect(":");
        this.type();
        this.eat(",");
      }
      this.expect("->");
      this.type();
    } else {
      // GLSL: T name(T a, T b) { ... }
      this.type();
      name = this.name();
      this.expect("(");
      while (!this.eat(")")) {
        this.type();
        params.push(this.name());
        this.eat(",");
      }
    }
    return { name, params, body: this.block() };
  }

  private block(): Stmt[] {
    this.expect("{");
    const out: Stmt[] = [];
    while (!this.eat("}")) out.push(this.stmt());
    return out;
  }

  /** A declaration, assignment or increment, without its terminator (shared by statements and `for` headers). */
  private simple(): Stmt {
    const tok = this.peek() as string;
    if (tok === "let" || tok === "var") {
      this.next();
      const name = this.name();
      this.expect(":");
      this.type();
      this.expect("=");
      return { t: "decl", name, init: this.expr() };
    }
    if (TYPES.has(tok) && this.peek(2) === "=") {
      this.next();
      const name = this.name();
      this.expect("=");
      return { t: "decl", name, init: this.expr() };
    }
    const name = this.name();
    if (this.eat("++"))
      return { t: "assign", name, value: { t: "bin", op: "+", a: { t: "id", name }, b: { t: "num", v: 1 } } };
    this.expect("=");
    return { t: "assign", name, value: this.expr() };
  }

  private stmt(): Stmt {
    if (this.eat("return")) {
      const value = this.expr();
      this.expect(";");
      return { t: "return", value };
    }
    if (this.eat("break")) {
      this.expect(";");
      return { t: "break" };
    }
    if (this.eat("if")) {
      this.expect("(");
      const cond = this.expr();
      this.expect(")");
      return { t: "if", cond, body: this.peek() === "{" ? this.block() : [this.stmt()] };
    }
    if (this.eat("for")) {
      this.expect("(");
      const init = this.simple();
      this.expect(";");
      const cond = this.expr();
      this.expect(";");
      const update = this.simple();
      this.expect(")");
      return { t: "for", init, cond, update, body: this.block() };
    }
    const s = this.simple();
    this.expect(";");
    return s;
  }

  // C precedence, lowest first: ?:  &&  &  == !=  < <= > >=  >>  + -  * /  unary  postfix
  expr(): Ast {
    const c = this.binary(0);
    if (!this.eat("?")) return c;
    const a = this.expr();
    this.expect(":");
    return { t: "tern", c, a, b: this.expr() };
  }

  private static readonly LEVELS = [
    ["&&"],
    ["&"],
    ["==", "!="],
    ["<", "<=", ">", ">="],
    [">>"],
    ["+", "-"],
    ["*", "/"],
  ];

  private binary(level: number): Ast {
    const ops = Parser.LEVELS[level];
    if (!ops) return this.unary();
    let left = this.binary(level + 1);
    while (ops.includes(this.peek() as string)) {
      const op = this.next();
      left = { t: "bin", op, a: left, b: this.binary(level + 1) };
    }
    return left;
  }

  private unary(): Ast {
    if (this.eat("-")) return { t: "un", op: "-", a: this.unary() };
    let e = this.primary();
    while (this.eat(".")) {
      const field = this.next();
      if (field !== "x" && field !== "y") throw new ShaderInterpreterError(`unsupported member ".${field}"`);
      e = { t: "member", a: e, field };
    }
    return e;
  }

  private primary(): Ast {
    const tok = this.next();
    if (tok === "(") {
      const e = this.expr();
      this.expect(")");
      return e;
    }
    if (/^\d/.test(tok)) return { t: "num", v: Number(tok.replace(/u$/, "")) };
    if (!/^[A-Za-z_]/.test(tok)) throw new ShaderInterpreterError(`unexpected "${tok}"`);
    if (!this.eat("(")) return { t: "id", name: tok };
    const args: Ast[] = [];
    while (!this.eat(")")) {
      args.push(this.expr());
      this.eat(",");
    }
    return { t: "call", name: tok, args };
  }
}

const isVec = (v: ShaderValue): v is Vec2 => typeof v === "object";

function num(v: ShaderValue, what: string): number {
  if (typeof v !== "number") throw new ShaderInterpreterError(`${what} needs a scalar`);
  return v;
}

/** WGSL `round` (ties to even); GLSL leaves the tie to the implementation. */
function roundEven(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

const UNARY: Record<string, (x: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  exp: Math.exp,
  log: Math.log,
  log2: Math.log2,
  sqrt: Math.sqrt,
  asin: Math.asin,
  acos: Math.acos,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  asinh: Math.asinh,
  acosh: Math.acosh,
  atanh: Math.atanh,
  abs: Math.abs,
  sign: Math.sign,
  floor: Math.floor,
  ceil: Math.ceil,
  trunc: Math.trunc,
  round: roundEven,
};

/** What a `break` statement leaves behind; caught by the enclosing `for`. */
const BREAK = Symbol("break");

class Returned {
  readonly value: ShaderValue;
  constructor(value: ShaderValue) {
    this.value = value;
  }
}

export class ShaderProgram {
  private readonly fns = new Map<string, Fn>();
  private readonly r: (x: number) => number;

  /** `source` is zero or more complete function definitions (`ShaderResult.helpers` or `.source`). */
  constructor(source: string, options: InterpreterOptions = {}) {
    this.r = options.precision === "f64" ? (x) => x : Math.fround;
    const p = new Parser(tokenize(source));
    while (!p.done()) {
      const f = p.fn();
      this.fns.set(f.name, f);
    }
  }

  /** Evaluate expression text (`ShaderResult.expression`) with the given variables in scope. */
  evaluate(expression: string, variables: Record<string, ShaderValue> = {}): ShaderValue {
    const p = new Parser(tokenize(expression));
    const ast = p.expr();
    if (!p.done()) throw new ShaderInterpreterError("trailing text after the expression");
    return this.value(ast, new Map(Object.entries(variables).map(([k, v]) => [k, this.store(v)])));
  }

  /** Call a function defined in the source by name. */
  call(name: string, ...args: ShaderValue[]): ShaderValue {
    return this.invoke(
      name,
      args.map((a) => this.store(a)),
    );
  }

  private store(v: ShaderValue): ShaderValue {
    if (typeof v === "number") return this.r(v);
    if (isVec(v)) return { x: this.r(v.x), y: this.r(v.y) };
    return v;
  }

  private invoke(name: string, args: ShaderValue[]): ShaderValue {
    const f = this.fns.get(name);
    if (!f) return this.builtin(name, args);
    if (args.length !== f.params.length)
      throw new ShaderInterpreterError(`${name} takes ${f.params.length} arguments, got ${args.length}`);
    const scope = new Map<string, ShaderValue>(f.params.map((p, k) => [p, args[k] as ShaderValue]));
    const out = this.run(f.body, scope);
    if (out === BREAK) throw new ShaderInterpreterError(`${name} has a break outside a loop`);
    if (!out) throw new ShaderInterpreterError(`${name} ended without returning`);
    return out.value;
  }

  private run(body: Stmt[], scope: Map<string, ShaderValue>): Returned | typeof BREAK | undefined {
    for (const s of body) {
      const out = this.exec(s, scope);
      if (out) return out;
    }
    return undefined;
  }

  private exec(s: Stmt, scope: Map<string, ShaderValue>): Returned | typeof BREAK | undefined {
    switch (s.t) {
      case "decl":
        scope.set(s.name, this.value(s.init, scope));
        return undefined;
      case "assign":
        if (!scope.has(s.name)) throw new ShaderInterpreterError(`assignment to undeclared "${s.name}"`);
        scope.set(s.name, this.value(s.value, scope));
        return undefined;
      case "return":
        return new Returned(this.value(s.value, scope));
      case "break":
        return BREAK;
      case "if":
        return this.truth(s.cond, scope) ? this.run(s.body, scope) : undefined;
      case "for": {
        this.exec(s.init, scope);
        for (let guard = 0; this.truth(s.cond, scope); guard++) {
          if (guard > 4096) throw new ShaderInterpreterError("loop did not terminate");
          const out = this.run(s.body, scope);
          if (out === BREAK) break;
          if (out) return out;
          this.exec(s.update, scope);
        }
        return undefined;
      }
    }
  }

  private truth(e: Ast, scope: Map<string, ShaderValue>): boolean {
    const v = this.value(e, scope);
    if (typeof v !== "boolean") throw new ShaderInterpreterError("condition is not a boolean");
    return v;
  }

  private value(e: Ast, scope: Map<string, ShaderValue>): ShaderValue {
    switch (e.t) {
      case "num":
        return this.r(e.v);
      case "id": {
        const v = scope.get(e.name);
        if (v === undefined) throw new ShaderInterpreterError(`"${e.name}" is not in scope`);
        return v;
      }
      case "member": {
        const v = this.value(e.a, scope);
        if (!isVec(v)) throw new ShaderInterpreterError(`.${e.field} of a value that is not a vec2`);
        return v[e.field];
      }
      case "un": {
        const v = this.value(e.a, scope);
        if (isVec(v)) return { x: -v.x, y: -v.y };
        return -num(v, "unary minus");
      }
      case "tern":
        return this.truth(e.c, scope) ? this.value(e.a, scope) : this.value(e.b, scope);
      case "bin":
        if (e.op === "&&") return this.truth(e.a, scope) && this.truth(e.b, scope);
        return this.binary(e.op, this.value(e.a, scope), this.value(e.b, scope));
      case "call":
        return this.invoke(
          e.name,
          e.args.map((a) => this.value(a, scope)),
        );
    }
  }

  private binary(op: string, a: ShaderValue, b: ShaderValue): ShaderValue {
    if (isVec(a) || isVec(b)) {
      // component-wise, a scalar operand applies to both components
      const part = (v: ShaderValue, f: "x" | "y") => (isVec(v) ? v[f] : num(v, `vec2 ${op}`));
      if (!"+-*/".includes(op)) throw new ShaderInterpreterError(`operator ${op} on a vec2`);
      return {
        x: num(this.binary(op, part(a, "x"), part(b, "x")), op),
        y: num(this.binary(op, part(a, "y"), part(b, "y")), op),
      };
    }
    const x = num(a, op);
    const y = num(b, op);
    switch (op) {
      case "+":
        return this.r(x + y);
      case "-":
        return this.r(x - y);
      case "*":
        return this.r(x * y);
      case "/":
        return this.r(x / y);
      case "<":
        return x < y;
      case "<=":
        return x <= y;
      case ">":
        return x > y;
      case ">=":
        return x >= y;
      case "==":
        return x === y;
      case "!=":
        return x !== y;
      case "&":
        return x & y;
      case ">>":
        return x >> y;
      default:
        throw new ShaderInterpreterError(`unsupported operator ${op}`);
    }
  }

  private builtin(name: string, args: ShaderValue[]): ShaderValue {
    const arity = (n: number) => {
      if (args.length !== n) throw new ShaderInterpreterError(`${name} takes ${n} arguments, got ${args.length}`);
    };
    const a = (k: number) => num(args[k] as ShaderValue, name);
    const unary = Object.hasOwn(UNARY, name) ? UNARY[name] : undefined;
    if (unary) {
      arity(1);
      return this.r(unary(a(0)));
    }
    switch (name) {
      case "vec2":
        arity(2);
        return { x: a(0), y: a(1) };
      case "atan":
        if (args.length === 2) return this.r(Math.atan2(a(0), a(1)));
        arity(1);
        return this.r(Math.atan(a(0)));
      case "atan2":
        arity(2);
        return this.r(Math.atan2(a(0), a(1)));
      case "pow": {
        arity(2);
        // GLSL ES 3.0 and WGSL: undefined for x < 0, and for x == 0 with y <= 0. NaN makes a caller that relies on it fail.
        if (a(0) < 0 || (a(0) === 0 && a(1) <= 0)) return Number.NaN;
        return this.r(a(0) ** a(1));
      }
      case "min":
        arity(2);
        return Math.min(a(0), a(1));
      case "max":
        arity(2);
        return Math.max(a(0), a(1));
      case "length": {
        arity(1);
        const v = args[0] as ShaderValue;
        return isVec(v) ? this.r(Math.hypot(v.x, v.y)) : Math.abs(num(v, name));
      }
      case "select": {
        // WGSL select(f, t, cond)
        arity(3);
        if (typeof args[2] !== "boolean") throw new ShaderInterpreterError("select condition is not a boolean");
        return (args[2] ? args[1] : args[0]) as ShaderValue;
      }
      default:
        throw new ShaderInterpreterError(`unknown function ${name}`);
    }
  }
}
