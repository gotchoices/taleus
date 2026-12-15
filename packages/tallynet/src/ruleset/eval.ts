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
 *   constraint language uses (`+ − × * < <= > >= = != and or card size position routeLength`).
 *   Anything else — an operator used only in `deciders`/`licences`/`rank` (`count`, `all`, `holds`,
 *   `state`, …), a non-linear multiplication, or a mis-typed operand — is reported as a reason, never
 *   silently treated as satisfied. A route term with no route supplied is instead **deferred** (a
 *   distinct, structured outcome — see {@link checkConstraint}), undecidable here rather than wrong.
 *
 * The evaluator returns reasons rather than throwing: a constraint that cannot be shown to hold is a
 * reason string, so the caller ({@link import('./values.js')}) can collect it alongside the range
 * violations and hand the proposer everything at once.
 */

import type { Expr } from './expr.js'
import type { ParamDecl, ParamType, ParamValue } from './model.js'
import { isInteger, ratAdd, ratCompare, ratMul, ratSub, rational, type Rational } from './rational.js'

/* ── exact rationals (shared with the lift evaluator; re-exported to keep this module's surface) ── */

export { rational, ratCompare, type Rational } from './rational.js'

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

/* ── the route context a constraint is evaluated against ─────────────────────────────── */

/**
 * The route facts a constraint may read, known once the route is chosen and before anyone promises
 * (`docs/lift-rules.md` § Constraints; `docs/rule-language.md` § 6 item 2). Supplied to {@link
 * validateValues}/`checkConstraint` only when a route exists; absent at acceptance time, where a
 * constraint that reads any of these is **deferred** (see {@link checkConstraint}).
 */
export interface ConstraintRoute {
	/** Number of tallies on the route — what `routeLength` and `position(e)` read. */
	routeLength: number
	/**
	 * Fixed-role member counts, `roleName → count` (e.g. `{ participant: 5 }`), supplied once the
	 * route is chosen. Read by `size(<role>)`. `payer`/`payee` are always 1 and need no entry.
	 */
	roleSizes?: Record<string, number>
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
	route?: ConstraintRoute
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
	if (op === 'size') {
		return evalSize(args, ctx)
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

/**
 * `size(<role>)` → the member count of a **fixed role** named by a bare `sym` (`participant`,
 * `referee`, `payer`, `payee`): a **route constant** (`constant: true`, so `step × size(participant)`
 * passes the `×`-linearity guard), read from {@link ConstraintRoute.roleSizes}.
 *
 * NOTE: `size` here is the member-symbol analogue of `card`, which stays for a member-set
 * *parameter*'s cardinality (`card(param('voter'))`). The split is deliberate and must not be
 * "fixed": the lift evaluator unifies the two ops (`evaluator.ts` `case 'card': case 'size':`)
 * because it has the participant list, but this constraint evaluator does not — a role's size is
 * *route* data (supplied with the route), whereas a param's cardinality is *proposer* data (the
 * supplied value).
 *
 * NOTE (simplification, not a ticket): every `size(<role>)` is treated as route-dependent for
 * deferral by `collectRouteUsage`, including `size(payer)`/`size(payee)` which are technically known
 * without a route (always 1). Deferring them at acceptance loses no correctness — the downstream
 * route-aware check still enforces them — and keeps `collectRouteUsage` free of a per-symbol special
 * case. No real rule set constrains `size(payer)`. Here, with a route present, `payer`/`payee` still
 * evaluate to 1 without needing a `roleSizes` entry.
 */
function evalSize(args: Expr[], ctx: EvalCtx): EvalResult {
	if (args.length !== 1) {
		return fail(`operator 'size' expects 1 operand, got ${args.length}`)
	}
	const arg = args[0]
	if (arg.k !== 'sym') {
		return fail('size expects a member symbol (a role) like size(participant); use card for a member-set parameter')
	}
	const name = arg.v
	if (name === 'payer' || name === 'payee') {
		return ratResult(rational(1, 1), true)
	}
	if (!ctx.route) {
		// Defensive: checkConstraint defers a route-dependent constraint before it is evaluated, so this
		// is only reachable via a direct checkConstraint call that bypassed that guard.
		return fail('constraint needs a route context but none was supplied')
	}
	const count = ctx.route.roleSizes?.[name]
	if (count === undefined) {
		return fail(`size(${name}) needs the member count for '${name}', which the route context did not supply`)
	}
	return ratResult(rational(count, 1), true)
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
 * The outcome of checking one constraint — a **structured three-way signal**, never a string the
 * caller must pattern-match:
 * - `hold` — the constraint is satisfied.
 * - `violation` — it genuinely fails, or cannot be checked with the route given (an unsupported
 *   operator, a mis-typed operand, a `size` role the route did not size, …). `reason` is
 *   human-readable.
 * - `deferred` — it reads a route term (`position(e)`, `routeLength`, or `size(<role>)`) and no
 *   route was supplied, so it is undecidable here and must be revisited once a route is chosen
 *   (`accept.ts` drops it; see {@link import('./values.js').validateValues}'s `deferRouteConstraints`
 *   option).
 */
export type ConstraintCheck =
	| { status: 'hold' }
	| { status: 'violation'; reason: string }
	| { status: 'deferred'; reason: string }

/**
 * Check one constraint, returning a {@link ConstraintCheck}.
 *
 * Route handling (`docs/lift-rules.md` § Constraints — constraints may use `position(e)`,
 * `routeLength` and role sizes, known once the route is found):
 * - A constraint that names a route term but got no `route` is **deferred** (at whole-constraint
 *   granularity — a constraint mixing a route term with a non-route sub-term, e.g.
 *   `and(size(participant) > 2, step > 0)`, is deferred as a unit): the validator never quietly
 *   accepts a condition it could not check, and the caller decides whether to drop it (acceptance) or
 *   treat it as a violation (standalone).
 * - With a route, a constraint using `position(e)` must hold for **every** position
 *   `0 .. routeLength-1` (universal over the route); the first failing position is named. A
 *   constraint using only `routeLength`/`size(<role>)` is evaluated once.
 */
export function checkConstraint(constraint: Expr, env: ConstraintEnv): ConstraintCheck {
	const usage = collectRouteUsage(constraint)
	if ((usage.position || usage.routeLength || usage.roleSize) && !env.route) {
		return { status: 'deferred', reason: `constraint ${render(constraint)} needs a route context but none was supplied` }
	}
	if (env.route && usage.position) {
		for (let p = 0; p < env.route.routeLength; p++) {
			const held = evalConstraintBool(constraint, { ...env, position: p })
			if (held.reason !== undefined) {
				return { status: 'violation', reason: `${held.reason} (in constraint ${render(constraint)})` }
			}
			if (!held.value) {
				return { status: 'violation', reason: `constraint ${render(constraint)} does not hold at position ${p}` }
			}
		}
		return { status: 'hold' }
	}
	const held = evalConstraintBool(constraint, { ...env })
	if (held.reason !== undefined) {
		return { status: 'violation', reason: `${held.reason} (in constraint ${render(constraint)})` }
	}
	return held.value ? { status: 'hold' } : { status: 'violation', reason: `constraint ${render(constraint)} does not hold` }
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

/**
 * Which route terms does the constraint reference? `routeLength` (the sym), `position` (the op,
 * returned separately because it drives the per-position universal loop), and `roleSize` — a `size`
 * op whose sole argument is a `sym` (a fixed role; `size(param('voter'))` is a misuse, not a route
 * term, so it is evaluated and reported honestly rather than silently deferred). Any of the three,
 * with no route, defers the whole constraint.
 */
function collectRouteUsage(expr: Expr): { position: boolean; routeLength: boolean; roleSize: boolean } {
	let position = false
	let routeLength = false
	let roleSize = false
	const walk = (e: Expr): void => {
		if (e.k === 'sym' && e.v === 'routeLength') {
			routeLength = true
		} else if (e.k === 'app') {
			if (e.op === 'position') {
				position = true
			} else if (e.op === 'size' && e.args[0]?.k === 'sym') {
				roleSize = true
			}
			e.args.forEach(walk)
		}
	}
	walk(expr)
	return { position, routeLength, roleSize }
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
