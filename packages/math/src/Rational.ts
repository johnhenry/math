/**
 * Rational — an exact rational number `numerator / denominator` backed by
 * `bigint`, always stored in lowest terms with a positive denominator. Gives the
 * library exact (error-free) arithmetic, e.g. for exact linear algebra or
 * polynomial GCDs.
 */

/** Set while an operation of `Symbolic` has a step budget: called with the steps of each long gcd, a very long one in parts. Not exported from the package. */
export const gcdWork: { count?: (steps: number) => void } = {};

/** From this many rounds on, a gcd takes longer than the step of the term it belongs to. */
const LONG_GCD_ROUNDS = 40;
/** A longer gcd reports its steps each time it has done this many rounds. */
const GCD_REPORT_ROUNDS = 1_000;

/** The non-negative greatest common divisor. Not exported from the package. */
export function bgcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  const { count } = gcdWork;
  let rounds = 0;
  let digits = 0;
  let counted = 0;
  while (y) {
    [x, y] = [y, x % y];
    rounds++;
    // Counted by the rounds it took, not by the digits alone: powers of 2 and 10 end after a few, however long they are.
    // A very long gcd is also counted on the way, so that it stops near the limit and not after its last round.
    if (count && (y ? rounds % GCD_REPORT_ROUNDS === 0 : rounds > LONG_GCD_ROUNDS)) {
      digits ||= Math.min(a.toString(16).length, b.toString(16).length);
      const steps = Math.floor((rounds * digits) / 2_340); // a round on 1,000 digits takes about half a microsecond
      count(steps - counted);
      counted = steps;
    }
  }
  return x;
}

const toBig = (x: bigint | number): bigint => {
  if (typeof x === "bigint") return x;
  if (!Number.isInteger(x)) throw new Error(`Rational requires integer inputs; got ${x}`);
  return BigInt(x);
};

/** The exact value of a finite number's shortest decimal form, e.g. `-1.5e-7` is `-15/100000000`. Not exported from the package. */
export function fromDecimalString(value: number): Rational {
  const [mantissa, exponent = "0"] = String(value).split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  const scale = Number(exponent) - fraction.length;
  const digits = BigInt(whole + fraction);
  return scale >= 0 ? new Rational(digits * 10n ** BigInt(scale)) : new Rational(digits, 10n ** BigInt(-scale));
}

export class Rational {
  readonly numerator: bigint;
  readonly denominator: bigint;

  static readonly Zero = new Rational(0n, 1n);
  static readonly One = new Rational(1n, 1n);

  constructor(numerator: bigint | number, denominator: bigint | number = 1n) {
    let n = toBig(numerator);
    let d = toBig(denominator);
    if (d === 0n) throw new Error("Rational denominator must be non-zero.");
    if (d < 0n) {
      n = -n;
      d = -d;
    }
    const g = bgcd(n, d) || 1n;
    this.numerator = n / g;
    this.denominator = d / g;
  }

  static from(value: bigint | number | Rational): Rational {
    if (value instanceof Rational) return value;
    if (typeof value === "bigint") return new Rational(value, 1n);
    return Rational.fromNumber(value);
  }

  /**
   * Best rational approximation of a float via continued fractions, with a denominator of at most
   * `maxDenominator`. With the default limit, a non-zero value too small to be approximated within it
   * (the result would be 0) is instead read exactly as its shortest decimal form, so `1e-7` is
   * `1/10000000`. With an explicit `maxDenominator` the limit always holds.
   *
   * The result is an approximation whenever the value has no exact fraction within the limit, and
   * nothing reports that: `Math.PI` gives `1146408/364913` and `1.234e-4` gives `11/89141`, not
   * `617/5000000`. `Rational.fromNumber(v).toNumber() === v` tells whether the result converts back to
   * the same double.
   */
  static fromNumber(value: number, maxDenominator?: number): Rational {
    if (Number.isInteger(value)) return new Rational(BigInt(value), 1n);
    if (!Number.isFinite(value)) throw new Error("Cannot make a Rational from a non-finite number.");
    let [h0, h1] = [0n, 1n];
    let [k0, k1] = [1n, 0n];
    let x = value;
    const maxD = BigInt(maxDenominator ?? 1_000_000);
    // A non-zero value must not silently become 0 unless the caller chose the limit that forces it.
    const result = (n: bigint, d: bigint) =>
      n === 0n && value !== 0 && maxDenominator === undefined ? fromDecimalString(value) : new Rational(n, d);
    for (let i = 0; i < 64; i++) {
      const a = Math.floor(x);
      const aB = BigInt(a);
      [h0, h1] = [h1, aB * h1 + h0];
      [k0, k1] = [k1, aB * k1 + k0];
      if (k1 > maxD) return result(h0, k0);
      const frac = x - a;
      if (frac < 1e-15) break;
      x = 1 / frac;
    }
    return result(h1, k1);
  }

  add(other: Rational): Rational {
    return new Rational(
      this.numerator * other.denominator + other.numerator * this.denominator,
      this.denominator * other.denominator,
    );
  }

  subtract(other: Rational): Rational {
    return new Rational(
      this.numerator * other.denominator - other.numerator * this.denominator,
      this.denominator * other.denominator,
    );
  }

  multiply(other: Rational): Rational {
    return new Rational(this.numerator * other.numerator, this.denominator * other.denominator);
  }

  divide(other: Rational): Rational {
    if (other.numerator === 0n) throw new Error("Division by zero Rational.");
    return new Rational(this.numerator * other.denominator, this.denominator * other.numerator);
  }

  negate(): Rational {
    return new Rational(-this.numerator, this.denominator);
  }

  reciprocal(): Rational {
    if (this.numerator === 0n) throw new Error("Zero has no reciprocal.");
    return new Rational(this.denominator, this.numerator);
  }

  abs(): Rational {
    return this.numerator < 0n ? this.negate() : this;
  }

  /** Raise to an integer power (negative powers invert). */
  pow(exponent: number): Rational {
    if (!Number.isInteger(exponent)) throw new Error("Rational.pow requires an integer exponent.");
    if (exponent < 0) return this.reciprocal().pow(-exponent);
    let result = Rational.One;
    let base: Rational = this;
    let e = exponent;
    while (e > 0) {
      if (e & 1) result = result.multiply(base);
      base = base.multiply(base);
      e >>= 1;
    }
    return result;
  }

  equals(other: Rational): boolean {
    return this.numerator === other.numerator && this.denominator === other.denominator;
  }

  /** -1, 0 or 1 depending on ordering against `other`. */
  compare(other: Rational): number {
    const diff = this.numerator * other.denominator - other.numerator * this.denominator;
    return diff < 0n ? -1 : diff > 0n ? 1 : 0;
  }

  lessThan(other: Rational): boolean {
    return this.compare(other) < 0;
  }

  get sign(): number {
    return this.numerator < 0n ? -1 : this.numerator > 0n ? 1 : 0;
  }

  isZero(): boolean {
    return this.numerator === 0n;
  }

  toNumber(): number {
    return Number(this.numerator) / Number(this.denominator);
  }

  toString(): string {
    return this.denominator === 1n ? `${this.numerator}` : `${this.numerator}/${this.denominator}`;
  }
}
