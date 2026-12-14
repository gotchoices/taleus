/**
 * Exact rational arithmetic shared by the two rule-set evaluators: the constraint evaluator
 * (`eval.ts`, which checks a proposer's parameter values) and the lift evaluator (`evaluator.ts`,
 * which reads `deciders`/`licences`/`rank` against a fact set). Both must compute **bit-identically**
 * on every node — a value is a function of the fact set, so no float may decide a boundary case —
 * which is why the helpers live in one module rather than two copies.
 *
 * Every value is a {@link Rational} (`n/d` with `d > 0`, reduced); `+`, `−`, `×`, `/`, `ceil` and
 * comparison are integer operations on numerator and denominator.
 */

/** An exact rational in lowest terms with a positive denominator. Integers have `d === 1`. */
export interface Rational {
	n: number
	d: number
}

function gcd(a: number, b: number): number {
	let x = Math.abs(a)
	let y = Math.abs(b)
	while (y !== 0) {
		const r = x % y
		x = y
		y = r
	}
	return x
}

/** Build a reduced {@link Rational}, moving any sign onto the numerator. `den` must be non-zero. */
export function rational(num: number, den: number): Rational {
	if (den === 0) {
		throw new Error('rational: denominator must not be zero')
	}
	const sign = den < 0 ? -1 : 1
	const n0 = num * sign
	const d0 = den * sign
	const g = gcd(n0, d0) || 1
	// `n0 / g` of 0 is 0 (never -0, since the sign is already on a non-negative denominator path).
	return { n: n0 / g, d: d0 / g }
}

// NOTE: these rationals use plain JS numbers, so a cross-multiply (`a.n * b.d`) that exceeds 2^53
// loses exactness. Harmless for realistic rule sets — durations are ms (≤ ~6e8) and ratio bounds are
// small — but a constraint multiplying several large durations together could overflow. If a rule
// set ever needs integers that large, switch Rational to bigint here (the model forbids bigint only
// in the *encoded* rule set, not in this in-memory evaluator).

/** `-1 | 0 | 1` for `a < b | a = b | a > b`. Both denominators are positive, so no sign flip. */
export function ratCompare(a: Rational, b: Rational): number {
	const lhs = a.n * b.d
	const rhs = b.n * a.d
	return lhs < rhs ? -1 : lhs > rhs ? 1 : 0
}

export function ratAdd(a: Rational, b: Rational): Rational {
	return rational(a.n * b.d + b.n * a.d, a.d * b.d)
}

export function ratSub(a: Rational, b: Rational): Rational {
	return rational(a.n * b.d - b.n * a.d, a.d * b.d)
}

export function ratMul(a: Rational, b: Rational): Rational {
	return rational(a.n * b.n, a.d * b.d)
}

/** Exact division. The divisor must be non-zero — the caller decides what a zero divisor means. */
export function ratDiv(a: Rational, b: Rational): Rational {
	if (b.n === 0) {
		throw new Error('ratDiv: division by zero')
	}
	return rational(a.n * b.d, a.d * b.n)
}

/** Exact ceiling (integer division, no float): the smallest integer ≥ `r`. */
export function ratCeil(r: Rational): Rational {
	// d > 0 always, so Math.floor(n / d) is the true floor; floats stay exact for the integer check
	// because n and d are within 2^53 (the same bound the NOTE above assumes).
	const q = Math.floor(r.n / r.d)
	return { n: q * r.d === r.n ? q : q + 1, d: 1 }
}

export function isInteger(r: Rational): boolean {
	return r.d === 1
}
