/**
 * Two signer-seat readings of a rule set that the member projection (`finality.ts` `affordances`)
 * needs and the validator-side frontier must never use:
 *
 *   - **Who a fact kind is read from** ({@link readFromSigner}): a static walk over every condition
 *     slot collecting each fact read with the signer scope it counts — `all(seal, participant)` reads
 *     `seal` from participants, `any(vote.commit, payee)` reads votes from the payee only. A signing no
 *     condition reads from its signer, of a kind some condition does read from others, changes
 *     nothing, so offering it to a person is a dead button. A kind no condition reads from anyone is
 *     information-only (L2b's payer `confirm`): apps and node policy read it, so it stays offered.
 *   - **Whether the signer's own `expects` rules a move out** ({@link expectsNotRuledOut}): the
 *     licence's signer-side gate, read three-valued because status has no clock.
 *
 * Both lean conservative: the operator vocabulary is open, so an unrecognised read counts as a read
 * by any signer and a clock term reads unknown — neither may ever hide a move that could matter.
 */

import type { Expr } from './expr.js'
import type { RuleSet } from './model.js'
import type { SignedFact } from './facts.js'
import { forEachExprSlot } from './canonicalize.js'
import { conflictPairs, evalConditionBool, parseFace, resolveMembers, type Authorisation, type LiftContext } from './evaluator.js'

/* ── fact reads: which kinds a condition reads, from whom ──────────────────────────────── */

/** One fact read: the kind, and the role expression whose members' facts count (`null`: any signer). */
interface FactRead {
	kind: string
	scope: Expr | null
}

/** The readers whose first argument is a fact term and second the signer scope. */
const SCOPED_READERS = new Set(['all', 'any', 'count', 'countx'])

/** The faces `double(role, phase)` reads for its two named phases (`evaluator.ts` `evalDouble`). */
const DOUBLE_PHASES: Record<string, readonly string[]> = {
	vote: ['vote.commit', 'vote.void'],
	timekeeping: ['receipt', 'expired'],
}

const readsCache = new WeakMap<RuleSet, readonly FactRead[]>()

/** Every base kind the rule set can sign: the `facts` entries' and the licence keys' kinds. */
function declaredKinds(rs: RuleSet): ReadonlySet<string> {
	const kinds = new Set<string>()
	for (const entry of rs.facts) {
		for (const key of typeof entry === 'string' ? [entry] : Object.keys(entry)) {
			kinds.add(parseFace(key).kind)
		}
	}
	for (const key of Object.keys(rs.licences ?? {})) {
		kinds.add(parseFace(key).kind)
	}
	return kinds
}

/**
 * A fact term's parts, mirroring `evaluator.ts` `resolveFactTerm`'s grammar: `sym(kind)`, a one-
 * argument `app(kind, binding)`, or `by(term, member)`. `null` for anything else.
 */
function factTerm(expr: Expr, kinds: ReadonlySet<string>): { kind: string; signer: Expr | null; inner: readonly Expr[] } | null {
	if (expr.k === 'sym') {
		return kinds.has(expr.v) ? { kind: expr.v, signer: null, inner: [] } : null
	}
	if (expr.k !== 'app') {
		return null
	}
	if (expr.op === 'by' && expr.args.length === 2) {
		const term = factTerm(expr.args[0], kinds)
		return term === null ? null : { kind: term.kind, signer: expr.args[1], inner: [...term.inner, expr.args[1]] }
	}
	if (expr.args.length === 1 && kinds.has(expr.op)) {
		return { kind: expr.op, signer: null, inner: expr.args }
	}
	return null
}

/** The faces a `double(…)` node reads, by its role argument. */
function doubleReads(node: Expr & { k: 'app' }, rs: RuleSet): readonly string[] {
	if (node.args.length === 1) {
		return conflictPairs(rs).flatMap(([a, b]) => [parseFace(a).kind, parseFace(b).kind])
	}
	const phase = node.args[1]
	return phase.k === 'sym' ? (DOUBLE_PHASES[phase.v] ?? [phase.v]) : []
}

/** Collect the fact reads of one expression tree. */
function collectReads(expr: Expr, rs: RuleSet, kinds: ReadonlySet<string>, out: FactRead[]): void {
	if (expr.k === 'sym') {
		if (kinds.has(expr.v)) {
			out.push({ kind: expr.v, scope: null })
		}
		return
	}
	if (expr.k !== 'app') {
		return
	}
	const recurse = (sub: readonly Expr[]): void => sub.forEach((a) => collectReads(a, rs, kinds, out))
	if (SCOPED_READERS.has(expr.op) && expr.args.length === 2) {
		const term = factTerm(expr.args[0], kinds)
		if (term !== null) {
			// A `by` qualifier narrows to its member (narrower than the role, so still conservative).
			out.push({ kind: term.kind, scope: term.signer ?? expr.args[1] })
			if (expr.op === 'countx') {
				// countx's double-signer exclusion reads every conflict-pair face from the role.
				for (const [a, b] of conflictPairs(rs)) {
					out.push({ kind: parseFace(a).kind, scope: expr.args[1] }, { kind: parseFace(b).kind, scope: expr.args[1] })
				}
			}
			recurse([expr.args[1], ...term.inner])
			return
		}
	}
	if (expr.op === 'double' && (expr.args.length === 1 || expr.args.length === 2)) {
		for (const kind of doubleReads(expr, rs)) {
			out.push({ kind, scope: expr.args[0] })
		}
		recurse([expr.args[0]]) // the phase symbol names faces, already recorded above
		return
	}
	if (expr.op === 'by' && expr.args.length === 2) {
		const term = factTerm(expr, kinds)
		if (term !== null) {
			out.push({ kind: term.kind, scope: term.signer })
			recurse(term.inner)
			return
		}
	}
	if (expr.op === 'state') {
		// `state(x)` derives from both partners' unbound `promise` (`evaluator.ts` `deriveState`).
		out.push({ kind: 'promise', scope: null })
	}
	if (kinds.has(expr.op)) {
		out.push({ kind: expr.op, scope: null })
	}
	recurse(expr.args)
}

/** Every fact read of the rule set, over every condition slot including `expects` and `ship`. */
function factReads(rs: RuleSet): readonly FactRead[] {
	const cached = readsCache.get(rs)
	if (cached !== undefined) {
		return cached
	}
	const kinds = declaredKinds(rs)
	const reads: FactRead[] = []
	forEachExprSlot(rs, '$', { expects: true, ship: true }, (expr) => collectReads(expr, rs, kinds, reads))
	readsCache.set(rs, reads)
	return reads
}

/**
 * Could a `kind` fact signed by `member` reach a reader? True when the rule set reads `kind` from
 * nobody (an information-only fact, read outside the conditions), or when some condition reads it
 * from `member`. A read's scope counts `member` when it resolves to a member set containing it, or
 * when it resolves to none without site bindings (`partners(e)`, an `exists` variable) — "any
 * signer", since status cannot tell who.
 */
export function readFromSigner(ctx: LiftContext, kind: string, member: string): boolean {
	const reads = factReads(ctx.ruleSet).filter((read) => read.kind === kind)
	return reads.length === 0 || reads.some((read) => scopeCounts(ctx, read.scope, member))
}

function scopeCounts(ctx: LiftContext, scope: Expr | null, member: string): boolean {
	const members = scope === null ? null : resolveMembers(ctx, scope)
	return members === null || members.includes(member)
}

/* ── the signer's own expects, three-valued ────────────────────────────────────────────── */

const CLOCK_OPS = new Set(['after', 'before'])

function mentionsClock(expr: Expr): boolean {
	return expr.k === 'app' && (CLOCK_OPS.has(expr.op) || expr.args.some(mentionsClock))
}

/** Kleene conjunction / disjunction over three values (`null` = unknown). */
function kleene(values: readonly (boolean | null)[], dominant: boolean): boolean | null {
	if (values.includes(dominant)) {
		return dominant
	}
	return values.includes(null) ? null : !dominant
}

/**
 * A licence's `expects` read from the signer's seat with no clock: `true` / `false` when the facts
 * held decide it, `null` (unknown) when the answer turns on a clock term. `and` / `or` / `not`
 * combine Kleene-style so `and(false, after(t))` is still definitely false; any other subtree that
 * mentions a clock reads unknown, the rest go to {@link evalConditionBool}.
 */
function expectsVerdict(ctx: LiftContext, expr: Expr, bind: { e?: string; self: string }): boolean | null {
	if (expr.k === 'app') {
		if (expr.op === 'not' && expr.args.length === 1) {
			const v = expectsVerdict(ctx, expr.args[0], bind)
			return v === null ? null : !v
		}
		if (expr.op === 'and' || expr.op === 'or') {
			return kleene(
				expr.args.map((a) => expectsVerdict(ctx, a, bind)),
				expr.op === 'or',
			)
		}
		if (mentionsClock(expr)) {
			return null
		}
	}
	return evalConditionBool(ctx, expr, bind)
}

/**
 * Could the signer still mean to sign `fact` under one of its authorisations? True when some
 * authorisation carries no `expects`, or one whose verdict is not definitely false. Empty
 * authorisations read false (nothing licenses the fact at all).
 */
export function expectsNotRuledOut(ctx: LiftContext, fact: SignedFact, auths: readonly Authorisation[]): boolean {
	const bind = { ...(fact.tally !== undefined && { e: fact.tally }), self: fact.signer }
	return auths.some((auth) => auth.licence?.expects === undefined || expectsVerdict(ctx, auth.licence.expects, bind) !== false)
}
