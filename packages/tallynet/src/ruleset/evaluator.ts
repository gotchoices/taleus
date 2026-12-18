/**
 * The lift evaluator — the convergence core. One general evaluator reads a rule set
 * (`model.ts` {@link RuleSet}) plus the signed facts a node holds and answers the questions every
 * rule set answers the same way: the lift's outcome ({@link liftOutcome}), each tally's value
 * ({@link tallyValue}), whether a signed fact was validly signed ({@link licenceValid}), and whether
 * the set holds a contradiction ({@link alarms}). The same code serves the writer's lift engine, every
 * reader's lift engine, and any observer — never the tally schema, which checks only authenticity
 * (signatures), not the rule-set language. A new settlement design is a new rule-set document, not an
 * engine change (`docs/lift-rules.md` § Validity, § Guarantees; `docs/rule-language.md` § 5).
 *
 * Design rules this module lives by:
 *
 * - **Everything is a function of the fact set.** No clock, no node-local state, no arrival order.
 *   Two nodes holding the same facts compute the same outputs, bit for bit (exact rationals from
 *   `rational.ts`, shared with the constraint evaluator).
 * - **Non-existent terms are false, loud errors are thrown.** A term that does not exist — the
 *   payer's `receive`, `prev(e)` at the route's end, a missing parameter value, a fact bound to an
 *   unknown tally — evaluates to the internal `none` value: false in boolean context, falsifying any
 *   enclosing comparison (`=` AND `!=`), propagating through arithmetic
 *   (`docs/rule-language.md` § 3 "Non-existent terms are false"). An **unknown operator** likewise
 *   yields `none` — the vocabulary is open, so an op this evaluator does not know (`pivotal`,
 *   `one-chain`) must degrade to "cannot be shown", never crash. Thrown errors are reserved for
 *   genuinely malformed expressions: wrong arity, `and`/`or` over a non-boolean non-none operand,
 *   an ordering comparison over non-numerics, and a `decided` cycle.
 * - **The evaluator never checks `params.cid`.** Whether the values are legal for the rule set is
 *   `validateValues`'s job (`values.ts`); this module just reads them.
 */

import { app, intLit, param, type Expr } from './expr.js'
import type { Licence, ParamValue, RankRule, RuleSet } from './model.js'
import type { ParameterValues } from './values.js'
import { isPerPositionArray, isRatioPair, isStringArray, render } from './eval.js'
import { isInteger, ratAdd, ratCeil, ratCompare, ratDiv, ratMul, ratSub, rational, type Rational } from './rational.js'
import { factId, isUnbound, signedUnbound, type FactSet, type KeyClass, type SignedFact } from './facts.js'
import { forEachExprSlot, walkExpr, type RuleSetViolation } from './canonicalize.js'

/* ── the context a lift is evaluated in ───────────────────────────────────────────────── */

/** One tally on the route: who gives, who receives, and its position (0 = the payee's own tally). */
export interface TallyRef {
	id: string
	giver: string
	receiver: string
	position: number
}

/** Everything an evaluation reads: the rule set, the facts held, and the lift's immutable core. */
export interface LiftContext {
	ruleSet: RuleSet
	facts: FactSet
	tallies: readonly TallyRef[]
	payer: string
	payee: string
	/** Signing order: the participants payee-first (so index = the `slot(i)` signing slot). */
	participants: readonly string[]
	/** The accepted delegates (timekeepers); `referee` resolves to `none` when absent. */
	referees?: readonly string[]
	/** referee → the participant that nominated it (`nominator(x)`, `anchor(x)` for a referee). */
	nominator?: Record<string, string>
	/** The resolved parameter values. `cid` is NOT checked here — see the module doc. */
	params: ParameterValues
}

/* ── the internal typed value ─────────────────────────────────────────────────────────── */

/**
 * `none` is the "no such term" value: false in boolean context, falsifying any enclosing
 * comparison, propagating through arithmetic. See the module doc.
 */
type Value =
	| { t: 'bool'; v: boolean }
	| { t: 'rat'; v: Rational }
	| { t: 'member'; v: string }
	| { t: 'members'; v: readonly string[] }
	| { t: 'tally'; v: string }
	| { t: 'state'; v: string }
	| { t: 'sym'; v: string }
	| { t: 'none' }

const NONE: Value = { t: 'none' }
function bool(v: boolean): Value {
	return { t: 'bool', v }
}
function rat(v: Rational): Value {
	return { t: 'rat', v }
}
function intVal(v: number): Value {
	return rat(rational(v, 1))
}
function member(v: string): Value {
	return { t: 'member', v }
}
function members(v: readonly string[]): Value {
	return { t: 'members', v }
}
function tallyVal(v: string): Value {
	return { t: 'tally', v }
}

/* ── the evaluation environment ───────────────────────────────────────────────────────── */

/** The bound variables of the current evaluation site. */
interface Bindings {
	/** The tally under evaluation (a rank rule's `e`, or a tally-bound fact's own tally). */
	e?: string
	/** In a licence, the member signing the fact being checked. */
	self?: string
	/** The arc binding (a rank rule's quantified `arc`, or an arc-bound fact's own arc). */
	arc?: readonly string[]
	/** The slot binding (a quantified `i`, or a slot-bound fact's own slot). */
	i?: number
	/** `exists`-bound variables: name → member. */
	vars: Record<string, string>
}

interface Env {
	ctx: LiftContext
	bind: Bindings
	/** Outcomes whose `decided(...)` is currently being expanded — the cycle guard. */
	deciding: ReadonlySet<string>
}

function rootEnv(ctx: LiftContext, bind?: Partial<Omit<Bindings, 'vars'>>): Env {
	// Every env-based condition read (present/holds/all/any/count, licence requires, decided/state,
	// complete, double, exists) runs over this one filtered view, so a fact signed with a key class no
	// licence of its shape accepts never counts toward a condition — the single chokepoint that mirrors
	// singleLicenceValid's key gate for the facts a condition *reads*. keyClassLicensed is pure in (fact, ruleSet.licences): the stored set stays
	// identical across nodes and two nodes with the same set compute the same outputs (convergence).
	// Re-filtering an already-filtered fctx on a nested rootEnv is idempotent and harmless.
	// NOTE: re-filters the fact set on every rootEnv call (tens of facts at lift scale — negligible);
	// if it ever profiles hot, memoise the filtered set per LiftContext. A malicious node can still
	// *store and relay* authentic unlicensed-key facts no licence accepts — ingest stays dumb and
	// symmetric (store + relay every authentic fact on every node); the evaluator merely never counts
	// them. Bounded (facts bind to one lift, deduped by mergeFacts) and moves no value. If a node ever
	// floods enough to matter for storage, add a quarantine at ingest guarded by a *resolved* rule set
	// — accepting the resolving-vs-relay-only stored-set asymmetry that choice would imply.
	const filtered = ctx.facts.filter((f) => keyClassLicensed(ctx.ruleSet, f))
	const fctx = filtered.length === ctx.facts.length ? ctx : { ...ctx, facts: filtered }
	return { ctx: fctx, bind: { vars: {}, ...bind }, deciding: new Set() }
}

/* ── condition vs fact-term vocabulary ────────────────────────────────────────────────── */

/**
 * The ops that make an `app` a **condition** rather than a fact term. Used where the grammar forks
 * (the second argument of `holds`): `holds(m, decided(commit))` evaluates a condition,
 * `holds(m, release(e))` resolves a fact term.
 */
const CONDITION_OPS = new Set([
	'and', 'or', 'not',
	'all', 'any', 'count',
	'present', 'holds', 'double', 'decided', 'state', 'exists', 'complete', 'internal',
	'=', '!=', '<', '<=', '>', '>=',
])

/* ── fact terms ───────────────────────────────────────────────────────────────────────── */

/**
 * A resolved fact term: which facts of the set it matches. `impossible` marks a term whose binding
 * resolved to `none` (or stayed an unresolved symbol) — it matches nothing, per the non-existent-
 * terms-are-false rule.
 */
interface FactRef {
	kind: string
	tally?: string
	arc?: readonly string[]
	slot?: number
	signer?: string
	impossible?: boolean
}

/**
 * Resolve a fact term: the first argument of `all`/`any`/`count`, the argument of
 * `present`, the non-condition second argument of `holds`.
 *
 * - A bare `sym('seal')` is the kind, **unbound**: it matches only facts with NO binding, so
 *   `count(abandon, participant)` never counts `abandon(e)` facts.
 * - `app('release', <tally expr>)` binds the kind to the evaluated tally (`app('release',
 *   app('receive', giver(e)))` binds a computed tally); likewise `secede(<arc>)` / `link(<int>)`.
 * - `app('by', <fact term>, <member>)` adds the signer qualifier (`docs/rule-language.md` § 7).
 */
function resolveFactTerm(expr: Expr, env: Env): FactRef {
	if (expr.k === 'sym') {
		return { kind: expr.v }
	}
	if (expr.k === 'app') {
		if (expr.op === 'by') {
			requireArity(expr, 2)
			const ref = resolveFactTerm(expr.args[0], env)
			const signer = evalExpr(expr.args[1], env)
			return signer.t === 'member' ? { ...ref, signer: signer.v } : { ...ref, impossible: true }
		}
		if (expr.args.length === 1 && !CONDITION_OPS.has(expr.op)) {
			const kind = expr.op
			const binding = evalExpr(expr.args[0], env)
			switch (binding.t) {
				case 'tally':
					return { kind, tally: binding.v }
				case 'members':
					return { kind, arc: binding.v }
				case 'rat':
					return isInteger(binding.v) ? { kind, slot: binding.v.n } : { kind, impossible: true }
				default:
					// `none`, or an unresolved symbol: the binding does not exist, so nothing matches.
					return { kind, impossible: true }
			}
		}
	}
	throw new Error(`not a fact term: ${render(expr)}`)
}

// NOTE: matching here is order-insensitive, but `factId` (facts.ts) serialises `arc` order-
// sensitively, so two signings of one arc in different member orders are distinct set members that
// both match the same term. Harmless while every producer emits arc members in canonical route
// order (the SignedFact contract); if a non-canonical arc ever appears, canonicalise arc order in
// factId so merge and match agree.
/** Arc equality is by membership (route order carries no extra meaning for matching). */
function sameArc(a: readonly string[], b: readonly string[]): boolean {
	if (a.length !== b.length) {
		return false
	}
	const key = (arc: readonly string[]): string => [...arc].sort().join('\u0000')
	return key(a) === key(b)
}

function matchesFact(f: SignedFact, ref: FactRef): boolean {
	if (ref.impossible || f.kind !== ref.kind) {
		return false
	}
	if (ref.signer !== undefined && f.signer !== ref.signer) {
		return false
	}
	if (ref.tally !== undefined) {
		return f.tally === ref.tally
	}
	if (ref.arc !== undefined) {
		return f.arc !== undefined && sameArc(f.arc, ref.arc)
	}
	if (ref.slot !== undefined) {
		return f.slot === ref.slot
	}
	// An unbound term matches only unbound facts (the bare/`(e)` kind split — see facts.ts).
	return isUnbound(f)
}

function anyFactMatches(env: Env, ref: FactRef): boolean {
	return env.ctx.facts.some((f) => matchesFact(f, ref))
}

function memberSigned(env: Env, ref: FactRef, m: string): boolean {
	return env.ctx.facts.some((f) => f.signer === m && matchesFact(f, ref))
}

/* ── route and member accessors ───────────────────────────────────────────────────────── */

function tallyById(ctx: LiftContext, id: string): TallyRef | undefined {
	return ctx.tallies.find((t) => t.id === id)
}

function tallyAt(ctx: LiftContext, position: number): TallyRef | undefined {
	return ctx.tallies.find((t) => t.position === position)
}

/**
 * A member's hops from the payee: `seat(payee) = 0`, the receiver of tally `p` sits at `p`, its
 * giver at `p + 1` (consistent: the giver of `p` is the receiver of `p + 1` when both exist).
 * A referee or off-route member has no seat. Exported for the status read-out (`status.ts`), which
 * reports the same seat convention the `seat`/`anchor` ops evaluate by — never re-derive it.
 */
export function seatOf(ctx: LiftContext, m: string): number | undefined {
	if (m === ctx.payee) {
		return 0
	}
	const receives = ctx.tallies.find((t) => t.receiver === m)
	if (receives) {
		return receives.position
	}
	const gives = ctx.tallies.find((t) => t.giver === m)
	return gives ? gives.position + 1 : undefined
}

/* ── the expression evaluator ─────────────────────────────────────────────────────────── */

function requireArity(expr: Expr & { k: 'app' }, n: number): void {
	if (expr.args.length !== n) {
		throw new Error(`'${expr.op}' expects ${n} argument(s), got ${expr.args.length}: ${render(expr)}`)
	}
}

/** A value's boolean reading: `none` is false; anything non-boolean is a malformed condition. */
function asBool(v: Value, at: Expr): boolean {
	if (v.t === 'bool') {
		return v.v
	}
	if (v.t === 'none') {
		return false
	}
	// NOTE: binding-dependent operand-kind mismatch; not caught by validateWellFormed (cannot be
	// decided soundly statically — see accept.ts). Reaches here only for an opted-in experimenter
	// rule set; throws loud and local, never remote.
	throw new Error(`expected a boolean but got a ${v.t} in ${render(at)}`)
}

function evalBool(expr: Expr, env: Env): boolean {
	return asBool(evalExpr(expr, env), expr)
}

function evalExpr(expr: Expr, env: Env): Value {
	switch (expr.k) {
		case 'int':
			return intVal(expr.v)
		case 'ratio':
			return rat(rational(expr.v[0], expr.v[1]))
		case 'bool':
			return bool(expr.v)
		case 'sym':
			return evalSym(expr.v, env)
		case 'param':
			return evalParam(expr.v, env)
		case 'app':
			return evalApp(expr, env)
	}
}

/**
 * Bare-symbol resolution order: an `exists`-bound variable, then the site bindings (`e`, `self`,
 * `arc`, `i`), then the fixed roles, then `routeLength`, else an **opaque** symbol value (for
 * state/outcome/then-value comparisons like `state(e) = committed`).
 */
function evalSym(name: string, env: Env): Value {
	const { ctx, bind } = env
	if (Object.prototype.hasOwnProperty.call(bind.vars, name)) {
		return member(bind.vars[name])
	}
	if (name === 'e' && bind.e !== undefined) {
		return tallyVal(bind.e)
	}
	if (name === 'self' && bind.self !== undefined) {
		return member(bind.self)
	}
	if (name === 'arc' && bind.arc !== undefined) {
		return members(bind.arc)
	}
	if (name === 'i' && bind.i !== undefined) {
		return intVal(bind.i)
	}
	switch (name) {
		case 'payer':
			return member(ctx.payer)
		case 'payee':
			return member(ctx.payee)
		case 'participant':
			return members(ctx.participants)
		case 'referee':
			return ctx.referees ? members(ctx.referees) : NONE
		case 'routeLength':
			return intVal(ctx.tallies.length)
		default:
			return { t: 'sym', v: name }
	}
}

/**
 * A parameter reference resolves through its declaration's type: int/duration/ratio → rational,
 * bool → bool, member-set → members, enum → sym. A missing value falls back to the declared
 * default, else `none`. A hop-scoped per-position array picks the position of the bound `e`;
 * with no bound tally (or a mis-shaped value) it is `none` — value legality is `validateValues`'s
 * job, never this evaluator's.
 */
function evalParam(name: string, env: Env): Value {
	const decl = env.ctx.ruleSet.params[name]
	if (!decl) {
		return NONE
	}
	let raw: ParamValue | ParamValue[] | undefined = env.ctx.params.values[name] ?? decl.default
	if (raw === undefined) {
		return NONE
	}
	if (decl.scope === 'hop' && isPerPositionArray(decl.type, raw)) {
		const e = env.bind.e !== undefined ? tallyById(env.ctx, env.bind.e) : undefined
		if (!e) {
			return NONE
		}
		raw = (raw as ParamValue[])[e.position]
		if (raw === undefined) {
			return NONE
		}
	}
	const value = raw as ParamValue
	if (typeof decl.type !== 'string') {
		return typeof value === 'string' ? { t: 'sym', v: value } : NONE
	}
	switch (decl.type) {
		case 'int':
		case 'duration':
			return typeof value === 'number' ? intVal(value) : NONE
		case 'ratio':
			return isRatioPair(value) ? rat(rational(value[0], value[1])) : NONE
		case 'member-set':
			return isStringArray(value) ? members(value) : NONE
		case 'bool':
			return typeof value === 'boolean' ? bool(value) : NONE
	}
}

/* ── expression well-formedness (the never-throwing mirror of evalApp's throw sites) ─────── */

/**
 * The arity/shape each operator `evalApp` handles directly requires. Co-located with `evalApp` so
 * the two are read and changed together; a drift test (`evaluator.test.ts`) asserts this table's op
 * set equals the set of ops `evalApp` switches on, so adding an op to the evaluator without a rule
 * here fails loudly.
 *
 * An op absent from this table is **not** checked — the operator vocabulary is open, so `pivotal`,
 * `one-chain`, a future building block, and the fact-term-grammar ops `by`/`chain` all degrade to
 * `none` in `evalApp` rather than throwing, and must never be reported as malformed.
 */
type OpShape =
	| { arity: number }
	| { variadic: true }
	| { custom: 'decided' | 'exists' | 'complete' | 'double' }

export const WELL_FORMED_OPS: Record<string, OpShape> = {
	// arity 1 — one operand
	not: { arity: 1 },
	ceil: { arity: 1 },
	present: { arity: 1 },
	state: { arity: 1 },
	card: { arity: 1 },
	size: { arity: 1 },
	giver: { arity: 1 },
	receiver: { arity: 1 },
	partners: { arity: 1 },
	position: { arity: 1 },
	prev: { arity: 1 },
	next: { arity: 1 },
	seat: { arity: 1 },
	anchor: { arity: 1 },
	nominator: { arity: 1 },
	give: { arity: 1 },
	receive: { arity: 1 },
	slot: { arity: 1 },
	// arity 2 — two operands
	holds: { arity: 2 },
	internal: { arity: 2 },
	arc: { arity: 2 },
	all: { arity: 2 },
	any: { arity: 2 },
	count: { arity: 2 },
	'+': { arity: 2 },
	'-': { arity: 2 },
	'×': { arity: 2 },
	'*': { arity: 2 },
	'/': { arity: 2 },
	'<': { arity: 2 },
	'<=': { arity: 2 },
	'>': { arity: 2 },
	'>=': { arity: 2 },
	'=': { arity: 2 },
	'!=': { arity: 2 },
	// variadic — any number of operands (evalApp never throws on their arity)
	and: { variadic: true },
	or: { variadic: true },
	set: { variadic: true },
	// custom shape rules (mirroring evalDouble/evalExists/evalComplete and the decided guard)
	decided: { custom: 'decided' },
	exists: { custom: 'exists' },
	complete: { custom: 'complete' },
	double: { custom: 'double' },
}

/** Where a well-formedness check reports to; mirror of canonicalize.ts's collector, never throws. */
type WellFormedReport = (path: string, message: string) => void

/** Check one `app` node's arity/shape; an unknown op is accepted (the vocabulary is open). */
function checkAppWellFormed(node: Expr & { k: 'app' }, path: string, report: WellFormedReport): void {
	const shape = WELL_FORMED_OPS[node.op]
	if (shape === undefined) {
		return
	}
	if ('arity' in shape) {
		if (node.args.length !== shape.arity) {
			report(path, `'${node.op}' expects ${shape.arity} argument(s), got ${node.args.length}`)
		}
		return
	}
	if ('variadic' in shape) {
		return
	}
	switch (shape.custom) {
		case 'decided':
			if (node.args.length !== 1) {
				report(path, `'decided' expects 1 argument, got ${node.args.length}`)
			} else if (node.args[0].k !== 'sym') {
				report(`${path}.args[0]`, "'decided' expects an outcome symbol")
			}
			return
		case 'exists':
			if (node.args.length !== 3) {
				report(path, `'exists' expects 3 arguments, got ${node.args.length}`)
			} else if (node.args[0].k !== 'sym') {
				report(`${path}.args[0]`, "'exists' expects a binding symbol first")
			}
			return
		case 'complete': {
			if (node.args.length !== 1) {
				report(path, `'complete' expects 1 argument, got ${node.args.length}`)
				return
			}
			const chain = node.args[0]
			if (chain.k !== 'app' || chain.op !== 'chain' || chain.args.length !== 1 || chain.args[0].k !== 'sym') {
				report(`${path}.args[0]`, "'complete' expects chain(<fact kind>)")
			}
			return
		}
		case 'double':
			if (node.args.length !== 1 && node.args.length !== 2) {
				report(path, `'double' expects 1 or 2 arguments, got ${node.args.length}`)
			} else if (node.args.length === 2 && node.args[1].k !== 'sym') {
				report(`${path}.args[1]`, "'double' expects a phase symbol")
			}
			return
	}
}

/**
 * Report a `decided(...)` dependency cycle among declared outcomes (a self-loop counts). This mirrors
 * `decidedHolds`'s runtime `env.deciding` guard, which throws — and that throw is reachable
 * un-swallowed through `tallyValue` (via `state(e)`), so a cycle is a genuine crash surface, not a
 * read-out that swallows. An edge O → X exists when `decided(X)` appears in outcome O's condition and
 * X is itself a declared outcome; `decided(undeclaredOutcome)` adds no edge (evalApp returns `none`).
 */
function checkDecidedCycles(rs: RuleSet, report: WellFormedReport): void {
	const outcomes = Object.keys(rs.deciders.conditions)
	const outcomeSet = new Set(outcomes)
	const deps = new Map<string, string[]>()
	for (const [outcome, cond] of Object.entries(rs.deciders.conditions)) {
		const found = new Set<string>()
		walkExpr(cond, '', (node) => {
			if (
				node.k === 'app' && node.op === 'decided' && node.args.length === 1 &&
				node.args[0].k === 'sym' && outcomeSet.has(node.args[0].v)
			) {
				found.add(node.args[0].v)
			}
		})
		deps.set(outcome, [...found])
	}
	const WHITE = 0
	const GREY = 1
	const BLACK = 2
	const colour = new Map<string, number>(outcomes.map((o) => [o, WHITE]))
	const stack: string[] = []
	const reported = new Set<string>()
	const visit = (o: string): void => {
		colour.set(o, GREY)
		stack.push(o)
		for (const target of deps.get(o) ?? []) {
			if (colour.get(target) === GREY) {
				const cycle = [...stack.slice(stack.indexOf(target)), target]
				const key = [...cycle].sort().join('|')
				if (!reported.has(key)) {
					reported.add(key)
					report(
						`$.deciders.conditions.${target}`,
						`deciders conditions form a decided(...) cycle: ${cycle.join(' → ')}`,
					)
				}
			} else if (colour.get(target) === WHITE) {
				visit(target)
			}
		}
		stack.pop()
		colour.set(o, BLACK)
	}
	for (const o of outcomes) {
		if (colour.get(o) === WHITE) {
			visit(o)
		}
	}
}

/* ── quorum-safe counts (rule 21) ──────────────────────────────────────────────────────── */

/** Structural equality of two expressions (same node kinds, values, ops and argument lists). */
function exprEquals(a: Expr, b: Expr): boolean {
	switch (a.k) {
		case 'int':
		case 'bool':
		case 'sym':
		case 'param':
			return a.k === b.k && a.v === b.v
		case 'ratio':
			return b.k === 'ratio' && a.v[0] === b.v[0] && a.v[1] === b.v[1]
		case 'app':
			return b.k === 'app' && a.op === b.op && a.args.length === b.args.length && a.args.every((x, i) => exprEquals(x, b.args[i]))
	}
}

/** `+(x, y)` in either operand order. */
function isSumOf(expr: Expr, x: Expr, y: Expr): boolean {
	return (
		expr.k === 'app' && expr.op === '+' && expr.args.length === 2 &&
		((exprEquals(expr.args[0], x) && exprEquals(expr.args[1], y)) || (exprEquals(expr.args[0], y) && exprEquals(expr.args[1], x)))
	)
}

/** The kind a fact term names, statically (`sym(k)`, `k(binding)`, `by(term, m)`), or null. */
function staticFactKind(expr: Expr): string | null {
	if (expr.k === 'sym') {
		return expr.v
	}
	if (expr.k !== 'app') {
		return null
	}
	if (expr.op === 'by' && expr.args.length === 2) {
		return staticFactKind(expr.args[0])
	}
	return expr.args.length === 1 && !CONDITION_OPS.has(expr.op) ? expr.op : null
}

/** One `>=(count(F, R), X)` atom in a deciders condition, on a conflict-pair face. */
interface CountThreshold {
	outcome: string
	kind: string
	role: Expr
	need: Expr
	/** Path of the `count` node. */
	path: string
}

/** The face kinds of each conflict pair, by pair index (the implicit vote pair included). */
function conflictFaceKinds(rs: RuleSet): readonly [string, string][] {
	return conflictPairs(rs).map(([a, b]) => [parseFace(a).kind, parseFace(b).kind])
}

/**
 * Every count threshold over a conflict face in `deciders`, reporting any count of a face that is
 * not spelled `>=(count(F, R), X)` outside every `not(…)` — another spelling (`>`, `<=` flipped, `=`,
 * a negated `>=`) would slip past the quorum pairing below.
 */
function collectCountThresholds(rs: RuleSet, faceKinds: ReadonlySet<string>, report: WellFormedReport): CountThreshold[] {
	const thresholds: CountThreshold[] = []
	for (const [outcome, cond] of Object.entries(rs.deciders.conditions)) {
		const spelled = new Set<string>()
		const negated: string[] = []
		const underNot = (path: string): boolean => negated.some((n) => path === n || path.startsWith(`${n}.`))
		walkExpr(cond, `$.deciders.conditions.${outcome}`, (node, path) => {
			if (node.k === 'app' && node.op === 'not') {
				negated.push(path) // walkExpr is pre-order: the subtree below is visited next
				return
			}
			if (node.k !== 'app' || node.args.length !== 2) {
				return
			}
			const [lhs, rhs] = node.args
			if (node.op === '>=' && lhs.k === 'app' && lhs.op === 'count' && lhs.args.length === 2 && !underNot(path)) {
				const kind = staticFactKind(lhs.args[0])
				if (kind !== null && faceKinds.has(kind)) {
					const countPath = `${path}.args[0]`
					spelled.add(countPath)
					thresholds.push({ outcome, kind, role: lhs.args[1], need: rhs, path: countPath })
				}
				return
			}
			if (node.op === 'count' && !spelled.has(path)) {
				const kind = staticFactKind(lhs)
				if (kind !== null && faceKinds.has(kind)) {
					report(path, `a count of conflict face '${kind}' in deciders must be spelled count(${kind}, role) >= need, outside any not (quorum-safe counts)`)
				}
			}
		})
	}
	return thresholds
}

/** True when `a` and `b` count the two opposite faces of one conflict pair. */
function opposingFaces(pairs: readonly [string, string][], a: string, b: string): boolean {
	return pairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a))
}

/** The declared `int` parameters T for which `constraints` holds `X1 + X2 > card(R) + T`. */
function quorumTolerances(rs: RuleSet, t1: CountThreshold, t2: CountThreshold): string[] {
	const card = app('card', t1.role)
	const found: string[] = []
	for (const c of rs.constraints ?? []) {
		if (c.k !== 'app' || c.op !== '>' || c.args.length !== 2 || !isSumOf(c.args[0], t1.need, t2.need)) {
			continue
		}
		const rhs = c.args[1]
		if (rhs.k !== 'app' || rhs.op !== '+' || rhs.args.length !== 2) {
			continue
		}
		for (const t of rhs.args) {
			if (t.k === 'param' && rs.params[t.v]?.type === 'int' && isSumOf(rhs, card, t)) {
				found.push(t.v)
			}
		}
	}
	return found
}

/** `constraints` holds `T >= 0`. */
function declaresNonNegative(rs: RuleSet, tolerance: string): boolean {
	const expected = app('>=', param(tolerance), intLit(0))
	return (rs.constraints ?? []).some((c) => exprEquals(c, expected))
}

/** Check one pair of count thresholds on opposite faces in two different outcomes. */
function checkThresholdPair(rs: RuleSet, t1: CountThreshold, t2: CountThreshold, report: WellFormedReport): void {
	if (!exprEquals(t1.role, t2.role)) {
		report(
			`${t2.path}.args[1]`,
			`quorum-safe counts: ${t1.outcome}'s count(${t1.kind}, ${render(t1.role)}) and ${t2.outcome}'s count(${t2.kind}, ${render(t2.role)}) must count one role`,
		)
		return
	}
	const tolerances = quorumTolerances(rs, t1, t2)
	if (tolerances.length === 0) {
		const wanted = app('>', app('+', t1.need, t2.need), app('+', app('card', t1.role), param('T')))
		report('$.constraints', `quorum-safe counts: constraints must hold ${render(wanted)} for a declared int parameter T (the tolerated two-way voters)`)
		return
	}
	if (!tolerances.some((t) => declaresNonNegative(rs, t))) {
		report('$.constraints', `quorum-safe counts: constraints must hold (${tolerances[0]} >= 0)`)
	}
}

/**
 * Rule 21, quorum-safe counts (`docs/rule-language.md` § 4; `formal/findings/voting-rules.md`
 * § 13.41 bound 2). `count` is monotone — a two-way voter counts on both sides — so two outcomes
 * deciding on the two faces of one conflict pair stay exclusive, in one view or across two, only when
 * their needs overlap by more than the declared tolerance T of two-way voters:
 * `X1 + X2 > card(R) + T`, `T >= 0`. Each such pair of thresholds in two different outcomes must count
 * one role and carry those constraints. Two faces counted in the same outcome are not checked.
 *
 * NOTE: deciders only. Rank rules are first-match per tally, so no rank rule counts both faces today
 * (the ladder counts only `abandon`); if one ever does across two `then`s, extend this check to rank
 * `if` conditions.
 * NOTE: counts only. `any`/`all` over a multi-member role on both faces in two outcomes
 * (`any(vote.commit, voter)` vs `any(vote.void, voter)`) splits even with honest voters and is not
 * caught; no catalog fixture does it (payee-decides reads a one-member role). If one ever does, treat
 * `any(F, R)` as `count(F, R) >= 1` and `all(F, R)` as `count(F, R) >= card(R)` in this pairing.
 */
function checkQuorumSafety(rs: RuleSet, report: WellFormedReport): void {
	const pairs = conflictFaceKinds(rs)
	const thresholds = collectCountThresholds(rs, new Set(pairs.flat()), report)
	const seen = new Set<string>()
	const dedupe: WellFormedReport = (path, message) => {
		if (!seen.has(path + message)) {
			seen.add(path + message)
			report(path, message)
		}
	}
	thresholds.forEach((t1, i) => {
		for (const t2 of thresholds.slice(i + 1)) {
			if (t1.outcome !== t2.outcome && opposingFaces(pairs, t1.kind, t2.kind)) {
				checkThresholdPair(rs, t1, t2, dedupe)
			}
		}
	})
}

/**
 * Return every way `rs` is NOT well formed for evaluation — empty means the evaluator can never throw
 * a **structural** error on it (`docs/lift-rules.md` § How a node decides to take part), and its
 * deciders' counts are quorum-safe. Never throws itself (the acceptance policy runs it). It walks the
 * same expression slots as `canonicalize.ts` (`expects` and `ship` included — a malformed op there
 * would still be reachable through an engine that evaluates them) and checks each known op's
 * arity/shape against {@link WELL_FORMED_OPS}, plus the `decided(...)` cycle check, plus the one
 * safety rule that is not structural: quorum-safe counts ({@link checkQuorumSafety}), kept here and
 * not in `canonicalize.ts` so a rule set that fails it still encodes and keeps its CID.
 *
 * It does NOT catch binding-dependent operand-*kind* mismatches (`and(card(voter), x)` throwing only
 * where `voter` is present): those cannot be decided soundly statically — see `accept.ts` and the
 * NOTE-tagged throw sites in `evalApp`/`evalArith`/`evalCompare`/`asBool`.
 */
export function validateWellFormed(rs: RuleSet): RuleSetViolation[] {
	const violations: RuleSetViolation[] = []
	const report: WellFormedReport = (path, message) => violations.push({ path, message })
	forEachExprSlot(rs, '$', { expects: true, ship: true }, (expr, exprPath) => {
		walkExpr(expr, exprPath, (node, nodePath) => {
			if (node.k === 'app') {
				checkAppWellFormed(node, nodePath, report)
			}
		})
	})
	checkDecidedCycles(rs, report)
	checkQuorumSafety(rs, report)
	return violations
}

function evalApp(expr: Expr & { k: 'app' }, env: Env): Value {
	const { op, args } = expr
	switch (op) {
		case 'and':
		case 'or': {
			// n-ary; a `none` operand reads false; every operand is evaluated (no short-circuit) so a
			// malformed one surfaces deterministically whatever the others hold.
			let acc = op === 'and'
			for (const arg of args) {
				const v = asBool(evalExpr(arg, env), arg)
				acc = op === 'and' ? acc && v : acc || v
			}
			return bool(acc)
		}
		case 'not': {
			requireArity(expr, 1)
			return bool(!asBool(evalExpr(args[0], env), args[0]))
		}
		case '+':
		case '-':
		case '×':
		case '*':
		case '/':
			return evalArith(expr, env)
		case 'ceil': {
			requireArity(expr, 1)
			const v = evalExpr(args[0], env)
			if (v.t === 'none') {
				return NONE
			}
			if (v.t !== 'rat') {
				// NOTE: binding-dependent operand-kind mismatch; not caught by validateWellFormed (cannot be
				// decided soundly statically — see accept.ts). Reaches here only for an opted-in experimenter
				// rule set; throws loud and local, never remote.
				throw new Error(`'ceil' needs a numeric operand, got a ${v.t}: ${render(expr)}`)
			}
			return rat(ratCeil(v.v))
		}
		case '<':
		case '<=':
		case '>':
		case '>=':
		case '=':
		case '!=':
			return evalCompare(expr, env)
		case 'all':
		case 'any':
			return evalAllAny(expr, env)
		case 'count':
			return evalCount(expr, env)
		case 'present': {
			requireArity(expr, 1)
			return bool(anyFactMatches(env, resolveFactTerm(args[0], env)))
		}
		case 'holds':
			return evalHolds(expr, env)
		case 'double':
			return evalDouble(expr, env)
		case 'decided': {
			requireArity(expr, 1)
			const arg = args[0]
			if (arg.k !== 'sym') {
				throw new Error(`'decided' expects an outcome symbol: ${render(expr)}`)
			}
			if (!Object.prototype.hasOwnProperty.call(env.ctx.ruleSet.deciders.conditions, arg.v)) {
				return NONE // an unknown outcome is a non-existent term
			}
			return bool(decidedHolds(arg.v, env))
		}
		case 'state': {
			requireArity(expr, 1)
			const e = evalExpr(args[0], env)
			return e.t === 'tally' ? { t: 'state', v: deriveState(e.v, env) } : NONE
		}
		case 'exists':
			return evalExists(expr, env)
		case 'complete':
			return evalComplete(expr, env)
		case 'internal': {
			requireArity(expr, 2)
			const e = evalExpr(args[0], env)
			const arc = evalExpr(args[1], env)
			if (e.t !== 'tally' || arc.t !== 'members') {
				return bool(false)
			}
			const ref = tallyById(env.ctx, e.v)
			return bool(ref !== undefined && arc.v.includes(ref.giver) && arc.v.includes(ref.receiver))
		}
		case 'card':
		case 'size': {
			requireArity(expr, 1)
			const set = evalExpr(args[0], env)
			if (set.t === 'members') {
				return intVal(new Set(set.v).size)
			}
			if (set.t === 'member') {
				return intVal(1)
			}
			return NONE
		}
		case 'giver':
		case 'receiver':
		case 'partners':
		case 'position': {
			requireArity(expr, 1)
			const e = evalExpr(args[0], env)
			const ref = e.t === 'tally' ? tallyById(env.ctx, e.v) : undefined
			if (!ref) {
				return NONE
			}
			switch (op) {
				case 'giver':
					return member(ref.giver)
				case 'receiver':
					return member(ref.receiver)
				case 'partners':
					return members([ref.giver, ref.receiver])
				default:
					return intVal(ref.position)
			}
		}
		case 'prev':
		case 'next': {
			requireArity(expr, 1)
			const e = evalExpr(args[0], env)
			const ref = e.t === 'tally' ? tallyById(env.ctx, e.v) : undefined
			if (!ref) {
				return NONE
			}
			// prev = one step toward the payer (position + 1); next = toward the payee. Ends → none.
			const neighbour = tallyAt(env.ctx, op === 'prev' ? ref.position + 1 : ref.position - 1)
			return neighbour ? tallyVal(neighbour.id) : NONE
		}
		case 'seat': {
			requireArity(expr, 1)
			const m = evalExpr(args[0], env)
			const seat = m.t === 'member' ? seatOf(env.ctx, m.v) : undefined
			return seat === undefined ? NONE : intVal(seat)
		}
		case 'anchor': {
			requireArity(expr, 1)
			const m = evalExpr(args[0], env)
			if (m.t !== 'member') {
				return NONE
			}
			// A referee's anchor is its nominator's seat; a participant's its own.
			const anchored = env.ctx.referees?.includes(m.v) ? env.ctx.nominator?.[m.v] : m.v
			const seat = anchored === undefined ? undefined : seatOf(env.ctx, anchored)
			return seat === undefined ? NONE : intVal(seat)
		}
		case 'nominator': {
			requireArity(expr, 1)
			const m = evalExpr(args[0], env)
			const nom = m.t === 'member' ? env.ctx.nominator?.[m.v] : undefined
			return nom === undefined ? NONE : member(nom)
		}
		case 'give':
		case 'receive': {
			requireArity(expr, 1)
			const m = evalExpr(args[0], env)
			if (m.t !== 'member') {
				return NONE
			}
			// The payee has no give, the payer no receive — those lookups simply find no tally.
			const ref = env.ctx.tallies.find((t) => (op === 'give' ? t.giver === m.v : t.receiver === m.v))
			return ref ? tallyVal(ref.id) : NONE
		}
		case 'slot': {
			requireArity(expr, 1)
			const i = evalExpr(args[0], env)
			if (i.t !== 'rat' || !isInteger(i.v)) {
				return NONE
			}
			const m = env.ctx.participants[i.v.n]
			return m === undefined ? NONE : member(m)
		}
		case 'arc':
			return evalArc(expr, env)
		case 'set': {
			const union: string[] = []
			for (const arg of args) {
				const v = evalExpr(arg, env)
				if (v.t === 'member') {
					union.push(v.v)
				} else if (v.t === 'members') {
					union.push(...v.v)
				} else {
					return NONE
				}
			}
			return members([...new Set(union)])
		}
		default:
			// The operator vocabulary is open: an op this evaluator does not know (`pivotal`,
			// `one-chain`, a future building block) is a term it cannot show, so it is `none` —
			// false in any condition — never a crash.
			return NONE
	}
}

function evalArith(expr: Expr & { k: 'app' }, env: Env): Value {
	requireArity(expr, 2)
	const a = evalExpr(expr.args[0], env)
	const b = evalExpr(expr.args[1], env)
	if (a.t === 'none' || b.t === 'none') {
		return NONE
	}
	if (a.t !== 'rat' || b.t !== 'rat') {
		// NOTE: binding-dependent operand-kind mismatch; not caught by validateWellFormed (cannot be
		// decided soundly statically — see accept.ts). Reaches here only for an opted-in experimenter
		// rule set; throws loud and local, never remote.
		throw new Error(`'${expr.op}' needs numeric operands: ${render(expr)}`)
	}
	switch (expr.op) {
		case '+':
			return rat(ratAdd(a.v, b.v))
		case '-':
			return rat(ratSub(a.v, b.v))
		case '×':
		case '*':
			// Unrestricted here — the "× by an integer" linearity guard is the constraint evaluator's.
			return rat(ratMul(a.v, b.v))
		default:
			// '/': division by zero is a non-existent value, not a crash.
			return b.v.n === 0 ? NONE : rat(ratDiv(a.v, b.v))
	}
}

/** The name a string-like value compares by (`state(e) = committed` compares state to sym). */
function nameOf(v: Value): string | null {
	return v.t === 'sym' || v.t === 'state' || v.t === 'member' || v.t === 'tally' ? v.v : null
}

function evalCompare(expr: Expr & { k: 'app' }, env: Env): Value {
	requireArity(expr, 2)
	const op = expr.op
	const a = evalExpr(expr.args[0], env)
	const b = evalExpr(expr.args[1], env)
	// A `none` operand falsifies the comparison — `=` AND `!=` both (the non-existent-term rule).
	if (a.t === 'none' || b.t === 'none') {
		return bool(false)
	}
	if (a.t === 'rat' && b.t === 'rat') {
		const c = ratCompare(a.v, b.v)
		switch (op) {
			case '<':
				return bool(c < 0)
			case '<=':
				return bool(c <= 0)
			case '>':
				return bool(c > 0)
			case '>=':
				return bool(c >= 0)
			case '=':
				return bool(c === 0)
			default:
				return bool(c !== 0)
		}
	}
	if (op === '=' || op === '!=') {
		const an = nameOf(a)
		const bn = nameOf(b)
		if (an !== null && bn !== null) {
			return bool(op === '=' ? an === bn : an !== bn)
		}
		if (a.t === 'bool' && b.t === 'bool') {
			return bool(op === '=' ? a.v === b.v : a.v !== b.v)
		}
		// Mixed kinds (a number against a name) are never equal.
		return bool(op === '!=')
	}
	// NOTE: binding-dependent operand-kind mismatch; not caught by validateWellFormed (cannot be
	// decided soundly statically — see accept.ts). Reaches here only for an opted-in experimenter
	// rule set; throws loud and local, never remote.
	throw new Error(`'${op}' needs numeric operands: ${render(expr)}`)
}

/** The role argument of `all`/`any`/`count`/`double` as a member list, or null for `none`. */
function roleMembers(expr: Expr, env: Env): readonly string[] | null {
	const v = evalExpr(expr, env)
	if (v.t === 'members') {
		return v.v
	}
	if (v.t === 'member') {
		return [v.v]
	}
	return null
}

/**
 * A role expression (the scope argument of `all`/`any`/`count`/`double`) resolved with no
 * site bindings: the member list it names, or `null` when it names none. Unbound `e`/`self`/`arc`/`i`
 * and `exists` variables read as opaque symbols, so a scope that depends on them (`partners(e)`,
 * `slot(i)`, `x`) resolves to `null` — the status projection's "any signer" answer (`readers.ts`).
 */
export function resolveMembers(ctx: LiftContext, expr: Expr): readonly string[] | null {
	try {
		return roleMembers(expr, rootEnv(ctx))
	} catch {
		// An unbound variable can make a well-formed role throw (`slot(i)` with `i` opaque). That is
		// not an error here: the caller's "cannot tell who" answer is exactly `null`.
		return null
	}
}

function evalAllAny(expr: Expr & { k: 'app' }, env: Env): Value {
	requireArity(expr, 2)
	const ref = resolveFactTerm(expr.args[0], env)
	const role = roleMembers(expr.args[1], env)
	if (role === null) {
		return bool(false) // a non-existent role satisfies nothing
	}
	// `all` over an EMPTY role is vacuously true — an empty signer set has nothing left to sign.
	return bool(expr.op === 'all' ? role.every((m) => memberSigned(env, ref, m)) : role.some((m) => memberSigned(env, ref, m)))
}

function evalCount(expr: Expr & { k: 'app' }, env: Env): Value {
	requireArity(expr, 2)
	const ref = resolveFactTerm(expr.args[0], env)
	const role = roleMembers(expr.args[1], env)
	if (role === null) {
		return NONE
	}
	// Plain and monotone: a member who signed both faces of a conflict pair counts on both sides. The
	// quorum-safety rule (checkQuorumSafety) is what keeps two such counts from both deciding.
	const signers = new Set(role.filter((m) => memberSigned(env, ref, m)))
	return intVal(signers.size)
}

/**
 * `holds(member, X)`. When `X` is a condition (its op is in the condition vocabulary) it is
 * evaluated as a boolean; when it is a fact term, this is a present-in-set check with `by`'s signer
 * qualifier applied.
 *
 * **Pinned reading:** the evaluator runs over ONE merged fact set, so `holds(m, F)` means "the
 * facts witnessing F are present in the set held". The member argument restricts signer-sensitive
 * sub-terms (`by`) and is otherwise documentary — *carrying* the proof is enforced where a chit is
 * appended (`docs/lift-rules.md` § Validity: a proof is never "exists somewhere"), not re-derived
 * per member here.
 */
function evalHolds(expr: Expr & { k: 'app' }, env: Env): Value {
	requireArity(expr, 2)
	evalExpr(expr.args[0], env) // the member argument: evaluated (so malformedness surfaces), documentary
	const x = expr.args[1]
	if (x.k === 'app' && CONDITION_OPS.has(x.op)) {
		return bool(evalBool(x, env))
	}
	return bool(anyFactMatches(env, resolveFactTerm(x, env)))
}

/**
 * `double(role)` — some member of the role is a proven double signer (both faces of a declared
 * `conflicts` pair, or of the always-implicit vote pair). `double(role, phase)` narrows: `vote` →
 * the vote pair, `timekeeping` → (`receipt`, `expired`), any other phase name is read as a
 * chained/slotted fact kind — two DISTINCT facts (different {@link factId} or key) of that kind by
 * the member at the same slot (this is how `double(slot(i), link)` catches a double link).
 * {@link provenDoubleSigners} mirrors these branches; a new branch here belongs there too.
 */
function evalDouble(expr: Expr & { k: 'app' }, env: Env): Value {
	if (expr.args.length !== 1 && expr.args.length !== 2) {
		throw new Error(`'double' expects 1 or 2 arguments, got ${expr.args.length}: ${render(expr)}`)
	}
	const role = roleMembers(expr.args[0], env)
	if (role === null) {
		return bool(false)
	}
	if (expr.args.length === 1) {
		const { set } = doubleSignerInfo(env.ctx)
		return bool(role.some((m) => set.has(m)))
	}
	const phaseArg = expr.args[1]
	if (phaseArg.k !== 'sym') {
		throw new Error(`'double' expects a phase symbol: ${render(expr)}`)
	}
	const phase = phaseArg.v
	if (phase === 'vote' || phase === 'timekeeping') {
		const [f1, f2] = phase === 'vote' ? ['vote.commit', 'vote.void'] : ['receipt', 'expired']
		const facts = env.ctx.facts
		return bool(role.some((m) => signedUnbound(facts, f1, m) && signedUnbound(facts, f2, m)))
	}
	return bool(role.some((m) => doubleAtSomeSlot(env.ctx.facts, m, phase)))
}

/** Two distinct facts (different id or key) of a chained kind by one member at the same slot. */
function doubleAtSomeSlot(facts: FactSet, m: string, kind: string): boolean {
	const bySlot = new Map<number, Set<string>>()
	for (const f of facts) {
		if (f.signer !== m || f.kind !== kind || f.slot === undefined) {
			continue
		}
		const distinct = bySlot.get(f.slot) ?? new Set<string>()
		distinct.add(`${factId(f)}|${f.key}`)
		bySlot.set(f.slot, distinct)
		if (distinct.size >= 2) {
			return true
		}
	}
	return false
}

/** `exists x in set: body` — `app('exists', sym(x), <set>, <body>)`, binding symbol first. */
function evalExists(expr: Expr & { k: 'app' }, env: Env): Value {
	requireArity(expr, 3)
	const varNode = expr.args[0]
	if (varNode.k !== 'sym') {
		throw new Error(`'exists' expects a binding symbol first: ${render(expr)}`)
	}
	const set = evalExpr(expr.args[1], env)
	if (set.t !== 'members') {
		return bool(false)
	}
	for (const m of set.v) {
		const sub: Env = { ...env, bind: { ...env.bind, vars: { ...env.bind.vars, [varNode.v]: m } } }
		if (evalBool(expr.args[2], sub)) {
			return bool(true)
		}
	}
	return bool(false)
}

/**
 * `complete(chain(k))` — every signing slot `0 .. participants.length - 1` holds a fact of kind
 * `k`, slot 0 with no `extends`, each later slot extending (by {@link factId}) a fact actually
 * present at the slot before it.
 */
function evalComplete(expr: Expr & { k: 'app' }, env: Env): Value {
	requireArity(expr, 1)
	const chain = expr.args[0]
	if (chain.k !== 'app' || chain.op !== 'chain' || chain.args.length !== 1 || chain.args[0].k !== 'sym') {
		throw new Error(`'complete' expects chain(<fact kind>): ${render(expr)}`)
	}
	const kind = chain.args[0].v
	const n = env.ctx.participants.length
	if (n === 0) {
		return bool(false)
	}
	let prevIds = new Set(
		env.ctx.facts.filter((f) => f.kind === kind && f.slot === 0 && f.extends === undefined).map(factId),
	)
	for (let s = 1; s < n && prevIds.size > 0; s++) {
		prevIds = new Set(
			env.ctx.facts
				.filter((f) => f.kind === kind && f.slot === s && f.extends !== undefined && prevIds.has(f.extends))
				.map(factId),
		)
	}
	return bool(prevIds.size > 0)
}

/**
 * `arc(a, b)` — the members from `a` to `b` along the route, both included, `a` nearer the payee.
 * When BOTH arguments are unresolved symbols and an `arc` binding is in scope, the binding itself
 * is returned — a licence `by: arc(a, b)` then means "the fact's own arc" (the secede licence).
 * A reversed or unresolvable span is `none`.
 */
function evalArc(expr: Expr & { k: 'app' }, env: Env): Value {
	requireArity(expr, 2)
	const a = evalExpr(expr.args[0], env)
	const b = evalExpr(expr.args[1], env)
	if (a.t === 'sym' && b.t === 'sym' && env.bind.arc !== undefined) {
		return members(env.bind.arc)
	}
	if (a.t !== 'member' || b.t !== 'member') {
		return NONE
	}
	const seatA = seatOf(env.ctx, a.v)
	const seatB = seatOf(env.ctx, b.v)
	if (seatA === undefined || seatB === undefined || seatA > seatB) {
		return NONE
	}
	const span = env.ctx.participants
		.map((m) => ({ m, seat: seatOf(env.ctx, m) }))
		.filter((p): p is { m: string; seat: number } => p.seat !== undefined && p.seat >= seatA && p.seat <= seatB)
		.sort((x, y) => x.seat - y.seat)
	return members(span.map((p) => p.m))
}

/* ── decided(...) and state(e) ────────────────────────────────────────────────────────── */

/** Evaluate one deciders condition (with the free-variable wrapper), guarding against cycles. */
function decidedHolds(outcome: string, env: Env): boolean {
	const cond = env.ctx.ruleSet.deciders.conditions[outcome]
	if (cond === undefined) {
		return false
	}
	if (env.deciding.has(outcome)) {
		throw new Error(`decided('${outcome}') is cyclic: a deciders condition depends on itself`)
	}
	const sub: Env = { ...env, deciding: new Set([...env.deciding, outcome]) }
	return evalQuantifiedBool(cond, sub)
}

/**
 * The derived state of tally `e`: the lift's decision as it applies to `e`, and nothing else —
 * `pending | committed | void`. Tally facts (`release(e)`, `reverse(e)`, `reassert(e)`, …) never
 * change it; a rule tests them with `present(…)`, and the `rank` decides what they mean
 * (`docs/lift-rules.md` § Conditions).
 *
 * **The committed test** is `decided(commit)` holding AND both of e's partners having signed
 * `promise` — the "carries its commit chit" reading: a tally is committed only when the lift's
 * commit condition holds over the facts held AND this tally's own two parties are in the lift.
 * **void** is `decided(void)`. When both outcomes are decided over one fact set, `deciders.order`
 * breaks the tie (no order ⇒ commit wins, matching the lift outcome's alphabetical `held[0]`).
 * Recorded in `docs/rule-language.md` § 5 "State derivation".
 */
function deriveState(tallyId: string, env: Env): string {
	const facts = env.ctx.facts
	const ref = tallyById(env.ctx, tallyId)
	const promised = (m: string): boolean => signedUnbound(facts, 'promise', m)
	const committed = ref !== undefined && promised(ref.giver) && promised(ref.receiver) && decidedHolds('commit', env)
	const voided = decidedHolds('void', env)
	if (committed && voided) {
		const winner = env.ctx.ruleSet.deciders.order?.find((o) => o === 'commit' || o === 'void')
		return winner === 'void' ? 'void' : 'committed'
	}
	if (committed) {
		return 'committed'
	}
	if (voided) {
		return 'void'
	}
	return 'pending'
}

/* ── free-variable quantification (rank and decider conditions) ───────────────────────── */

function usesSym(expr: Expr, name: string): boolean {
	switch (expr.k) {
		case 'sym':
			return expr.v === name
		case 'app':
			return expr.args.some((a) => usesSym(a, name))
		default:
			return false
	}
}

/** The distinct arcs the fact set actually carries (what a free `arc` quantifies over). */
function distinctArcs(facts: FactSet): readonly (readonly string[])[] {
	const seen = new Map<string, readonly string[]>()
	for (const f of facts) {
		if (f.arc !== undefined) {
			seen.set(f.arc.join('\u0000'), f.arc)
		}
	}
	return [...seen.values()]
}

/**
 * Rank and decider conditions are evaluated through this wrapper: a free `sym('arc')` is
 * quantified existentially over the distinct arc bindings present in the fact set, a free
 * `sym('i')` over the slot indices `0 .. participants.length - 1`. `all(secede(arc), arc) ∧
 * internal(e, arc)` thus means "some signed arc covers e", and `double(slot(i), link)` "some
 * slot's member double-linked". Licence `by`/`requires` are NOT wrapped — there `e`/`i`/`arc`/
 * `self` come from the fact being checked, and an unbound variable is an ordinary non-existent
 * term (false).
 */
function evalQuantifiedBool(expr: Expr, env: Env): boolean {
	const freeArc = env.bind.arc === undefined && usesSym(expr, 'arc')
	const freeI = env.bind.i === undefined && usesSym(expr, 'i')
	if (!freeArc && !freeI) {
		return evalBool(expr, env)
	}
	const arcs: readonly (readonly string[] | undefined)[] = freeArc ? distinctArcs(env.ctx.facts) : [undefined]
	const slots: readonly (number | undefined)[] = freeI
		? Array.from({ length: env.ctx.participants.length }, (_, s) => s)
		: [undefined]
	for (const arc of arcs) {
		for (const i of slots) {
			const bind: Bindings = { ...env.bind }
			if (arc !== undefined) {
				bind.arc = arc
			}
			if (i !== undefined) {
				bind.i = i
			}
			if (evalBool(expr, { ...env, bind })) {
				return true
			}
		}
	}
	return false
}

/* ── the double-signer scan (shared by double(role) and alarms) ─────────────────────────── */

/** One face of a conflicts pair, parsed from its declared name (`'abandon(e)'` vs `'abandon'`). */
export interface Face {
	kind: string
	binding: 'none' | 'tally' | 'arc' | 'slot'
}

export function parseFace(name: string): Face {
	const m = /^(.*)\((e|arc|i)\)$/.exec(name)
	if (!m) {
		return { kind: name, binding: 'none' }
	}
	return { kind: m[1], binding: m[2] === 'e' ? 'tally' : m[2] === 'arc' ? 'arc' : 'slot' }
}

export function matchesFace(f: SignedFact, face: Face): boolean {
	if (f.kind !== face.kind) {
		return false
	}
	switch (face.binding) {
		case 'none':
			return isUnbound(f)
		case 'tally':
			return f.tally !== undefined
		case 'arc':
			return f.arc !== undefined
		case 'slot':
			return f.slot !== undefined
	}
}

interface DoubleSignerInfo {
	/** Every member holding both faces of some pair. */
	set: ReadonlySet<string>
	/** member → the `[face1, face2]` name pairs it double-signed (for the alarms' detail). */
	detail: ReadonlyMap<string, readonly [string, string][]>
}

/**
 * The shared double-signer scan (rule 17): the declared `conflicts` pairs plus the always-implicit
 * (`vote.commit`, `vote.void`) pair. When both faces are tally-bound, the two signings must bind
 * the SAME tally to convict; otherwise each face matches by its binding shape alone.
 */
/** The rule set's conflict pairs: the declared ones plus the always-implicit vote pair. */
export function conflictPairs(rs: RuleSet): readonly [string, string][] {
	const declared = rs.conflicts ?? []
	const pairs: [string, string][] = [...declared]
	if (!declared.some(([a, b]) => (a === 'vote.commit' && b === 'vote.void') || (a === 'vote.void' && b === 'vote.commit'))) {
		pairs.push(['vote.commit', 'vote.void'])
	}
	return pairs
}

// NOTE: rescans the whole fact set on every call (each double(role) and alarms read); fine
// at lift scale (facts are tens, not thousands) — if it ever profiles hot, memoise per context.
function doubleSignerInfo(ctx: LiftContext): DoubleSignerInfo {
	const pairs = conflictPairs(ctx.ruleSet)
	const set = new Set<string>()
	const detail = new Map<string, [string, string][]>()
	const signers = [...new Set(ctx.facts.map((f) => f.signer))].sort()
	for (const m of signers) {
		const mine = ctx.facts.filter((f) => f.signer === m)
		for (const [n1, n2] of pairs) {
			const f1 = parseFace(n1)
			const f2 = parseFace(n2)
			let guilty: boolean
			if (f1.binding === 'tally' && f2.binding === 'tally') {
				const tallies1 = new Set(mine.filter((f) => matchesFace(f, f1)).map((f) => f.tally))
				guilty = mine.some((f) => matchesFace(f, f2) && tallies1.has(f.tally))
			} else {
				guilty = mine.some((f) => matchesFace(f, f1)) && mine.some((f) => matchesFace(f, f2))
			}
			if (guilty) {
				set.add(m)
				const entry = detail.get(m) ?? []
				entry.push([n1, n2])
				detail.set(m, entry)
			}
		}
	}
	return { set, detail }
}

/**
 * Every member some `double(...)` form would convict over the fact set — `evalDouble`'s three branches
 * over the key-class-filtered view `double(role)` reads through `rootEnv`: the shared scan (declared
 * `conflicts` pairs + the implicit vote pair), the timekeeping pair, and a double at one slot of any
 * slotted kind. Finality attributes an undo to whoever this set newly names, so it must convict exactly
 * whom `evalDouble` would: an overcount pins an undo on an honest member (the payee's no-`ship` fallback
 * then reads `safe` early); an undercount only reads `not-yet`.
 */
export function provenDoubleSigners(ctx: LiftContext): ReadonlySet<string> {
	const facts = ctx.facts.filter((f) => keyClassLicensed(ctx.ruleSet, f))
	const out = new Set(doubleSignerInfo({ ...ctx, facts }).set)
	for (const m of new Set(facts.map((f) => f.signer))) {
		if (timekeepingDouble(facts, m) || slottedDouble(facts, m)) {
			out.add(m)
		}
	}
	return out
}

/** `double(m, timekeeping)`: `m` signed both an unbound `receipt` and an unbound `expired`. */
function timekeepingDouble(facts: FactSet, m: string): boolean {
	return signedUnbound(facts, 'receipt', m) && signedUnbound(facts, 'expired', m)
}

/** `double(m, k)` for some kind `k` `m` signed at a slot: two distinct `k` facts at one slot. */
function slottedDouble(facts: FactSet, m: string): boolean {
	const kinds = new Set(facts.filter((f) => f.signer === m && f.slot !== undefined).map((f) => f.kind))
	return [...kinds].some((kind) => doubleAtSomeSlot(facts, m, kind))
}

/* ── read-outs: lift outcome ──────────────────────────────────────────────────────────── */

/** The lift's outcome, or `null` when no deciders condition holds. See {@link liftOutcomeDetail}. */
export function liftOutcome(ctx: LiftContext): string | null {
	return liftOutcomeDetail(ctx).outcome
}

/**
 * The lift outcome with its working: `held` is every outcome whose condition holds over the facts
 * (sorted); `outcome` the first `deciders.order` entry held, else the first held by name, else
 * `null`; `tie` flags several held outcomes that `order` did not resolve — the alarm-adjacent
 * signal the finality machinery reads.
 *
 * **Never throws.** This is the convergence read-out: a condition that cannot be evaluated (a
 * malformed expression, a cycle) can never be shown to hold, so it reads as not held rather than
 * taking the whole outcome down. (Context gaps — a missing parameter, no route — already read as
 * `none`/false without throwing.)
 */
export function liftOutcomeDetail(ctx: LiftContext): { outcome: string | null; held: readonly string[]; tie: boolean } {
	const held: string[] = []
	for (const [outcome, cond] of Object.entries(ctx.ruleSet.deciders.conditions)) {
		let holds: boolean
		try {
			holds = evalQuantifiedBool(cond, rootEnv(ctx))
		} catch {
			holds = false // deliberate: see the doc comment — unevaluable is "not shown", not a crash
		}
		if (holds) {
			held.push(outcome)
		}
	}
	held.sort()
	const fromOrder = ctx.ruleSet.deciders.order?.find((o) => held.includes(o))
	const outcome = fromOrder ?? held[0] ?? null
	const tie = fromOrder === undefined && held.length > 1
	return { outcome, held, tie }
}

/* ── read-outs: per-tally value ───────────────────────────────────────────────────────── */

/** What a tally's `then` value does to its chit: moves value, moves nothing, voids, or waits. */
export type EffectiveValue = 'moves' | 'none' | 'void' | 'pending'

/**
 * The first rank rule whose `if` holds for tally `e` (free variables quantified, `e` bound), else
 * the catch-all; no matching rule at all → `{ then: 'none', effect: 'none', ruleIndex: -1 }`.
 *
 * The effect reading: `value` → moves, `none` → none, `void` → void, `lift-outcome` → the lift's
 * own outcome (commit → moves, void → none, undecided (`null`) → pending, any other outcome name →
 * none), and an unknown `then` symbol → none (a value symbol this evaluator cannot read must never
 * quietly move value).
 */
export function tallyValue(ctx: LiftContext, e: string): { then: string; effect: EffectiveValue; ruleIndex: number } {
	const result = (then: string, ruleIndex: number): { then: string; effect: EffectiveValue; ruleIndex: number } => ({
		then,
		effect: effectOf(then, ctx),
		ruleIndex,
	})
	for (let i = 0; i < ctx.ruleSet.rank.length; i++) {
		const rule: RankRule = ctx.ruleSet.rank[i]
		if ('else' in rule) {
			return result(rule.then, i)
		}
		if (evalQuantifiedBool(rule.if, rootEnv(ctx, { e }))) {
			return result(rule.then, i)
		}
	}
	return { then: 'none', effect: 'none', ruleIndex: -1 }
}

function effectOf(then: string, ctx: LiftContext): EffectiveValue {
	switch (then) {
		case 'value':
			return 'moves'
		case 'none':
			return 'none'
		case 'void':
			return 'void'
		case 'lift-outcome': {
			const outcome = liftOutcome(ctx)
			if (outcome === 'commit') {
				return 'moves'
			}
			if (outcome === null) {
				return 'pending'
			}
			return 'none' // void, and any unconventional outcome name: nothing moves
		}
		default:
			return 'none'
	}
}

/**
 * Whether a {@link tallyValue} reading is one a settlement node releases (locks) now: never `pending`,
 * and over an undecided lift (`undecided`: outcome `null`) only a reading a positive (`if`) rank rule
 * selected. A catch-all like the ladder's `else → none` reads over a young fact set before anything has
 * happened, so it waits. The node's release and the status read-out's `set-aside` both use this one rule.
 */
export function releasableReading<R extends { effect: EffectiveValue; ruleIndex: number }>(
	ctx: LiftContext,
	read: R,
	undecided: boolean,
): read is R & { effect: Exclude<EffectiveValue, 'pending'> } {
	if (read.effect === 'pending') {
		return false
	}
	const rule = read.ruleIndex >= 0 ? ctx.ruleSet.rank[read.ruleIndex] : undefined
	return !undecided || (rule !== undefined && 'if' in rule)
}

/* ── read-outs: licence validity ──────────────────────────────────────────────────────── */

/**
 * The licence key a fact looks up: its kind suffixed by its binding shape — `release(e)` for a
 * tally-bound fact, `secede(arc)` for an arc-bound one, `link(i)` for a slot-bound one, the bare
 * kind otherwise. Exported for the status read-out (`status.ts`), whose `clause` anchor is exactly
 * this key — never re-implement the suffix logic.
 */
export function licenceKey(fact: SignedFact): string {
	if (fact.tally !== undefined) {
		return `${fact.kind}(e)`
	}
	if (fact.arc !== undefined) {
		return `${fact.kind}(arc)`
	}
	if (fact.slot !== undefined) {
		return `${fact.kind}(i)`
	}
	return fact.kind
}

/**
 * Does some licence of this fact's shape accept the key class it was signed with? A fact counts
 * toward a condition only when it does — mirrors {@link singleLicenceValid}'s key gate
 * (`licence.key === 'high' && fact.key !== 'high'` rejects), applied to the facts a condition reads
 * rather than to the fact being authorised. Pure in (fact, ruleSet.licences): preserves convergence.
 *
 * - No licence entry for the shape  -> true (no key restriction; the default routine licence, and
 *   consensus-face facts like `promise`/`vote.*` with no entry, accept any key — they MUST still count).
 * - An entry exists -> true iff some licence in it is non-high (routine/undefined, which accept any
 *   key) OR the fact is itself high-keyed (a high key satisfies any requirement — stronger proof).
 */
function keyClassLicensed(rs: RuleSet, fact: SignedFact): boolean {
	const entry = rs.licences?.[licenceKey(fact)]
	if (entry === undefined) {
		return true
	}
	const list = Array.isArray(entry) ? entry : [entry]
	return list.some((l) => (l.key ?? 'routine') !== 'high' || fact.key === 'high')
}

/** Is the fact's base kind declared by the rule set's `facts` list (bare or suffixed form)? */
function factDeclared(rs: RuleSet, fact: SignedFact): boolean {
	for (const entry of rs.facts) {
		const keys = typeof entry === 'string' ? [entry] : Object.keys(entry)
		if (keys.some((k) => parseFace(k).kind === fact.kind)) {
			return true
		}
	}
	return false
}

/**
 * Whether `fact` is validly signed under the rule set's licences, over the facts held.
 *
 * - The licence entry is looked up by the fact's binding shape (`release(e)`, `secede(arc)`,
 *   `link(i)`, bare). A list entry is the any-of shape: ANY one licence passing its key class,
 *   `by` and `requires` authorises the fact. `expects` is NEVER evaluated — it is the signer's
 *   own business, and no validator has the signer's clock or knowledge.
 * - Key class: a licence demanding `high` rejects a routine-signed fact; a `routine` (or default)
 *   licence accepts either — a stronger key is never weaker proof.
 * - `by`/`requires` are evaluated with `e`/`arc`/`i` bound from the fact itself and `self` bound
 *   to its signer (no free-variable quantification: an unbound variable there is an ordinary
 *   non-existent term, false).
 * - With no licence entry at all, the fact is valid iff its base kind is declared in `facts`
 *   (the any-signer, no-requires default); an undeclared kind is never valid.
 */
export function licenceValid(ctx: LiftContext, fact: SignedFact): boolean {
	return authorisations(ctx, fact).length > 0
}

/** One way a fact is authorised: the key class and human marker it carries, and (when it came from an
 *  explicit licence rather than the declared any-signer default) the licence itself. */
export interface Authorisation {
	key: KeyClass
	human: boolean
	licence?: Licence
}

/**
 * Every authorisation of `fact` over the facts held: each licence of its entry that individually
 * passes ({@link licenceValid}'s any-of reading, itemised), or the implicit any-signer/routine/
 * non-human default when the kind is declared with no licence entry. Empty when nothing authorises
 * it. This is the frontier machinery's window into *which* licence lets a hypothetical fact in —
 * `licenceValid` alone cannot reveal the authorising licence's `key`/`human`/`requires`.
 */
export function authorisations(ctx: LiftContext, fact: SignedFact): readonly Authorisation[] {
	const entry = ctx.ruleSet.licences?.[licenceKey(fact)]
	if (entry === undefined) {
		return factDeclared(ctx.ruleSet, fact) ? [{ key: 'routine', human: false }] : []
	}
	const list: readonly Licence[] = Array.isArray(entry) ? entry : [entry]
	return list
		.filter((licence) => singleLicenceValid(ctx, fact, licence))
		.map((licence) => ({ key: licence.key ?? 'routine', human: licence.human ?? false, licence }))
}

/**
 * Evaluate one boolean condition over the context, with the same free-variable quantification as
 * rank/decider conditions and optional site bindings (`e`, `self`). **Never throws**: an unevaluable
 * condition (malformed, unknown op — including the clock ops `after`/`before`, which read `none` here)
 * can never be shown to hold, so it reads false. This is how `ship` is evaluated engine-side.
 */
export function evalConditionBool(ctx: LiftContext, expr: Expr, bind?: { e?: string; self?: string }): boolean {
	try {
		return evalQuantifiedBool(expr, rootEnv(ctx, bind))
	} catch {
		return false
	}
}

/**
 * Evaluate a numeric expression (a deadline fold such as `expiry + grace + step × position(e)`)
 * over the context, with optional site bindings (`e`, `self`) so tally accessors like
 * `position(e)` resolve. Parameters resolve through their declaration (supplied value, else the
 * declared default — a node-scoped `grace` default works with no value signed). **Never throws**:
 * a malformed expression or an unevaluable term (a missing parameter, a non-numeric result) is
 * `undefined` — the caller's safe refusal, never a crash. The settlement node's `after`/`before`
 * fold and the drivers' timer arithmetic share this one evaluator, so a signer-side deadline and
 * the timer that re-runs it agree to the millisecond by construction.
 */
export function evalNumeric(ctx: LiftContext, expr: Expr, bind?: { e?: string; self?: string }): number | undefined {
	try {
		const v = evalExpr(expr, rootEnv(ctx, bind))
		return v.t === 'rat' ? v.v.n / v.v.d : undefined
	} catch {
		return undefined
	}
}

function singleLicenceValid(ctx: LiftContext, fact: SignedFact, licence: Licence): boolean {
	if (licence.key === 'high' && fact.key !== 'high') {
		return false
	}
	const env = rootEnv(ctx, { e: fact.tally, self: fact.signer, arc: fact.arc, i: fact.slot })
	const by = evalExpr(licence.by, env)
	const allowed = by.t === 'member' ? [by.v] : by.t === 'members' ? by.v : null
	if (allowed === null || !allowed.includes(fact.signer)) {
		return false
	}
	return licence.requires === undefined || evalBool(licence.requires, env)
}

/* ── read-outs: alarms ────────────────────────────────────────────────────────────────── */

/** A contradiction in the fact set: a proven double signer, or two agreed outcomes both present. */
export interface Alarm {
	kind: 'double-signer' | 'two-agreed'
	signers: string[]
	detail: string
}

/**
 * Every alarm the fact set raises (`docs/lift-rules.md` § Conflicts and alarms;
 * `docs/rule-language.md` § 5). An alarm moves no value — it is what an app shows a person, and
 * the signed facts are the evidence for the tally contract's remedy.
 *
 * - One `double-signer` alarm per (member, conflicting pair), naming the member.
 * - One `two-agreed` alarm per pair of `agreed`-tagged rank rules whose conditions hold at once on
 *   some tally (identical rule-index pairs are de-duped across tallies; the detail names the rules
 *   and every tally they clash on). Its `signers` are the double-signer set — the members whose
 *   contradictory signatures are how two agreed outcomes can coexist at all.
 */
export function alarms(ctx: LiftContext): readonly Alarm[] {
	// The direct doubleSignerInfo(ctx) below does not pass through an Env, so filter the set here (the
	// one fact read in this module that rootEnv does not reach), and feed the SAME filtered view to
	// the agreed-clash rootEnv loop — otherwise a routine-keyed abandon no licence accepts could still
	// convict an honest seal signer of a seal/abandon double-sign and raise a spurious alarm against
	// them. keyClassLicensed is pure, so this preserves convergence just as the rootEnv filter does.
	const fctx: LiftContext = { ...ctx, facts: ctx.facts.filter((f) => keyClassLicensed(ctx.ruleSet, f)) }
	const out: Alarm[] = []
	const info = doubleSignerInfo(fctx)
	for (const [m, pairs] of info.detail) {
		for (const [a, b] of pairs) {
			out.push({ kind: 'double-signer', signers: [m], detail: `${m} signed both '${a}' and '${b}'` })
		}
	}
	const agreedIndexes = fctx.ruleSet.rank
		.map((rule, i) => ('if' in rule && rule.agreed === true ? i : -1))
		.filter((i) => i >= 0)
	if (agreedIndexes.length >= 2) {
		const clashes = new Map<string, { i: number; j: number; tallies: string[] }>()
		for (const tally of fctx.tallies) {
			const holding = agreedIndexes.filter((i) =>
				evalQuantifiedBool((fctx.ruleSet.rank[i] as { if: Expr }).if, rootEnv(fctx, { e: tally.id })),
			)
			for (let a = 0; a < holding.length; a++) {
				for (let b = a + 1; b < holding.length; b++) {
					const key = `${holding[a]}|${holding[b]}`
					const entry = clashes.get(key) ?? { i: holding[a], j: holding[b], tallies: [] }
					entry.tallies.push(tally.id)
					clashes.set(key, entry)
				}
			}
		}
		const doubles = [...info.set].sort()
		for (const { i, j, tallies } of clashes.values()) {
			out.push({
				kind: 'two-agreed',
				signers: doubles,
				detail: `agreed rank rules ${i} and ${j} both hold (tallies: ${tallies.join(', ')})`,
			})
		}
	}
	return out
}
