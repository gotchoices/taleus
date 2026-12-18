/**
 * Canonicalisation and structural validation of a lift rule set, so that two people who write the
 * same rule set get the same bytes and therefore the same CID.
 *
 * This resolves the **Open** item in `docs/lift-rules.md` § Encoding and CID (whether to fix order
 * inside lists): **yes — set-like lists are sorted and de-duped; ordered lists are left alone.**
 * Set-like: `requires`, `optional`, `facts` (by fact key), `checked`, `conflicts` (within each pair
 * and across pairs), each enum type's value list (sorted by UTF-8 bytes), `constraints` and each
 * fact's licence list (sorted by canonical DAG-CBOR bytes). Ordered (semantic, never touched):
 * `rank` and `deciders.order`. Map keys need no handling here — DAG-CBOR sorts them at encode time.
 * Decided in code; `docs/rule-language.md` § 1 records the resolution (`lift-rules.md` is
 * developer-owned, so it is not edited here).
 *
 * `canonicalize` validates its input first (it always calls {@link validateStructure}; callers
 * never need to) and is idempotent: `canonicalize(canonicalize(rs))` deep-equals
 * `canonicalize(rs)`.
 *
 * Validation has two faces over one engine: {@link validateRuleSet} returns **every** violation it
 * finds (each with a path), and {@link validateStructure} throws one error listing them all — it
 * feeds `cidOf`/`encodeRuleSet`, so every CID computation still gates on a fully valid rule set.
 * The violations cover the document's own shape, its self-references (a `param` node naming a
 * parameter the rule set never declares, a `deciders.order` entry naming no declared outcome, a
 * `conflicts` member naming no listed fact), and the statically decidable well-formedness rules of
 * `docs/rule-language.md` § 4 (clock predicates outside `expects`, a condition reading a fact's
 * `names` field, a double-signature rank rule above an `agreed` one).
 */

import { CID } from 'multiformats/cid'
import { canonicalEncode } from '../digest.js'
import { VOUCH_KIND } from './confirmation.js'
import type { Expr } from './expr.js'
import type {
	Deciders, FactEntry, FactExtras, Licence, ParamDecl, ParamType, RangeBound, ParamValue, RankRule, RuleSet,
} from './model.js'

/* ── structural validation ────────────────────────────────────────────────────────── */

const REQUIRED_KEYS = ['language', 'requires', 'facts', 'deciders', 'rank', 'params', 'prose'] as const
const ALL_KEYS = new Set([
	...REQUIRED_KEYS,
	'optional', 'licences', 'conflicts', 'constraints', 'limits', 'ship', 'checked', 'supersedes', 'label',
])
const SCALAR_TYPES = new Set(['int', 'ratio', 'duration', 'member-set', 'bool'])
const EXPR_KINDS = new Set(['int', 'ratio', 'bool', 'sym', 'param', 'app'])

/**
 * One reason a rule-set **document** is not well formed: where (`path`, e.g. `$.rank[2].if`) and
 * what. Distinct from `values.ts`'s `Violation`, which reports a bad parameter *value* for a valid
 * rule set — this one reports a bad rule set.
 */
export interface RuleSetViolation {
	path: string
	message: string
}

/** The collector every check reports into; checks never throw. */
type Report = (path: string, message: string) => void

/** Plain-prototype object check (a `CID` instance or `Map` is not a rule-set map). */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return false
	}
	const proto: unknown = Object.getPrototypeOf(value)
	return proto === Object.prototype || proto === null
}

/**
 * Return **every** violation that makes `rs` an invalid rule-set document, not just the first;
 * empty means valid. Never throws, whatever `rs` is (a non-map input is one violation at `$`).
 *
 * Two passes share the list: the **shape** pass checks the document against the model (keys,
 * types, integers-only, parseable CIDs, licence/rank/param forms), collecting everything it can.
 * Only when the shape is fully clean does the **consistency** pass run — its checks walk the typed
 * structure, so they need the shape to hold: every `param` node names a declared parameter, every
 * `deciders.order` entry and `conflicts` member resolves, and the statically decidable
 * well-formedness rules of `docs/rule-language.md` § 4 hold (see {@link collectConsistency}).
 */
export function validateRuleSet(rs: unknown): RuleSetViolation[] {
	const violations: RuleSetViolation[] = []
	const report: Report = (path, message) => violations.push({ path, message })
	collectRoot(rs, '$', report)
	if (violations.length === 0) {
		collectConsistency(rs as RuleSet, '$', report)
	}
	return violations
}

/**
 * The throwing gate `cidOf`/`encodeRuleSet`/`canonicalize` rely on: run {@link validateRuleSet}
 * and, if anything is wrong, throw one `Error` listing **every** violation (one per line, each
 * `rule set: <message> at <path>`). A rule set that fails never acquires a CID.
 */
export function validateStructure(rs: RuleSet): void {
	const violations = validateRuleSet(rs)
	if (violations.length > 0) {
		throw new Error(violations.map((v) => `rule set: ${v.message} at ${v.path}`).join('\n'))
	}
}

/* ── the consistency pass (runs on a shape-valid document) ────────────────────────── */

/**
 * Self-references and the statically decidable well-formedness rules (`docs/rule-language.md` § 4).
 *
 * NOTE: rules the document alone cannot decide are NOT checked here: rule 16 (person-signed facts count
 * through the tally partner) reads the lift's facts and route tallies (`countedFacts`); rules 12/13 (no
 * arrival-order, no absence-testing condition) are semantic properties of an open operator vocabulary,
 * not detectable node shapes; rule 11
 * (nothing safety-class-bearing as a parameter) is a design judgement; rule 1's "understood" half
 * is node policy. Only their decidable parts are here: rule 14's clock predicates (`after`/`before`
 * outside a licence `expects`), rule 15 (`names` never read), rule 17's shape, and rule 18.
 */
function collectConsistency(rs: RuleSet, path: string, report: Report): void {
	// Every `param` node names a declared parameter (expects included: it is carried in the hash).
	const declared = new Set(Object.keys(rs.params))
	forEachExprSlot(rs, path, { expects: true, ship: true }, (expr, exprPath) => {
		checkParamRefs(expr, exprPath, declared, report)
	})

	// Every tie-break outcome names a declared outcome.
	const outcomes = new Set(Object.keys(rs.deciders.conditions))
	rs.deciders.order?.forEach((name, i) => {
		if (!outcomes.has(name)) {
			report(`${path}.deciders.order[${i}]`, `tie-break outcome '${name}' is not a declared outcome`)
		}
	})

	// Every conflict member names a listed fact (rule 17's checkable shape). The vote pair
	// (vote.commit, vote.void) is ALWAYS implicitly conflicting when both are listed; the pair
	// format has no negation, so a rule set cannot deny it — there is nothing further to check,
	// and listing the pair explicitly is accepted (it canonicalises like any other pair).
	const factKeys = new Set(rs.facts.map(factKeyOf))
	rs.conflicts?.forEach((pair, i) => {
		pair.forEach((member, j) => {
			if (!factKeys.has(member)) {
				report(`${path}.conflicts[${i}][${j}]`, `conflict names '${member}', which is not a listed fact`)
			}
		})
	})

	// Rule 14 (decidable part): clock predicates are signer-only. `expects` and `ship` are the two
	// slots no validator ever evaluates, so they are exempt; everywhere else `after`/`before` is an
	// error. The rest of rule 14 (absence tests, "my …" self-state) has no detectable node shape.
	forEachExprSlot(rs, path, { expects: false, ship: false }, (expr, exprPath) => {
		walkExpr(expr, exprPath, (node, nodePath) => {
			if (node.k === 'app' && (node.op === 'after' || node.op === 'before')) {
				report(nodePath, `clock predicate '${node.op}' is signer-only and may appear only in a licence 'expects'`)
			}
		})
	})

	// state(…) takes only the three lift-decision values (`pending | committed | void` — lift-rules.md
	// § Conditions). Comparing it to 'released'/'reversed' is a category error (tally facts never change
	// state; test them with `present(…)`), so any `=`/`!=` between a `state(…)` app and one of those two
	// symbols is rejected in every validator-read slot (same slots as rule 14's clock-predicate check).
	forEachExprSlot(rs, path, { expects: false, ship: false }, (expr, exprPath) => {
		walkExpr(expr, exprPath, (node, nodePath) => {
			if (node.k !== 'app' || (node.op !== '=' && node.op !== '!=')) {
				return
			}
			const hasState = node.args.some((a) => a.k === 'app' && a.op === 'state')
			const badSym = node.args.find((a) => a.k === 'sym' && (a.v === 'released' || a.v === 'reversed'))
			if (hasState && badSym !== undefined && badSym.k === 'sym') {
				report(
					nodePath,
					`state(…) is the lift's decision only (pending | committed | void); '${badSym.v}' is not a state — test the tally fact with present(…)`,
				)
			}
		})
	})

	// Rule 15: a fact's `names` field is information-only; no condition reads it. Conservative: the
	// only mechanical way to read it is an app op spelled `names`, which is banned from every
	// validator-read slot (ship is advice and expects is signer-only, so both are exempt).
	forEachExprSlot(rs, path, { expects: false, ship: false }, (expr, exprPath) => {
		walkExpr(expr, exprPath, (node, nodePath) => {
			if (node.k === 'app' && node.op === 'names') {
				report(nodePath, "a fact's 'names' field is information-only; no condition may read it")
			}
		})
	})

	// Rule 18: no rank rule resting on a double signature stands above an `agreed` rule. The
	// condition tree is walked in full, so a `double(…)` or `present(reverse(…))` nested under
	// and/or/holds is found. Agreed rules themselves are the protected outcomes and are not scanned.
	const agreedIndexes = rs.rank
		.map((rule, i) => ('if' in rule && rule.agreed === true ? i : -1))
		.filter((i) => i >= 0)
	if (agreedIndexes.length > 0) {
		const lastAgreed = agreedIndexes[agreedIndexes.length - 1]
		rs.rank.forEach((rule, i) => {
			if (i < lastAgreed && 'if' in rule && rule.agreed !== true && restsOnDoubleSignature(rule.if)) {
				const above = agreedIndexes.find((a) => a > i)
				report(
					`${path}.rank[${i}].if`,
					`a rank rule resting on a double signature may not stand above the 'agreed' rule at rank[${above}]`,
				)
			}
		})
	}
}

/** Does this condition rest on a double signature: a `double(…)` or a `present(reverse…)`, anywhere in
 *  the tree? Rule 18's walker; also the finality layer's double-backed-change detector (`finality.ts`). */
export function restsOnDoubleSignature(expr: Expr): boolean {
	if (expr.k !== 'app') {
		return false
	}
	if (expr.op === 'double') {
		return true
	}
	if (expr.op === 'present') {
		const [arg] = expr.args
		if (arg !== undefined && ((arg.k === 'app' && arg.op === 'reverse') || (arg.k === 'sym' && arg.v === 'reverse'))) {
			return true
		}
	}
	return expr.args.some(restsOnDoubleSignature)
}

/**
 * Visit every expression slot of a shape-valid rule set with its path. `expects` (signer-only) and
 * `ship` (advice) are included or skipped per `include` — the two slots no validator evaluates.
 *
 * Exported so the well-formedness pass (`evaluator.ts` `validateWellFormed`) enumerates exactly the
 * same slots this module does: a single slot walker, so the two cannot drift apart.
 */
export function forEachExprSlot(
	rs: RuleSet,
	path: string,
	include: { expects: boolean; ship: boolean },
	visit: (expr: Expr, path: string) => void,
): void {
	for (const [outcome, condition] of Object.entries(rs.deciders.conditions)) {
		visit(condition, `${path}.deciders.conditions.${outcome}`)
	}
	if (rs.licences) {
		for (const [name, entry] of Object.entries(rs.licences)) {
			const list = Array.isArray(entry) ? entry : [entry]
			list.forEach((licence, i) => {
				const base = Array.isArray(entry) ? `${path}.licences.${name}[${i}]` : `${path}.licences.${name}`
				visit(licence.by, `${base}.by`)
				if (licence.requires !== undefined) {
					visit(licence.requires, `${base}.requires`)
				}
				if (include.expects && licence.expects !== undefined) {
					visit(licence.expects, `${base}.expects`)
				}
			})
		}
	}
	rs.rank.forEach((rule, i) => {
		if ('if' in rule) {
			visit(rule.if, `${path}.rank[${i}].if`)
		}
	})
	;(rs.constraints ?? []).forEach((constraint, i) => visit(constraint, `${path}.constraints[${i}]`))
	if (rs.limits) {
		for (const [name, expr] of Object.entries(rs.limits)) {
			visit(expr, `${path}.limits.${name}`)
		}
	}
	if (include.ship && rs.ship !== undefined) {
		visit(rs.ship, `${path}.ship`)
	}
}

/** Visit every node of one expression with its path. Exported for `evaluator.ts` `validateWellFormed`. */
export function walkExpr(expr: Expr, path: string, visit: (node: Expr, path: string) => void): void {
	visit(expr, path)
	if (expr.k === 'app') {
		expr.args.forEach((arg, i) => walkExpr(arg, `${path}.args[${i}]`, visit))
	}
}

/** Walk one expression, reporting **every** `param` node naming a parameter not in `declared`. */
function checkParamRefs(expr: Expr, path: string, declared: Set<string>, report: Report): void {
	walkExpr(expr, path, (node, nodePath) => {
		if (node.k === 'param' && !declared.has(node.v)) {
			report(nodePath, `references undeclared parameter '${node.v}'`)
		}
	})
}

/* ── the shape pass ───────────────────────────────────────────────────────────────── */

function collectRoot(value: unknown, path: string, report: Report): void {
	if (!isPlainObject(value)) {
		report(path, 'a rule set must be a plain map')
		return
	}
	for (const key of Object.keys(value)) {
		if (!ALL_KEYS.has(key)) {
			report(`${path}.${key}`, `unknown key '${key}'`)
		}
	}
	for (const key of REQUIRED_KEYS) {
		if (!(key in value)) {
			report(path, `missing required key '${key}'`)
		}
	}
	if ('language' in value) {
		expectString(value.language, `${path}.language`, report)
	}
	if ('requires' in value) {
		expectStringArray(value.requires, `${path}.requires`, report)
	}
	if (value.optional !== undefined) {
		expectStringArray(value.optional, `${path}.optional`, report)
	}
	if ('facts' in value) {
		validateFacts(value.facts, `${path}.facts`, report)
	}
	if ('deciders' in value) {
		validateDeciders(value.deciders, `${path}.deciders`, report)
	}
	if (value.licences !== undefined) {
		const licences = expectPlainObject(value.licences, `${path}.licences`, report)
		if (licences) {
			for (const [name, entry] of Object.entries(licences)) {
				if (Array.isArray(entry)) {
					if (entry.length === 0) {
						report(`${path}.licences.${name}`, 'a licence list needs at least one licence')
					}
					entry.forEach((licence, i) => validateLicence(licence, `${path}.licences.${name}[${i}]`, report))
				} else {
					validateLicence(entry, `${path}.licences.${name}`, report)
				}
			}
		}
	}
	if (value.conflicts !== undefined) {
		validateConflicts(value.conflicts, `${path}.conflicts`, report)
	}
	if ('rank' in value) {
		validateRank(value.rank, `${path}.rank`, report)
	}
	if ('params' in value) {
		const params = expectPlainObject(value.params, `${path}.params`, report)
		if (params) {
			for (const [name, decl] of Object.entries(params)) {
				validateParamDecl(decl, `${path}.params.${name}`, report)
			}
		}
	}
	if (value.constraints !== undefined) {
		const constraints = expectArray(value.constraints, `${path}.constraints`, report)
		constraints?.forEach((c, i) => validateExpr(c, `${path}.constraints[${i}]`, report))
	}
	if (value.limits !== undefined) {
		const limits = expectPlainObject(value.limits, `${path}.limits`, report)
		if (limits) {
			for (const [name, expr] of Object.entries(limits)) {
				validateExpr(expr, `${path}.limits.${name}`, report)
			}
		}
	}
	if (value.ship !== undefined) {
		validateExpr(value.ship, `${path}.ship`, report)
	}
	if ('prose' in value) {
		expectCidString(value.prose, `${path}.prose`, report)
	}
	if (value.checked !== undefined) {
		const checked = expectArray(value.checked, `${path}.checked`, report)
		checked?.forEach((c, i) => expectCidString(c, `${path}.checked[${i}]`, report))
	}
	if (value.supersedes !== undefined) {
		expectCidString(value.supersedes, `${path}.supersedes`, report)
	}
	if (value.label !== undefined) {
		expectString(value.label, `${path}.label`, report)
	}
}

/**
 * `facts` is a list of bare fact-name strings and single-key maps. Two entries naming the same fact
 * must be identical once a no-extras map collapses to the bare string — a duplicate key carrying
 * different extras would make de-duplication silently drop meaning, so it is rejected instead. The
 * partner-confirmation kind ({@link VOUCH_KIND}) is reserved.
 */
function validateFacts(value: unknown, path: string, report: Report): void {
	const facts = expectArray(value, path, report)
	if (!facts) {
		return
	}
	const seen = new Map<string, string>() // fact key → hex of its collapsed canonical bytes
	facts.forEach((entryValue, i) => {
		const entryPath = `${path}[${i}]`
		const key = validateFactEntry(entryValue, entryPath, report)
		if (key === undefined) {
			return
		}
		if (key === VOUCH_KIND) {
			// The admission rule (`countedFacts`) drops every fact of this kind, so a licensed one would never count.
			report(entryPath, `'${VOUCH_KIND}' is reserved for a tally partner's confirmation of a person-signed fact`)
		}
		const bytes = toHex(canonicalEncode(collapseFactEntry(entryValue as FactEntry) as never))
		const prior = seen.get(key)
		if (prior !== undefined && prior !== bytes) {
			report(entryPath, `fact '${key}' is listed twice with different extras`)
		}
		seen.set(key, prior ?? bytes)
	})
}

/** Validate one `facts` entry, returning its fact key when the entry's shape is valid. */
function validateFactEntry(value: unknown, path: string, report: Report): string | undefined {
	if (typeof value === 'string') {
		return value
	}
	const map = expectPlainObject(value, path, report)
	if (!map) {
		return undefined
	}
	const keys = Object.keys(map)
	if (keys.length !== 1) {
		report(path, 'a fact map entry has exactly one key, the fact name')
		return undefined
	}
	const [key] = keys
	const extrasPath = `${path}.${key}`
	const extras = expectPlainObject(map[key], extrasPath, report)
	if (!extras) {
		return undefined
	}
	expectOnlyKeys(extras, ['extends', 'names'], extrasPath, report)
	let ok = true
	if (extras.extends !== undefined && (typeof extras.extends !== 'string' || extras.extends.length === 0)) {
		report(`${extrasPath}.extends`, "'extends' must be a non-empty fact-name string")
		ok = false
	}
	if (extras.names !== undefined && extras.names !== 'member') {
		report(`${extrasPath}.names`, "'names' must be literally the string 'member'")
		ok = false
	}
	return ok ? key : undefined
}

/** `conflicts` is a list of unordered 2-element fact-name pairs; a fact never conflicts with itself. */
function validateConflicts(value: unknown, path: string, report: Report): void {
	const conflicts = expectArray(value, path, report)
	conflicts?.forEach((pairValue, i) => {
		const pairPath = `${path}[${i}]`
		const pair = expectArray(pairValue, pairPath, report)
		if (!pair) {
			return
		}
		if (pair.length !== 2) {
			report(pairPath, 'a conflict entry is a pair of two fact names')
			return
		}
		const a = expectString(pair[0], `${pairPath}[0]`, report)
		const b = expectString(pair[1], `${pairPath}[1]`, report)
		if (a !== undefined && b !== undefined && a === b) {
			report(pairPath, 'a fact cannot conflict with itself')
		}
	})
}

function validateDeciders(value: unknown, path: string, report: Report): void {
	const deciders = expectPlainObject(value, path, report)
	if (!deciders) {
		return
	}
	expectOnlyKeys(deciders, ['conditions', 'order'], path, report)
	if (!('conditions' in deciders)) {
		report(path, "missing required key 'conditions'")
		return
	}
	const conditions = expectPlainObject(deciders.conditions, `${path}.conditions`, report)
	if (conditions) {
		for (const [outcome, condition] of Object.entries(conditions)) {
			if (outcome === 'order') {
				// On the wire, `deciders` is the flat outcome→condition map plus an `order` key.
				report(`${path}.conditions.order`, "'order' is a reserved outcome name")
				continue
			}
			validateExpr(condition, `${path}.conditions.${outcome}`, report)
		}
	}
	if (deciders.order !== undefined) {
		expectStringArray(deciders.order, `${path}.order`, report)
	}
}

function validateLicence(value: unknown, path: string, report: Report): void {
	const licence = expectPlainObject(value, path, report)
	if (!licence) {
		return
	}
	expectOnlyKeys(licence, ['by', 'key', 'human', 'requires', 'expects'], path, report)
	if (!('by' in licence)) {
		report(path, "missing required key 'by'")
	} else {
		validateExpr(licence.by, `${path}.by`, report)
	}
	if (licence.key !== undefined && licence.key !== 'routine' && licence.key !== 'high') {
		report(`${path}.key`, "a licence 'key' is 'routine' or 'high'")
	}
	if (licence.human !== undefined && typeof licence.human !== 'boolean') {
		report(`${path}.human`, "a licence 'human' must be a boolean")
	}
	if (licence.requires !== undefined) {
		validateExpr(licence.requires, `${path}.requires`, report)
	}
	if (licence.expects !== undefined) {
		validateExpr(licence.expects, `${path}.expects`, report)
	}
}

function validateRank(value: unknown, path: string, report: Report): void {
	const rank = expectArray(value, path, report)
	rank?.forEach((ruleValue, i) => {
		const rulePath = `${path}[${i}]`
		const rule = expectPlainObject(ruleValue, rulePath, report)
		if (!rule) {
			return
		}
		expectString(rule.then, `${rulePath}.then`, report)
		if ('if' in rule && !('else' in rule)) {
			expectOnlyKeys(rule, ['if', 'then', 'agreed'], rulePath, report)
			validateExpr(rule.if, `${rulePath}.if`, report)
			if (rule.agreed !== undefined && typeof rule.agreed !== 'boolean') {
				report(`${rulePath}.agreed`, "'agreed' must be a boolean")
			}
		} else if ('else' in rule && !('if' in rule)) {
			if ('agreed' in rule) {
				report(`${rulePath}.agreed`, "'agreed' belongs on an 'if' rule — an agreed outcome always has a condition")
			}
			expectOnlyKeys(rule, ['else', 'then', 'agreed'], rulePath, report)
			if (rule.else !== true) {
				report(`${rulePath}.else`, "a catch-all rank rule's 'else' must be literally true")
			}
		} else {
			report(rulePath, "a rank rule has either 'if' or 'else', not both and not neither")
		}
	})
}

function validateParamDecl(value: unknown, path: string, report: Report): void {
	const decl = expectPlainObject(value, path, report)
	if (!decl) {
		return
	}
	expectOnlyKeys(decl, ['type', 'scope', 'from', 'range', 'default'], path, report)
	const type = validateParamType(decl.type, `${path}.type`, report)
	if (decl.scope !== 'lift' && decl.scope !== 'hop' && decl.scope !== 'node') {
		report(`${path}.scope`, "scope must be 'lift', 'hop' or 'node'")
	}
	if (decl.from !== 'originator' && decl.from !== 'each') {
		report(`${path}.from`, "from must be 'originator' or 'each'")
	}
	if (type === undefined) {
		return // the range/default checks need a valid type to check against
	}
	if (decl.range !== undefined) {
		if (typeof type !== 'string' || type === 'bool' || type === 'member-set') {
			report(`${path}.range`, `a range is not supported for type ${JSON.stringify(type)}`)
		} else {
			const range = expectArray(decl.range, `${path}.range`, report)
			if (range && range.length !== 2) {
				report(`${path}.range`, 'a range is an inclusive [low, high] pair')
			} else if (range) {
				validateBound(type, range[0], `${path}.range[0]`, report)
				validateBound(type, range[1], `${path}.range[1]`, report)
			}
		}
	}
	if (decl.default !== undefined) {
		validateDefault(type, decl.default, `${path}.default`, report)
	}
}

function validateParamType(value: unknown, path: string, report: Report): ParamType | undefined {
	if (typeof value === 'string') {
		if (!SCALAR_TYPES.has(value)) {
			report(path, `unknown scalar type '${value}'`)
			return undefined
		}
		return value as ParamType
	}
	const enumType = expectPlainObject(value, path, report)
	if (!enumType) {
		return undefined
	}
	expectOnlyKeys(enumType, ['enum'], path, report)
	const values = expectStringArray(enumType.enum, `${path}.enum`, report)
	if (!values) {
		return undefined
	}
	if (values.length === 0) {
		report(`${path}.enum`, 'an enum type needs at least one value')
		return undefined
	}
	return { enum: values }
}

/** `int`/`duration` bounds are integers; `ratio` bounds are `[num, den]` pairs. */
function validateBound(type: 'int' | 'duration' | 'ratio', value: unknown, path: string, report: Report): void {
	if (type === 'ratio') {
		validateRatioPair(value, path, report)
	} else {
		expectInt(value, path, report)
	}
}

function validateDefault(type: ParamType, value: unknown, path: string, report: Report): void {
	if (typeof type !== 'string') {
		expectString(value, path, report) // enum default: one of its symbols (membership is value validation)
		return
	}
	switch (type) {
		case 'int':
		case 'duration':
			expectInt(value, path, report)
			return
		case 'ratio':
			validateRatioPair(value, path, report)
			return
		case 'bool':
			if (typeof value !== 'boolean') {
				report(path, 'a bool default must be a boolean')
			}
			return
		case 'member-set':
			expectStringArray(value, path, report)
			return
	}
}

function validateExpr(value: unknown, path: string, report: Report): void {
	const node = expectPlainObject(value, path, report)
	if (!node) {
		return
	}
	const kind = node.k
	if (typeof kind !== 'string' || !EXPR_KINDS.has(kind)) {
		report(path, `unknown expression kind ${JSON.stringify(kind)}`)
		return
	}
	if (kind === 'app') {
		expectOnlyKeys(node, ['k', 'op', 'args'], path, report)
		expectString(node.op, `${path}.op`, report)
		const args = expectArray(node.args, `${path}.args`, report)
		args?.forEach((arg, i) => validateExpr(arg, `${path}.args[${i}]`, report))
		return
	}
	expectOnlyKeys(node, ['k', 'v'], path, report)
	switch (kind) {
		case 'int':
			expectInt(node.v, `${path}.v`, report)
			return
		case 'ratio':
			validateRatioPair(node.v, `${path}.v`, report)
			return
		case 'bool':
			if (typeof node.v !== 'boolean') {
				report(`${path}.v`, 'a bool literal must carry a boolean')
			}
			return
		case 'sym':
		case 'param':
			expectString(node.v, `${path}.v`, report)
			return
	}
}

function validateRatioPair(value: unknown, path: string, report: Report): void {
	const pair = expectArray(value, path, report)
	if (!pair) {
		return
	}
	if (pair.length !== 2) {
		report(path, 'a ratio is a [numerator, denominator] pair')
		return
	}
	expectInt(pair[0], `${path}[0]`, report)
	expectInt(pair[1], `${path}[1]`, report)
	if (pair[1] === 0) {
		report(`${path}[1]`, 'a ratio denominator must not be zero')
	}
}

/* ── low-level expectations (collecting: report and return undefined on a miss) ───── */

function expectPlainObject(value: unknown, path: string, report: Report): Record<string, unknown> | undefined {
	if (!isPlainObject(value)) {
		report(path, 'expected a plain map')
		return undefined
	}
	return value
}

function expectArray(value: unknown, path: string, report: Report): readonly unknown[] | undefined {
	if (!Array.isArray(value)) {
		report(path, 'expected a list')
		return undefined
	}
	return value as readonly unknown[]
}

function expectString(value: unknown, path: string, report: Report): string | undefined {
	if (typeof value !== 'string') {
		report(path, 'expected a string')
		return undefined
	}
	return value
}

function expectStringArray(value: unknown, path: string, report: Report): string[] | undefined {
	const list = expectArray(value, path, report)
	if (!list) {
		return undefined
	}
	let ok = true
	list.forEach((entry, i) => {
		if (expectString(entry, `${path}[${i}]`, report) === undefined) {
			ok = false
		}
	})
	return ok ? (list as string[]) : undefined
}

function expectInt(value: unknown, path: string, report: Report): number | undefined {
	if (typeof value === 'bigint') {
		report(path, 'bigint is not allowed in a rule set; use a plain integer number')
		return undefined
	}
	if (typeof value !== 'number' || !Number.isInteger(value)) {
		report(path, 'a non-integer number is forbidden (fractions use ratio)')
		return undefined
	}
	// NOTE: accepts integers above 2^53, where a JS double is no longer exact. Harmless today —
	// durations and counts stay small, and any rounding is identical for everyone, so the CID is
	// still stable. If a rule set ever needs integers that large, tighten this to Number.isSafeInteger
	// so the loss is rejected loudly rather than encoded silently.
	if (Object.is(value, -0)) {
		report(path, 'negative zero is not a canonical integer')
		return undefined
	}
	return value
}

function expectCidString(value: unknown, path: string, report: Report): string | undefined {
	const text = expectString(value, path, report)
	if (text === undefined) {
		return undefined
	}
	try {
		CID.parse(text)
	} catch (error) {
		report(path, `not a parseable CID string (${error instanceof Error ? error.message : String(error)})`)
		return undefined
	}
	return text
}

function expectOnlyKeys(value: Record<string, unknown>, allowed: string[], path: string, report: Report): void {
	for (const key of Object.keys(value)) {
		if (!allowed.includes(key)) {
			report(`${path}.${key}`, `unknown key '${key}'`)
		}
	}
}

/* ── canonicalisation ─────────────────────────────────────────────────────────────── */

/**
 * Return `rs` in its one canonical form (validating it first — see module doc): set-like lists
 * sorted and de-duped, CID strings normalised to their canonical text form, ratios in lowest terms
 * with a positive denominator, defaults and empty/absent optional fields omitted entirely (so
 * presence-as-empty or presence-as-default vs absence cannot change the CID: a `key: 'routine'`,
 * `human: false`, `agreed: false`, a no-extras fact map and a one-element licence list all collapse
 * to their plain forms). `rank` and `deciders.order` keep their order — order is semantic there.
 * Idempotent.
 */
export function canonicalize(rs: RuleSet): RuleSet {
	validateStructure(rs)
	const optional = canonicalStringSet(rs.optional)
	const licences = canonicalRecord(rs.licences, canonicalizeLicenceEntry)
	const conflicts = canonicalConflicts(rs.conflicts)
	const constraints = canonicalConstraints(rs.constraints)
	const limits = canonicalRecord(rs.limits, canonicalizeExpr)
	const checked = canonicalStringSet(rs.checked?.map(normalizeCid))
	return {
		language: rs.language,
		requires: sortedStringSet(rs.requires),
		...(optional ? { optional } : {}),
		facts: canonicalFacts(rs.facts),
		deciders: canonicalizeDeciders(rs.deciders),
		...(licences ? { licences } : {}),
		...(conflicts ? { conflicts } : {}),
		rank: rs.rank.map(canonicalizeRankRule),
		params: mapRecord(rs.params, canonicalizeParamDecl),
		...(constraints ? { constraints } : {}),
		...(limits ? { limits } : {}),
		...(rs.ship !== undefined ? { ship: canonicalizeExpr(rs.ship) } : {}),
		prose: normalizeCid(rs.prose),
		...(checked ? { checked } : {}),
		...(rs.supersedes !== undefined ? { supersedes: normalizeCid(rs.supersedes) } : {}),
		...(rs.label !== undefined ? { label: rs.label } : {}),
	}
}

function canonicalizeDeciders(deciders: Deciders): Deciders {
	const conditions = mapRecord(deciders.conditions, canonicalizeExpr)
	return deciders.order !== undefined && deciders.order.length > 0
		? { conditions, order: [...deciders.order] }
		: { conditions }
}

/** A licence list is a SET: sorted by canonical bytes, de-duped, and a one-element list collapses. */
function canonicalizeLicenceEntry(entry: Licence | Licence[]): Licence | Licence[] {
	if (!Array.isArray(entry)) {
		return canonicalizeLicence(entry)
	}
	const keyed = entry
		.map(canonicalizeLicence)
		.map((licence) => ({ licence, bytes: canonicalEncode(licence as never) }))
		.sort((a, b) => compareBytes(a.bytes, b.bytes))
	const deduped = keyed
		.filter((e, i) => i === 0 || compareBytes(e.bytes, keyed[i - 1].bytes) !== 0)
		.map((e) => e.licence)
	return deduped.length === 1 ? deduped[0] : deduped
}

function canonicalizeLicence(licence: Licence): Licence {
	return {
		by: canonicalizeExpr(licence.by),
		// The defaults are omitted so that default and absent cannot name two different rule sets.
		...(licence.key !== undefined && licence.key !== 'routine' ? { key: licence.key } : {}),
		...(licence.human === true ? { human: true } : {}),
		...(licence.requires !== undefined ? { requires: canonicalizeExpr(licence.requires) } : {}),
		...(licence.expects !== undefined ? { expects: canonicalizeExpr(licence.expects) } : {}),
	}
}

function canonicalizeRankRule(rule: RankRule): RankRule {
	return 'if' in rule
		? { if: canonicalizeExpr(rule.if), then: rule.then, ...(rule.agreed === true ? { agreed: true } : {}) }
		: { else: true, then: rule.then }
}

function canonicalizeParamDecl(decl: ParamDecl): ParamDecl {
	const type: ParamType = typeof decl.type === 'string' ? decl.type : { enum: sortedStringSet(decl.type.enum) }
	return {
		type,
		scope: decl.scope,
		from: decl.from,
		...(decl.range !== undefined
			? { range: [canonicalizeBound(decl.range[0]), canonicalizeBound(decl.range[1])] }
			: {}),
		...(decl.default !== undefined ? { default: canonicalizeDefault(decl.default) } : {}),
	}
}

/** Only ratio bounds are pairs (validated), so any pair here is a ratio to reduce. */
function canonicalizeBound(bound: RangeBound): RangeBound {
	return Array.isArray(bound) ? reduceRatio(bound) : bound
}

function canonicalizeDefault(value: ParamValue): ParamValue {
	if (!Array.isArray(value)) {
		return value
	}
	// A pair of numbers is a ratio default; a string list is a member-set default. A member set is
	// a set by definition (and its values are canonicalised as a set in the value-validation
	// ticket), so its default is sorted + de-duped too — otherwise the same default written in two
	// orders would name two different rule sets.
	return typeof value[0] === 'number' ? reduceRatio(value as [number, number]) : sortedStringSet(value as string[])
}

/** Recursively reduce every ratio literal; everything else is copied as-is. */
export function canonicalizeExpr(expr: Expr): Expr {
	switch (expr.k) {
		case 'app':
			return { k: 'app', op: expr.op, args: expr.args.map(canonicalizeExpr) }
		case 'ratio':
			return { k: 'ratio', v: reduceRatio(expr.v) }
		default:
			return { ...expr }
	}
}

/** Lowest terms, sign on the numerator, denominator > 0. Assumes a validated pair (den ≠ 0). */
function reduceRatio([num, den]: [number, number]): [number, number] {
	const sign = den < 0 ? -1 : 1
	const g = gcd(Math.abs(num), Math.abs(den))
	const reducedNum = (sign * num) / g
	// `sign * 0` is -0, which DAG-CBOR cannot carry as an integer; normalise it back to 0.
	return [reducedNum === 0 ? 0 : reducedNum, (sign * den) / g]
}

function gcd(a: number, b: number): number {
	while (b !== 0) {
		const r = a % b
		a = b
		b = r
	}
	return a
}

/** `CID.parse(x).toString()`: one canonical text form (base32 lowercase for CIDv1). */
function normalizeCid(text: string): string {
	return CID.parse(text).toString()
}

/* ── set/collection helpers ───────────────────────────────────────────────────────── */

/** The fact name a `facts` entry declares: the string itself, or the map's single key. */
function factKeyOf(entry: FactEntry): string {
	return typeof entry === 'string' ? entry : Object.keys(entry)[0]
}

/** A map-form entry with no extras IS the bare string; validation guarantees the single key. */
function collapseFactEntry(entry: FactEntry): FactEntry {
	if (typeof entry === 'string') {
		return entry
	}
	const key = factKeyOf(entry)
	const extras = entry[key]
	const kept: FactExtras = {
		...(extras.extends !== undefined ? { extends: extras.extends } : {}),
		...(extras.names !== undefined ? { names: extras.names } : {}),
	}
	return Object.keys(kept).length === 0 ? key : { [key]: kept }
}

/** `facts` is a SET keyed by fact name: collapse, sort by key (UTF-8 bytes), de-dup by key. */
function canonicalFacts(facts: FactEntry[]): FactEntry[] {
	const keyed = facts
		.map(collapseFactEntry)
		.map((entry) => ({ entry, key: factKeyOf(entry) }))
		.sort((a, b) => compareUtf8(a.key, b.key))
	// Validation already rejected one key carrying two different extras, so dropping a duplicate
	// key here only ever drops an identical entry.
	return keyed.filter((e, i) => i === 0 || e.key !== keyed[i - 1].key).map((e) => e.entry)
}

/**
 * `conflicts` is a SET of unordered pairs: sort the two members within each pair (UTF-8 bytes),
 * then sort the pairs by their canonical DAG-CBOR bytes and de-dup; absent when empty. So
 * `[vote.void, vote.commit]` and `[vote.commit, vote.void]` canonicalise identically.
 */
function canonicalConflicts(conflicts: [string, string][] | undefined): [string, string][] | undefined {
	if (conflicts === undefined || conflicts.length === 0) {
		return undefined
	}
	const keyed = conflicts
		.map(([a, b]): [string, string] => (compareUtf8(a, b) <= 0 ? [a, b] : [b, a]))
		.map((pair) => ({ pair, bytes: canonicalEncode(pair) }))
		.sort((a, b) => compareBytes(a.bytes, b.bytes))
	return keyed
		.filter((e, i) => i === 0 || compareBytes(e.bytes, keyed[i - 1].bytes) !== 0)
		.map((e) => e.pair)
}

function mapRecord<T, U>(record: Record<string, T>, fn: (value: T) => U): Record<string, U> {
	const out: Record<string, U> = {}
	for (const [key, value] of Object.entries(record)) {
		out[key] = fn(value)
	}
	return out
}

/** Like {@link mapRecord}, but an absent or empty record canonicalises to absent. */
function canonicalRecord<T>(record: Record<string, T> | undefined, fn: (value: T) => T): Record<string, T> | undefined {
	if (record === undefined || Object.keys(record).length === 0) {
		return undefined
	}
	return mapRecord(record, fn)
}

/** Sorted + de-duped, or absent when absent/empty (empty vs absent must not change the CID). */
function canonicalStringSet(list: string[] | undefined): string[] | undefined {
	return list === undefined || list.length === 0 ? undefined : sortedStringSet(list)
}

/** Sort by UTF-8 bytes ascending (not UTF-16 code units), then drop adjacent duplicates. */
function sortedStringSet(list: string[]): string[] {
	const sorted = [...list].sort(compareUtf8)
	return sorted.filter((entry, i) => i === 0 || entry !== sorted[i - 1])
}

const utf8 = new TextEncoder()

function compareUtf8(a: string, b: string): number {
	return compareBytes(utf8.encode(a), utf8.encode(b))
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
	const n = Math.min(a.length, b.length)
	for (let i = 0; i < n; i++) {
		if (a[i] !== b[i]) {
			return a[i] - b[i]
		}
	}
	return a.length - b.length
}

function toHex(bytes: Uint8Array): string {
	let out = ''
	for (const b of bytes) {
		out += b.toString(16).padStart(2, '0')
	}
	return out
}

/** Canonicalise each constraint, then sort by canonical DAG-CBOR bytes and de-dup; absent when empty. */
function canonicalConstraints(constraints: Expr[] | undefined): Expr[] | undefined {
	if (constraints === undefined || constraints.length === 0) {
		return undefined
	}
	const keyed = constraints
		.map(canonicalizeExpr)
		.map((expr) => ({ expr, bytes: canonicalEncode(expr) }))
		.sort((a, b) => compareBytes(a.bytes, b.bytes))
	return keyed
		.filter((entry, i) => i === 0 || compareBytes(entry.bytes, keyed[i - 1].bytes) !== 0)
		.map((entry) => entry.expr)
}
