/**
 * Validating a proposer's parameter values against a lift rule set (`docs/lift-rules.md`
 * § Parameters, § Constraints, and § How a node decides to take part, step 4).
 *
 * A rule set declares each parameter *inside* its hash; the **values** live outside it, bound to the
 * rule set's CID and riding the promise-signed record core. Before a node promises a lift it checks:
 * are these values legal for this rule set — each in its declared range, and all the rule set's
 * cross-value constraints satisfied?
 *
 * The rule the doc fixes is **reject, never coerce**: an out-of-range value is reported, never
 * clamped; a non-integer where an integer is required is reported, never rounded. {@link
 * validateValues} returns **every** violation it finds (so a proposer sees everything wrong at once)
 * and throws only for a programming error — values handed to the wrong rule set.
 *
 * Not in scope: evaluating the lift (computing a tally's value from a fact set). That is the
 * evaluator behind `deciders`/`rank`, a separate concern; this module evaluates only `constraints`.
 */

import { cidOf } from './encode.js'
import { checkConstraint, isPerPositionArray, isRatioPair, isStringArray, ratCompare, rational, type ConstraintEnv, type ConstraintRoute } from './eval.js'
import type { ParamDecl, ParamValue, RangeBound, RuleSet } from './model.js'

/** A proposer's values for a rule set, bound to the rule set they are for. Never hashed into it. */
export interface ParameterValues {
	/** The rule set CID these values are for — `cidOf(ruleSet)`. */
	cid: string
	/**
	 * paramName → value, for the `lift`/`hop`/`node` scopes together. A `hop`-scoped value may be a
	 * single scalar (applies to every position) or one value per position; every other scope is a
	 * single scalar.
	 */
	values: Record<string, ParamValue | ParamValue[]>
}

/** One reason a value set is not legal. `param` is omitted for a cross-value constraint violation. */
export interface Violation {
	param?: string
	reason: string
}

/**
 * Check `values` against `ruleSet`, returning every violation found (empty = accepted). Never
 * throws for a bad *value* — that is a returned {@link Violation}. Throws only for a programming
 * error: `values.cid` naming a different rule set than `ruleSet`, or `ruleSet` being structurally
 * ill-formed (which `cidOf` rejects while naming it).
 *
 * `route` is needed only by constraints that use route terms (`position(e)`, `routeLength`,
 * `size(<role>)`) and by the per-position length check on a hop value; omit it when there are none
 * (e.g. at acceptance time, before a route exists).
 *
 * `options.deferRouteConstraints` governs what happens to a route-dependent constraint checked with
 * no `route`: by default it is reported as a violation (the standalone contract — a route term with
 * no route is a condition that could not be checked, never a silent pass); with the option set it is
 * instead **dropped**, to be revisited by the route-aware check once a route is known. The acceptance
 * policy (`accept.ts`) sets it; nothing else does, so default behaviour is unchanged.
 */
export function validateValues(
	ruleSet: RuleSet,
	values: ParameterValues,
	route?: ConstraintRoute,
	options?: { deferRouteConstraints?: boolean },
): Violation[] {
	// Also structurally validates `ruleSet` (cidOf → encode → canonicalize → validateStructure).
	const expectedCid = cidOf(ruleSet)
	if (values.cid !== expectedCid) {
		throw new Error(`parameter values are bound to rule set ${values.cid}, but the rule set given is ${expectedCid}`)
	}

	const violations: Violation[] = []
	reportUnknownParams(ruleSet, values, violations)
	const resolved = resolveAndCheckParams(ruleSet, values, route, violations)
	checkConstraints(ruleSet, resolved, route, options?.deferRouteConstraints ?? false, violations)
	return violations
}

/**
 * The subset of `values` that belongs on the wire — only entries for parameters `ruleSet` declares
 * with `lift` or `hop` scope. `node`-scoped values are each node's own local business: they must
 * never ride a query or be bound into a record's signed core (a proposer cannot dictate another
 * node's local knobs). Entries for parameters the rule set does not declare are also dropped — they
 * could carry nothing legal (see {@link validateValues}'s unknown-parameter rule). Call this where a
 * host's full value map (which may legitimately mix in node-scoped entries) becomes originator
 * options or query values.
 */
export function signedParameterValues(ruleSet: RuleSet, values: ParameterValues['values']): ParameterValues['values'] {
	const signed: ParameterValues['values'] = {}
	for (const [name, value] of Object.entries(values)) {
		const decl = Object.prototype.hasOwnProperty.call(ruleSet.params, name) ? ruleSet.params[name] : undefined
		if (decl && (decl.scope === 'lift' || decl.scope === 'hop')) {
			signed[name] = value
		}
	}
	return signed
}

/** A value present for a parameter the rule set does not declare is rejected, not ignored. */
function reportUnknownParams(ruleSet: RuleSet, values: ParameterValues, violations: Violation[]): void {
	for (const name of Object.keys(values.values)) {
		if (!Object.prototype.hasOwnProperty.call(ruleSet.params, name)) {
			violations.push({ param: name, reason: `unknown parameter '${name}' is not declared by this rule set` })
		}
	}
}

/**
 * For each declared parameter: range-check a present value, flag a missing required one, or
 * range-check the default a missing optional one falls back to. Returns the shape-valid values (as
 * scalars, or per-position arrays for hop scope) for the constraint evaluator to read.
 */
function resolveAndCheckParams(
	ruleSet: RuleSet,
	values: ParameterValues,
	route: ConstraintRoute | undefined,
	violations: Violation[],
): Record<string, ParamValue | ParamValue[]> {
	const resolved: Record<string, ParamValue | ParamValue[]> = {}
	for (const [name, decl] of Object.entries(ruleSet.params)) {
		if (Object.prototype.hasOwnProperty.call(values.values, name)) {
			store(resolved, name, checkValue(name, decl, values.values[name], route, violations))
			continue
		}
		// Absent. Required ⟺ the originator must supply it and there is no default to fall back to.
		const required = decl.from === 'originator' && decl.default === undefined
		if (required) {
			violations.push({ param: name, reason: `required value for '${name}' is missing` })
		} else if (decl.default !== undefined) {
			// The default applies; it must itself be legal (an out-of-range default is an ill-formed
			// rule set, caught here rather than silently used).
			store(resolved, name, checkValue(name, decl, decl.default, route, violations))
		}
		// else: optional with no default — supplied per member later; nothing to check now.
	}
	return resolved
}

function store(
	resolved: Record<string, ParamValue | ParamValue[]>,
	name: string,
	result: { shapeOk: boolean; value: ParamValue | ParamValue[] },
): void {
	if (result.shapeOk) {
		resolved[name] = result.value
	}
}

/** Dispatch a value by scope: a hop value may be one-per-position; everything else is scalar. */
function checkValue(
	name: string,
	decl: ParamDecl,
	raw: ParamValue | ParamValue[],
	route: ConstraintRoute | undefined,
	violations: Violation[],
): { shapeOk: boolean; value: ParamValue | ParamValue[] } {
	if (decl.scope === 'hop' && isPerPositionArray(decl.type, raw)) {
		// isPerPositionArray guarantees an array here.
		return checkHopPerPosition(name, decl, raw as ParamValue[], route, violations)
	}
	const scalar = raw as ParamValue
	const check = checkScalar(decl, scalar)
	if (check.reason !== null) {
		violations.push({ param: name, reason: check.reason })
	}
	return { shapeOk: check.shapeValid, value: scalar }
}

/** A hop value given as one-per-position: the length must match the route, and each entry is checked. */
function checkHopPerPosition(
	name: string,
	decl: ParamDecl,
	entries: ParamValue[],
	route: ConstraintRoute | undefined,
	violations: Violation[],
): { shapeOk: boolean; value: ParamValue[] } {
	if (route && entries.length !== route.routeLength) {
		violations.push({
			param: name,
			reason: `hop parameter '${name}' has ${entries.length} per-position values but the route has ${route.routeLength}`,
		})
	}
	let allShapeValid = true
	entries.forEach((entry, i) => {
		const check = checkScalar(decl, entry)
		if (check.reason !== null) {
			violations.push({ param: name, reason: `position ${i}: ${check.reason}` })
		}
		if (!check.shapeValid) {
			allShapeValid = false
		}
	})
	return { shapeOk: allShapeValid, value: entries }
}

/**
 * Check one scalar value against a declaration. `reason` is `null` when the value is fully legal;
 * `shapeValid` says whether the value matched its declared *shape* (type) — a shape-valid value is
 * still handed to the constraint evaluator even if it is out of range, so range and constraint
 * violations are reported together.
 */
function checkScalar(decl: ParamDecl, value: ParamValue): { reason: string | null; shapeValid: boolean } {
	const type = decl.type
	if (typeof type !== 'string') {
		return checkEnum(type, value)
	}
	switch (type) {
		case 'int':
		case 'duration':
			return checkInteger(type, decl.range, value)
		case 'ratio':
			return checkRatio(decl.range, value)
		case 'bool':
			return typeof value === 'boolean'
				? { reason: null, shapeValid: true }
				: { reason: `expected a boolean, got ${describe(value)}`, shapeValid: false }
		case 'member-set':
			return checkMemberSet(value)
	}
}

function checkInteger(
	type: 'int' | 'duration',
	range: [RangeBound, RangeBound] | undefined,
	value: ParamValue,
): { reason: string | null; shapeValid: boolean } {
	if (typeof value !== 'number' || !Number.isInteger(value)) {
		const unit = type === 'duration' ? ' in milliseconds' : ''
		return { reason: `expected ${type} (an integer${unit}), got ${describe(value)}`, shapeValid: false }
	}
	if (range) {
		const [min, max] = range as [number, number]
		if (value < min || value > max) {
			return { reason: `value ${value} is outside the allowed range [${min}, ${max}]`, shapeValid: true }
		}
	}
	return { reason: null, shapeValid: true }
}

function checkRatio(
	range: [RangeBound, RangeBound] | undefined,
	value: ParamValue,
): { reason: string | null; shapeValid: boolean } {
	if (!isRatioPair(value)) {
		return { reason: `expected a ratio [numerator, denominator], got ${describe(value)}`, shapeValid: false }
	}
	if (range) {
		const [min, max] = range as [[number, number], [number, number]]
		const v = rational(value[0], value[1])
		if (ratCompare(v, rational(min[0], min[1])) < 0 || ratCompare(v, rational(max[0], max[1])) > 0) {
			return {
				reason: `value ${value[0]}/${value[1]} is outside the allowed range [${min[0]}/${min[1]}, ${max[0]}/${max[1]}]`,
				shapeValid: true,
			}
		}
	}
	return { reason: null, shapeValid: true }
}

function checkMemberSet(value: ParamValue): { reason: string | null; shapeValid: boolean } {
	if (!isStringArray(value)) {
		return { reason: `expected a member-set (a list of member names), got ${describe(value)}`, shapeValid: false }
	}
	if (value.length === 0) {
		return { reason: 'member-set must not be empty', shapeValid: true }
	}
	const duplicate = firstDuplicate(value)
	if (duplicate !== null) {
		return { reason: `member-set contains a duplicate member ${describe(duplicate)}`, shapeValid: true }
	}
	// NOTE: member-set declares no numeric range (the model's structural check rejects a range on
	// this type), so there is no |set| size bound to enforce here.
	return { reason: null, shapeValid: true }
}

function checkEnum(type: { enum: string[] }, value: ParamValue): { reason: string | null; shapeValid: boolean } {
	if (typeof value !== 'string') {
		return { reason: `expected one of the enum symbols [${type.enum.join(', ')}], got ${describe(value)}`, shapeValid: false }
	}
	if (!type.enum.includes(value)) {
		return { reason: `'${value}' is not one of the declared enum symbols [${type.enum.join(', ')}]`, shapeValid: true }
	}
	return { reason: null, shapeValid: true }
}

/**
 * Evaluate each cross-value constraint and fold the structured outcome into `violations`:
 * `hold` → nothing; `violation` → a {@link Violation} (reason only, no `param`); `deferred` →
 * dropped when `deferRouteConstraints` is set (the acceptance path, where no route exists yet),
 * otherwise pushed as a violation (the standalone default — a route term with no route is a
 * condition that could not be checked, never a silent pass).
 */
function checkConstraints(
	ruleSet: RuleSet,
	resolved: Record<string, ParamValue | ParamValue[]>,
	route: ConstraintRoute | undefined,
	deferRouteConstraints: boolean,
	violations: Violation[],
): void {
	const env: ConstraintEnv = { params: ruleSet.params, resolved, route }
	for (const constraint of ruleSet.constraints ?? []) {
		const check = checkConstraint(constraint, env)
		if (check.status === 'violation') {
			violations.push({ reason: check.reason })
		} else if (check.status === 'deferred' && !deferRouteConstraints) {
			violations.push({ reason: check.reason })
		}
	}
}

function firstDuplicate(list: string[]): string | null {
	const seen = new Set<string>()
	for (const entry of list) {
		if (seen.has(entry)) {
			return entry
		}
		seen.add(entry)
	}
	return null
}

/** A short, safe rendering of an offending value for a reason string. */
function describe(value: unknown): string {
	if (Array.isArray(value)) {
		return `[${(value as unknown[]).map(describe).join(', ')}]`
	}
	if (typeof value === 'string') {
		return JSON.stringify(value)
	}
	if (typeof value === 'bigint') {
		return `${String(value)}n`
	}
	if (typeof value === 'number' || typeof value === 'boolean' || value === null || value === undefined) {
		return String(value)
	}
	return JSON.stringify(value) ?? 'value'
}
