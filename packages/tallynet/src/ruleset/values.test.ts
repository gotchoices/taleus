import { cidOf } from './encode.js'
import { app, boolLit, intLit, param, sym } from './expr.js'
import type { Expr } from './expr.js'
import type { ParamDecl, RuleSet } from './model.js'
import { chipnetRuleSet, leadingCandidateRuleSet } from './examples.js'
import { signedParameterValues, validateValues, type ParameterValues, type Violation } from './values.js'

/* ── small builders ─────────────────────────────────────────────────────────────────── */

/** A minimal, structurally valid rule set carrying just the params (and constraints) under test. */
function makeRuleSet(params: Record<string, ParamDecl>, constraints?: Expr[]): RuleSet {
	return {
		language: 'tallynet.rules/0',
		requires: [],
		facts: ['promise'],
		deciders: { conditions: { commit: boolLit(true) } },
		rank: [{ else: true, then: 'value' }],
		params,
		...(constraints ? { constraints } : {}),
		prose: chipnetRuleSet.prose, // a valid placeholder CID string
	}
}

/** Bind values to a rule set by its real CID, as a proposer would. */
function vals(ruleSet: RuleSet, values: ParameterValues['values']): ParameterValues {
	return { cid: cidOf(ruleSet), values }
}

/** The reason strings only, for terse assertions. */
function reasons(violations: Violation[]): string[] {
	return violations.map((v) => v.reason)
}

/* ── the worked examples pass as proposed ────────────────────────────────────────────── */

describe('validateValues — the worked examples', () => {
	it('accepts valid values for ChipNet with zero violations', () => {
		const out = validateValues(chipnetRuleSet, vals(chipnetRuleSet, { voter: ['a', 'b', 'c'], expiry: 3_600_000 }))
		expect(out).toEqual([])
	})

	it('accepts valid values for the leading candidate (grace falls back to its default)', () => {
		const out = validateValues(
			leadingCandidateRuleSet,
			vals(leadingCandidateRuleSet, { expiry: 60_000, step: 2_000, deliveryBound: 1_000 }),
		)
		expect(out).toEqual([])
	})
})

/* ── ranges: inclusive, boundary-exact, reject-not-coerce ─────────────────────────────── */

describe('validateValues — integer/duration ranges', () => {
	const rs = makeRuleSet({ expiry: { type: 'duration', scope: 'lift', from: 'originator', range: [60_000, 604_800_000] } })

	it('accepts a value on each inclusive boundary', () => {
		expect(validateValues(rs, vals(rs, { expiry: 60_000 }))).toEqual([])
		expect(validateValues(rs, vals(rs, { expiry: 604_800_000 }))).toEqual([])
	})

	it('rejects a value one unit below the low bound and one above the high bound, with a clear reason', () => {
		const below = validateValues(rs, vals(rs, { expiry: 59_999 }))
		expect(below).toHaveLength(1)
		expect(below[0]).toMatchObject({ param: 'expiry' })
		expect(below[0].reason).toMatch(/outside the allowed range \[60000, 604800000\]/)
		const above = validateValues(rs, vals(rs, { expiry: 604_800_001 }))
		expect(reasons(above)).toEqual([expect.stringMatching(/outside the allowed range/)])
	})

	it('reports a non-integer where an integer is required, rather than rounding it', () => {
		const out = validateValues(rs, vals(rs, { expiry: 1.5 }))
		expect(out).toHaveLength(1)
		expect(out[0].reason).toMatch(/expected duration \(an integer in milliseconds\)/)
	})
})

/* ── exact ratio comparison (no float drift) ──────────────────────────────────────────── */

describe('validateValues — ratio ranges compare exactly', () => {
	// Range 0/1 .. 1/3. 1/3 is not representable as a finite decimal, so a float comparison would be
	// unreliable right at the bound; the validator cross-multiplies integers instead.
	const rs = makeRuleSet({ share: { type: 'ratio', scope: 'lift', from: 'originator', range: [[0, 1], [1, 3]] } })

	it('accepts the boundary and an unreduced form of it', () => {
		expect(validateValues(rs, vals(rs, { share: [1, 3] }))).toEqual([]) // exactly the max
		expect(validateValues(rs, vals(rs, { share: [2, 6] }))).toEqual([]) // 1/3 written unreduced
		expect(validateValues(rs, vals(rs, { share: [333, 1000] }))).toEqual([]) // 0.333 < 1/3, inside
	})

	it('rejects a value just across the bound by one unit in the denominator', () => {
		const out = validateValues(rs, vals(rs, { share: [334, 1000] })) // 0.334 > 1/3, outside
		expect(out).toHaveLength(1)
		expect(out[0].reason).toMatch(/value 334\/1000 is outside the allowed range \[0\/1, 1\/3\]/)
	})

	it('reports a malformed ratio shape', () => {
		const out = validateValues(rs, vals(rs, { share: 5 }))
		expect(out).toHaveLength(1)
		expect(out[0].reason).toMatch(/expected a ratio \[numerator, denominator\]/)
	})
})

/* ── constraints over the values ──────────────────────────────────────────────────────── */

describe('validateValues — constraints', () => {
	it('rejects step <= deliveryBound, naming the constraint; accepts step > deliveryBound', () => {
		const bad = validateValues(
			leadingCandidateRuleSet,
			vals(leadingCandidateRuleSet, { expiry: 60_000, step: 1_000, deliveryBound: 2_000 }),
		)
		expect(bad).toHaveLength(1)
		expect(bad[0].param).toBeUndefined() // a constraint violation names no single param
		expect(bad[0].reason).toMatch(/constraint \(step > deliveryBound\) does not hold/)

		const good = validateValues(
			leadingCandidateRuleSet,
			vals(leadingCandidateRuleSet, { expiry: 60_000, step: 2_000, deliveryBound: 1_000 }),
		)
		expect(good).toEqual([])
	})

	it('reports a non-linear multiplication (two parameters) rather than passing it', () => {
		const rs = makeRuleSet(
			{
				step: { type: 'duration', scope: 'lift', from: 'originator' },
				grace: { type: 'duration', scope: 'lift', from: 'originator' },
			},
			[app('>', app('×', param('step'), param('grace')), intLit(0))],
		)
		const out = validateValues(rs, vals(rs, { step: 2_000, grace: 1_000 }))
		expect(reasons(out)).toEqual([expect.stringMatching(/non-linear multiplication in constraint/)])
	})

	it('accepts a linear multiplication by a route constant (step × position(e))', () => {
		const rs = makeRuleSet(
			{ step: { type: 'duration', scope: 'lift', from: 'originator' } },
			[app('>=', app('×', param('step'), app('position', sym('e'))), intLit(0))],
		)
		expect(validateValues(rs, vals(rs, { step: 2_000 }), { routeLength: 3 })).toEqual([])
	})

	it('reports an operator the validator does not support, rather than passing it', () => {
		const rs = makeRuleSet(
			{
				step: { type: 'duration', scope: 'lift', from: 'originator' },
				grace: { type: 'duration', scope: 'lift', from: 'originator' },
			},
			[app('>', app('max', param('step'), param('grace')), intLit(0))],
		)
		const out = validateValues(rs, vals(rs, { step: 2_000, grace: 1_000 }))
		expect(reasons(out)).toEqual([expect.stringMatching(/operator not supported by the validator: max/)])
	})
})

/* ── route-term constraints ───────────────────────────────────────────────────────────── */

describe('validateValues — route-term constraints', () => {
	const rs = makeRuleSet(
		{ step: { type: 'duration', scope: 'lift', from: 'originator' } },
		[app('>', param('step'), app('position', sym('e')))],
	)

	it('is a violation (not a pass, not a throw) when a route term appears but no route is supplied', () => {
		const out = validateValues(rs, vals(rs, { step: 2_000 }))
		expect(out).toHaveLength(1)
		expect(out[0].reason).toMatch(/needs a route context but none was supplied/)
	})

	it('holds at every position when a route is supplied', () => {
		expect(validateValues(rs, vals(rs, { step: 2_000 }), { routeLength: 3 })).toEqual([])
	})

	it('names the first position at which a per-position constraint fails', () => {
		// 2 > position(e): true at 0 and 1, false at 2.
		const perPos = makeRuleSet({}, [app('>', intLit(2), app('position', sym('e')))])
		const out = validateValues(perPos, vals(perPos, {}), { routeLength: 3 })
		expect(out).toHaveLength(1)
		expect(out[0].reason).toMatch(/does not hold at position 2/)
	})
})

/* ── size(<role>): a fixed role's member count, read from the route ───────────────────── */

describe('validateValues — size(<role>) with route role sizes', () => {
	// 2 × abandonNeed > size(participant): the escalation ladder's strict-majority constraint.
	const majority = makeRuleSet(
		{ abandonNeed: { type: 'int', scope: 'lift', from: 'originator' } },
		[app('>', app('×', intLit(2), param('abandonNeed')), app('size', sym('participant')))],
	)

	it('evaluates size(participant) against the route role count, holding and failing at the boundary', () => {
		// abandonNeed 2, participant 3 → 4 > 3 holds (routeLength is irrelevant to this constraint).
		expect(validateValues(majority, vals(majority, { abandonNeed: 2 }), { routeLength: 1, roleSizes: { participant: 3 } })).toEqual([])
		// abandonNeed 2, participant 4 → 4 > 4 is false → one violation.
		const out = validateValues(majority, vals(majority, { abandonNeed: 2 }), { routeLength: 1, roleSizes: { participant: 4 } })
		expect(reasons(out)).toEqual([expect.stringMatching(/does not hold/)])
	})

	it('reads size(payer)/size(payee) as 1 without any roleSizes entry (route present)', () => {
		const rs = makeRuleSet({}, [
			app('and', app('=', app('size', sym('payer')), intLit(1)), app('=', app('size', sym('payee')), intLit(1))),
		])
		expect(validateValues(rs, vals(rs, {}), { routeLength: 2 })).toEqual([])
	})

	it('reports (never passes) a size(<role>) whose role the route did not size', () => {
		const rs = makeRuleSet({}, [app('>=', app('size', sym('participant')), intLit(1))])
		// Route present but carries no participant count — a violation, not a deferral and not a pass.
		const out = validateValues(rs, vals(rs, {}), { routeLength: 3 })
		expect(reasons(out)).toEqual([expect.stringMatching(/needs the member count for 'participant'/)])
	})

	it('reports size(param(...)) as a misuse (evaluated, not deferred) even with no route', () => {
		// size on a member-set *parameter* is the `card` case written wrong — a mis-typed operand, not a
		// route term, so it is evaluated and reported, never silently deferred.
		const rs = makeRuleSet(
			{ voter: { type: 'member-set', scope: 'lift', from: 'originator' } },
			[app('>=', app('size', param('voter')), intLit(1))],
		)
		const out = validateValues(rs, vals(rs, { voter: ['a', 'b'] }))
		expect(reasons(out)).toEqual([expect.stringMatching(/use card for a member-set parameter/)])
	})

	it('treats size(<role>) as a route constant, so step × size(participant) passes the ×-linearity guard', () => {
		// `step × size(participant)` multiplies a parameter by a route-constant integer — legal under the
		// doc's "× by an integer" rule because a role size is constant (unlike a param, whose current
		// integer value is still a variable). The guard must not misread it as non-linear.
		const rs = makeRuleSet(
			{ step: { type: 'duration', scope: 'lift', from: 'originator' }, deliveryBound: { type: 'duration', scope: 'lift', from: 'originator' } },
			[app('>', app('×', param('step'), app('size', sym('participant'))), param('deliveryBound'))],
		)
		// step 1000 × participant 3 = 3000 > deliveryBound 2000 → holds, no "non-linear" violation.
		expect(validateValues(rs, vals(rs, { step: 1_000, deliveryBound: 2_000 }), { routeLength: 1, roleSizes: { participant: 3 } })).toEqual([])
		// Same shape, participant 1 → 1000 > 2000 is false → a plain "does not hold", still not non-linear.
		const out = validateValues(rs, vals(rs, { step: 1_000, deliveryBound: 2_000 }), { routeLength: 1, roleSizes: { participant: 1 } })
		expect(reasons(out)).toEqual([expect.stringMatching(/does not hold/)])
		expect(reasons(out)[0]).not.toMatch(/non-linear/)
	})
})

/* ── deferring route-dependent constraints (the acceptance path) ──────────────────────── */

describe('validateValues — deferRouteConstraints drops route-dependent constraints with no route', () => {
	it('drops a routeLength, a position(e) and a size(<role>) constraint when the option is set and no route is given', () => {
		const rs = makeRuleSet(
			{ abandonNeed: { type: 'int', scope: 'lift', from: 'originator' } },
			[
				app('>', sym('routeLength'), intLit(0)),
				app('>', intLit(2), app('position', sym('e'))),
				app('>', app('×', intLit(2), param('abandonNeed')), app('size', sym('participant'))),
			],
		)
		// Default (no option): each is a route term with no route → three "needs a route" violations.
		expect(validateValues(rs, vals(rs, { abandonNeed: 2 }))).toHaveLength(3)
		// With the acceptance option set: all three deferred (dropped), none reported.
		expect(validateValues(rs, vals(rs, { abandonNeed: 2 }), undefined, { deferRouteConstraints: true })).toEqual([])
	})

	it('still reports a genuinely-failing non-route constraint while deferring a route one in the same set', () => {
		const rs = makeRuleSet(
			{
				abandonNeed: { type: 'int', scope: 'lift', from: 'originator' },
				step: { type: 'duration', scope: 'lift', from: 'originator' },
				deliveryBound: { type: 'duration', scope: 'lift', from: 'originator' },
			},
			[
				// route-dependent → deferred (dropped) under the option
				app('>', app('×', intLit(2), param('abandonNeed')), app('size', sym('participant'))),
				// non-route, genuinely false (1000 > 2000) → still reported
				app('>', param('step'), param('deliveryBound')),
			],
		)
		const out = validateValues(
			rs,
			vals(rs, { abandonNeed: 2, step: 1_000, deliveryBound: 2_000 }),
			undefined,
			{ deferRouteConstraints: true },
		)
		expect(out).toHaveLength(1)
		expect(out[0].reason).toMatch(/does not hold/)
		expect(out[0].reason).not.toMatch(/route context/)
	})

	it('defers a mixed constraint as a whole unit — its non-route sub-term is not checked independently', () => {
		// `and(size(participant) > 2, step > 1_000_000)` reads a route term (size) in one conjunct, so the
		// WHOLE constraint is deferred at acceptance — the other conjunct (`step > 1_000_000`, false here)
		// is NOT split out and enforced on its own. This locks in the whole-constraint deferral granularity.
		const rs = makeRuleSet(
			{ step: { type: 'duration', scope: 'lift', from: 'originator' } },
			[app('and', app('>', app('size', sym('participant')), intLit(2)), app('>', param('step'), intLit(1_000_000)))],
		)
		// Default (no route): the whole constraint is undecidable → one "needs a route" violation.
		expect(validateValues(rs, vals(rs, { step: 1_000 }))).toHaveLength(1)
		// Under the acceptance option: deferred as a unit → dropped, even though step > 1_000_000 is false.
		expect(validateValues(rs, vals(rs, { step: 1_000 }), undefined, { deferRouteConstraints: true })).toEqual([])
	})
})

/* ── member-set values and card ───────────────────────────────────────────────────────── */

describe('validateValues — member-set', () => {
	const rs = makeRuleSet({ voter: { type: 'member-set', scope: 'lift', from: 'originator' } })

	it('rejects an empty member-set', () => {
		expect(reasons(validateValues(rs, vals(rs, { voter: [] })))).toEqual([expect.stringMatching(/must not be empty/)])
	})

	it('rejects a member-set with a duplicate', () => {
		expect(reasons(validateValues(rs, vals(rs, { voter: ['a', 'a'] })))).toEqual([
			expect.stringMatching(/duplicate member "a"/),
		])
	})

	it('card counts distinct members (card(voter) >= 3 holds for three distinct, fails for two)', () => {
		const carded = makeRuleSet(
			{ voter: { type: 'member-set', scope: 'lift', from: 'originator' } },
			[app('>=', app('card', param('voter')), intLit(3))],
		)
		expect(validateValues(carded, vals(carded, { voter: ['a', 'b', 'c'] }))).toEqual([])
		const out = validateValues(carded, vals(carded, { voter: ['a', 'b'] }))
		expect(reasons(out)).toEqual([expect.stringMatching(/does not hold/)])
	})

	it('card de-dups: a set of two distinct names plus a repeat counts as two (no extra constraint violation)', () => {
		const carded = makeRuleSet(
			{ voter: { type: 'member-set', scope: 'lift', from: 'originator' } },
			[app('=', app('card', param('voter')), intLit(2))],
		)
		const out = validateValues(carded, vals(carded, { voter: ['a', 'b', 'a'] }))
		// Only the duplicate is flagged; card saw 2 distinct, so `card = 2` still holds.
		expect(out).toHaveLength(1)
		expect(out[0].reason).toMatch(/duplicate member/)
	})
})

/* ── presence, defaults, unknown params, wrong rule set ──────────────────────────────── */

describe('validateValues — presence and binding', () => {
	it('flags a missing required value', () => {
		const out = validateValues(chipnetRuleSet, vals(chipnetRuleSet, { voter: ['a', 'b', 'c'] }))
		expect(out).toHaveLength(1)
		expect(out[0]).toMatchObject({ param: 'expiry' })
		expect(out[0].reason).toMatch(/required value for 'expiry' is missing/)
	})

	it('rejects a value given for an undeclared parameter rather than ignoring it', () => {
		const out = validateValues(chipnetRuleSet, vals(chipnetRuleSet, { voter: ['a', 'b', 'c'], expiry: 3_600_000, bogus: 5 }))
		expect(out).toHaveLength(1)
		expect(out[0]).toMatchObject({ param: 'bogus' })
		expect(out[0].reason).toMatch(/unknown parameter 'bogus'/)
	})

	it('falls back to an in-range default when an optional value is absent', () => {
		const rs = makeRuleSet({ grace: { type: 'duration', scope: 'node', from: 'each', range: [0, 60_000], default: 5_000 } })
		expect(validateValues(rs, vals(rs, {}))).toEqual([])
	})

	it('reports a default that is itself out of range (an ill-formed rule set)', () => {
		const rs = makeRuleSet({ grace: { type: 'duration', scope: 'node', from: 'each', range: [0, 60_000], default: 999_999 } })
		const out = validateValues(rs, vals(rs, {}))
		expect(out).toHaveLength(1)
		expect(out[0]).toMatchObject({ param: 'grace' })
		expect(out[0].reason).toMatch(/outside the allowed range/)
	})

	it('range-checks a present optional value too, ignoring the default', () => {
		const rs = makeRuleSet({ grace: { type: 'duration', scope: 'node', from: 'each', range: [0, 60_000], default: 5_000 } })
		expect(reasons(validateValues(rs, vals(rs, { grace: 70_000 })))).toEqual([
			expect.stringMatching(/outside the allowed range/),
		])
	})

	it('throws (a programming error) when the values are bound to a different rule set', () => {
		expect(() =>
			validateValues(chipnetRuleSet, { cid: cidOf(leadingCandidateRuleSet), values: { voter: ['a'], expiry: 1 } }),
		).toThrow(/bound to rule set/)
	})

	it('returns every violation at once, not just the first', () => {
		// expiry wrong type AND voter empty AND an unknown param — three distinct problems.
		const out = validateValues(chipnetRuleSet, vals(chipnetRuleSet, { voter: [], expiry: 'soon', bogus: 1 }))
		expect(out.length).toBeGreaterThanOrEqual(3)
		expect(reasons(out)).toEqual(
			expect.arrayContaining([
				expect.stringMatching(/unknown parameter 'bogus'/),
				expect.stringMatching(/must not be empty/),
				expect.stringMatching(/expected duration/),
			]),
		)
	})
})

/* ── hop-scoped values (per position) ─────────────────────────────────────────────────── */

describe('validateValues — hop-scoped values', () => {
	const rs = makeRuleSet({ deadline: { type: 'duration', scope: 'hop', from: 'originator' } })

	it('accepts a single scalar (applies to every position)', () => {
		expect(validateValues(rs, vals(rs, { deadline: 1_000 }), { routeLength: 3 })).toEqual([])
	})

	it('accepts a per-position array whose length matches the route', () => {
		expect(validateValues(rs, vals(rs, { deadline: [1_000, 2_000, 3_000] }), { routeLength: 3 })).toEqual([])
	})

	it('rejects a per-position array whose length does not match the route', () => {
		const out = validateValues(rs, vals(rs, { deadline: [1_000, 2_000] }), { routeLength: 3 })
		expect(reasons(out)).toEqual([expect.stringMatching(/has 2 per-position values but the route has 3/)])
	})

	it('validates each per-position entry and names the offending position', () => {
		const out = validateValues(rs, vals(rs, { deadline: [1_000, 'x', 3_000] }), { routeLength: 3 })
		expect(out).toHaveLength(1)
		expect(out[0].reason).toMatch(/position 1: expected duration/)
	})
})

/* ── hop-scoped ratio and member-set per position (the array-shaped scalars) ───────────── */

describe('validateValues — hop per-position for array-shaped scalar types', () => {
	// `ratio` and `member-set` are themselves arrays, so a per-position value is an array-of-arrays.
	// isPerPositionArray keys on whether the first element is itself an array — probe that seam.
	const ratioRs = makeRuleSet({
		share: { type: 'ratio', scope: 'hop', from: 'originator', range: [[0, 1], [1, 2]] },
	})
	const setRs = makeRuleSet({ voter: { type: 'member-set', scope: 'hop', from: 'originator' } })

	it('treats a single ratio pair as a scalar that applies to every position', () => {
		expect(validateValues(ratioRs, vals(ratioRs, { share: [1, 3] }), { routeLength: 3 })).toEqual([])
	})

	it('accepts an array of ratio pairs, one per position, when the length matches the route', () => {
		expect(validateValues(ratioRs, vals(ratioRs, { share: [[1, 3], [1, 4], [2, 5]] }), { routeLength: 3 })).toEqual([])
	})

	it('range-checks each per-position ratio and names the offending position', () => {
		// [2, 3] = 2/3 > 1/2, out of range at position 2.
		const out = validateValues(ratioRs, vals(ratioRs, { share: [[1, 3], [1, 4], [2, 3]] }), { routeLength: 3 })
		expect(out).toHaveLength(1)
		expect(out[0].reason).toMatch(/position 2: value 2\/3 is outside the allowed range \[0\/1, 1\/2\]/)
	})

	it('reports a malformed per-position ratio pair by position (not a silent scalar reading)', () => {
		const out = validateValues(ratioRs, vals(ratioRs, { share: [[1, 3], [1] as unknown as [number, number]] }), { routeLength: 2 })
		expect(out).toHaveLength(1)
		expect(out[0].reason).toMatch(/position 1: expected a ratio/)
	})

	it('treats a single member-set as a scalar that applies to every position', () => {
		expect(validateValues(setRs, vals(setRs, { voter: ['a', 'b'] }), { routeLength: 3 })).toEqual([])
	})

	it('accepts an array of member-sets, one per position', () => {
		expect(validateValues(setRs, vals(setRs, { voter: [['a', 'b'], ['c'], ['d', 'e']] }), { routeLength: 3 })).toEqual([])
	})

	it('reports an empty member-set at a single position by position', () => {
		const out = validateValues(setRs, vals(setRs, { voter: [['a', 'b'], []] }), { routeLength: 2 })
		expect(out).toHaveLength(1)
		expect(out[0].reason).toMatch(/position 1: member-set must not be empty/)
	})

	it('reports a per-position hop member-set referenced by a constraint with no position context', () => {
		// card(voter) does not iterate positions, so a per-position hop value cannot be read there.
		const carded = makeRuleSet(
			{ voter: { type: 'member-set', scope: 'hop', from: 'originator' } },
			[app('>=', app('card', param('voter')), intLit(1))],
		)
		const out = validateValues(carded, vals(carded, { voter: [['a'], ['b']] }), { routeLength: 2 })
		expect(reasons(out)).toEqual([expect.stringMatching(/per-position hop parameter 'voter' without a position context/)])
	})
})

/* ── bool and enum parameter types ────────────────────────────────────────────────────── */

describe('validateValues — bool and enum parameters', () => {
	it('accepts a boolean value and rejects a non-boolean for a bool parameter', () => {
		const rs = makeRuleSet({ flag: { type: 'bool', scope: 'lift', from: 'originator' } })
		expect(validateValues(rs, vals(rs, { flag: true }))).toEqual([])
		expect(validateValues(rs, vals(rs, { flag: false }))).toEqual([])
		const out = validateValues(rs, vals(rs, { flag: 1 }))
		expect(reasons(out)).toEqual([expect.stringMatching(/expected a boolean/)])
	})

	it('accepts a declared enum symbol and rejects an undeclared one', () => {
		const rs = makeRuleSet({ mode: { type: { enum: ['fast', 'slow'] }, scope: 'lift', from: 'originator' } })
		expect(validateValues(rs, vals(rs, { mode: 'fast' }))).toEqual([])
		const out = validateValues(rs, vals(rs, { mode: 'medium' }))
		expect(reasons(out)).toEqual([expect.stringMatching(/'medium' is not one of the declared enum symbols/)])
	})

	it('reports (does not crash on) an enum parameter referenced inside a constraint', () => {
		const rs = makeRuleSet(
			{ mode: { type: { enum: ['fast', 'slow'] }, scope: 'lift', from: 'originator' } },
			[app('=', param('mode'), intLit(0))],
		)
		const out = validateValues(rs, vals(rs, { mode: 'fast' }))
		expect(reasons(out)).toEqual([expect.stringMatching(/enum parameter 'mode', which the validator cannot evaluate/)])
	})
})

/* ── signedParameterValues: the node-scope filter at the wire boundary ────────────────── */

describe('signedParameterValues — only lift/hop-scoped values go on the wire', () => {
	const rs = makeRuleSet({
		expiry: { type: 'duration', scope: 'lift', from: 'originator' },
		deliveryBound: { type: 'duration', scope: 'hop', from: 'originator' },
		localPatience: { type: 'duration', scope: 'node', from: 'originator' },
	})

	it('keeps lift- and hop-scoped entries and drops a node-scoped one', () => {
		const out = signedParameterValues(rs, { expiry: 30_000, deliveryBound: [1_000, 2_000], localPatience: 5_000 })
		expect(out).toEqual({ expiry: 30_000, deliveryBound: [1_000, 2_000] })
	})

	it('drops an entry for a parameter the rule set does not declare', () => {
		const out = signedParameterValues(rs, { expiry: 30_000, bogus: 1 })
		expect(out).toEqual({ expiry: 30_000 })
	})

	it('maps an empty value set to an empty map', () => {
		expect(signedParameterValues(rs, {})).toEqual({})
	})
})
