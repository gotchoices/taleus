/**
 * Tests for the expression well-formedness pass (`validateWellFormed` in `evaluator.ts`) and the
 * single-sourcing drift guard (`WELL_FORMED_OPS` vs the ops `evalApp` actually switches on).
 *
 * The pass mirrors `evalApp`'s **structural** throw sites (arity/shape) plus the `decided(...)` cycle
 * guard, plus one safety rule — quorum-safe counts (rule 21) — and NOTHING else: an unknown op and a
 * `decided(undeclaredOutcome)` are accepted (the operator vocabulary is open; see `accept.ts` for the
 * settled decision on operand-kind mismatches).
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, boolLit, intLit, sym, type Expr } from './expr.js'
import type { RuleSet } from './model.js'
import { validateWellFormed, WELL_FORMED_OPS } from './evaluator.js'
import { catalogFixtures, correctedMajorityRuleSet, payeeDecidesRuleSet } from './catalog.js'

/** A fresh, well-formed rule set to mutate per test (JSON clone of the payee-decides fixture). */
function base(): RuleSet {
	return JSON.parse(JSON.stringify(payeeDecidesRuleSet)) as RuleSet
}

/** The base rule set with one expression spliced into `constraints` (a slot the pass walks). */
function withConstraint(expr: Expr): RuleSet {
	return { ...base(), constraints: [expr] }
}

describe('validateWellFormed', () => {
	it('accepts every catalog fixture except ChipNet, whose only violation is quorum safety', () => {
		for (const [slug, rs] of Object.entries(catalogFixtures)) {
			const messages = validateWellFormed(rs).map((v) => v.message)
			if (slug === 'chipnet-today') {
				expect(messages).toEqual([expect.stringContaining('quorum-safe counts: constraints must hold')])
			} else {
				expect({ slug, messages }).toEqual({ slug, messages: [] })
			}
		}
	})

	it('reports a vote-counting rule set missing its quorum or tolerance constraint', () => {
		const constraints = correctedMajorityRuleSet.constraints ?? []
		const [quorum, , nonNegative] = constraints
		const without = (dropped: Expr): RuleSet => ({ ...correctedMajorityRuleSet, constraints: constraints.filter((c) => c !== dropped) })
		expect(validateWellFormed(without(quorum)).map((v) => v.message)).toEqual([
			expect.stringContaining('((commitNeed + voidNeed) > (card(voter) + T))'),
		])
		expect(validateWellFormed(without(nonNegative)).map((v) => v.message)).toEqual([
			expect.stringContaining('(equivocators >= 0)'),
		])
	})

	it('rejects a negated vote-count threshold (it reads as a count below the need)', () => {
		const rs: RuleSet = JSON.parse(JSON.stringify(correctedMajorityRuleSet)) as RuleSet
		rs.deciders.conditions.void = app('not', rs.deciders.conditions.void)
		expect(validateWellFormed(rs).map((v) => v.path)).toEqual(['$.deciders.conditions.void.args[0].args[0]'])
	})

	it('rejects a malformed op in the ship slot (not just constraints — every walked slot is checked)', () => {
		const rs = base()
		rs.ship = app('+', intLit(1)) // wrong arity, in the advice slot
		const violations = validateWellFormed(rs)
		expect(violations.length).toBeGreaterThan(0)
		expect(violations[0].message).toContain("'+' expects 2")
		expect(violations[0].path).toContain('ship')
	})

	it('rejects a known op used with the wrong arity', () => {
		const violations = validateWellFormed(withConstraint(app('+', intLit(1))))
		expect(violations.length).toBeGreaterThan(0)
		expect(violations[0].message).toContain("'+' expects 2")
		expect(violations[0].path).toContain('constraints[0]')
	})

	it("rejects decided with a non-symbol argument", () => {
		const violations = validateWellFormed(withConstraint(app('decided', intLit(1))))
		expect(violations.map((v) => v.message).join(' ')).toContain("'decided' expects an outcome symbol")
	})

	it('rejects exists without a leading binding symbol', () => {
		const violations = validateWellFormed(withConstraint(app('exists', intLit(1), sym('participant'), boolLit(true))))
		expect(violations.map((v) => v.message).join(' ')).toContain("'exists' expects a binding symbol first")
	})

	it('rejects complete not wrapping chain(<fact kind>)', () => {
		const violations = validateWellFormed(withConstraint(app('complete', sym('x'))))
		expect(violations.map((v) => v.message).join(' ')).toContain("'complete' expects chain(<fact kind>)")
	})

	it('rejects double with a non-symbol phase', () => {
		const violations = validateWellFormed(withConstraint(app('double', sym('payee'), intLit(1))))
		expect(violations.map((v) => v.message).join(' ')).toContain("'double' expects a phase symbol")
	})

	it('rejects a decided(...) cycle between declared outcomes', () => {
		const rs = base()
		rs.deciders = { conditions: { commit: app('decided', sym('void')), void: app('decided', sym('commit')) } }
		const violations = validateWellFormed(rs)
		expect(violations.length).toBeGreaterThan(0)
		expect(violations[0].message).toContain('decided(...) cycle')
	})

	it('rejects a decided(...) self-loop', () => {
		const rs = base()
		rs.deciders = { conditions: { commit: app('decided', sym('commit')), void: boolLit(false) } }
		const violations = validateWellFormed(rs)
		expect(violations.map((v) => v.message).join(' ')).toContain('decided(...) cycle')
	})

	it('accepts an unknown operator (open vocabulary)', () => {
		expect(validateWellFormed(withConstraint(app('pivotal', sym('e'))))).toEqual([])
		expect(validateWellFormed(withConstraint(app('one-chain', sym('self'))))).toEqual([])
	})

	it('accepts a decided(...) naming an undeclared outcome (no edge, no cycle)', () => {
		const rs = base()
		rs.deciders = { conditions: { commit: app('decided', sym('no-such-outcome')), void: boolLit(false) } }
		expect(validateWellFormed(rs)).toEqual([])
	})

	it('accepts the fact-term-grammar ops by/chain used standalone (not checked)', () => {
		expect(validateWellFormed(withConstraint(app('by', sym('promise'), sym('payee'))))).toEqual([])
		expect(validateWellFormed(withConstraint(app('chain', sym('seal'))))).toEqual([])
	})

	it('never throws, even on a decided cycle (it is run by the acceptance policy)', () => {
		const rs = base()
		rs.deciders = { conditions: { a: app('decided', sym('b')), b: app('decided', sym('a')) } }
		expect(() => validateWellFormed(rs)).not.toThrow()
	})
})

/**
 * The drift guard: the ops `evalApp` handles directly (its `case '<op>':` labels, which the fixture
 * author must keep in sync with `WELL_FORMED_OPS`). Reading the source is a test-only `node:fs` read
 * — test files are exempt from the platform-neutrality scan.
 */
function evalAppCaseOps(): Set<string> {
	const source = readFileSync(join(process.cwd(), 'src', 'ruleset', 'evaluator.ts'), 'utf8')
	const start = source.indexOf('function evalApp(')
	const end = source.indexOf('\nfunction evalArith(', start)
	expect(start).toBeGreaterThanOrEqual(0)
	expect(end).toBeGreaterThan(start)
	const body = source.slice(start, end)
	const ops = new Set<string>()
	for (const match of body.matchAll(/case '([^']+)':/g)) {
		ops.add(match[1])
	}
	return ops
}

describe('WELL_FORMED_OPS single-sourcing', () => {
	it('covers exactly the ops evalApp switches on (no drift)', () => {
		expect([...evalAppCaseOps()].sort()).toEqual(Object.keys(WELL_FORMED_OPS).sort())
	})

	it('names the expected 42 ops', () => {
		expect(Object.keys(WELL_FORMED_OPS).length).toBe(42)
	})
})
