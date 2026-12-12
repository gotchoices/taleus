/**
 * Canonicalisation and structural validation of a lift rule set, so that two people who write the
 * same rule set get the same bytes and therefore the same CID.
 *
 * This resolves the **Open** item in `docs/lift-rules.md` § Encoding and CID (whether to fix order
 * inside lists): **yes — set-like lists are sorted and de-duped; ordered lists are left alone.**
 * Set-like: `requires`, `optional`, `facts`, `checked`, each enum type's value list (sorted by
 * UTF-8 bytes), and `constraints` (sorted by each element's canonical DAG-CBOR bytes). Ordered
 * (semantic, never touched): `rank` and `deciders.order`. Map keys need no handling here —
 * DAG-CBOR sorts them at encode time. Decided in code; the doc's Open bullet can be updated to
 * match (the doc is developer-owned, so it is not edited here).
 *
 * `canonicalize` validates its input first (it always calls {@link validateStructure}; callers
 * never need to) and is idempotent: `canonicalize(canonicalize(rs))` deep-equals
 * `canonicalize(rs)`.
 *
 * `validateStructure` also rejects a rule set that is internally inconsistent — a `param` node
 * naming a parameter the rule set never declares, or a `deciders.order` entry naming no declared
 * outcome — since `canonicalize` feeds `cidOf`/`encodeRuleSet`: every CID computation gates on it.
 */

import { CID } from 'multiformats/cid'
import { canonicalEncode } from '../digest.js'
import type { Expr } from './expr.js'
import type { Deciders, Licence, ParamDecl, ParamType, RangeBound, ParamValue, RankRule, RuleSet } from './model.js'

/* ── structural validation ────────────────────────────────────────────────────────── */

const REQUIRED_KEYS = ['language', 'requires', 'facts', 'deciders', 'rank', 'params', 'prose'] as const
const ALL_KEYS = new Set([
	...REQUIRED_KEYS,
	'optional', 'licences', 'constraints', 'limits', 'checked', 'supersedes', 'label',
])
const SCALAR_TYPES = new Set(['int', 'ratio', 'duration', 'member-set', 'bool'])
const EXPR_KINDS = new Set(['int', 'ratio', 'bool', 'sym', 'param', 'app'])

function fail(path: string, message: string): never {
	throw new Error(`rule set: ${message} at ${path}`)
}

/** Plain-prototype object check (a `CID` instance or `Map` is not a rule-set map). */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return false
	}
	const proto: unknown = Object.getPrototypeOf(value)
	return proto === Object.prototype || proto === null
}

/**
 * Throw, with a path to the offender, if `rs` is not a structurally valid rule set, or if it is
 * internally inconsistent. Parameter *values* against their declarations is the value-validation
 * ticket's job — this checks only the rule set's own shape and self-references.
 *
 * Beyond the shapes of `model.ts`, this enforces what the encoding demands: every number is a
 * plain integer (floats are forbidden — fractions use `ratio`; `bigint` is rejected so two models
 * that should be equal cannot differ by numeric type), every `ratio` has a non-zero denominator,
 * no outcome is named `order` (reserved by the wire shape of `deciders`), and every CID string
 * (`prose`, `supersedes`, `checked`) parses.
 *
 * Once that shape check passes, a second pass checks internal consistency: every `param` node
 * (in `deciders.conditions`, `licences.*.by`/`requires`/`expects`, `rank[i].if`, `constraints`,
 * and `limits`) must name a key of `params`, and every `deciders.order` entry must name a key of
 * `deciders.conditions`. A rule set that fails either never acquires a CID.
 */
export function validateStructure(rs: RuleSet): void {
	validateRoot(rs, '$')
	validateReferences(rs, '$')
}

/**
 * Second pass, run only after {@link validateRoot} has confirmed `rs`'s shape: every `param`
 * reference names a declared parameter, and every tie-break outcome in `deciders.order` names a
 * declared outcome. `sym` nodes are opaque (roles, fact kinds, outcome names, …) and deliberately
 * not checked here — only `param` nodes reference `params`.
 */
function validateReferences(rs: RuleSet, path: string): void {
	const declared = new Set(Object.keys(rs.params))
	for (const [outcome, condition] of Object.entries(rs.deciders.conditions)) {
		checkParamRefs(condition, `${path}.deciders.conditions.${outcome}`, declared)
	}
	if (rs.licences) {
		for (const [name, licence] of Object.entries(rs.licences)) {
			checkParamRefs(licence.by, `${path}.licences.${name}.by`, declared)
			if (licence.requires !== undefined) {
				checkParamRefs(licence.requires, `${path}.licences.${name}.requires`, declared)
			}
			if (licence.expects !== undefined) {
				checkParamRefs(licence.expects, `${path}.licences.${name}.expects`, declared)
			}
		}
	}
	rs.rank.forEach((rule, i) => {
		if ('if' in rule) {
			checkParamRefs(rule.if, `${path}.rank[${i}].if`, declared)
		}
	})
	;(rs.constraints ?? []).forEach((constraint, i) => checkParamRefs(constraint, `${path}.constraints[${i}]`, declared))
	if (rs.limits) {
		for (const [name, expr] of Object.entries(rs.limits)) {
			checkParamRefs(expr, `${path}.limits.${name}`, declared)
		}
	}
	const outcomes = new Set(Object.keys(rs.deciders.conditions))
	rs.deciders.order?.forEach((name, i) => {
		if (!outcomes.has(name)) {
			fail(`${path}.deciders.order[${i}]`, `tie-break outcome '${name}' is not a declared outcome`)
		}
	})
}

/** Walk one expression, failing at the first `param` node naming a parameter not in `declared`. */
function checkParamRefs(expr: Expr, path: string, declared: Set<string>): void {
	if (expr.k === 'param') {
		if (!declared.has(expr.v)) {
			fail(path, `references undeclared parameter '${expr.v}'`)
		}
	} else if (expr.k === 'app') {
		expr.args.forEach((arg, i) => checkParamRefs(arg, `${path}.args[${i}]`, declared))
	}
}

function validateRoot(value: unknown, path: string): void {
	if (!isPlainObject(value)) {
		fail(path, 'a rule set must be a plain map')
	}
	for (const key of Object.keys(value)) {
		if (!ALL_KEYS.has(key)) {
			fail(`${path}.${key}`, `unknown key '${key}'`)
		}
	}
	for (const key of REQUIRED_KEYS) {
		if (!(key in value)) {
			fail(path, `missing required key '${key}'`)
		}
	}
	expectString(value.language, `${path}.language`)
	expectStringArray(value.requires, `${path}.requires`)
	if (value.optional !== undefined) {
		expectStringArray(value.optional, `${path}.optional`)
	}
	expectStringArray(value.facts, `${path}.facts`)
	validateDeciders(value.deciders, `${path}.deciders`)
	if (value.licences !== undefined) {
		const licences = expectPlainObject(value.licences, `${path}.licences`)
		for (const [name, licence] of Object.entries(licences)) {
			validateLicence(licence, `${path}.licences.${name}`)
		}
	}
	validateRank(value.rank, `${path}.rank`)
	const params = expectPlainObject(value.params, `${path}.params`)
	for (const [name, decl] of Object.entries(params)) {
		validateParamDecl(decl, `${path}.params.${name}`)
	}
	if (value.constraints !== undefined) {
		const constraints = expectArray(value.constraints, `${path}.constraints`)
		constraints.forEach((c, i) => validateExpr(c, `${path}.constraints[${i}]`))
	}
	if (value.limits !== undefined) {
		const limits = expectPlainObject(value.limits, `${path}.limits`)
		for (const [name, expr] of Object.entries(limits)) {
			validateExpr(expr, `${path}.limits.${name}`)
		}
	}
	expectCidString(value.prose, `${path}.prose`)
	if (value.checked !== undefined) {
		const checked = expectArray(value.checked, `${path}.checked`)
		checked.forEach((c, i) => expectCidString(c, `${path}.checked[${i}]`))
	}
	if (value.supersedes !== undefined) {
		expectCidString(value.supersedes, `${path}.supersedes`)
	}
	if (value.label !== undefined) {
		expectString(value.label, `${path}.label`)
	}
}

function validateDeciders(value: unknown, path: string): void {
	const deciders = expectPlainObject(value, path)
	expectOnlyKeys(deciders, ['conditions', 'order'], path)
	if (!('conditions' in deciders)) {
		fail(path, "missing required key 'conditions'")
	}
	const conditions = expectPlainObject(deciders.conditions, `${path}.conditions`)
	for (const [outcome, condition] of Object.entries(conditions)) {
		if (outcome === 'order') {
			// On the wire, `deciders` is the flat outcome→condition map plus an `order` key.
			fail(`${path}.conditions.order`, "'order' is a reserved outcome name")
		}
		validateExpr(condition, `${path}.conditions.${outcome}`)
	}
	if (deciders.order !== undefined) {
		expectStringArray(deciders.order, `${path}.order`)
	}
}

function validateLicence(value: unknown, path: string): void {
	const licence = expectPlainObject(value, path)
	expectOnlyKeys(licence, ['by', 'requires', 'expects'], path)
	if (!('by' in licence)) {
		fail(path, "missing required key 'by'")
	}
	validateExpr(licence.by, `${path}.by`)
	if (licence.requires !== undefined) {
		validateExpr(licence.requires, `${path}.requires`)
	}
	if (licence.expects !== undefined) {
		validateExpr(licence.expects, `${path}.expects`)
	}
}

function validateRank(value: unknown, path: string): void {
	const rank = expectArray(value, path)
	rank.forEach((ruleValue, i) => {
		const rulePath = `${path}[${i}]`
		const rule = expectPlainObject(ruleValue, rulePath)
		expectString(rule.then, `${rulePath}.then`)
		if ('if' in rule && !('else' in rule)) {
			expectOnlyKeys(rule, ['if', 'then'], rulePath)
			validateExpr(rule.if, `${rulePath}.if`)
		} else if ('else' in rule && !('if' in rule)) {
			expectOnlyKeys(rule, ['else', 'then'], rulePath)
			if (rule.else !== true) {
				fail(`${rulePath}.else`, "a catch-all rank rule's 'else' must be literally true")
			}
		} else {
			fail(rulePath, "a rank rule has either 'if' or 'else', not both and not neither")
		}
	})
}

function validateParamDecl(value: unknown, path: string): void {
	const decl = expectPlainObject(value, path)
	expectOnlyKeys(decl, ['type', 'scope', 'from', 'range', 'default'], path)
	const type = validateParamType(decl.type, `${path}.type`)
	if (decl.scope !== 'lift' && decl.scope !== 'hop' && decl.scope !== 'node') {
		fail(`${path}.scope`, "scope must be 'lift', 'hop' or 'node'")
	}
	if (decl.from !== 'originator' && decl.from !== 'each') {
		fail(`${path}.from`, "from must be 'originator' or 'each'")
	}
	if (decl.range !== undefined) {
		if (typeof type !== 'string' || type === 'bool' || type === 'member-set') {
			fail(`${path}.range`, `a range is not supported for type ${JSON.stringify(type)}`)
		}
		const range = expectArray(decl.range, `${path}.range`)
		if (range.length !== 2) {
			fail(`${path}.range`, 'a range is an inclusive [low, high] pair')
		}
		validateBound(type, range[0], `${path}.range[0]`)
		validateBound(type, range[1], `${path}.range[1]`)
	}
	if (decl.default !== undefined) {
		validateDefault(type, decl.default, `${path}.default`)
	}
}

function validateParamType(value: unknown, path: string): ParamType {
	if (typeof value === 'string') {
		if (!SCALAR_TYPES.has(value)) {
			fail(path, `unknown scalar type '${value}'`)
		}
		return value as ParamType
	}
	const enumType = expectPlainObject(value, path)
	expectOnlyKeys(enumType, ['enum'], path)
	const values = expectStringArray(enumType.enum, `${path}.enum`)
	if (values.length === 0) {
		fail(`${path}.enum`, 'an enum type needs at least one value')
	}
	return { enum: values }
}

/** `int`/`duration` bounds are integers; `ratio` bounds are `[num, den]` pairs. */
function validateBound(type: 'int' | 'duration' | 'ratio', value: unknown, path: string): void {
	if (type === 'ratio') {
		validateRatioPair(value, path)
	} else {
		expectInt(value, path)
	}
}

function validateDefault(type: ParamType, value: unknown, path: string): void {
	if (typeof type !== 'string') {
		expectString(value, path) // enum default: one of its symbols (membership is value validation)
		return
	}
	switch (type) {
		case 'int':
		case 'duration':
			expectInt(value, path)
			return
		case 'ratio':
			validateRatioPair(value, path)
			return
		case 'bool':
			if (typeof value !== 'boolean') {
				fail(path, 'a bool default must be a boolean')
			}
			return
		case 'member-set':
			expectStringArray(value, path)
			return
	}
}

function validateExpr(value: unknown, path: string): void {
	const node = expectPlainObject(value, path)
	const kind = node.k
	if (typeof kind !== 'string' || !EXPR_KINDS.has(kind)) {
		fail(path, `unknown expression kind ${JSON.stringify(kind)}`)
	}
	if (kind === 'app') {
		expectOnlyKeys(node, ['k', 'op', 'args'], path)
		expectString(node.op, `${path}.op`)
		const args = expectArray(node.args, `${path}.args`)
		args.forEach((arg, i) => validateExpr(arg, `${path}.args[${i}]`))
		return
	}
	expectOnlyKeys(node, ['k', 'v'], path)
	switch (kind) {
		case 'int':
			expectInt(node.v, `${path}.v`)
			return
		case 'ratio':
			validateRatioPair(node.v, `${path}.v`)
			return
		case 'bool':
			if (typeof node.v !== 'boolean') {
				fail(`${path}.v`, 'a bool literal must carry a boolean')
			}
			return
		case 'sym':
		case 'param':
			expectString(node.v, `${path}.v`)
			return
	}
}

function validateRatioPair(value: unknown, path: string): void {
	const pair = expectArray(value, path)
	if (pair.length !== 2) {
		fail(path, 'a ratio is a [numerator, denominator] pair')
	}
	expectInt(pair[0], `${path}[0]`)
	expectInt(pair[1], `${path}[1]`)
	if (pair[1] === 0) {
		fail(`${path}[1]`, 'a ratio denominator must not be zero')
	}
}

/* ── low-level expectations ───────────────────────────────────────────────────────── */

function expectPlainObject(value: unknown, path: string): Record<string, unknown> {
	if (!isPlainObject(value)) {
		fail(path, 'expected a plain map')
	}
	return value
}

function expectArray(value: unknown, path: string): readonly unknown[] {
	if (!Array.isArray(value)) {
		fail(path, 'expected a list')
	}
	return value as readonly unknown[]
}

function expectString(value: unknown, path: string): string {
	if (typeof value !== 'string') {
		fail(path, 'expected a string')
	}
	return value
}

function expectStringArray(value: unknown, path: string): string[] {
	const list = expectArray(value, path)
	list.forEach((entry, i) => expectString(entry, `${path}[${i}]`))
	return list as string[]
}

function expectInt(value: unknown, path: string): number {
	if (typeof value === 'bigint') {
		fail(path, 'bigint is not allowed in a rule set; use a plain integer number')
	}
	if (typeof value !== 'number' || !Number.isInteger(value)) {
		fail(path, 'a non-integer number is forbidden (fractions use ratio)')
	}
	// NOTE: accepts integers above 2^53, where a JS double is no longer exact. Harmless today —
	// durations and counts stay small, and any rounding is identical for everyone, so the CID is
	// still stable. If a rule set ever needs integers that large, tighten this to Number.isSafeInteger
	// so the loss is rejected loudly rather than encoded silently.
	if (Object.is(value, -0)) {
		fail(path, 'negative zero is not a canonical integer')
	}
	return value
}

function expectCidString(value: unknown, path: string): string {
	const text = expectString(value, path)
	try {
		CID.parse(text)
	} catch (error) {
		fail(path, `not a parseable CID string (${error instanceof Error ? error.message : String(error)})`)
	}
	return text
}

function expectOnlyKeys(value: Record<string, unknown>, allowed: string[], path: string): void {
	for (const key of Object.keys(value)) {
		if (!allowed.includes(key)) {
			fail(`${path}.${key}`, `unknown key '${key}'`)
		}
	}
}

/* ── canonicalisation ─────────────────────────────────────────────────────────────── */

/**
 * Return `rs` in its one canonical form (validating it first — see module doc): set-like lists
 * sorted and de-duped, CID strings normalised to their canonical text form, ratios in lowest terms
 * with a positive denominator, and empty/absent optional fields omitted entirely (so
 * presence-as-empty vs absence cannot change the CID). `rank` and `deciders.order` keep their
 * order — order is semantic there. Idempotent.
 */
export function canonicalize(rs: RuleSet): RuleSet {
	validateStructure(rs)
	const optional = canonicalStringSet(rs.optional)
	const licences = canonicalRecord(rs.licences, canonicalizeLicence)
	const constraints = canonicalConstraints(rs.constraints)
	const limits = canonicalRecord(rs.limits, canonicalizeExpr)
	const checked = canonicalStringSet(rs.checked?.map(normalizeCid))
	return {
		language: rs.language,
		requires: sortedStringSet(rs.requires),
		...(optional ? { optional } : {}),
		facts: sortedStringSet(rs.facts),
		deciders: canonicalizeDeciders(rs.deciders),
		...(licences ? { licences } : {}),
		rank: rs.rank.map(canonicalizeRankRule),
		params: mapRecord(rs.params, canonicalizeParamDecl),
		...(constraints ? { constraints } : {}),
		...(limits ? { limits } : {}),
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

function canonicalizeLicence(licence: Licence): Licence {
	return {
		by: canonicalizeExpr(licence.by),
		...(licence.requires !== undefined ? { requires: canonicalizeExpr(licence.requires) } : {}),
		...(licence.expects !== undefined ? { expects: canonicalizeExpr(licence.expects) } : {}),
	}
}

function canonicalizeRankRule(rule: RankRule): RankRule {
	return 'if' in rule
		? { if: canonicalizeExpr(rule.if), then: rule.then }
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
