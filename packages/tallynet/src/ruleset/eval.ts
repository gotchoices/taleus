/**
 * The constraint evaluator for lift rule sets (`docs/lift-rules.md` § Constraints and § Time and
 * parameter expressions). Given a rule set's `constraints` and a proposer's parameter values, it
 * decides whether each constraint holds.
 *
 * Two properties the doc demands shape this module:
 *
 * - **Exact, float-free arithmetic.** Every intermediate value is a {@link Rational} (`n/d` with
 *   `d > 0`, reduced). `+`, `−`, `×` and all comparisons are integer operations on numerator and
 *   denominator, so a ratio range bound and a ratio value compare exactly — no float drift decides a
 *   boundary case.
 * - **Decidability, loudly.** The validator evaluates only the small operator subset the doc's
 *   constraint language uses (`+ − × * < <= > >= = != and or card position routeLength`). Anything
 *   else — an operator used only in `deciders`/`licences`/`rank` (`count`, `all`, `holds`, `state`,
 *   …), a non-linear multiplication, or a route term with no route supplied — is reported as a
 *   reason, never silently treated as satisfied.
 *
 * The evaluator returns reasons rather than throwing: a constraint that cannot be shown to hold is a
 * reason string, so the caller ({@link import('./values.js')}) can collect it alongside the range
 * violations and hand the proposer everything at once.
 */

import type { Expr } from './expr.js'
import type { ParamDecl, ParamType, ParamValue } from './model.js'

/* ── exact rationals ──────────────────────────────────────────────────────────────── */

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

function ratAdd(a: Rational, b: Rational): Rational {
	return rational(a.n * b.d + b.n * a.d, a.d * b.d)
}

function ratSub(a: Rational, b: Rational): Rational {
	return rational(a.n * b.d - b.n * a.d, a.d * b.d)
}

function ratMul(a: Rational, b: Rational): Rational {
	return rational(a.n * b.n, a.d * b.d)
}

function isInteger(r: Rational): boolean {
	return r.d === 1
}

/* ── evaluation result ────────────────────────────────────────────────────────────── */

/**
 * A fully-evaluated sub-expression. A rational also carries whether it is **constant** (built only
 * from literals and route terms, no parameter reference) — the `×` linearity guard needs this: the
 * doc restricts multiplication to "× by an integer", so at least one factor must be a constant
 * integer, and a `param`'s current value being an integer does not make it a constant.
 */
type EvalNode =
	| { kind: 'rat'; value: Rational; constant: boolean }
	| { kind: 'bool'; value: boolean }
	| { kind: 'set'; value: string[] }

type EvalResult =
	| { ok: true; node: EvalNode }
	| { ok: false; reason: string }

function ratResult(value: Rational, constant: boolean): EvalResult {
	return { ok: true, node: { kind: 'rat', value, constant } }
}

function boolResult(value: boolean): EvalResult {
	return { ok: true, node: { kind: 'bool', value } }
}

function fail(reason: string): EvalResult {
	return { ok: false, reason }
}

/* ── the environment a constraint is evaluated against ───────────────────────────────── */

/**
 * What a constraint evaluates against: the parameter declarations (for each referenced param's
 * type and scope), the resolved values (only those that passed shape validation, so a reference to
 * a mistyped value yields a reason rather than a crash), and the optional route.
 */
export interface ConstraintEnv {
	params: Record<string, ParamDecl>
	/** paramName → the shape-valid value, scalar or (hop scope) one-per-position. */
	resolved: Record<string, ParamValue | ParamValue[]>
	route?: { routeLength: number }
}

type EvalCtx = ConstraintEnv & { position?: number }

/* ── per-expression evaluation ──────────────────────────────────────────────────────── */

// NOTE: minus is ASCII '-' (U+002D), but times is the typographic '×' (U+00D7) (with '*' as a
// synonym). docs/lift-rules.md writes minus as '−' (U+2212); an expression encoding minus with
// U+2212 is reported as unsupported, not evaluated. No rule set subtracts yet, so this is untested —
// if one does, settle on one minus glyph here and in docs/rule-language.md § Arithmetic and time.
const ARITH_OPS = new Set(['+', '-', '*', '×'])
const COMPARE_OPS = new Set(['<', '<=', '>', '>=', '=', '!='])

function evalExpr(expr: Expr, ctx: EvalCtx): EvalResult {
	switch (expr.k) {
		case 'int':
			return ratResult(rational(expr.v, 1), true)
		case 'ratio':
			return ratResult(rational(expr.v[0], expr.v[1]), true)
		case 'bool':
			return boolResult(expr.v)
		case 'sym':
			return evalSym(expr.v, ctx)
		case 'param':
			return evalParam(expr.v, ctx)
		case 'app':
			return evalApp(expr.op, expr.args, ctx)
	}
}

/** The only symbol a constraint may use is the route length; every other symbol is unsupported. */
function evalSym(name: string, ctx: EvalCtx): EvalResult {
	if (name === 'routeLength') {
		if (!ctx.route) {
			return fail('constraint needs a route context but none was supplied')
		}
		return ratResult(rational(ctx.route.routeLength, 1), true)
	}
	return fail(`constraint uses symbol not supported by the validator: '${name}'`)
}

function evalParam(name: string, ctx: EvalCtx): EvalResult {
	const decl = ctx.params[name]
	if (!decl) {
		// Backstop only: validateStructure (via cidOf, run before any constraint check in values.ts)
		// already rejects an undeclared param ref. This still guards a caller that builds a
		// ConstraintEnv by hand and calls checkConstraint without going through cidOf — don't remove it.
		return fail(`constraint references undeclared parameter '${name}'`)
	}
	if (!Object.prototype.hasOwnProperty.call(ctx.resolved, name)) {
		return fail(`constraint references parameter '${name}', which has no valid value`)
	}
	const stored = ctx.resolved[name]
	const scalar = selectScalar(name, decl, stored, ctx)
	if (!scalar.ok) {
		return scalar
	}
	return paramValueToNode(name, decl.type, scalar.value)
}

type ScalarPick = { ok: true; value: ParamValue } | { ok: false; reason: string }

/** A hop-scoped value may be one-per-position; pick this position's. Everything else is scalar. */
function selectScalar(name: string, decl: ParamDecl, stored: ParamValue | ParamValue[], ctx: EvalCtx): ScalarPick {
	if (decl.scope !== 'hop' || !isPerPositionArray(decl.type, stored)) {
		return { ok: true, value: stored as ParamValue }
	}
	// isPerPositionArray guarantees an array here.
	const entries = stored as ParamValue[]
	if (ctx.position === undefined) {
		return { ok: false, reason: `constraint references per-position hop parameter '${name}' without a position context` }
	}
	if (ctx.position >= entries.length) {
		return { ok: false, reason: `hop parameter '${name}' has no value at position ${ctx.position}` }
	}
	return { ok: true, value: entries[ctx.position] }
}

/** Turn a resolved scalar value into an evaluation node, by its declared type. */
function paramValueToNode(name: string, type: ParamType, value: ParamValue): EvalResult {
	if (typeof type !== 'string') {
		return fail(`constraint references enum parameter '${name}', which the validator cannot evaluate`)
	}
	switch (type) {
		case 'int':
		case 'duration':
			return typeof value === 'number'
				? ratResult(rational(value, 1), false)
				: fail(`parameter '${name}' did not hold an integer`)
		case 'ratio':
			return isRatioPair(value)
				? ratResult(rational(value[0], value[1]), false)
				: fail(`parameter '${name}' did not hold a ratio`)
		case 'member-set':
			return isStringArray(value)
				? { ok: true, node: { kind: 'set', value } }
				: fail(`parameter '${name}' did not hold a member-set`)
		case 'bool':
			return typeof value === 'boolean'
				? boolResult(value)
				: fail(`parameter '${name}' did not hold a boolean`)
	}
}

function evalApp(op: string, args: Expr[], ctx: EvalCtx): EvalResult {
	if (ARITH_OPS.has(op)) {
		return evalArith(op, args, ctx)
	}
	if (COMPARE_OPS.has(op)) {
		return evalCompare(op, args, ctx)
	}
	if (op === 'and' || op === 'or') {
		return evalBoolean(op, args, ctx)
	}
	if (op === 'card') {
		return evalCard(args, ctx)
	}
	if (op === 'position') {
		return evalPosition(ctx)
	}
	return fail(`constraint uses operator not supported by the validator: ${op}`)
}

function evalArith(op: string, args: Expr[], ctx: EvalCtx): EvalResult {
	if (args.length !== 2) {
		return fail(`operator '${op}' expects 2 operands, got ${args.length}`)
	}
	const a = evalRat(args[0], ctx)
	if (!a.ok) {
		return a
	}
	const b = evalRat(args[1], ctx)
	if (!b.ok) {
		return b
	}
	const bothConstant = a.constant && b.constant
	if (op === '+') {
		return ratResult(ratAdd(a.value, b.value), bothConstant)
	}
	if (op === '-') {
		return ratResult(ratSub(a.value, b.value), bothConstant)
	}
	// `*` / `×`: linear only. The doc restricts multiplication to "× by an integer", so at least one
	// factor must be a constant integer (a literal or a route term — not a parameter, whose value is
	// a variable even when it is currently integral). `step × position(e)` passes (position is a
	// route constant); `step × grace` (two parameters) does not.
	const aConstInt = a.constant && isInteger(a.value)
	const bConstInt = b.constant && isInteger(b.value)
	if (!aConstInt && !bConstInt) {
		return fail('non-linear multiplication in constraint')
	}
	return ratResult(ratMul(a.value, b.value), bothConstant)
}

function evalCompare(op: string, args: Expr[], ctx: EvalCtx): EvalResult {
	if (args.length !== 2) {
		return fail(`operator '${op}' expects 2 operands, got ${args.length}`)
	}
	const a = evalRat(args[0], ctx)
	if (!a.ok) {
		return a
	}
	const b = evalRat(args[1], ctx)
	if (!b.ok) {
		return b
	}
	const c = ratCompare(a.value, b.value)
	switch (op) {
		case '<':
			return boolResult(c < 0)
		case '<=':
			return boolResult(c <= 0)
		case '>':
			return boolResult(c > 0)
		case '>=':
			return boolResult(c >= 0)
		case '=':
			return boolResult(c === 0)
		default: // '!='
			return boolResult(c !== 0)
	}
}

/** `and`/`or`, n-ary. Every operand is evaluated (no short-circuit) so an unsupported op surfaces. */
function evalBoolean(op: string, args: Expr[], ctx: EvalCtx): EvalResult {
	if (args.length === 0) {
		return fail(`operator '${op}' needs at least one operand`)
	}
	let acc = op === 'and'
	for (const arg of args) {
		const r = evalExpr(arg, ctx)
		if (!r.ok) {
			return r
		}
		if (r.node.kind !== 'bool') {
			return fail(`operator '${op}' needs boolean operands but got a ${r.node.kind}`)
		}
		acc = op === 'and' ? acc && r.node.value : acc || r.node.value
	}
	return boolResult(acc)
}

/** `card(p)` → the number of **distinct** members of a member-set parameter. */
function evalCard(args: Expr[], ctx: EvalCtx): EvalResult {
	if (args.length !== 1) {
		return fail(`operator 'card' expects 1 operand, got ${args.length}`)
	}
	const r = evalExpr(args[0], ctx)
	if (!r.ok) {
		return r
	}
	if (r.node.kind !== 'set') {
		return fail(`operator 'card' expects a member-set operand but got a ${r.node.kind}`)
	}
	return ratResult(rational(new Set(r.node.value).size, 1), false)
}

/** `position(e)` → the route position being evaluated; a route constant, integer-valued. */
function evalPosition(ctx: EvalCtx): EvalResult {
	if (!ctx.route) {
		return fail('constraint needs a route context but none was supplied')
	}
	if (ctx.position === undefined) {
		return fail('position(e) used outside a per-position evaluation')
	}
	return ratResult(rational(ctx.position, 1), true)
}

type RatPick = { ok: true; value: Rational; constant: boolean } | { ok: false; reason: string }

function evalRat(expr: Expr, ctx: EvalCtx): RatPick {
	const r = evalExpr(expr, ctx)
	if (!r.ok) {
		return r
	}
	if (r.node.kind !== 'rat') {
		return { ok: false, reason: `a numeric operand was expected but got a ${r.node.kind}` }
	}
	return { ok: true, value: r.node.value, constant: r.node.constant }
}

/* ── the public entry: check one constraint ─────────────────────────────────────────── */

/**
 * Return `null` if `constraint` holds, otherwise a human-readable reason it does not (an unmet
 * condition, an unsupported operator, a missing route context, …).
 *
 * Route handling (`docs/lift-rules.md` § Constraints — constraints may use `position(e)` and
 * `routeLength`):
 * - A constraint that names a route term but got no `route` is reported, not passed — the validator
 *   must not quietly accept a condition it could not check.
 * - With a route, a constraint using `position(e)` must hold for **every** position
 *   `0 .. routeLength-1` (universal over the route); the first failing position is named. A
 *   constraint using only `routeLength` is evaluated once.
 */
export function checkConstraint(constraint: Expr, env: ConstraintEnv): string | null {
	const usage = collectRouteUsage(constraint)
	if ((usage.position || usage.routeLength) && !env.route) {
		return `constraint ${render(constraint)} needs a route context but none was supplied`
	}
	if (env.route && usage.position) {
		for (let p = 0; p < env.route.routeLength; p++) {
			const held = evalConstraintBool(constraint, { ...env, position: p })
			if (held.reason !== undefined) {
				return `${held.reason} (in constraint ${render(constraint)})`
			}
			if (!held.value) {
				return `constraint ${render(constraint)} does not hold at position ${p}`
			}
		}
		return null
	}
	const held = evalConstraintBool(constraint, { ...env })
	if (held.reason !== undefined) {
		return `${held.reason} (in constraint ${render(constraint)})`
	}
	return held.value ? null : `constraint ${render(constraint)} does not hold`
}

function evalConstraintBool(constraint: Expr, ctx: EvalCtx): { value: boolean; reason?: string } {
	const r = evalExpr(constraint, ctx)
	if (!r.ok) {
		return { value: false, reason: r.reason }
	}
	if (r.node.kind !== 'bool') {
		return { value: false, reason: `a constraint must evaluate to a boolean but got a ${r.node.kind}` }
	}
	return { value: r.node.value }
}

/** Does the constraint reference `position(e)` and/or `routeLength`? Drives the route rule above. */
function collectRouteUsage(expr: Expr): { position: boolean; routeLength: boolean } {
	let position = false
	let routeLength = false
	const walk = (e: Expr): void => {
		if (e.k === 'sym' && e.v === 'routeLength') {
			routeLength = true
		} else if (e.k === 'app') {
			if (e.op === 'position') {
				position = true
			}
			e.args.forEach(walk)
		}
	}
	walk(expr)
	return { position, routeLength }
}

/* ── shared shape helpers (also used by values.ts) ──────────────────────────────────── */

export function isRatioPair(value: unknown): value is [number, number] {
	return (
		Array.isArray(value) &&
		value.length === 2 &&
		typeof value[0] === 'number' &&
		Number.isInteger(value[0]) &&
		typeof value[1] === 'number' &&
		Number.isInteger(value[1]) &&
		value[1] !== 0
	)
}

export function isStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}

/**
 * Only `ratio` and `member-set` have an array as their *scalar* shape, so for those a hop value is
 * one-per-position only when its first element is itself an array; for every other type any array
 * is one-per-position. (A length-0 array is treated as the scalar shape, where member-set reports
 * "must not be empty" and ratio reports a malformed pair — both clearer than a silent per-position
 * reading.)
 */
export function isPerPositionArray(type: ParamType, value: ParamValue | ParamValue[]): boolean {
	if (!Array.isArray(value)) {
		return false
	}
	const scalarIsArrayShaped = type === 'ratio' || type === 'member-set'
	if (!scalarIsArrayShaped) {
		return true
	}
	return value.length > 0 && Array.isArray(value[0])
}

/* ── rendering (for human-readable reasons only; never parsed back) ──────────────────── */

const INFIX = new Set(['+', '-', '*', '×', '<', '<=', '>', '>=', '=', '!=', 'and', 'or'])

/** A compact readable form of an expression, for violation reasons. Not a canonical serialisation. */
export function render(expr: Expr): string {
	switch (expr.k) {
		case 'int':
			return String(expr.v)
		case 'ratio':
			return `${expr.v[0]}/${expr.v[1]}`
		case 'bool':
			return String(expr.v)
		case 'sym':
			return expr.v
		case 'param':
			return expr.v
		case 'app':
			if (INFIX.has(expr.op) && expr.args.length === 2) {
				return `(${render(expr.args[0])} ${expr.op} ${render(expr.args[1])})`
			}
			return `${expr.op}(${expr.args.map(render).join(', ')})`
	}
}
